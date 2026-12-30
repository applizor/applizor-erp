import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { hashPassword, comparePassword } from '../utils/password';
import { validatePasswordPolicy, ensureStrongTempPassword } from '../utils/password-policy';
import { generateToken, passwordFingerprint } from '../utils/jwt';
import crypto from 'crypto';
import * as emailService from '../services/email.service';
import { sendEmail } from '../services/email.service';
import { logAction } from '../services/audit.service';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { stripCompanySecrets } from '../utils/company-safe';
import { userIsPlatformAdmin } from '../utils/role-validation';
import { initializeCompanyDefaults } from './platform.controller';
import { getCompanyDefaultsForCountry } from '../services/locale.service';
import { getCountryFiscalDefaults } from '../utils/fiscal-year';
import { checkInviteSeat } from '../services/seat-limit.service';

export const listUsers = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const users = await prisma.user.findMany({
            where: { companyId },
            select: { id: true, email: true, firstName: true, lastName: true, isActive: true, createdAt: true },
            orderBy: { createdAt: 'desc' }
        });
        const mapped = users.map(u => ({
            id: u.id,
            email: u.email,
            name: `${u.firstName} ${u.lastName}`,
            isActive: u.isActive,
            createdAt: u.createdAt,
        }));
        res.json(mapped);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch users' });
    }
};

export const updateUser = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'User', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for User' });
        }
        const { id } = req.params;
        const { isActive } = req.body;
        const callerCompanyId = req.user!.companyId;
        const target = await prisma.user.findFirst({
            where: callerCompanyId ? { id, companyId: callerCompanyId } : { id },
            select: { id: true },
        });
        if (!target) return res.status(404).json({ error: 'User not found' });
        const user = await prisma.user.update({
            where: { id: target.id },
            data: { ...(isActive !== undefined && { isActive }) }
        });
        res.json({ message: 'User updated', user: { id: user.id, email: user.email, isActive: user.isActive } });
    } catch (error) {
        res.status(500).json({ error: 'Failed to update user' });
    }
};

export const inviteUser = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        if (!companyId) return res.status(400).json({ error: 'User must belong to a company' });
        if (!PermissionService.hasBasicPermission(req.user, 'User', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for User' });
        }

        const { email, role, firstName, lastName } = req.body;
        if (!email) return res.status(400).json({ error: 'Email is required' });

        const loginEmail = String(email).trim().toLowerCase();
        const existing = await prisma.user.findUnique({ where: { email: loginEmail } });
        if (existing) return res.status(409).json({ error: 'User already exists' });

        // Enforce SaaS seat limit — company-scoped, fail-closed (D5).
        // Rule/edge cases: services/seat-limit.service.ts
        const seatCheck = await checkInviteSeat(companyId);
        if (!seatCheck.allowed) {
            return res.status(seatCheck.status).json({ error: seatCheck.error });
        }

        // Temp password bhi shared policy follow kare (hex me letter/number miss ho sakta hai).
        const tempPassword = ensureStrongTempPassword(crypto.randomBytes(8).toString('hex'));
        const hashed = await hashPassword(tempPassword);
        const resolvedFirstName = (firstName && String(firstName).trim()) || loginEmail.split('@')[0];
        const resolvedLastName = (lastName && String(lastName).trim()) || '';

        let roleId: string | undefined;
        if (role) {
            // Sirf caller ki company ki non-system roles assign ho sakti hain —
            // system roles (Super Admin/Admin) invite se kabhi nahi milti.
            const matchedRole = await prisma.role.findFirst({
                where: { name: role, companyId, isSystem: false },
            });
            if (!matchedRole) return res.status(400).json({ error: 'Invalid role' });
            roleId = matchedRole.id;
        }

        const user = await prisma.user.create({
            data: {
                email: loginEmail,
                password: hashed,
                firstName: resolvedFirstName,
                lastName: resolvedLastName,
                companyId,
                ...(roleId && { roles: { create: { roleId } } }),
            },
            select: { id: true, email: true, firstName: true, lastName: true, isActive: true },
        });

        try {
            const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
            const esc = (emailService as any).escapeHtml || ((v: unknown) => String(v ?? ''));
            const getCompanyFn = (emailService as any).getCompanyName;
            const companyDisplayName = typeof getCompanyFn === 'function' ? await getCompanyFn(companyId) : 'Workspace';
            const cardFn = (emailService as any).renderEmailDataCard;
            const baseFn = (emailService as any).getBaseTemplate;

            const inviteBody = `
                <p style="margin:0 0 14px 0;">Hello <strong>${esc(resolvedFirstName || loginEmail)}</strong>,</p>
                <p style="margin:0 0 16px 0;">Your account for <strong>${esc(companyDisplayName)}</strong> has been created. Sign in with the temporary credentials below and update your password after logging in.</p>
                ${typeof cardFn === 'function'
                    ? cardFn('Account Credentials', [
                          { label: 'Login Email', valueHtml: esc(loginEmail) },
                          { label: 'Temp Password', valueHtml: `<code style="background:#F1F5F9;padding:2px 8px;border-radius:4px;font-family:monospace;">${esc(tempPassword)}</code>` },
                          { label: 'Workspace URL', valueHtml: `<a href="${esc(`${frontendUrl}/login`)}" style="color:#2563EB;">${esc(`${frontendUrl}/login`)}</a>` },
                      ], '#EFF6FF', '#1E40AF')
                    : `<p><strong>Email:</strong> ${esc(loginEmail)}</p><p><strong>Password:</strong> ${esc(tempPassword)}</p>`}
                <p style="font-size:13px;color:#64748B;margin:0;">For account security, please change your temporary password immediately after your first sign-in.</p>
            `;
            const html = typeof baseFn === 'function'
                ? baseFn(`Welcome to ${companyDisplayName}`, inviteBody, companyDisplayName, 'Sign In', `${frontendUrl}/login`, {
                      themeKey: 'hr',
                      heroLabel: 'Team Account',
                      heroSub: 'Your workspace account is ready',
                  })
                : inviteBody;

            await sendEmail(
                loginEmail,
                `Welcome to ${companyDisplayName} — Your Account`,
                html,
                [],
                undefined,
                undefined,
                undefined,
                true,
                companyId,
                'hr'
            );
        } catch (emailErr) {
            console.error('Invite email failed:', emailErr);
        }

        // Temporary password sirf email me jata hai — response me kabhi nahi
        // (caller hi naya Super-Admin-account bana kar uska password jaan leta tha).
        res.status(201).json({
            message: 'User invited',
            email: loginEmail,
            user,
        });
    } catch (error: any) {
        if (error?.code === 'P2002') return res.status(409).json({ error: 'User already exists' });
        res.status(500).json({ error: 'Failed to invite user' });
    }
};

export const register = async (req: Request, res: Response) => {
  try {
    const { email, password, firstName, lastName, phone, companyName, countryId, countryCode } = req.body;

    // Validation
    if (!email || !password || !firstName || !lastName) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const passwordPolicyError = validatePasswordPolicy(password);
    if (passwordPolicyError) {
      return res.status(400).json({ error: passwordPolicyError });
    }

    // Email canonical form: trim + lowercase (unique column case-sensitive hai)
    const loginEmail = String(email).trim().toLowerCase();

    // Country-driven defaults (MC-3): countryId/countryCode diya to usi Country se
    // currency/timezone/locale. Na diya jaye to purana behaviour (IN/INR/Kolkata/en-IN).
    const requestedCountryId = countryId ? String(countryId).trim() : '';
    const requestedCountryCode = countryCode ? String(countryCode).trim().toUpperCase() : '';
    let selectedCountry: { id: string; code: string; currency: { code: string } | null } | null = null;
    if (companyName && (requestedCountryId || requestedCountryCode)) {
      selectedCountry = await prisma.country.findFirst({
        where: requestedCountryId ? { id: requestedCountryId } : { code: requestedCountryCode },
        include: { currency: true },
      });
      if (!selectedCountry) {
        return res.status(400).json({ error: 'Invalid country' });
      }
    }

    // Check if user exists
    const existingUser = await prisma.user.findUnique({
      where: { email: loginEmail },
    });

    if (existingUser) {
      return res.status(400).json({ error: 'User already exists' });
    }

    // Hash password
    const hashedPassword = await hashPassword(password);

    // Create user and company in transaction
    const result = await prisma.$transaction(async (tx) => {
      // Create company if provided
      let company = null;
      if (companyName) {
        // Default country sirf tab jab body me country na diya ho (backward compatible)
        const defaultCountry = selectedCountry
          ? null
          : await tx.country.findFirst({ where: { code: 'IN' } }) || await tx.country.findFirst();
        const companyDefaults = selectedCountry
          ? getCompanyDefaultsForCountry(selectedCountry)
          : { currency: 'INR', timezone: 'Asia/Kolkata', locale: 'en-IN' };
        // MC-HYBRID-A: country ke hisaab se fiscal year defaults (IN 4/1, GB 4/6, US/AE/SG 1/1).
        const fiscalDefaults = getCountryFiscalDefaults(selectedCountry?.code || defaultCountry?.code);

        company = await tx.company.create({
          data: {
            name: companyName,
            isActive: true,
            countryId: selectedCountry?.id || defaultCountry?.id || null,
            currency: companyDefaults.currency,
            timezone: companyDefaults.timezone,
            locale: companyDefaults.locale,
            fiscalYearStartMonth: fiscalDefaults.month,
            fiscalYearStartDay: fiscalDefaults.day,
            offDays: 'Saturday, Sunday',
          },
        });

        // Assign default Starter subscription (trial)
        const starterPlan = await tx.tenantPlan.findFirst({ where: { code: 'starter_monthly' } });
        if (starterPlan) {
          await tx.tenantSubscription.create({
            data: {
              companyId: company.id,
              planId: starterPlan.id,
              status: 'trial',
              autoRenew: true,
              paymentMethod: 'self_serve',
              trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
              currentPeriodStart: new Date(),
              currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            },
          });
        }
      }

      // Find system Admin role (prefer global system role)
      const adminRole =
        (await tx.role.findFirst({ where: { name: 'Admin', isSystem: true } })) ||
        (await tx.role.findFirst({ where: { name: 'Admin', companyId: null } }));
        // Kisi aur company ki custom "Admin" role kabhi fallback me nahi lagti.

      // Create user
      const user = await tx.user.create({
        data: {
          email: loginEmail,
          password: hashedPassword,
          firstName,
          lastName,
          phone,
          companyId: company?.id,
          ...(company && adminRole && {
            roles: {
              create: {
                roleId: adminRole.id
              }
            }
          })
        },
      });

      return { user, company };
    });

    // Auto-bootstrap defaults if company and country are available
    if (result.company && result.company.countryId) {
      await initializeCompanyDefaults(result.company.id, result.company.countryId);
    }

    // Sync enabled modules from starter plan when company was created
    if (result.company) {
      const sub = await prisma.tenantSubscription.findUnique({
        where: { companyId: result.company.id },
        include: { plan: true },
      });
      if (sub?.plan?.enabledModules) {
        await prisma.company.update({
          where: { id: result.company.id },
          data: { enabledModules: sub.plan.enabledModules as any },
        });
      }
    }

    // Generate token (pwd claim = password fingerprint; password change par revoke)
    const token = generateToken(result.user.id, 'staff', passwordFingerprint(result.user.password));

    // Audit Log
    await logAction(req, {
      action: 'REGISTER',
      module: 'AUTH',
      entityType: 'User',
      entityId: result.user.id,
      details: `User registered: ${result.user.email} (Company: ${companyName || 'None'})`
    });

    res.status(201).json({
      message: 'User registered successfully',
      user: {
        id: result.user.id,
        email: result.user.email,
        firstName: result.user.firstName,
        lastName: result.user.lastName,
        companyId: result.user.companyId,
      },
      token,
    });
  } catch (error: any) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Registration failed', details: error.message });
  }
};

export const login = async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }

    // Email canonical form: trim + lowercase
    const loginEmail = String(email).trim().toLowerCase();

    // Find user with Roles and Permissions
    const user = await prisma.user.findUnique({
      where: { email: loginEmail },
      include: {
        company: true,
        roles: {
          include: {
            role: {
              include: {
                permissions: true
              }
            }
          }
        }
      },
    });

    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (!user.isActive) {
      return res.status(403).json({ error: 'Your account has been deactivated. Contact your administrator.' });
    }

    // Check password
    const isValid = await comparePassword(password, user.password);
    if (!isValid) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const roleNames = user.roles?.map((r) => r.role?.name).filter(Boolean) || [];
    const isPlatformAdmin = userIsPlatformAdmin(user);

    // Block login for suspended tenants (platform admins may still access)
    if (user.company && user.company.isActive === false && !isPlatformAdmin) {
      return res.status(403).json({
        error: 'Your company account has been suspended. Contact platform support.',
      });
    }

    // Update last login
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() },
    });

    // Generate token (pwd claim = password fingerprint; password change par revoke)
    const token = generateToken(user.id, 'staff', passwordFingerprint(user.password));

    // Log login
    logAction(req, {
      action: 'LOGIN',
      module: 'AUTH',
      entityType: 'User',
      entityId: user.id,
      details: 'User logged in successfully'
    });

    // Flatten Permissions (Merge multiple roles if exist)
    const permissionsMap: Record<string, any> = {};
    if (user.roles) {
      user.roles.forEach(ur => {
        if (ur.role && ur.role.permissions) {
          ur.role.permissions.forEach(p => {
            // Simple merge: If not exists, or if new one is "all" (better logic needed for strict override, but this is MVP)
            // For now, simple overwrite or first win. 
            // Let's assume one active role usually.
            if (!permissionsMap[p.module]) {
              permissionsMap[p.module] = {
                createLevel: p.createLevel,
                readLevel: p.readLevel,
                updateLevel: p.updateLevel,
                deleteLevel: p.deleteLevel
              };
            } else {
              // If implementation needs merging levels (e.g. Owned vs All), we need a priority helper.
              // Skipping complex merge for now.
            }
          });
        }
      });
    }

    res.json({
      message: 'Login successful',
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        companyId: user.companyId,
        company: stripCompanySecrets(user.company),
        roles: roleNames,
        permissions: permissionsMap
      },
      token,
    });
  } catch (error: any) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed', details: error.message });
  }
};

export const getProfile = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    // Validate userId format (should be UUID)
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(userId)) {
      console.error('Invalid userId format:', userId);
      return res.status(401).json({ error: 'Invalid user ID format' });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        company: true,
        roles: {
          include: {
            role: {
              include: {
                permissions: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Flatten Permissions (Merge multiple roles if exist)
    const permissionsMap: Record<string, any> = {};
    if (user.roles) {
      user.roles.forEach(ur => {
        if (ur.role && ur.role.permissions) {
          ur.role.permissions.forEach(p => {
            if (!permissionsMap[p.module]) {
              permissionsMap[p.module] = {
                createLevel: p.createLevel,
                readLevel: p.readLevel,
                updateLevel: p.updateLevel,
                deleteLevel: p.deleteLevel
              };
            }
          });
        }
      });
    }

    // Return only selected fields
    const userResponse = {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone,
      companyId: user.companyId,
      company: user.company,
      roles: user.roles.map(r => r.role.name),
      permissions: permissionsMap,
      createdAt: user.createdAt,
    };

    res.json({ user: userResponse });
  } catch (error: any) {
    console.error('Get profile error:', error);
    console.error('Error details:', {
      message: error.message,
      code: error.code,
      userId: req.userId,
    });
    res.status(500).json({
      error: 'Failed to get profile',
      details: error.message || 'Unknown error'
    });
  }
};

export const forgotPassword = async (req: Request, res: Response) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required' });

    const loginEmail = String(email).trim().toLowerCase();
    const user = await prisma.user.findUnique({ where: { email: loginEmail } });
    if (!user) {
      return res.json({ message: 'If email exists, a reset link has been sent.' });
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
    const resetTokenExpiry = new Date(Date.now() + 3600000); // 1 hour

    await prisma.user.update({
      where: { id: user.id },
      data: {
        resetToken: resetTokenHash,
        resetTokenExpiry
      }
    });

    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
    const resetUrl = `${frontendUrl}/reset-password?token=${resetToken}`;
    const esc = (emailService as any).escapeHtml || ((v: unknown) => String(v ?? ''));
    const getCompanyFn = (emailService as any).getCompanyName;
    const companyDisplayName = typeof getCompanyFn === 'function' ? await getCompanyFn(user.companyId) : 'Workspace';
    const baseFn = (emailService as any).getBaseTemplate;

    const resetBody = `
      <p style="margin:0 0 14px 0;">Hello <strong>${esc(user.firstName || user.email)}</strong>,</p>
      <p style="margin:0 0 16px 0;">We received a request to reset the password for your <strong>${esc(companyDisplayName)}</strong> account.</p>
      <div style="background-color:#FFF7ED;border:1px solid #FED7AA;border-radius:8px;padding:14px 16px;margin:0 0 16px 0;font-size:13px;color:#9A3412;">
        This reset link expires in <strong>1 hour</strong>. If you did not request a password reset, you can safely ignore this email.
      </div>
      <p style="font-size:12px;color:#64748B;margin:0;word-break:break-all;">Or open: <a href="${esc(resetUrl)}" style="color:#2563EB;">${esc(resetUrl)}</a></p>
    `;
    const message = typeof baseFn === 'function'
        ? baseFn('Password Reset Request', resetBody, companyDisplayName, 'Reset Password', resetUrl, {
              themeKey: 'reminder',
              heroLabel: 'Security',
              heroSub: 'Expires in 1 hour',
          })
        : resetBody;

    sendEmail(user.email, `Password Reset Request — ${companyDisplayName}`, message, [], undefined, undefined, undefined, true, user.companyId || undefined)
      .catch(err => console.error('Forgot password email error:', err));

    res.json({ message: 'If email exists, a reset link has been sent.' });
  } catch (error: any) {
    console.error('Forgot password error:', error);
    res.status(500).json({ error: 'Failed to process request' });
  }
};

export const resetPassword = async (req: Request, res: Response) => {
  try {
    const { token, newPassword } = req.body;
    if (!token || !newPassword) return res.status(400).json({ error: 'Token and new password required' });

    const passwordPolicyError = validatePasswordPolicy(newPassword);
    if (passwordPolicyError) {
      return res.status(400).json({ error: passwordPolicyError });
    }

    const resetTokenHash = crypto.createHash('sha256').update(token).digest('hex');

    const user = await prisma.user.findFirst({
      where: {
        resetToken: resetTokenHash,
        resetTokenExpiry: { gt: new Date() }
      }
    });

    if (!user) {
      return res.status(400).json({ error: 'Invalid or expired token' });
    }

    const hashedPassword = await hashPassword(newPassword);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashedPassword,
        resetToken: null,
        resetTokenExpiry: null
      }
    });

    // Audit Log
    await logAction({ ...req, userId: user.id } as any, {
      action: 'RESET_PASSWORD',
      module: 'AUTH',
      entityType: 'User',
      entityId: user.id,
      details: `User reset password using token`
    });

    res.json({ message: 'Password reset successful. You can now login.' });
  } catch (error: any) {
    console.error('Reset password error:', error);
    res.status(500).json({ error: 'Failed to reset password' });
  }
};

/**
 * POST /api/auth/change-password (authenticated staff).
 * Sirf logged-in user apna password badal sakta hai (target hamesha req.userId).
 * Current password verify -> shared policy -> hash -> audit. Purane JWT `pwd`
 * fingerprint mismatch par middleware se automatically revoke ho jate hain.
 */
export const changePassword = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId || req.user?.userId || req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    const { currentPassword, newPassword } = req.body || {};

    if (typeof currentPassword !== 'string' || !currentPassword) {
      return res.status(400).json({ error: 'Current password is required' });
    }

    const passwordPolicyError = validatePasswordPolicy(newPassword);
    if (passwordPolicyError) {
      return res.status(400).json({ error: passwordPolicyError });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return res.status(401).json({ error: 'Unauthorized' });

    const isValid = await comparePassword(currentPassword, user.password);
    if (!isValid) {
      return res.status(400).json({ error: 'Current password is incorrect' });
    }

    const hashedPassword = await hashPassword(newPassword);
    await prisma.user.update({
      where: { id: userId },
      data: { password: hashedPassword },
    });

    await logAction(req, {
      action: 'CHANGE_PASSWORD',
      module: 'AUTH',
      entityType: 'User',
      entityId: userId,
      details: 'User changed own password',
    });

    res.json({ message: 'Password updated successfully' });
  } catch (error: any) {
    console.error('Change password error:', error);
    res.status(500).json({ error: 'Failed to change password' });
  }
};

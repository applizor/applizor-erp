import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { comparePassword, hashPassword } from '../utils/password';
import { generateToken, passwordFingerprint } from '../utils/jwt';
import { validatePasswordPolicy } from '../utils/password-policy';
import { ClientAuthRequest } from '../middleware/client.auth';
import * as emailService from '../services/email.service';
import { sendEmail } from '../services/email.service';
import { subscriptionExpiryMessage } from '../middleware/enforcePlanLimit';
import {
    consumePortalToken,
    issuePortalToken,
    validatePortalToken,
    PortalTokenPurpose,
} from '../services/portal-auth-token.service';

const buildClientUserPayload = (client: any, company: any) => ({
    id: client.id,
    name: client.name,
    email: client.email,
    type: 'client' as const,
    isMainClient: true,
    clientId: client.id,
    companyId: company?.id ?? client.companyId,
    companyName: company?.name ?? '',
    // Main client (client admin) ke paas poore project rights hote hain
    role: 'admin',
    canManageTasks: true,
    canReviewMilestones: true,
    canUploadDocuments: true,
    canComment: true,
    canViewBudget: true,
});

const buildMemberUserPayload = (member: any, company: any, projectRows: any[]) => ({
    id: member.id,
    memberId: member.id,
    name: member.name,
    email: member.email,
    type: 'client_member' as const,
    isMainClient: false,
    clientId: member.clientId,
    companyId: company?.id ?? member.companyId,
    companyName: company?.name ?? '',
    projects: projectRows.map((row) => ({
        projectId: row.projectId,
        role: row.role,
        canManageTasks: row.canManageTasks,
        canReviewMilestones: row.canReviewMilestones,
        canUploadDocuments: row.canUploadDocuments,
        canComment: row.canComment,
        canViewBudget: row.canViewBudget,
    })),
});

/**
 * Portal login (Client Portal Team, P2).
 *
 * Deterministic lookup order (locked decision): pehle main `Client`
 * (status active + portalAccess), phir `ClientTeamMember`. Member email
 * globally unique hai aur kisi Client email se overlap nahi karti, isliye
 * order ambiguity nahi banata.
 */
export const login = async (req: Request, res: Response) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ error: 'Email and password required' });
        }

        // Email canonical form: trim + lowercase
        const loginEmail = String(email).trim().toLowerCase();

        // 1) Main client (client admin)
        const client = await prisma.client.findFirst({
            where: { email: { equals: loginEmail, mode: 'insensitive' }, status: 'active', portalAccess: true },
            include: { company: true }
        });

        if (client) {
            if (!client.password) {
                return res.status(401).json({ error: 'Invalid credentials' });
            }

            if (client.company?.isActive === false) {
                return res.status(403).json({ error: 'Company account has been suspended' });
            }
            const sub = await prisma.tenantSubscription.findUnique({
                where: { companyId: client.companyId },
                select: { status: true, trialEndsAt: true, currentPeriodEnd: true },
            });
            if (sub && (subscriptionExpiryMessage(sub) || !['active', 'trial'].includes(sub.status))) {
                return res.status(403).json({ error: 'Subscription expired' });
            }

            const isValid = await comparePassword(password, client.password);
            if (!isValid) {
                return res.status(401).json({ error: 'Invalid credentials' });
            }

            await prisma.client.update({
                where: { id: client.id },
                data: { lastLogin: new Date() }
            });

            const token = generateToken(client.id, 'client', passwordFingerprint(client.password));

            return res.json({
                message: 'Login successful',
                token,
                user: buildClientUserPayload(client, client.company),
            });
        }

        // 2) Client team member (portal sub-identity)
        // Status filter yahan nahi lagate taaki invited/disabled par clear message de sakein.
        const member = await prisma.clientTeamMember.findFirst({
            where: { email: { equals: loginEmail, mode: 'insensitive' } },
            include: { client: { include: { company: true } } }
        });

        if (!member || member.status !== 'active' || !member.password) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        // Parent Client ka portal access revoke ho to member bhi block ho.
        if (!member.client || member.client.status !== 'active' || !member.client.portalAccess) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        if (member.client.company?.isActive === false) {
            return res.status(403).json({ error: 'Company account has been suspended' });
        }
        const memberSub = await prisma.tenantSubscription.findUnique({
            where: { companyId: member.companyId },
            select: { status: true, trialEndsAt: true, currentPeriodEnd: true },
        });
        if (memberSub && (subscriptionExpiryMessage(memberSub) || !['active', 'trial'].includes(memberSub.status))) {
            return res.status(403).json({ error: 'Subscription expired' });
        }

        const isMemberValid = await comparePassword(password, member.password);
        if (!isMemberValid) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        await prisma.clientTeamMember.update({
            where: { id: member.id },
            data: { lastLogin: new Date() }
        });

        // Project-wise role flags (portal UI gating ke liye)
        const projectRows = await prisma.projectClientMember.findMany({
            where: { clientTeamMemberId: member.id },
            select: {
                projectId: true,
                role: true,
                canManageTasks: true,
                canReviewMilestones: true,
                canUploadDocuments: true,
                canComment: true,
                canViewBudget: true
            }
        });

        const token = generateToken(member.id, 'client_member', passwordFingerprint(member.password));

        return res.json({
            message: 'Login successful',
            token,
            user: buildMemberUserPayload(member, member.client.company, projectRows),
        });

    } catch (error: any) {
        console.error('Client login error:', error);
        res.status(500).json({ error: 'Login failed' });
    }
};

/**
 * GET /api/portal/me (authenticated).
 * Fresh client/member identity + per-project permission flags return karta hai
 * taaki portal layout stale localStorage cache ko har reload par sync kar sake.
 */
export const getMe = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor;
        if (!actor || !req.client) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        if (actor.actorType === 'client') {
            return res.json({
                user: buildClientUserPayload(req.client, req.client.company),
            });
        }

        if (!req.clientTeamMember) {
            return res.status(401).json({ error: 'Client not found or access revoked' });
        }

        const projectRows = await prisma.projectClientMember.findMany({
            where: { clientTeamMemberId: req.clientTeamMember.id },
            select: {
                projectId: true,
                role: true,
                canManageTasks: true,
                canReviewMilestones: true,
                canUploadDocuments: true,
                canComment: true,
                canViewBudget: true,
            },
        });

        return res.json({
            user: buildMemberUserPayload(req.clientTeamMember, req.client.company, projectRows),
        });
    } catch (error: any) {
        console.error('Portal getMe error:', error);
        return res.status(500).json({ error: 'Failed to load portal profile' });
    }
};

// ─── Identity lifecycle (C1): forgot / set / reset / change password ───────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const FORGOT_PASSWORD_MESSAGE = 'If the email exists, a reset link has been sent.';
const INVALID_TOKEN_MESSAGE = 'Invalid or expired link. Please request a new one.';

const normalizeEmail = (value: unknown): string => String(value ?? '').trim().toLowerCase();

const frontendUrl = (): string => (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');

/** `a****n@example.com` style mask (email enumeration se bachne ke liye). */
const maskEmail = (email: string | null): string | undefined => {
    if (!email || !email.includes('@')) return undefined;
    const [local, domain] = email.split('@');
    if (!local || !domain) return undefined;
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}${'*'.repeat(Math.max(1, local.length - visible.length))}@${domain}`;
};

/**
 * POST /api/portal/forgot-password (public).
 * Hamesha same 200 response - email exist karta hai ya nahi, pata nahi chalta.
 * Reset token sirf tab banta hai jab Client ya ClientTeamMember mile.
 */
export const forgotPassword = async (req: Request, res: Response) => {
    const generic = { message: FORGOT_PASSWORD_MESSAGE };
    try {
        const email = normalizeEmail(req.body?.email);
        if (!email || !EMAIL_RE.test(email) || email.length > 254) {
            return res.json(generic);
        }

        const [client, member] = await Promise.all([
            prisma.client.findFirst({
                where: { email: { equals: email, mode: 'insensitive' }, status: 'active', portalAccess: true },
            }),
            prisma.clientTeamMember.findFirst({
                where: {
                    email: { equals: email, mode: 'insensitive' },
                    status: { in: ['active', 'invited'] },
                    client: { status: 'active', portalAccess: true },
                },
            }),
        ]);

        const actor = client
            ? { clientId: client.id, clientTeamMemberId: undefined, companyId: client.companyId, email: client.email }
            : member
                ? { clientId: undefined, clientTeamMemberId: member.id, companyId: member.companyId, email: member.email }
                : null;

        if (actor && actor.email) {
            const issued = await issuePortalToken({
                clientId: actor.clientId,
                clientTeamMemberId: actor.clientTeamMemberId,
                purpose: 'reset',
            });
            const resetUrl = `${frontendUrl()}/portal/reset-password?token=${encodeURIComponent(issued.token)}`;
            const esc = (emailService as any).escapeHtml || ((v: unknown) => String(v ?? ''));
            const getCompanyFn = (emailService as any).getCompanyName;
            const companyDisplayName = typeof getCompanyFn === 'function' ? await getCompanyFn(actor.companyId) : 'Workspace';
            const baseFn = (emailService as any).getBaseTemplate;

            const body = `
                <p style="margin:0 0 14px 0;">Hello,</p>
                <p style="margin:0 0 16px 0;">We received a request to reset your <strong>${esc(companyDisplayName)}</strong> Project Portal password. Click the button below to choose a new password.</p>
                <div style="background-color:#FFF7ED;border:1px solid #FED7AA;border-radius:8px;padding:14px 16px;margin:0 0 16px 0;font-size:13px;color:#9A3412;">
                  This reset link expires in <strong>1 hour</strong>. If you did not request a password reset, you can safely ignore this email.
                </div>
                <p style="font-size:12px;color:#64748B;margin:0;word-break:break-all;">Or copy this link: <a href="${esc(resetUrl)}" style="color:#0284C7;">${esc(resetUrl)}</a></p>
            `;
            const html = typeof baseFn === 'function'
                ? baseFn('Reset Portal Password', body, companyDisplayName, 'Reset Password', resetUrl, {
                      themeKey: 'reminder',
                      heroLabel: 'Project Portal',
                      heroSub: 'Password recovery',
                  })
                : body;

            await sendEmail(
                actor.email,
                `Reset your Project Portal password — ${companyDisplayName}`,
                html,
                [],
                undefined,
                undefined,
                undefined,
                true,
                actor.companyId
            );
        }

        return res.json(generic);
    } catch (error) {
        // Enumeration/timing leak na ho: error sirf log hota hai, response same rehta hai.
        console.error('Portal forgot password error:', error);
        return res.json(generic);
    }
};

/** GET /api/portal/set-password?token= (public) - read-only validation. */
export const validateSetPasswordToken = async (req: Request, res: Response) => {
    try {
        const token = typeof req.query.token === 'string' ? req.query.token : '';
        const row = await validatePortalToken(token, 'invite');
        if (!row) return res.json({ valid: false });

        const email = maskEmail(row.email);
        return res.json(email ? { valid: true, email } : { valid: true });
    } catch (error) {
        console.error('Portal set-password validation error:', error);
        return res.json({ valid: false });
    }
};

/** Set (invite) aur reset (forgot) ka shared flow. */
const applyPasswordFromToken = async (
    req: Request,
    res: Response,
    purpose: PortalTokenPurpose
) => {
    try {
        const { token, password } = req.body || {};

        const policyError = validatePasswordPolicy(password);
        if (policyError) return res.status(400).json({ error: policyError });

        // Pehle read-only validate taaki weak-password par token burn na ho.
        const row = await validatePortalToken(token, purpose);
        if (!row) return res.status(400).json({ error: INVALID_TOKEN_MESSAGE });
        if (row.clientId) {
            const clientRow = await prisma.client.findUnique({
                where: { id: row.clientId },
                select: { status: true, portalAccess: true },
            });
            if (!clientRow || clientRow.status !== 'active' || !clientRow.portalAccess) {
                return res.status(400).json({ error: INVALID_TOKEN_MESSAGE });
            }
        }
        if (row.clientTeamMemberId) {
            if (row.memberStatus === 'disabled') {
                return res.status(400).json({ error: INVALID_TOKEN_MESSAGE });
            }
            const memberRow = await prisma.clientTeamMember.findUnique({
                where: { id: row.clientTeamMemberId },
                select: { client: { select: { status: true, portalAccess: true } } },
            });
            if (!memberRow || !memberRow.client || memberRow.client.status !== 'active' || !memberRow.client.portalAccess) {
                return res.status(400).json({ error: INVALID_TOKEN_MESSAGE });
            }
        }

        const actor = await consumePortalToken(token, purpose);
        if (!actor) return res.status(400).json({ error: INVALID_TOKEN_MESSAGE });

        const hashedPassword = await hashPassword(password);

        if (actor.clientId) {
            await prisma.client.update({ where: { id: actor.clientId }, data: { password: hashedPassword } });
        } else if (actor.clientTeamMemberId) {
            await prisma.clientTeamMember.update({
                where: { id: actor.clientTeamMemberId },
                data: {
                    password: hashedPassword,
                    // Invite accept karte hi member login-eligible (active) ho jata hai.
                    ...(row.memberStatus === 'invited' ? { status: 'active' } : {}),
                },
            });
        } else {
            return res.status(400).json({ error: INVALID_TOKEN_MESSAGE });
        }

        return res.json({
            message: purpose === 'invite' ? 'Password set successfully' : 'Password reset successfully',
        });
    } catch (error) {
        console.error('Portal password token flow error:', error);
        return res.status(500).json({ error: 'Password update failed' });
    }
};

/** POST /api/portal/set-password (public, invite token). */
export const setPassword = (req: Request, res: Response) => applyPasswordFromToken(req, res, 'invite');

/** POST /api/portal/reset-password (public, reset token). */
export const resetPassword = (req: Request, res: Response) => applyPasswordFromToken(req, res, 'reset');

/**
 * PUT /api/portal/change-password (authenticated).
 * Current password compare -> policy -> update. Wrong current = 400.
 */
export const changePassword = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor;
        if (!actor) return res.status(401).json({ error: 'Authentication required' });

        const { currentPassword, newPassword } = req.body || {};

        if (typeof currentPassword !== 'string' || !currentPassword) {
            return res.status(400).json({ error: 'Current password is required' });
        }

        const policyError = validatePasswordPolicy(newPassword);
        if (policyError) return res.status(400).json({ error: policyError });

        // Actor row dobara load: request par password hash nahi hota.
        const identity = actor.actorType === 'client'
            ? await prisma.client.findUnique({ where: { id: actor.clientId } })
            : actor.memberId
                ? await prisma.clientTeamMember.findUnique({ where: { id: actor.memberId } })
                : null;

        if (!identity?.password) {
            return res.status(400).json({ error: 'Current password is incorrect' });
        }

        const isValid = await comparePassword(currentPassword, identity.password);
        if (!isValid) return res.status(400).json({ error: 'Current password is incorrect' });

        const hashedPassword = await hashPassword(newPassword);

        if (actor.actorType === 'client') {
            await prisma.client.update({ where: { id: actor.clientId }, data: { password: hashedPassword } });
        } else {
            await prisma.clientTeamMember.update({ where: { id: actor.memberId }, data: { password: hashedPassword } });
        }

        return res.json({ message: 'Password updated successfully' });
    } catch (error) {
        console.error('Portal change password error:', error);
        return res.status(500).json({ error: 'Password update failed' });
    }
};

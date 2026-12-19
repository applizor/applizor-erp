import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { comparePassword, hashPassword } from '../utils/password';
import { generateToken, passwordFingerprint } from '../utils/jwt';
import { validatePasswordPolicy } from '../utils/password-policy';
import { ClientAuthRequest } from '../middleware/client.auth';
import { sendEmail } from '../services/email.service';
import {
    consumePortalToken,
    issuePortalToken,
    validatePortalToken,
    PortalTokenPurpose,
} from '../services/portal-auth-token.service';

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
            where: { email: loginEmail, status: 'active', portalAccess: true },
            include: { company: true }
        });

        if (client) {
            if (!client.password) {
                return res.status(401).json({ error: 'Invalid credentials or portal access not enabled' });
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
                user: {
                    id: client.id,
                    name: client.name,
                    email: client.email,
                    type: 'client',
                    isMainClient: true,
                    clientId: client.id,
                    companyId: client.company.id,
                    companyName: client.company.name,
                    // Main client (client admin) ke paas poore project rights hote hain
                    role: 'admin',
                    canManageTasks: true,
                    canReviewMilestones: true,
                    canUploadDocuments: true,
                    canComment: true,
                    canViewBudget: true
                }
            });
        }

        // 2) Client team member (portal sub-identity)
        // Status filter yahan nahi lagate taaki invited/disabled par clear message de sakein.
        const member = await prisma.clientTeamMember.findFirst({
            where: { email: loginEmail },
            include: { client: { include: { company: true } } }
        });

        if (!member) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        if (member.status === 'disabled') {
            return res.status(401).json({ error: 'Member account is disabled. Contact your client administrator.' });
        }

        if (member.status !== 'active') {
            return res.status(401).json({ error: 'Invitation not accepted yet. Use the invite email to set your password.' });
        }

        if (!member.password) {
            return res.status(401).json({ error: 'Password not set. Contact your client administrator.' });
        }

        // Parent Client ka portal access revoke ho to member bhi block ho.
        if (member.client.status !== 'active' || !member.client.portalAccess) {
            return res.status(401).json({ error: 'Portal access for your client account is disabled. Contact your client administrator.' });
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
            user: {
                id: member.id,
                memberId: member.id,
                name: member.name,
                email: member.email,
                type: 'client_member',
                isMainClient: false,
                clientId: member.clientId,
                companyId: member.client.company.id,
                companyName: member.client.company.name,
                projects: projectRows.map((row) => ({
                    projectId: row.projectId,
                    role: row.role,
                    canManageTasks: row.canManageTasks,
                    canReviewMilestones: row.canReviewMilestones,
                    canUploadDocuments: row.canUploadDocuments,
                    canComment: row.canComment,
                    canViewBudget: row.canViewBudget
                }))
            }
        });

    } catch (error: any) {
        console.error('Client login error:', error);
        res.status(500).json({ error: 'Login failed' });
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
                where: { email: { equals: email, mode: 'insensitive' }, status: 'active' },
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

            await sendEmail(
                actor.email,
                'Reset your Client Portal password',
                `
                    <h2>Password reset</h2>
                    <p>We received a request to reset your Client Portal password.</p>
                    <p><a href="${resetUrl}">Reset your password</a></p>
                    <p>This link expires in 1 hour. If you did not request it, you can ignore this email.</p>
                `,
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
        if (row.clientTeamMemberId && row.memberStatus === 'disabled') {
            return res.status(400).json({ error: INVALID_TOKEN_MESSAGE });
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

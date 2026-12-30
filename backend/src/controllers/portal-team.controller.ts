import { Response } from 'express';
import prisma from '../prisma/client';
import { ClientAuthRequest } from '../middleware/client.auth';
import { getProjectAccess, isMainClient } from '../utils/portal-access';
import { sendPortalTeamInvite } from '../services/email.service';
import { issuePortalToken } from '../services/portal-auth-token.service';
import { hashPassword } from '../utils/password';
import { validatePasswordPolicy } from '../utils/password-policy';
import { NotificationService } from '../services/notification.service';
import { getIO } from '../socket';

/**
 * Client Portal Team (P5b): main client apni portal team manage karta hai.
 *
 * Sirf main client (`actorType === 'client'`) allowed hai. Har query parent
 * client + company scoped hoti hai. Password kabhi response me nahi jata -
 * invite email me sirf one-time set-password link jata hai (C1).
 */

const MEMBER_STATUSES = ['active', 'disabled'] as const;
const PROJECT_ROLES = ['manager', 'member', 'viewer'] as const;
const CLIENT_MEMBER_FLAGS = [
    'canManageTasks',
    'canReviewMilestones',
    'canUploadDocuments',
    'canComment',
    'canViewBudget',
] as const;

const MEMBER_PUBLIC_SELECT = {
    id: true,
    companyId: true,
    clientId: true,
    name: true,
    email: true,
    status: true,
    invitedBy: true,
    lastLogin: true,
    createdAt: true,
    updatedAt: true,
} as const;

const MEMBER_IDENTITY_SELECT = { id: true, name: true, email: true, status: true } as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const normalizeEmail = (value: unknown): string => String(value ?? '').trim().toLowerCase();

const emitPortalMemberSocket = (memberId: string, event: string, payload: Record<string, unknown>) => {
    try {
        getIO().to(`client_member:${memberId}`).emit(event, payload);
    } catch {
        // Socket server not initialized in unit tests
    }
};

const notifyPortalMember = async (params: {
    companyId: string;
    memberId: string;
    title: string;
    message: string;
    type?: 'info' | 'success' | 'warning' | 'task_update';
    link?: string;
}) => {
    try {
        await NotificationService.createNotification({
            companyId: params.companyId,
            clientTeamMemberId: params.memberId,
            title: params.title,
            message: params.message,
            type: params.type || 'info',
            link: params.link,
        });
    } catch {
        // Notification failure must not block team mutation
    }
};

const parseName = (value: unknown): string | null => {
    const name = String(value ?? '').trim();
    if (!name || name.length > 200) return null;
    return name;
};

/** Sirf main client; member ko 403. */
const requireMainClient = (req: ClientAuthRequest, res: Response): boolean => {
    if (!req.portalActor || !isMainClient(req.portalActor)) {
        res.status(403).json({ error: 'Only the client admin can manage the team' });
        return false;
    }
    return true;
};

/** Role/flags body se whitelist karke nikalta hai. */
const parseRolePayload = (
    body: any,
    { requireMember }: { requireMember: boolean },
): { data: any; error?: string } => {
    const data: any = {};

    if (requireMember) {
        if (!body?.clientTeamMemberId || typeof body.clientTeamMemberId !== 'string') {
            return { data, error: 'clientTeamMemberId is required' };
        }
        data.clientTeamMemberId = body.clientTeamMemberId;
    }

    if (body?.role !== undefined) {
        if (!PROJECT_ROLES.includes(body.role)) {
            return { data, error: 'Role must be manager, member or viewer' };
        }
        data.role = body.role;
    }

    for (const flag of CLIENT_MEMBER_FLAGS) {
        const value = body?.[flag];
        if (value === undefined) continue;
        if (typeof value !== 'boolean') return { data, error: `${flag} must be a boolean` };
        data[flag] = value;
    }

    return { data };
};

// ─── Team members ───────────────────────────────────────────────────────────

export const getMyTeam = async (req: ClientAuthRequest, res: Response) => {
    try {
        if (!requireMainClient(req, res)) return;
        const actor = req.portalActor!;

        const members = await prisma.clientTeamMember.findMany({
            where: { clientId: actor.clientId, companyId: actor.companyId },
            select: MEMBER_PUBLIC_SELECT,
            orderBy: { createdAt: 'desc' },
        });

        res.json(members);
    } catch (error) {
        console.error('Get portal team error:', error);
        res.status(500).json({ error: 'Failed to get team' });
    }
};

export const inviteTeamMember = async (req: ClientAuthRequest, res: Response) => {
    try {
        if (!requireMainClient(req, res)) return;
        const actor = req.portalActor!;
        const { name: rawName, email: rawEmail, mode: rawMode, password: rawPassword } = req.body || {};

        const name = parseName(rawName);
        if (!name) return res.status(400).json({ error: 'Name is required (max 200 characters)' });

        const email = normalizeEmail(rawEmail);
        if (!EMAIL_RE.test(email) || email.length > 254) {
            return res.status(400).json({ error: 'A valid email is required' });
        }

        const isDirectCreate = rawMode === 'direct' || (typeof rawPassword === 'string' && rawPassword.length > 0);
        let passwordHash: string | null = null;
        if (isDirectCreate) {
            const policyErr = validatePasswordPolicy(rawPassword);
            if (policyErr) return res.status(400).json({ error: policyErr });
            passwordHash = await hashPassword(rawPassword);
            if (!passwordHash) return res.status(500).json({ error: 'Failed to hash password' });
        }

        // Global uniqueness (locked decision): wahi email kisi bhi company ke main
        // Client ya kisi ClientTeamMember me pehle se ho to invite reject.
        const [existingClient, existingMember] = await Promise.all([
            prisma.client.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } }),
            prisma.clientTeamMember.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } }),
        ]);
        if (existingClient || existingMember) {
            return res.status(409).json({ error: 'A portal user with this email already exists' });
        }

        const member = await prisma.clientTeamMember.create({
            data: {
                companyId: actor.companyId,
                clientId: actor.clientId,
                name,
                email,
                ...(isDirectCreate && passwordHash ? { password: passwordHash, status: 'active' } : { status: 'invited' }),
                invitedBy: req.client?.id || actor.clientId,
            },
            select: MEMBER_PUBLIC_SELECT,
        });

        if (!isDirectCreate) {
            // C1: koi plaintext/temp password nahi - one-time set-password link.
            try {
                const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
                const issued = await issuePortalToken({
                    clientTeamMemberId: member.id,
                    purpose: 'invite',
                    createdById: req.client?.id,
                });
                await sendPortalTeamInvite({
                    to: email,
                    name,
                    clientName: req.client?.name || 'Project Portal',
                    setPasswordUrl: `${frontendUrl}/portal/set-password?token=${encodeURIComponent(issued.token)}`,
                    companyId: actor.companyId,
                    portalUrl: `${frontendUrl}/portal/login`,
                });
            } catch (emailErr) {
                console.error('Portal team invite email failed:', emailErr);
            }
        }

        res.status(201).json({
            message: isDirectCreate ? 'Team member profile created' : 'Team member invited',
            member,
        });
    } catch (error: any) {
        if (error?.code === 'P2002') {
            return res.status(409).json({ error: 'A portal user with this email already exists' });
        }
        console.error('Invite portal team member error:', error);
        res.status(500).json({ error: 'Failed to invite team member' });
    }
};

export const updateTeamMember = async (req: ClientAuthRequest, res: Response) => {
    try {
        if (!requireMainClient(req, res)) return;
        const actor = req.portalActor!;
        const { memberId } = req.params;
        const { status, name: rawName } = req.body || {};

        const data: any = {};
        if (rawName !== undefined) {
            const parsed = parseName(rawName);
            if (!parsed) return res.status(400).json({ error: 'Name is required (max 200 characters)' });
            data.name = parsed;
        }
        if (status !== undefined) {
            if (!MEMBER_STATUSES.includes(status)) {
                return res.status(400).json({ error: "Status must be 'active' or 'disabled'" });
            }
            data.status = status;
        }
        if (Object.keys(data).length === 0) {
            return res.status(400).json({ error: 'No fields to update' });
        }

        const member = await prisma.clientTeamMember.findFirst({
            where: { id: memberId, clientId: actor.clientId, companyId: actor.companyId },
        });
        if (!member) return res.status(404).json({ error: 'Team member not found' });

        if (data.status === 'active' && (member.status === 'invited' || !member.password)) {
            return res.status(400).json({
                error: 'Invited members must accept their invite link and set a password before becoming active.',
            });
        }

        const updated = await prisma.clientTeamMember.update({
            where: { id: memberId },
            data,
            select: MEMBER_PUBLIC_SELECT,
        });

        if (data.status === 'disabled') {
            emitPortalMemberSocket(memberId, 'PORTAL_ACCESS_REVOKED', { reason: 'disabled' });
        } else if (data.status || data.name) {
            emitPortalMemberSocket(memberId, 'PORTAL_PERMISSIONS_UPDATED', { memberId });
        }

        res.json(updated);
    } catch (error) {
        console.error('Update portal team member error:', error);
        res.status(500).json({ error: 'Failed to update team member' });
    }
};

export const removeTeamMember = async (req: ClientAuthRequest, res: Response) => {
    try {
        if (!requireMainClient(req, res)) return;
        const actor = req.portalActor!;
        const { memberId } = req.params;

        const member = await prisma.clientTeamMember.findFirst({
            where: { id: memberId, clientId: actor.clientId, companyId: actor.companyId },
        });
        if (!member) return res.status(404).json({ error: 'Team member not found' });

        await prisma.$transaction([
            prisma.apiCollectionAccess.deleteMany({ where: { clientTeamMemberId: memberId } }),
            prisma.apiFolderAccess.deleteMany({ where: { clientTeamMemberId: memberId } }),
            prisma.apiDocAccess.deleteMany({ where: { clientTeamMemberId: memberId } }),
            prisma.apiWorkspacePermission.deleteMany({ where: { clientTeamMemberId: memberId } }),
            prisma.clientTeamMember.delete({ where: { id: memberId } }),
        ]);

        emitPortalMemberSocket(memberId, 'PORTAL_ACCESS_REVOKED', { reason: 'removed' });

        res.json({ message: 'Team member removed' });
    } catch (error) {
        console.error('Remove portal team member error:', error);
        res.status(500).json({ error: 'Failed to remove team member' });
    }
};

export const resendTeamInvite = async (req: ClientAuthRequest, res: Response) => {
    try {
        if (!requireMainClient(req, res)) return;
        const actor = req.portalActor!;
        const { memberId } = req.params;

        // `id: undefined` Prisma me filter drop kar deta hai, isliye pehle validate.
        if (!memberId || typeof memberId !== 'string') {
            return res.status(400).json({ error: 'Member id is required' });
        }

        const member = await prisma.clientTeamMember.findFirst({
            where: { id: memberId, clientId: actor.clientId, companyId: actor.companyId },
        });
        if (!member) return res.status(404).json({ error: 'Team member not found' });
        if (member.status === 'active') {
            return res.status(400).json({ error: 'Member already active' });
        }

        // C1: password rotate nahi hota - naya one-time set-password link (purane
        // unused invite tokens issue ke waqt invalidate ho jate hain).
        try {
            const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
            const issued = await issuePortalToken({
                clientTeamMemberId: member.id,
                purpose: 'invite',
                createdById: req.client?.id,
            });
            await sendPortalTeamInvite({
                to: member.email,
                name: member.name,
                clientName: req.client?.name || 'Client Portal',
                setPasswordUrl: `${frontendUrl}/portal/set-password?token=${encodeURIComponent(issued.token)}`,
                companyId: actor.companyId,
                portalUrl: `${frontendUrl}/portal/login`,
            });
        } catch (emailErr) {
            console.error('Portal team invite email failed:', emailErr);
        }

        res.json({ message: 'Invitation resent' });
    } catch (error) {
        console.error('Resend portal team invite error:', error);
        res.status(500).json({ error: 'Failed to resend invitation' });
    }
};

// ─── Project roles ─────────────────────────────────────────────────────────

export const getMyProjectsWithTeam = async (req: ClientAuthRequest, res: Response) => {
    try {
        if (!requireMainClient(req, res)) return;
        const actor = req.portalActor!;

        const projects = await prisma.project.findMany({
            where: { companyId: actor.companyId, clientId: actor.clientId },
            select: {
                id: true,
                name: true,
                status: true,
                clientMembers: {
                    include: { clientTeamMember: { select: MEMBER_IDENTITY_SELECT } },
                    orderBy: { joinedAt: 'desc' },
                },
            },
            orderBy: { name: 'asc' },
        });

        // Main client ke paas har project par full access hota hai; UI ke liye
        // role flags bhi bhejte hain taaki member rows ke saath render ho sake.
        res.json(
            projects.map((project) => ({
                projectId: project.id,
                name: project.name,
                status: project.status,
                role: 'manager',
                canManageTasks: true,
                canReviewMilestones: true,
                canUploadDocuments: true,
                canComment: true,
                canViewBudget: true,
                clientMembers: project.clientMembers,
            })),
        );
    } catch (error) {
        console.error('Get portal team projects error:', error);
        res.status(500).json({ error: 'Failed to get projects' });
    }
};

export const getProjectTeamMembers = async (req: ClientAuthRequest, res: Response) => {
    try {
        if (!requireMainClient(req, res)) return;
        const { projectId } = req.params;

        const access = await getProjectAccess(req.portalActor!, projectId);
        if (!access) return res.status(404).json({ error: 'Project not found' });

        const members = await prisma.projectClientMember.findMany({
            where: { projectId },
            include: { clientTeamMember: { select: MEMBER_IDENTITY_SELECT } },
            orderBy: { joinedAt: 'desc' },
        });

        res.json(members);
    } catch (error) {
        console.error('Get portal project team error:', error);
        res.status(500).json({ error: 'Failed to get project team' });
    }
};

export const addProjectTeamMember = async (req: ClientAuthRequest, res: Response) => {
    try {
        if (!requireMainClient(req, res)) return;
        const actor = req.portalActor!;
        const { projectId } = req.params;

        const access = await getProjectAccess(actor, projectId);
        if (!access) return res.status(404).json({ error: 'Project not found' });

        const { data, error } = parseRolePayload(req.body, { requireMember: true });
        if (error) return res.status(400).json({ error });

        // Member usi client (parent) ka hona chahiye jiska ye project hai.
        const member = await prisma.clientTeamMember.findFirst({
            where: { id: data.clientTeamMemberId, companyId: actor.companyId, clientId: actor.clientId },
        });
        if (!member) {
            return res.status(400).json({ error: 'Client team member does not belong to your team' });
        }
        if (member.status === 'disabled') {
            return res.status(400).json({ error: 'Disabled members cannot be added to a project. Re-enable them first.' });
        }

        const existing = await prisma.projectClientMember.findFirst({
            where: { projectId, clientTeamMemberId: data.clientTeamMemberId },
        });
        if (existing) {
            return res.status(409).json({ error: 'Member already exists in this project' });
        }

        const created = await prisma.projectClientMember.create({
            data: {
                projectId,
                ...data,
                role: data.role || 'member',
            },
            include: { clientTeamMember: { select: MEMBER_IDENTITY_SELECT } },
        });

        emitPortalMemberSocket(data.clientTeamMemberId, 'PORTAL_PERMISSIONS_UPDATED', { projectId });
        if (member.status === 'active') {
            await notifyPortalMember({
                companyId: actor.companyId,
                memberId: data.clientTeamMemberId,
                title: 'Project access granted',
                message: `You were added to "${access.project.name}" as ${created.role}.`,
                type: 'info',
                link: `/portal/projects/${projectId}`,
            });
        }

        res.status(201).json(created);
    } catch (error: any) {
        if (error?.code === 'P2002') {
            return res.status(409).json({ error: 'Member already exists in this project' });
        }
        console.error('Add portal project team member error:', error);
        res.status(500).json({ error: 'Failed to add team member to project' });
    }
};

export const updateProjectTeamMember = async (req: ClientAuthRequest, res: Response) => {
    try {
        if (!requireMainClient(req, res)) return;
        const { projectId, memberId } = req.params;

        const access = await getProjectAccess(req.portalActor!, projectId);
        if (!access) return res.status(404).json({ error: 'Project not found' });

        const existing = await prisma.projectClientMember.findFirst({
            where: { id: memberId, projectId },
        });
        if (!existing) return res.status(404).json({ error: 'Client team member not found' });

        const { data, error } = parseRolePayload(req.body, { requireMember: false });
        if (error) return res.status(400).json({ error });
        if (Object.keys(data).length === 0) {
            return res.status(400).json({ error: 'No fields to update' });
        }

        const updated = await prisma.projectClientMember.update({
            where: { id: memberId },
            data,
            include: { clientTeamMember: { select: MEMBER_IDENTITY_SELECT } },
        });

        emitPortalMemberSocket(existing.clientTeamMemberId, 'PORTAL_PERMISSIONS_UPDATED', { projectId });
        await notifyPortalMember({
            companyId: req.portalActor!.companyId,
            memberId: existing.clientTeamMemberId,
            title: 'Project permissions updated',
            message: `Your access in "${access.project.name}" was updated (${updated.role}).`,
            type: 'info',
            link: `/portal/projects/${projectId}`,
        });

        res.json(updated);
    } catch (error) {
        console.error('Update portal project team member error:', error);
        res.status(500).json({ error: 'Failed to update team member' });
    }
};

export const removeProjectTeamMember = async (req: ClientAuthRequest, res: Response) => {
    try {
        if (!requireMainClient(req, res)) return;
        const { projectId, memberId } = req.params;

        const access = await getProjectAccess(req.portalActor!, projectId);
        if (!access) return res.status(404).json({ error: 'Project not found' });

        const existing = await prisma.projectClientMember.findFirst({
            where: { id: memberId, projectId },
        });
        if (!existing) return res.status(404).json({ error: 'Client team member not found' });

        await prisma.$transaction([
            prisma.apiCollectionAccess.deleteMany({
                where: { clientTeamMemberId: existing.clientTeamMemberId, collection: { projectId } },
            }),
            prisma.apiFolderAccess.deleteMany({
                where: { clientTeamMemberId: existing.clientTeamMemberId, folder: { collection: { projectId } } },
            }),
            prisma.apiDocAccess.deleteMany({
                where: { clientTeamMemberId: existing.clientTeamMemberId, doc: { projectId } },
            }),
            prisma.apiWorkspacePermission.deleteMany({
                where: { projectId, clientTeamMemberId: existing.clientTeamMemberId },
            }),
            prisma.projectClientMember.delete({ where: { id: memberId } }),
        ]);

        emitPortalMemberSocket(existing.clientTeamMemberId, 'PORTAL_PERMISSIONS_UPDATED', { projectId, removed: true });

        res.json({ message: 'Client team member removed' });
    } catch (error) {
        console.error('Remove portal project team member error:', error);
        res.status(500).json({ error: 'Failed to remove team member' });
    }
};

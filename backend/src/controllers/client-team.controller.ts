import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';
import { sendPortalTeamInvite } from '../services/email.service';
import { issuePortalToken } from '../services/portal-auth-token.service';
import { hashPassword } from '../utils/password';
import { validatePasswordPolicy } from '../utils/password-policy';
import { getIO } from '../socket';

/**
 * Client Portal Team (P5): staff-side management of a client's portal team.
 *
 * Every query company + client scoped hoti hai ({ id, companyId } / { clientId, companyId })
 * taaki cross-tenant member kabhi na mile. Password kabhi response me nahi jata -
 * invite email me sirf one-time set-password link jata hai (C1).
 */

const MEMBER_STATUSES = ['active', 'disabled'] as const;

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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const normalizeEmail = (value: unknown): string => String(value ?? '').trim().toLowerCase();

const parseName = (value: unknown): string | null => {
    const name = String(value ?? '').trim();
    if (!name || name.length > 200) return null;
    return name;
};

const getClientInCompany = async (clientId: string, companyId?: string | null) => {
    if (!clientId || !companyId) return null;
    return prisma.client.findFirst({ where: { id: clientId, companyId } });
};

export const getClientTeam = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Client', 'read')) {
            return res.status(403).json({ error: 'Access denied: No read rights for Client' });
        }

        const { id } = req.params;
        const client = await getClientInCompany(id, req.user!.companyId);
        if (!client) return res.status(404).json({ error: 'Client not found' });

        const members = await prisma.clientTeamMember.findMany({
            where: { clientId: id, companyId: req.user!.companyId },
            select: MEMBER_PUBLIC_SELECT,
            orderBy: { createdAt: 'desc' },
        });

        res.json(members);
    } catch (error: any) {
        console.error('Get client team error:', error);
        res.status(500).json({ error: 'Failed to get client team' });
    }
};

export const inviteClientTeamMember = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Client', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Client' });
        }

        const { id } = req.params;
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

        const companyId = req.user!.companyId;
        const client = await getClientInCompany(id, companyId);
        if (!client) return res.status(404).json({ error: 'Client not found' });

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
                companyId: companyId!,
                clientId: id,
                name,
                email,
                ...(isDirectCreate && passwordHash ? { password: passwordHash, status: 'active' } : { status: 'invited' }),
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
                    createdById: req.userId,
                });
                await sendPortalTeamInvite({
                    to: email,
                    name,
                    clientName: client.name,
                    setPasswordUrl: `${frontendUrl}/portal/set-password?token=${encodeURIComponent(issued.token)}`,
                    companyId: companyId!,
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
        console.error('Invite client team member error:', error);
        res.status(500).json({ error: 'Failed to invite team member' });
    }
};

export const updateClientTeamMember = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Client', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Client' });
        }

        const { id, memberId } = req.params;
        const { status } = req.body || {};

        if (!MEMBER_STATUSES.includes(status)) {
            return res.status(400).json({ error: "Status must be 'active' or 'disabled'" });
        }

        const client = await getClientInCompany(id, req.user!.companyId);
        if (!client) return res.status(404).json({ error: 'Client not found' });

        const member = await prisma.clientTeamMember.findFirst({
            where: { id: memberId, clientId: id, companyId: req.user!.companyId },
        });
        if (!member) return res.status(404).json({ error: 'Team member not found' });

        const updated = await prisma.clientTeamMember.update({
            where: { id: memberId },
            data: { status },
            select: MEMBER_PUBLIC_SELECT,
        });

        try {
            const io = getIO();
            if (status === 'disabled') io.to(`client_member:${memberId}`).emit('PORTAL_ACCESS_REVOKED', { reason: 'disabled' });
            else io.to(`client_member:${memberId}`).emit('PORTAL_PERMISSIONS_UPDATED', { memberId });
        } catch {
            // ignore in unit tests
        }

        res.json(updated);
    } catch (error: any) {
        console.error('Update client team member error:', error);
        res.status(500).json({ error: 'Failed to update team member' });
    }
};

export const removeClientTeamMember = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Client', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Client' });
        }

        const { id, memberId } = req.params;

        const client = await getClientInCompany(id, req.user!.companyId);
        if (!client) return res.status(404).json({ error: 'Client not found' });

        const member = await prisma.clientTeamMember.findFirst({
            where: { id: memberId, clientId: id, companyId: req.user!.companyId },
        });
        if (!member) return res.status(404).json({ error: 'Team member not found' });

        await prisma.clientTeamMember.delete({ where: { id: memberId } });

        try {
            getIO().to(`client_member:${memberId}`).emit('PORTAL_ACCESS_REVOKED', { reason: 'removed' });
        } catch {
            // ignore in unit tests
        }

        res.json({ message: 'Team member removed' });
    } catch (error: any) {
        console.error('Remove client team member error:', error);
        res.status(500).json({ error: 'Failed to remove team member' });
    }
};

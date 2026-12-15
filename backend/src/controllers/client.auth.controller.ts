import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { comparePassword } from '../utils/password';
import { generateToken, passwordFingerprint } from '../utils/jwt';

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

import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { JWT_SECRET, passwordFingerprint, TokenPayload } from '../utils/jwt';
import prisma from '../prisma/client';
import { PortalActor } from '../utils/portal-access';
import { companyContextStore } from '../utils/context';
import { subscriptionExpiryMessage } from './enforcePlanLimit';

export interface ClientAuthRequest extends Request {
    clientId?: string;
    client?: any;
    clientTeamMember?: any;
    portalActor?: PortalActor;
    files?: any; // Add files for multer compatibility in controllers
}

// Member ke liye parent client + company ek saath load hote hain taaki legacy
// `req.client` contract bhi bhara ja sake.
const MEMBER_INCLUDE = {
    client: { include: { company: true } },
    company: true,
} as const;

/** Sensitive hash rows ko request se hatao (controllers ko kabhi password nahi chahiye). */
const withoutPassword = <T extends { password?: string | null }>(row: T): T => {
    const copy: any = { ...row };
    delete copy.password;
    return copy;
};

/**
 * Active member + active parent client resolve karta hai.
 * Parent Client ka portalAccess revoke ho to member bhi block (null).
 */
const resolveActiveMember = async (userId: string) => {
    const member = await prisma.clientTeamMember.findFirst({
        where: { id: userId, status: 'active' },
        include: MEMBER_INCLUDE
    });

    if (!member) return null;
    if (member.client.status !== 'active' || !member.client.portalAccess) return null;

    return member;
};

export const authenticateClient = async (
    req: ClientAuthRequest,
    res: Response,
    next: NextFunction
) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const token = authHeader.startsWith('Bearer ')
            ? authHeader.replace('Bearer ', '')
            : authHeader;

        if (!token) {
            return res.status(401).json({ error: 'Token not provided' });
        }

        const decoded = jwt.verify(token, JWT_SECRET) as TokenPayload;

        if (!decoded || !decoded.userId) {
            return res.status(401).json({ error: 'Invalid token payload' });
        }

        if (decoded.type && decoded.type !== 'client' && decoded.type !== 'client_member') {
            return res.status(401).json({ error: 'Invalid portal token' });
        }

        let portalActor: PortalActor;

        if (decoded.type === 'client_member') {
            // Naya member token: seedha member id se resolve.
            const member = await resolveActiveMember(decoded.userId);

            if (!member) {
                return res.status(401).json({ error: 'Client not found or access revoked' });
            }

            // Password badalne par purane member JWT revoke (pwd claim fingerprint).
            if (decoded.pwd && member.password && decoded.pwd !== passwordFingerprint(member.password)) {
                return res.status(401).json({ error: 'Session expired, please login again' });
            }

            portalActor = {
                actorType: 'client_member',
                clientId: member.clientId,
                memberId: member.id,
                companyId: member.companyId,
            };

            // Backward compatible fields: member ke liye parent client bharte hain.
            // Password hashes request par kabhi nahi jate.
            req.clientId = member.clientId;
            req.client = withoutPassword(member.client);
            req.clientTeamMember = withoutPassword(member);
        } else {
            // 'client' claim ya legacy claim-less token:
            // pehle main Client, na mile to member id se (purane member tokens).
            const client = await prisma.client.findFirst({
                where: { id: decoded.userId, status: 'active', portalAccess: true },
                include: { company: true }
            });

            if (client) {
                if (decoded.pwd && client.password && decoded.pwd !== passwordFingerprint(client.password)) {
                    return res.status(401).json({ error: 'Session expired, please login again' });
                }

                portalActor = {
                    actorType: 'client',
                    clientId: client.id,
                    companyId: client.companyId,
                };

                req.clientId = client.id;
                req.client = client;
            } else {
                const member = await resolveActiveMember(decoded.userId);

                if (!member) {
                    return res.status(401).json({ error: 'Client not found or access revoked' });
                }

                if (decoded.pwd && member.password && decoded.pwd !== passwordFingerprint(member.password)) {
                    return res.status(401).json({ error: 'Session expired, please login again' });
                }

                portalActor = {
                    actorType: 'client_member',
                    clientId: member.clientId,
                    memberId: member.id,
                    companyId: member.companyId,
                };

                req.clientId = member.clientId;
                req.client = withoutPassword(member.client);
                req.clientTeamMember = withoutPassword(member);
            }
        }

        // Company suspension + subscription expiry enforcement (matches staff authenticate).
        if (req.client?.company?.isActive === false) {
            return res.status(403).json({ error: 'Company account has been suspended' });
        }
        const subscription = await prisma.tenantSubscription.findUnique({
            where: { companyId: portalActor.companyId },
            select: { status: true, trialEndsAt: true, currentPeriodEnd: true },
        });
        if (
            subscription &&
            (subscriptionExpiryMessage(subscription) || !['active', 'trial'].includes(subscription.status))
        ) {
            return res.status(403).json({ error: 'Subscription expired' });
        }

        req.portalActor = portalActor;

        // Portal requests ke liye tenant context (audit log + storage prefixing).
        return companyContextStore.run(
            { companyId: portalActor.companyId, userId: decoded.userId },
            () => next()
        );
    } catch (error: any) {
        if (error.name === 'TokenExpiredError') {
            return res.status(401).json({ error: 'Token expired' });
        }
        return res.status(401).json({ error: 'Authentication failed' });
    }
};

/**
 * PM-1: billing surfaces (invoices/quotations/contracts) sirf main client ke liye.
 * Team member parent client ka billing nahi dekh/sakta (documented rule).
 */
export const requireMainClient = (req: ClientAuthRequest, res: Response, next: NextFunction) => {
    if (req.portalActor?.actorType !== 'client') {
        return res.status(403).json({ error: 'Billing is available only to the client admin' });
    }
    next();
};

import { Response } from 'express';
import { ClientAuthRequest } from '../middleware/client.auth';
import prisma from '../prisma/client';
import { PortalActor } from '../utils/portal-access';

/** Default/max list size (unbounded portal list kabhi nahi). */
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/**
 * Self-scope: main client sirf apne `client` rows, member sirf apne
 * `client_member` rows dekhta hai. Company filter hamesha lagta hai.
 * Isse parent client ke rows member ko aur member ke rows main client ko
 * kabhi nahi milte (recipientType + id dono check).
 */
const recipientWhere = (actor: PortalActor) => {
    if (actor.actorType === 'client_member') {
        return {
            companyId: actor.companyId,
            recipientType: 'client_member',
            clientTeamMemberId: actor.memberId ?? '__none__',
        };
    }
    return {
        companyId: actor.companyId,
        recipientType: 'client',
        clientId: actor.clientId,
    };
};

const parseLimit = (raw: unknown): number | null => {
    if (raw === undefined) return DEFAULT_LIMIT;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) return null;
    return value;
};

export const getPortalNotifications = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor;
        if (!actor) return res.status(401).json({ error: 'Authentication required' });

        const limit = parseLimit(req.query.limit);
        if (limit === null) {
            return res.status(400).json({ error: `Invalid limit (1-${MAX_LIMIT})` });
        }

        const where = recipientWhere(actor);
        const [notifications, unreadCount] = await Promise.all([
            prisma.notification.findMany({
                where,
                orderBy: { createdAt: 'desc' },
                take: limit,
            }),
            prisma.notification.count({ where: { ...where, isRead: false } }),
        ]);

        res.json({ data: notifications, unreadCount });
    } catch (error) {
        console.error('Portal notifications list error:', error);
        res.status(500).json({ error: 'Failed to fetch notifications' });
    }
};

export const getPortalUnreadNotificationCount = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor;
        if (!actor) return res.status(401).json({ error: 'Authentication required' });

        const count = await prisma.notification.count({
            where: { ...recipientWhere(actor), isRead: false },
        });

        res.json({ count });
    } catch (error) {
        console.error('Portal unread notification count error:', error);
        res.status(500).json({ error: 'Failed to fetch unread count' });
    }
};

export const markPortalNotificationRead = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor;
        if (!actor) return res.status(401).json({ error: 'Authentication required' });

        const id = req.params.id;
        if (typeof id !== 'string' || id.trim() === '') {
            return res.status(400).json({ error: 'Notification id is required' });
        }

        // Ownership + company check ek hi where me (cross-client/member read 404).
        const notification = await prisma.notification.findFirst({
            where: { id, ...recipientWhere(actor) },
        });
        if (!notification) {
            return res.status(404).json({ error: 'Notification not found' });
        }

        const updated = await prisma.notification.update({
            where: { id },
            data: { isRead: true },
        });

        res.json(updated);
    } catch (error) {
        console.error('Portal mark notification read error:', error);
        res.status(500).json({ error: 'Failed to mark notification as read' });
    }
};

export const markAllPortalNotificationsRead = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor;
        if (!actor) return res.status(401).json({ error: 'Authentication required' });

        const result = await prisma.notification.updateMany({
            where: { ...recipientWhere(actor), isRead: false },
            data: { isRead: true },
        });

        res.json({ success: true, count: result.count });
    } catch (error) {
        console.error('Portal mark all notifications read error:', error);
        res.status(500).json({ error: 'Failed to mark all notifications as read' });
    }
};

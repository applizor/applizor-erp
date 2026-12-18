import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import {
    getNotificationPreferences,
    updateNotificationPreferences,
} from '../services/notification-preference.service';

/** GET /api/settings/notifications — self only (authenticate). */
export const getMyNotificationPreferences = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const preferences = await getNotificationPreferences(userId);
        res.json(preferences);
    } catch (error) {
        const httpStatus = (error as any)?.status;
        if (typeof httpStatus === 'number') {
            return res.status(httpStatus).json({ error: (error as Error).message });
        }
        console.error('Get notification preferences error:', error);
        res.status(500).json({ error: 'Failed to fetch notification preferences' });
    }
};

/** PUT /api/settings/notifications — self only, validated deep merge. */
export const updateMyNotificationPreferences = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const preferences = await updateNotificationPreferences(userId, req.body);
        res.json(preferences);
    } catch (error) {
        const httpStatus = (error as any)?.status;
        if (typeof httpStatus === 'number') {
            return res.status(httpStatus).json({ error: (error as Error).message });
        }
        console.error('Update notification preferences error:', error);
        res.status(500).json({ error: 'Failed to update notification preferences' });
    }
};

import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { MICROSOFT_NOT_CONNECTED_MESSAGE } from '../services/graph-token.service';
import {
    DIRECTORY_IMPORT_MAX_USERS,
    importDirectoryUsers,
    listDirectoryUsers,
} from '../services/directory.service';

/**
 * Microsoft 365 Directory sync endpoints (Wave 4A).
 * Preview + import dono tenant admin actions hain (Company/update permission routes me).
 */

const companyIdOf = (req: AuthRequest): string | null => req.user?.companyId || null;

const isNotConnected = (error: any): boolean => error?.message === MICROSOFT_NOT_CONNECTED_MESSAGE;

export const previewDirectoryUsers = async (req: AuthRequest, res: Response) => {
    const companyId = companyIdOf(req);
    if (!companyId) return res.status(400).json({ error: 'User does not belong to a company' });

    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    try {
        const users = await listDirectoryUsers(companyId, search || undefined);
        return res.json({ users });
    } catch (error: any) {
        if (isNotConnected(error)) return res.status(400).json({ error: MICROSOFT_NOT_CONNECTED_MESSAGE });
        console.error('Directory preview error:', error?.message);
        return res.status(500).json({ error: 'Failed to load Microsoft 365 directory users' });
    }
};

export const importDirectoryUsersFromGraph = async (req: AuthRequest, res: Response) => {
    const companyId = companyIdOf(req);
    if (!companyId) return res.status(400).json({ error: 'User does not belong to a company' });

    const userIds = req.body?.userIds;
    if (!Array.isArray(userIds) || userIds.length === 0) {
        return res.status(400).json({ error: 'userIds must be a non-empty array of Microsoft Graph user ids' });
    }
    if (userIds.length > DIRECTORY_IMPORT_MAX_USERS) {
        return res
            .status(400)
            .json({ error: `At most ${DIRECTORY_IMPORT_MAX_USERS} users can be imported at once` });
    }
    if (userIds.some((id) => typeof id !== 'string' || !id.trim())) {
        return res.status(400).json({ error: 'userIds must contain only non-empty strings' });
    }

    try {
        const result = await importDirectoryUsers(
            companyId,
            userIds.map((id: string) => id.trim())
        );
        return res.json(result);
    } catch (error: any) {
        if (isNotConnected(error)) return res.status(400).json({ error: MICROSOFT_NOT_CONNECTED_MESSAGE });
        console.error('Directory import error:', error?.message);
        return res.status(500).json({ error: 'Failed to import Microsoft 365 directory users' });
    }
};

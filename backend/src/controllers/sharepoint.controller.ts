import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import * as sp from '../services/sharepoint.service';

const handleSharePointError = (res: Response, error: any, fallback: string) => {
    const status = typeof error?.status === 'number' ? error.status : 500;
    if (status >= 500) {
        console.error(`[SharePoint] ${fallback}:`, error?.message || error);
    }
    return res.status(status).json({ error: error?.message || fallback });
};

export const listSites = async (req: AuthRequest, res: Response) => {
    try {
        const q = typeof req.query.q === 'string' ? req.query.q : undefined;
        const sites = await sp.listSharePointSites(req.user!.companyId, q);
        res.json({ sites });
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to list SharePoint sites');
    }
};

export const listSiteDrives = async (req: AuthRequest, res: Response) => {
    try {
        const drives = await sp.listSharePointDrives(req.user!.companyId, req.params.siteId);
        res.json({ drives });
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to list SharePoint document libraries');
    }
};

export const browseFolders = async (req: AuthRequest, res: Response) => {
    try {
        const itemId = typeof req.query.itemId === 'string' ? req.query.itemId : undefined;
        const folders = await sp.browseDriveFolders(req.user!.companyId, req.params.driveId, itemId);
        res.json({ folders });
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to browse SharePoint folders');
    }
};

export const listTeams = async (req: AuthRequest, res: Response) => {
    try {
        const teamId = typeof req.query.teamId === 'string' ? req.query.teamId : undefined;
        const items = await sp.listCompanyTeamsAndChannels(req.user!.companyId, teamId);
        res.json(teamId ? { channels: items } : { teams: items });
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to list Microsoft Teams');
    }
};

export const getProjectSharePointConfig = async (req: AuthRequest, res: Response) => {
    try {
        const data = await sp.getProjectSharePointConfig(req.user!.companyId, req.params.id);
        res.json(data);
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to fetch project SharePoint config');
    }
};

export const saveProjectSharePointConfig = async (req: AuthRequest, res: Response) => {
    try {
        const saved = await sp.saveProjectSharePointConfig(
            req.user!.companyId,
            req.params.id,
            req.user!.id,
            req.body || {}
        );
        res.json({ configured: true, config: saved });
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to save project SharePoint folder');
    }
};

export const unlinkProjectSharePointConfig = async (req: AuthRequest, res: Response) => {
    try {
        await sp.unlinkProjectSharePointConfig(req.user!.companyId, req.params.id);
        res.json({ success: true });
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to unlink project SharePoint folder');
    }
};

export const listProjectSharePointItems = async (req: AuthRequest, res: Response) => {
    try {
        const folderId = typeof req.query.folderId === 'string' ? req.query.folderId : undefined;
        const result = await sp.listProjectSharePointItems(
            req.user!.companyId,
            req.params.id,
            req.user!.id,
            folderId
        );
        res.json(result);
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to load SharePoint folder');
    }
};

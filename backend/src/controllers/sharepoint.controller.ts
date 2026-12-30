import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import * as sp from '../services/sharepoint.service';
import { buildContentDisposition } from '../utils/http';
import { callerCanModifyProject, callerCanReadProject } from './project.controller';

const handleSharePointError = (res: Response, error: any, fallback: string) => {
    const rawStatus = typeof error?.status === 'number' ? error.status : 500;
    const status = rawStatus === 401 ? 502 : rawStatus;
    if (status >= 500) {
        console.error(`[SharePoint] ${fallback}:`, error?.message || error);
    }
    const message =
        rawStatus === 401
            ? 'Microsoft 365 authorization expired or was rejected. Reconnect Microsoft 365 and retry.'
            : error?.message || fallback;
    return res.status(status).json({ error: message });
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
        if (!(await callerCanReadProject(req, req.params.id))) {
            return res.status(403).json({ error: 'Access denied: Project membership required' });
        }
        const data = await sp.getProjectSharePointConfig(req.user!.companyId, req.params.id);
        res.json(data);
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to fetch project SharePoint config');
    }
};

export const saveProjectSharePointConfig = async (req: AuthRequest, res: Response) => {
    try {
        if (!(await callerCanModifyProject(req, req.params.id, 'update'))) {
            return res.status(403).json({ error: 'Access denied: Project manager rights required' });
        }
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
        if (!(await callerCanModifyProject(req, req.params.id, 'update'))) {
            return res.status(403).json({ error: 'Access denied: Project manager rights required' });
        }
        await sp.unlinkProjectSharePointConfig(req.user!.companyId, req.params.id);
        res.json({ success: true });
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to unlink project SharePoint folder');
    }
};

export const listProjectSharePointItems = async (req: AuthRequest, res: Response) => {
    try {
        if (!(await callerCanReadProject(req, req.params.id))) {
            return res.status(403).json({ error: 'Access denied: Project membership required' });
        }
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

export const syncProjectSharePointDelta = async (req: AuthRequest, res: Response) => {
    try {
        if (!(await callerCanModifyProject(req, req.params.id, 'update'))) {
            return res.status(403).json({ error: 'Access denied: Project manager rights required' });
        }
        const result = await sp.syncProjectSharePointDelta(
            req.user!.companyId,
            req.params.id,
            req.user!.id
        );
        res.json(result);
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to sync SharePoint folder');
    }
};

export const uploadProjectSharePointFile = async (req: AuthRequest, res: Response) => {
    try {
        if (
            !(await callerCanModifyProject(req, req.params.id, 'update')) &&
            !(await callerCanReadProject(req, req.params.id))
        ) {
            return res.status(403).json({ error: 'Access denied: Project membership required' });
        }
        if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
        const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : undefined;
        const item = await sp.uploadProjectSharePointFile(
            req.user!.companyId,
            req.params.id,
            req.user!.id,
            folderId,
            req.file
        );
        res.status(201).json(item);
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to upload file to SharePoint');
    }
};

export const createProjectSharePointFile = async (req: AuthRequest, res: Response) => {
    try {
        if (
            !(await callerCanModifyProject(req, req.params.id, 'update')) &&
            !(await callerCanReadProject(req, req.params.id))
        ) {
            return res.status(403).json({ error: 'Access denied: Project membership required' });
        }
        const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : undefined;
        const item = await sp.createProjectSharePointFile(
            req.user!.companyId,
            req.params.id,
            req.user!.id,
            folderId,
            {
                name: req.body?.name,
                fileType: req.body?.fileType,
                content: req.body?.content,
            }
        );
        res.status(201).json(item);
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to create file in SharePoint');
    }
};

export const createProjectSharePointFolder = async (req: AuthRequest, res: Response) => {
    try {
        if (
            !(await callerCanModifyProject(req, req.params.id, 'update')) &&
            !(await callerCanReadProject(req, req.params.id))
        ) {
            return res.status(403).json({ error: 'Access denied: Project membership required' });
        }
        const parentFolderId = typeof req.body?.parentFolderId === 'string' ? req.body.parentFolderId : undefined;
        const name = typeof req.body?.name === 'string' ? req.body.name : '';
        const folder = await sp.createProjectSharePointFolder(
            req.user!.companyId,
            req.params.id,
            req.user!.id,
            parentFolderId,
            name
        );
        res.status(201).json(folder);
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to create SharePoint folder');
    }
};

export const deleteProjectSharePointItem = async (req: AuthRequest, res: Response) => {
    try {
        if (
            !(await callerCanModifyProject(req, req.params.id, 'update')) &&
            !(await callerCanReadProject(req, req.params.id))
        ) {
            return res.status(403).json({ error: 'Access denied: Project membership required' });
        }
        await sp.deleteProjectSharePointItem(
            req.user!.companyId,
            req.params.id,
            req.user!.id,
            req.params.itemId
        );
        res.json({ success: true });
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to delete SharePoint item');
    }
};

export const downloadProjectSharePointItem = async (req: AuthRequest, res: Response) => {
    try {
        if (!(await callerCanReadProject(req, req.params.id))) {
            return res.status(403).json({ error: 'Access denied: Project membership required' });
        }
        const inline = req.query.inline === '1' || req.query.inline === 'true';
        const { stream, name, mimeType } = await sp.streamProjectSharePointItem(
            req.user!.companyId,
            req.params.id,
            req.user!.id,
            req.params.itemId
        );
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Disposition', buildContentDisposition(name, inline ? 'inline' : 'attachment'));
        stream.pipe(res);
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to download SharePoint item');
    }
};

export const getProjectSharePointItemPreview = async (req: AuthRequest, res: Response) => {
    try {
        if (!(await callerCanReadProject(req, req.params.id))) {
            return res.status(403).json({ error: 'Access denied: Project membership required' });
        }
        const preview = await sp.getProjectSharePointItemPreview(
            req.user!.companyId,
            req.params.id,
            req.user!.id,
            req.params.itemId
        );
        res.json(preview);
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to prepare SharePoint file preview');
    }
};

export const streamProjectSharePointItemPdf = async (req: AuthRequest, res: Response) => {
    try {
        if (!(await callerCanReadProject(req, req.params.id))) {
            return res.status(403).json({ error: 'Access denied: Project membership required' });
        }
        const { stream, name } = await sp.streamProjectSharePointItemPdf(
            req.user!.companyId,
            req.params.id,
            req.user!.id,
            req.params.itemId
        );
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', buildContentDisposition(name, 'inline'));
        stream.pipe(res);
    } catch (error: any) {
        handleSharePointError(res, error, 'Failed to render PDF preview');
    }
};

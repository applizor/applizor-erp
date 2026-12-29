import prisma from '../prisma/client';
import { graphGet, graphPost } from './graph.client';
import { getMicrosoftGraphToken, getSharePointGraphToken } from './graph-token.service';

export interface SharePointRootConfig {
    driveId: string;
    rootItemId: string;
    rootFolderPath: string;
}

const httpError = (message: string, status: number): Error =>
    Object.assign(new Error(message), { status });

const sanitizeSegment = (segment: string): string => {
    try {
        return decodeURIComponent(segment).trim();
    } catch {
        return segment.trim();
    }
};

/** Normalizes and validates a relative SharePoint/OneDrive folder path. */
export const normalizeSharePointPath = (raw: string): string => {
    if (typeof raw !== 'string') {
        throw httpError('SharePoint folder path must be a string', 400);
    }
    if (raw.includes('\0') || raw.includes('\\')) {
        throw httpError('Invalid characters in SharePoint folder path', 400);
    }

    const trimmed = raw.trim().replace(/^\/+|\/+$/g, '');
    if (!trimmed) {
        throw httpError('SharePoint folder path cannot be empty', 400);
    }

    const segments = trimmed.split('/').map((seg) => sanitizeSegment(seg));
    if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
        throw httpError('Invalid traversal segment in SharePoint folder path', 400);
    }

    return segments.join('/');
};

/** Converts an https SharePoint/OneDrive sharing link into Microsoft Graph /shares/u!... format. */
export const encodeSharingUrlToGraphPath = (sharingUrl: string): string => {
    if (typeof sharingUrl !== 'string' || !sharingUrl.trim()) {
        throw httpError('SharePoint folder URL is required', 400);
    }
    let parsed: URL;
    try {
        parsed = new URL(sharingUrl.trim());
    } catch {
        throw httpError('Invalid SharePoint folder URL', 400);
    }
    if (parsed.protocol !== 'https:') {
        throw httpError('SharePoint folder URL must use HTTPS', 400);
    }

    const base64 = Buffer.from(parsed.toString(), 'utf8').toString('base64');
    const base64Url = base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `/shares/u!${base64Url}/driveItem`;
};

/** Extracts drive-relative path from Graph parentReference.path (`/drives/.../root:/A/B` or `/drive/root:/A/B`). */
export const extractParentDrivePath = (rawParentPath?: string | null): string => {
    if (!rawParentPath || typeof rawParentPath !== 'string') return '';
    const stripped = rawParentPath
        .replace(/^\/drives\/[^/]+\/root:?/i, '')
        .replace(/^\/drive\/root:?/i, '')
        .trim()
        .replace(/^\/+|\/+$/g, '');
    if (!stripped) return '';
    return stripped
        .split('/')
        .map((seg) => sanitizeSegment(seg))
        .filter(Boolean)
        .join('/');
};

const extractCanonicalFolderPath = (item: any): string => {
    const parentPath = extractParentDrivePath(item?.parentReference?.path);
    const name = typeof item?.name === 'string' ? sanitizeSegment(item.name) : '';
    const combined = [parentPath, name].filter(Boolean).join('/');
    return combined ? normalizeSharePointPath(combined) : '';
};

/**
 * Verifies a Graph DriveItem lies strictly on or inside `config.rootFolderPath`.
 * Prevents sibling prefix bypasses (`Clients/ITLabSpeed-2` vs `Clients/ITLabSpeed`).
 * Returns the path relative to `rootFolderPath` (`''` for root itself).
 */
export const assertItemInsideProjectRoot = (
    item: any,
    config: SharePointRootConfig
): string => {
    if (!item || typeof item !== 'object' || !item.id) {
        throw httpError('SharePoint item not found', 404);
    }
    if (item.id === config.rootItemId) {
        return '';
    }

    const itemDriveId = item.parentReference?.driveId;
    if (!itemDriveId || itemDriveId !== config.driveId) {
        throw httpError('Requested item is outside project folder scope', 403);
    }

    const parentPath = extractParentDrivePath(item.parentReference?.path);
    const root = normalizeSharePointPath(config.rootFolderPath);

    const insideParent =
        parentPath === root || parentPath.startsWith(`${root}/`);
    if (!insideParent) {
        throw httpError('Requested item is outside project folder scope', 403);
    }

    const safeName = typeof item.name === 'string' ? sanitizeSegment(item.name) : '';
    const subPrefix = parentPath === root ? '' : parentPath.slice(root.length + 1);
    return [subPrefix, safeName].filter(Boolean).join('/');
};

const encodeGraphPathSegments = (pathValue: string): string =>
    normalizeSharePointPath(pathValue)
        .split('/')
        .map((s) => encodeURIComponent(s))
        .join('/');

/** Lists SharePoint sites visible to the company Microsoft 365 connection. */
export const listSharePointSites = async (companyId: string, q?: string): Promise<any[]> => {
    const token = await getMicrosoftGraphToken(companyId);
    const search = typeof q === 'string' && q.trim() ? q.trim() : '*';
    const data = await graphGet<{ value?: any[] }>('/sites', token, {
        search,
        $select: 'id,displayName,name,webUrl',
    });
    return (Array.isArray(data?.value) ? data.value : []).map((site) => ({
        id: site.id,
        name: site.displayName || site.name || site.id,
        webUrl: site.webUrl || '',
    }));
};

/** Lists Document Libraries (drives) under a SharePoint site. */
export const listSharePointDrives = async (companyId: string, siteId: string): Promise<any[]> => {
    if (!siteId?.trim()) throw httpError('siteId is required', 400);
    const token = await getMicrosoftGraphToken(companyId);
    const data = await graphGet<{ value?: any[] }>(
        `/sites/${encodeURIComponent(siteId.trim())}/drives`,
        token,
        { $select: 'id,name,driveType,webUrl' }
    );
    return (Array.isArray(data?.value) ? data.value : []).map((drive) => ({
        id: drive.id,
        name: drive.name || 'Documents',
        driveType: drive.driveType || 'documentLibrary',
        webUrl: drive.webUrl || '',
    }));
};

/** Browses folders inside a SharePoint library for the Settings picker modal. */
export const browseDriveFolders = async (
    companyId: string,
    driveId: string,
    itemId?: string
): Promise<any[]> => {
    if (!driveId?.trim()) throw httpError('driveId is required', 400);
    const token = await getMicrosoftGraphToken(companyId);
    const target = itemId?.trim()
        ? `/drives/${encodeURIComponent(driveId.trim())}/items/${encodeURIComponent(itemId.trim())}/children`
        : `/drives/${encodeURIComponent(driveId.trim())}/root/children`;

    const data = await graphGet<{ value?: any[] }>(target, token, {
        $select: 'id,name,folder,parentReference,webUrl',
        $top: 200,
    });
    return (Array.isArray(data?.value) ? data.value : [])
        .filter((entry) => Boolean(entry?.folder))
        .map((folder) => ({
            id: folder.id,
            name: folder.name,
            folderPath: extractCanonicalFolderPath(folder) || folder.name,
            childCount: folder.folder?.childCount ?? 0,
            webUrl: folder.webUrl || '',
        }));
};

/** Lists Teams or channels inside a Team for the guided Teams picker in Project Settings. */
export const listCompanyTeamsAndChannels = async (companyId: string, teamId?: string): Promise<any[]> => {
    const token = await getMicrosoftGraphToken(companyId);
    if (teamId?.trim()) {
        const res = await graphGet<{ value?: any[] }>(
            `/teams/${encodeURIComponent(teamId.trim())}/channels`,
            token,
            { $select: 'id,displayName,description' }
        );
        return (Array.isArray(res?.value) ? res.value : []).map((ch) => ({
            id: ch.id,
            name: ch.displayName || ch.id,
            description: ch.description || '',
        }));
    }

    try {
        const joined = await graphGet<{ value?: any[] }>('/me/joinedTeams', token, {
            $select: 'id,displayName,description',
        });
        return (Array.isArray(joined?.value) ? joined.value : []).map((t) => ({
            id: t.id,
            name: t.displayName || t.id,
            description: t.description || '',
        }));
    } catch {
        const groups = await graphGet<{ value?: any[] }>('/groups', token, {
            $filter: "resourceProvisioningOptions/Any(x:x eq 'Team')",
            $select: 'id,displayName,description',
        });
        return (Array.isArray(groups?.value) ? groups.value : []).map((t) => ({
            id: t.id,
            name: t.displayName || t.id,
            description: t.description || '',
        }));
    }
};

export const getProjectSharePointConfig = async (companyId: string, projectId: string) => {
    const project = await prisma.project.findFirst({
        where: { id: projectId, companyId },
        select: { id: true },
    });
    if (!project) throw httpError('Project not found', 404);

    const config = await prisma.projectSharePointConfig.findUnique({ where: { projectId } });
    if (!config || !config.rootFolderPath) {
        return { configured: false, config: null };
    }
    return { configured: true, config };
};

export interface SaveProjectSharePointInput {
    mode: 'picker' | 'link' | 'create';
    siteId?: string;
    siteName?: string;
    driveId?: string;
    driveName?: string;
    itemId?: string;
    folderUrl?: string;
    baseFolder?: string;
    newFolderName?: string;
    accessMode?: 'company' | 'user_delegated';
    syncMode?: 'live' | 'metadata_sync';
}

const createOrFindSubfolder = async (
    driveId: string,
    baseFolder: string | undefined,
    folderName: string,
    token: string
): Promise<any> => {
    const cleanName = folderName.trim().replace(/[\\/:*?"<>|]+/g, '-');
    if (!cleanName) throw httpError('Folder name is required', 400);

    const cleanBase = baseFolder?.trim() ? normalizeSharePointPath(baseFolder) : '';
    const parentChildrenPath = cleanBase
        ? `/drives/${encodeURIComponent(driveId)}/root:/${encodeGraphPathSegments(cleanBase)}:/children`
        : `/drives/${encodeURIComponent(driveId)}/root/children`;

    try {
        return await graphPost(parentChildrenPath, token, {
            name: cleanName,
            folder: {},
            '@microsoft.graph.conflictBehavior': 'fail',
        });
    } catch (error: any) {
        if (error?.status === 409) {
            const existingPath = cleanBase ? `${cleanBase}/${cleanName}` : cleanName;
            return graphGet(
                `/drives/${encodeURIComponent(driveId)}/root:/${encodeGraphPathSegments(existingPath)}`,
                token
            );
        }
        throw error;
    }
};

export const saveProjectSharePointConfig = async (
    companyId: string,
    projectId: string,
    userId: string,
    input: SaveProjectSharePointInput
) => {
    const project = await prisma.project.findFirst({
        where: { id: projectId, companyId },
        select: { id: true, name: true },
    });
    if (!project) throw httpError('Project not found', 404);

    const token = await getMicrosoftGraphToken(companyId);
    const mode = input?.mode;
    let resolvedItem: any;
    let resolvedSiteId = input.siteId?.trim() || '';
    let resolvedSiteName = input.siteName?.trim() || '';
    let resolvedDriveId = input.driveId?.trim() || '';
    let resolvedDriveName = input.driveName?.trim() || '';

    if (mode === 'link') {
        const sharePath = encodeSharingUrlToGraphPath(input.folderUrl || '');
        resolvedItem = await graphGet(sharePath, token);
        resolvedDriveId = resolvedItem?.parentReference?.driveId || resolvedDriveId;
        resolvedSiteId = resolvedItem?.parentReference?.siteId || resolvedSiteId || 'sharepoint';
    } else if (mode === 'picker') {
        if (!resolvedDriveId || !input.itemId?.trim()) {
            throw httpError('driveId and itemId are required for folder picker mode', 400);
        }
        resolvedItem = await graphGet(
            `/drives/${encodeURIComponent(resolvedDriveId)}/items/${encodeURIComponent(input.itemId.trim())}`,
            token
        );
    } else if (mode === 'create') {
        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { integrationsConfig: true },
        });
        const msDefault = ((company?.integrationsConfig as any)?.microsoft || {}) as Record<string, any>;
        resolvedSiteId = resolvedSiteId || msDefault.defaultSharePointSiteId || 'sharepoint';
        resolvedDriveId = resolvedDriveId || msDefault.defaultSharePointDriveId || '';
        resolvedDriveName = resolvedDriveName || msDefault.defaultSharePointDriveName || '';
        const baseFolder = input.baseFolder ?? msDefault.defaultSharePointBaseFolder ?? 'Projects';

        if (!resolvedDriveId) {
            throw httpError('Select a SharePoint Document Library or configure a default library in Settings → Integrations', 400);
        }

        const folderName = input.newFolderName?.trim() || project.name;
        resolvedItem = await createOrFindSubfolder(resolvedDriveId, baseFolder, folderName, token);
    } else {
        throw httpError('mode must be picker, link, or create', 400);
    }

    if (!resolvedItem?.id || !resolvedItem?.folder) {
        throw httpError('Selected SharePoint target is not a valid folder', 400);
    }
    if (!resolvedDriveId) {
        throw httpError('Could not resolve SharePoint driveId for the selected folder', 400);
    }

    const canonicalPath = extractCanonicalFolderPath(resolvedItem);
    if (!canonicalPath) {
        throw httpError('Please select a specific subfolder for this project rather than the entire drive root', 400);
    }

    const accessMode = input.accessMode === 'user_delegated' ? 'user_delegated' : 'company';
    const syncMode = input.syncMode === 'metadata_sync' ? 'metadata_sync' : 'live';

    const existing = await prisma.projectSharePointConfig.findUnique({ where: { projectId } });
    const targetChanged =
        !existing || existing.driveId !== resolvedDriveId || existing.rootItemId !== resolvedItem.id;

    const saved = await prisma.projectSharePointConfig.upsert({
        where: { projectId },
        create: {
            companyId,
            projectId,
            siteId: resolvedSiteId || 'sharepoint',
            siteName: resolvedSiteName || null,
            driveId: resolvedDriveId,
            driveName: resolvedDriveName || null,
            rootItemId: resolvedItem.id,
            rootFolderPath: canonicalPath,
            webUrl: resolvedItem.webUrl || null,
            accessMode,
            syncMode,
            configuredById: userId,
        },
        update: {
            siteId: resolvedSiteId || existing?.siteId || 'sharepoint',
            siteName: resolvedSiteName || existing?.siteName || null,
            driveId: resolvedDriveId,
            driveName: resolvedDriveName || existing?.driveName || null,
            rootItemId: resolvedItem.id,
            rootFolderPath: canonicalPath,
            webUrl: resolvedItem.webUrl || null,
            accessMode,
            syncMode,
            ...(targetChanged ? { deltaLink: null, lastSyncedAt: null } : {}),
            configuredById: userId,
        },
    });

    if (targetChanged) {
        await prisma.projectSharePointItem.deleteMany({ where: { projectId, companyId } });
    }

    return saved;
};

export const unlinkProjectSharePointConfig = async (companyId: string, projectId: string): Promise<void> => {
    const project = await prisma.project.findFirst({
        where: { id: projectId, companyId },
        select: { id: true },
    });
    if (!project) throw httpError('Project not found', 404);

    await prisma.$transaction([
        prisma.projectSharePointItem.deleteMany({ where: { projectId, companyId } }),
        prisma.projectSharePointConfig.deleteMany({ where: { projectId, companyId } }),
    ]);
};

export const listProjectSharePointItems = async (
    companyId: string,
    projectId: string,
    userId: string,
    folderId?: string
) => {
    const project = await prisma.project.findFirst({
        where: { id: projectId, companyId },
        select: { id: true },
    });
    if (!project) throw httpError('Project not found', 404);

    const config = await prisma.projectSharePointConfig.findUnique({ where: { projectId } });
    // Strict empty guard: zero Graph calls until folder path is configured.
    if (!config || !config.rootFolderPath || !config.driveId || !config.rootItemId) {
        return { configured: false, items: [], breadcrumbs: [] };
    }

    const token = await getSharePointGraphToken(companyId, userId, config.accessMode);
    const targetFolderId = folderId?.trim() || config.rootItemId;

    const currentItem = await graphGet(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(targetFolderId)}`,
        token,
        { $select: 'id,name,folder,parentReference,webUrl' }
    );
    const relativeCurrent = assertItemInsideProjectRoot(currentItem, config);

    const childrenRes = await graphGet<{ value?: any[] }>(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(targetFolderId)}/children`,
        token,
        { $select: 'id,name,size,file,folder,parentReference,webUrl,eTag,lastModifiedDateTime,lastModifiedBy', $top: 200 }
    );

    const rawItems = Array.isArray(childrenRes?.value) ? childrenRes.value : [];
    const items = rawItems
        .map((entry) => ({
            itemId: entry.id,
            parentItemId: targetFolderId,
            name: entry.name,
            isFolder: Boolean(entry.folder),
            size: typeof entry.size === 'number' ? entry.size : null,
            mimeType: entry.file?.mimeType || null,
            webUrl: entry.webUrl || null,
            lastModifiedAt: entry.lastModifiedDateTime || null,
            lastModifiedBy: entry.lastModifiedBy?.user?.displayName || null,
        }))
        .sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name));

    const rootLabel = config.rootFolderPath.split('/').pop() || config.rootFolderPath;
    const breadcrumbs: Array<{ id: string | null; name: string }> = [
        { id: config.rootItemId, name: rootLabel },
    ];
    if (relativeCurrent) {
        breadcrumbs.push({ id: currentItem.id, name: currentItem.name });
    }

    return {
        configured: true,
        config: {
            rootFolderPath: config.rootFolderPath,
            accessMode: config.accessMode,
            lastSyncedAt: config.lastSyncedAt,
            webUrl: config.webUrl,
        },
        currentFolderId: targetFolderId,
        breadcrumbs,
        items,
    };
};

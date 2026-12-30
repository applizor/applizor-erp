import axios from 'axios';
import { Readable } from 'stream';
import prisma from '../prisma/client';
import { GRAPH_API_BASE, graphDelete, graphGet, graphGetBinary, graphPost, graphPut } from './graph.client';
import { getMicrosoftGraphToken, getSharePointGraphToken } from './graph-token.service';
import { buildCreatableFileBuffer } from './sharepoint-file-template.service';

export interface SharePointRootConfig {
    driveId: string;
    rootItemId: string;
    rootFolderPath: string;
}

export type PreviewKind = 'office' | 'pdf' | 'image' | 'text' | 'download';

/** Microsoft Graph /content?format=pdf supported Office extensions. */
export const GRAPH_PDF_CONVERTIBLE_EXTENSIONS: ReadonlySet<string> = new Set([
    'doc', 'docx', 'dot', 'dotx', 'dotm', 'rtf', 'odt',
    'xls', 'xlsx', 'xlsm', 'ods',
    'ppt', 'pptx', 'pps', 'ppsx', 'pot', 'potx',
]);

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'csv', 'json', 'xml', 'log', 'yaml', 'yml']);

const SIMPLE_UPLOAD_LIMIT_BYTES = 4 * 1024 * 1024;
const UPLOAD_CHUNK_BYTES = 10 * 320 * 1024; // 3.2 MiB (Graph requires multiple of 320 KiB)
const MAX_DELTA_PAGES = 15;

const httpError = (message: string, status: number): Error =>
    Object.assign(new Error(message), { status });

const getFileExtension = (name?: string | null): string => {
    if (!name || typeof name !== 'string') return '';
    const dot = name.lastIndexOf('.');
    return dot >= 0 ? name.slice(dot + 1).trim().toLowerCase() : '';
};

export const classifyPreviewKind = (name?: string | null, mimeType?: string | null): PreviewKind => {
    const ext = getFileExtension(name);
    if (ext === 'pdf' || mimeType === 'application/pdf') return 'pdf';
    if (GRAPH_PDF_CONVERTIBLE_EXTENSIONS.has(ext)) return 'office';
    if (IMAGE_EXTENSIONS.has(ext) || (typeof mimeType === 'string' && mimeType.startsWith('image/') && !mimeType.includes('svg'))) {
        return 'image';
    }
    if (TEXT_EXTENSIONS.has(ext) || (typeof mimeType === 'string' && mimeType.startsWith('text/'))) {
        return 'text';
    }
    return 'download';
};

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

/** Validates Graph next/delta URLs stay strictly on https://graph.microsoft.com/v1.0/ (no SSRF). */
export const extractGraphRelativePath = (nextOrDeltaUrl: string): string => {
    if (typeof nextOrDeltaUrl !== 'string' || !nextOrDeltaUrl.startsWith(`${GRAPH_API_BASE}/`)) {
        throw httpError('Invalid Microsoft Graph link host', 400);
    }
    return `/${nextOrDeltaUrl.slice(GRAPH_API_BASE.length + 1)}`;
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

    const insideParent = parentPath === root || parentPath.startsWith(`${root}/`);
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

/** Shared Graph Drive uploader (<=4MB simple PUT, >4MB createUploadSession chunked PUT). */
export const uploadDriveItemWithSession = async (
    parentItemGraphPath: string,
    fileName: string,
    buffer: Buffer,
    mimeType: string | undefined,
    accessToken: string
): Promise<any> => {
    const cleanName = fileName.trim().replace(/[\\/:*?"<>|]+/g, '_');
    if (!cleanName) throw httpError('Filename is required', 400);

    const encodedFile = encodeURIComponent(cleanName);
    if (buffer.length <= SIMPLE_UPLOAD_LIMIT_BYTES) {
        return graphPut(
            `${parentItemGraphPath}:/${encodedFile}:/content`,
            accessToken,
            buffer,
            mimeType || 'application/octet-stream'
        );
    }

    const session = await graphPost<{ uploadUrl?: string }>(
        `${parentItemGraphPath}:/${encodedFile}:/createUploadSession`,
        accessToken,
        {
            item: {
                '@microsoft.graph.conflictBehavior': 'rename',
                name: cleanName,
            },
        }
    );
    const uploadUrl = session?.uploadUrl;
    if (!uploadUrl || !uploadUrl.startsWith('https://')) {
        throw httpError('Microsoft Graph did not return a valid upload session URL', 502);
    }

    const total = buffer.length;
    let offset = 0;
    let finalResponse: any = null;
    while (offset < total) {
        const end = Math.min(offset + UPLOAD_CHUNK_BYTES, total);
        const chunk = buffer.subarray(offset, end);
        const resp = await axios.put(uploadUrl, chunk, {
            headers: {
                'Content-Length': String(chunk.length),
                'Content-Range': `bytes ${offset}-${end - 1}/${total}`,
            },
            timeout: 30000,
        });
        if (resp?.data?.id) finalResponse = resp.data;
        offset = end;
    }

    if (!finalResponse) {
        throw httpError('Chunked upload completed without DriveItem metadata', 502);
    }
    return finalResponse;
};

/** Shared Graph Drive preview builder (Office Online interactive embed URL + PDF conversion capability). */
export const buildDriveItemPreviewMeta = async (
    itemGraphBasePath: string,
    item: any,
    accessToken: string
) => {
    const extension = getFileExtension(item?.name);
    const mimeType = item?.file?.mimeType || 'application/octet-stream';
    const previewKind = classifyPreviewKind(item?.name, mimeType);
    const supportsPdfConversion = GRAPH_PDF_CONVERTIBLE_EXTENSIONS.has(extension);

    let embedUrl: string | undefined;
    if (previewKind === 'office' || previewKind === 'pdf') {
        try {
            const previewRes = await graphPost<{ getUrl?: string }>(`${itemGraphBasePath}/preview`, accessToken, {});
            if (typeof previewRes?.getUrl === 'string' && previewRes.getUrl.startsWith('https://')) {
                embedUrl = previewRes.getUrl;
            }
        } catch {
            // Tenant/personal drive fallback: PDF conversion or raw stream remains available.
        }
    }

    return {
        itemId: item.id,
        name: item.name,
        extension,
        mimeType,
        size: typeof item.size === 'number' ? item.size : null,
        previewKind,
        supportsPdfConversion,
        embedUrl,
        webUrl: item.webUrl || undefined,
    };
};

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

const requireConfiguredProject = async (companyId: string, projectId: string, userId: string) => {
    const project = await prisma.project.findFirst({
        where: { id: projectId, companyId },
        select: { id: true },
    });
    if (!project) throw httpError('Project not found', 404);

    const config = await prisma.projectSharePointConfig.findUnique({ where: { projectId } });
    if (!config || !config.rootFolderPath || !config.driveId || !config.rootItemId) {
        throw httpError('SharePoint folder path is not configured for this project', 400);
    }

    const token = await getSharePointGraphToken(companyId, userId, config.accessMode);
    return { config, token };
};

const verifyProjectItem = async (
    config: { driveId: string; rootItemId: string; rootFolderPath: string },
    itemId: string,
    token: string,
    select = 'id,name,size,file,folder,parentReference,webUrl'
) => {
    const item = await graphGet(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(itemId)}`,
        token,
        { $select: select }
    );
    const relativePath = assertItemInsideProjectRoot(item, config);
    return { item, relativePath };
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
    if (!config || !config.rootFolderPath || !config.driveId || !config.rootItemId) {
        return { configured: false, items: [], breadcrumbs: [] };
    }

    const token = await getSharePointGraphToken(companyId, userId, config.accessMode);
    const targetFolderId = folderId?.trim() || config.rootItemId;

    const { item: currentItem, relativePath: relativeCurrent } = await verifyProjectItem(
        config,
        targetFolderId,
        token,
        'id,name,folder,parentReference,webUrl'
    );

    const childrenRes = await graphGet<{ value?: any[] }>(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(targetFolderId)}/children`,
        token,
        {
            $select: 'id,name,size,file,folder,parentReference,webUrl,eTag,lastModifiedDateTime,lastModifiedBy',
            $top: 200,
        }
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
            previewKind: entry.folder ? null : classifyPreviewKind(entry.name, entry.file?.mimeType),
            webUrl: entry.webUrl || null,
            lastModifiedAt: entry.lastModifiedDateTime || null,
            lastModifiedBy: entry.lastModifiedBy?.user?.displayName || null,
        }))
        .sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name));

    const rootLabel = config.rootFolderPath.split('/').pop() || config.rootFolderPath;
    const breadcrumbs: Array<{ id: string; name: string }> = [{ id: config.rootItemId, name: rootLabel }];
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

export const syncProjectSharePointDelta = async (
    companyId: string,
    projectId: string,
    userId: string
): Promise<{ synced: number; removed: number; lastSyncedAt: string }> => {
    const { config, token } = await requireConfiguredProject(companyId, projectId, userId);

    let nextPath = config.deltaLink
        ? extractGraphRelativePath(
              config.deltaLink.startsWith('/') ? `${GRAPH_API_BASE}${config.deltaLink}` : config.deltaLink
          )
        : `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(config.rootItemId)}/delta`;

    let synced = 0;
    let removed = 0;
    let latestDeltaPath: string | null = null;

    for (let page = 0; page < MAX_DELTA_PAGES; page += 1) {
        const res = await graphGet<{
            value?: any[];
            '@odata.nextLink'?: string;
            '@odata.deltaLink'?: string;
        }>(nextPath, token);

        const entries = Array.isArray(res?.value) ? res.value : [];
        for (const entry of entries) {
            if (!entry?.id || entry.id === config.rootItemId) continue;

            if (entry.deleted) {
                await prisma.projectSharePointItem.deleteMany({
                    where: { projectId, companyId, itemId: entry.id },
                });
                removed += 1;
                continue;
            }

            let relativePath: string;
            try {
                relativePath = assertItemInsideProjectRoot(entry, config);
            } catch {
                continue;
            }
            if (!relativePath) continue;

            await prisma.projectSharePointItem.upsert({
                where: { projectId_itemId: { projectId, itemId: entry.id } },
                create: {
                    companyId,
                    projectId,
                    driveId: config.driveId,
                    itemId: entry.id,
                    parentItemId: entry.parentReference?.id || config.rootItemId,
                    name: entry.name || entry.id,
                    relativePath,
                    isFolder: Boolean(entry.folder),
                    size: typeof entry.size === 'number' && Number.isFinite(entry.size) ? BigInt(Math.trunc(entry.size)) : null,
                    mimeType: entry.file?.mimeType || null,
                    eTag: entry.eTag || null,
                    webUrl: entry.webUrl || null,
                    lastModifiedAt: entry.lastModifiedDateTime ? new Date(entry.lastModifiedDateTime) : null,
                    lastModifiedBy: entry.lastModifiedBy?.user?.displayName || null,
                    clientVisible: false,
                },
                update: {
                    parentItemId: entry.parentReference?.id || config.rootItemId,
                    name: entry.name || entry.id,
                    relativePath,
                    isFolder: Boolean(entry.folder),
                    size: typeof entry.size === 'number' && Number.isFinite(entry.size) ? BigInt(Math.trunc(entry.size)) : null,
                    mimeType: entry.file?.mimeType || null,
                    eTag: entry.eTag || null,
                    webUrl: entry.webUrl || null,
                    lastModifiedAt: entry.lastModifiedDateTime ? new Date(entry.lastModifiedDateTime) : null,
                    lastModifiedBy: entry.lastModifiedBy?.user?.displayName || null,
                },
            });
            synced += 1;
        }

        if (res?.['@odata.nextLink']) {
            nextPath = extractGraphRelativePath(res['@odata.nextLink']);
            continue;
        }
        if (res?.['@odata.deltaLink']) {
            latestDeltaPath = extractGraphRelativePath(res['@odata.deltaLink']);
        }
        break;
    }

    const now = new Date();
    await prisma.projectSharePointConfig.update({
        where: { projectId },
        data: {
            deltaLink: latestDeltaPath ?? config.deltaLink,
            lastSyncedAt: now,
        },
    });

    return { synced, removed, lastSyncedAt: now.toISOString() };
};

export const uploadProjectSharePointFile = async (
    companyId: string,
    projectId: string,
    userId: string,
    folderId: string | undefined,
    file: { buffer: Buffer; originalname: string; mimetype?: string; size?: number }
) => {
    const { config, token } = await requireConfiguredProject(companyId, projectId, userId);
    const targetFolderId = folderId?.trim() || config.rootItemId;

    await verifyProjectItem(config, targetFolderId, token, 'id,name,folder,parentReference');
    return uploadDriveItemWithSession(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(targetFolderId)}`,
        file.originalname,
        file.buffer,
        file.mimetype,
        token
    );
};

export const createProjectSharePointFile = async (
    companyId: string,
    projectId: string,
    userId: string,
    folderId: string | undefined,
    input: { name: unknown; fileType: unknown; content?: unknown }
) => {
    const { config, token } = await requireConfiguredProject(companyId, projectId, userId);
    const targetFolderId = folderId?.trim() || config.rootItemId;

    await verifyProjectItem(config, targetFolderId, token, 'id,name,folder,parentReference');
    const generated = await buildCreatableFileBuffer(input.name, input.fileType, input.content);
    const created = await uploadDriveItemWithSession(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(targetFolderId)}`,
        generated.fileName,
        generated.buffer,
        generated.mimeType,
        token
    );
    return {
        ...created,
        itemId: created?.id,
        previewKind: classifyPreviewKind(created?.name || generated.fileName, created?.file?.mimeType || generated.mimeType),
    };
};

export const createProjectSharePointFolder = async (
    companyId: string,
    projectId: string,
    userId: string,
    parentFolderId: string | undefined,
    folderName: string
) => {
    const { config, token } = await requireConfiguredProject(companyId, projectId, userId);
    const targetParentId = parentFolderId?.trim() || config.rootItemId;

    await verifyProjectItem(config, targetParentId, token, 'id,name,folder,parentReference');
    const cleanName = folderName?.trim().replace(/[\\/:*?"<>|]+/g, '-');
    if (!cleanName) throw httpError('Folder name is required', 400);

    return graphPost(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(targetParentId)}/children`,
        token,
        {
            name: cleanName,
            folder: {},
            '@microsoft.graph.conflictBehavior': 'rename',
        }
    );
};

export const deleteProjectSharePointItem = async (
    companyId: string,
    projectId: string,
    userId: string,
    itemId: string
): Promise<void> => {
    const { config, token } = await requireConfiguredProject(companyId, projectId, userId);
    if (!itemId?.trim() || itemId.trim() === config.rootItemId) {
        throw httpError('Cannot delete the configured project root folder', 403);
    }

    await verifyProjectItem(config, itemId.trim(), token, 'id,name,parentReference');
    await graphDelete(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(itemId.trim())}`,
        token
    );
    await prisma.projectSharePointItem.deleteMany({
        where: { projectId, companyId, itemId: itemId.trim() },
    });
};

export const streamProjectSharePointItem = async (
    companyId: string,
    projectId: string,
    userId: string,
    itemId: string
): Promise<{ stream: Readable; name: string; mimeType: string; size?: number }> => {
    const { config, token } = await requireConfiguredProject(companyId, projectId, userId);
    const { item } = await verifyProjectItem(config, itemId.trim(), token, 'id,name,size,file,parentReference');

    const stream = await graphGetBinary<Readable>(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(item.id)}/content`,
        token,
        'stream'
    );
    return {
        stream,
        name: item.name || 'download',
        mimeType: item.file?.mimeType || 'application/octet-stream',
        size: typeof item.size === 'number' ? item.size : undefined,
    };
};

export const getProjectSharePointItemPreview = async (
    companyId: string,
    projectId: string,
    userId: string,
    itemId: string
) => {
    const { config, token } = await requireConfiguredProject(companyId, projectId, userId);
    const { item } = await verifyProjectItem(
        config,
        itemId.trim(),
        token,
        'id,name,size,file,parentReference,webUrl'
    );
    return buildDriveItemPreviewMeta(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(item.id)}`,
        item,
        token
    );
};

export const streamProjectSharePointItemPdf = async (
    companyId: string,
    projectId: string,
    userId: string,
    itemId: string
): Promise<{ stream: Readable; name: string }> => {
    const { config, token } = await requireConfiguredProject(companyId, projectId, userId);
    const { item } = await verifyProjectItem(config, itemId.trim(), token, 'id,name,file,parentReference');

    const ext = getFileExtension(item.name);
    if (!GRAPH_PDF_CONVERTIBLE_EXTENSIONS.has(ext)) {
        throw httpError('File type does not support Office PDF preview', 400);
    }

    const stream = await graphGetBinary<Readable>(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(item.id)}/content?format=pdf`,
        token,
        'stream'
    );
    const baseName = item.name ? item.name.replace(/\.[^.]+$/, '') : 'preview';
    return { stream, name: `${baseName}.pdf` };
};

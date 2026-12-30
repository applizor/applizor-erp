import { Readable } from 'stream';
import prisma from '../prisma/client';
import { graphGet, graphGetBinary, graphPost } from './graph.client';
import {
    getPortalMicrosoftGraphToken,
    PORTAL_MICROSOFT_NOT_CONNECTED_MESSAGE,
    type PortalMicrosoftOwner,
} from './graph-token.service';
import {
    assertItemInsideProjectRoot,
    buildDriveItemPreviewMeta,
    classifyPreviewKind,
    GRAPH_PDF_CONVERTIBLE_EXTENSIONS,
    normalizeSharePointPath,
    uploadDriveItemWithSession,
} from './sharepoint.service';
import { buildCreatableFileBuffer } from './sharepoint-file-template.service';
import { getProjectAccess, type ProjectAccess } from '../utils/portal-access';
import type { PortalActor } from '../utils/portal-access';

const httpError = (message: string, status: number): Error =>
    Object.assign(new Error(message), { status });

const assertSafeGraphId = (value: unknown, label: string): string => {
    const cleaned = typeof value === 'string' ? value.trim() : '';
    if (!cleaned || cleaned === '.' || cleaned === '..' || /[\\/]/.test(cleaned) || cleaned.includes('..')) {
        throw httpError(`Invalid ${label}`, 400);
    }
    return cleaned;
};

const toPortalOwner = (actor: PortalActor): PortalMicrosoftOwner => ({
    companyId: actor.companyId,
    actorType: actor.actorType,
    clientId: actor.clientId,
    memberId: actor.memberId,
});

export const findPortalConnectionForActor = async (actor: PortalActor) => {
    if (actor.actorType === 'client_member' && actor.memberId) {
        return prisma.portalMicrosoftConnection.findUnique({
            where: { clientTeamMemberId: actor.memberId },
        });
    }
    return prisma.portalMicrosoftConnection.findUnique({
        where: { clientId: actor.clientId },
    });
};

const requireProjectAndPortalToken = async (
    actor: PortalActor,
    projectId: string
): Promise<{ access: ProjectAccess; config: any; token: string }> => {
    const access = await getProjectAccess(actor, projectId);
    if (!access) {
        throw httpError('Project not found', 404);
    }

    const config = await prisma.projectSharePointConfig.findUnique({
        where: { projectId: access.project.id },
    });
    if (!config || !config.rootFolderPath || !config.driveId || !config.rootItemId) {
        throw httpError('SharePoint folder is not configured for this project', 400);
    }

    const token = await getPortalMicrosoftGraphToken(toPortalOwner(actor));
    return { access, config, token };
};

const verifyPortalProjectItem = async (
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

const mapGraphDriveEntry = (entry: any, parentItemId: string) => ({
    itemId: entry.id,
    parentItemId,
    name: entry.name,
    isFolder: Boolean(entry.folder),
    size: typeof entry.size === 'number' ? entry.size : null,
    mimeType: entry.file?.mimeType || null,
    previewKind: entry.folder ? null : classifyPreviewKind(entry.name, entry.file?.mimeType),
    webUrl: entry.webUrl || null,
    lastModifiedAt: entry.lastModifiedDateTime || null,
    lastModifiedBy: entry.lastModifiedBy?.user?.displayName || null,
});

const sortDriveItems = <T extends { isFolder: boolean; name: string }>(items: T[]): T[] =>
    [...items].sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name));

/**
 * Lists files inside the project's locked SharePoint root using EXCLUSIVELY the portal
 * user's own delegated Microsoft token. Microsoft Graph automatically restricts results
 * to folders/files granted to that external client or team member.
 */
export const listPortalProjectSharePointItems = async (
    actor: PortalActor,
    projectId: string,
    folderId?: string
) => {
    const access = await getProjectAccess(actor, projectId);
    if (!access) throw httpError('Project not found', 404);

    const config = await prisma.projectSharePointConfig.findUnique({
        where: { projectId: access.project.id },
    });
    if (!config || !config.rootFolderPath || !config.driveId || !config.rootItemId) {
        return { configured: false, connected: false, items: [], breadcrumbs: [] };
    }

    const conn = await findPortalConnectionForActor(actor);
    if (!conn || conn.companyId !== actor.companyId) {
        return {
            configured: true,
            connected: false,
            config: {
                rootFolderPath: config.rootFolderPath,
                driveName: config.driveName,
            },
            items: [],
            breadcrumbs: [],
        };
    }

    const token = await getPortalMicrosoftGraphToken(toPortalOwner(actor));
    const rootName = normalizeSharePointPath(config.rootFolderPath).split('/').pop() || 'Project SharePoint';
    const targetFolderId = folderId?.trim() || config.rootItemId;

    try {
        const { item: currentItem, relativePath } = await verifyPortalProjectItem(
            config,
            targetFolderId,
            token,
            'id,name,folder,parentReference,webUrl'
        );

        const childrenRes = await graphGet<{ value?: any[] }>(
            `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(targetFolderId)}/children`,
            token,
            {
                $select: 'id,name,size,file,folder,parentReference,webUrl,lastModifiedDateTime,lastModifiedBy',
                $top: 200,
            }
        );

        const items = sortDriveItems(
            (Array.isArray(childrenRes?.value) ? childrenRes.value : []).map((entry) =>
                mapGraphDriveEntry(entry, targetFolderId)
            )
        );

        const breadcrumbs: Array<{ id: string; name: string }> = [{ id: config.rootItemId, name: rootName }];
        if (targetFolderId !== config.rootItemId) {
            breadcrumbs.push({
                id: currentItem.id,
                name: currentItem.name || relativePath.split('/').pop() || 'Folder',
            });
        }

        return {
            configured: true,
            connected: true,
            microsoftEmail: conn.microsoftEmail,
            accessScope: 'root_or_subfolder',
            config: {
                rootFolderPath: config.rootFolderPath,
                driveName: config.driveName,
                webUrl: config.webUrl,
            },
            currentFolderId: targetFolderId,
            breadcrumbs,
            items,
        };
    } catch (err: any) {
        // Fallback when client was ONLY granted access to specific nested subfolders
        // inside rootFolderPath (so direct access to rootItemId itself returns 403/404):
        if (!folderId && (err?.status === 403 || err?.status === 404)) {
            const shared = await graphGet<{ value?: any[] }>('/me/drive/sharedWithMe', token, {
                $top: 100,
            }).catch(() => ({ value: [] }));

            const scopedItems: any[] = [];
            for (const entry of Array.isArray(shared?.value) ? shared.value : []) {
                const remote = entry?.remoteItem;
                if (!remote || !remote.id) continue;
                try {
                    assertItemInsideProjectRoot(remote, config);
                    scopedItems.push(mapGraphDriveEntry(remote, config.rootItemId));
                } catch {
                    // Outside this project's locked folder scope: silently ignored.
                }
            }

            return {
                configured: true,
                connected: true,
                microsoftEmail: conn.microsoftEmail,
                accessScope: 'shared_subitems',
                config: {
                    rootFolderPath: config.rootFolderPath,
                    driveName: config.driveName,
                    webUrl: config.webUrl,
                },
                currentFolderId: config.rootItemId,
                breadcrumbs: [{ id: config.rootItemId, name: rootName }],
                items: sortDriveItems(scopedItems),
            };
        }
        throw err;
    }
};

export const uploadPortalSharePointFile = async (
    actor: PortalActor,
    projectId: string,
    folderId: string | undefined,
    file: { buffer: Buffer; originalname: string; mimetype?: string }
) => {
    const { access, config, token } = await requireProjectAndPortalToken(actor, projectId);
    if (!access.isMainClient && !access.membership?.canUploadDocuments) {
        throw httpError('You do not have permission to upload documents to this project', 403);
    }

    const targetFolderId = folderId?.trim() || config.rootItemId;
    await verifyPortalProjectItem(config, targetFolderId, token, 'id,name,folder,parentReference');
    return uploadDriveItemWithSession(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(targetFolderId)}`,
        file.originalname,
        file.buffer,
        file.mimetype,
        token
    );
};

export const createPortalSharePointFile = async (
    actor: PortalActor,
    projectId: string,
    folderId: string | undefined,
    input: { name: unknown; fileType: unknown; content?: unknown }
) => {
    const { access, config, token } = await requireProjectAndPortalToken(actor, projectId);
    if (!access.isMainClient && !access.membership?.canUploadDocuments) {
        throw httpError('You do not have permission to create documents in this project', 403);
    }

    const targetFolderId = folderId?.trim() || config.rootItemId;
    await verifyPortalProjectItem(config, targetFolderId, token, 'id,name,folder,parentReference');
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
        previewKind: classifyPreviewKind(
            created?.name || generated.fileName,
            created?.file?.mimeType || generated.mimeType
        ),
    };
};

export const streamPortalSharePointItem = async (
    actor: PortalActor,
    projectId: string,
    itemId: string
): Promise<{ stream: Readable; name: string; mimeType: string }> => {
    const { config, token } = await requireProjectAndPortalToken(actor, projectId);
    const { item } = await verifyPortalProjectItem(
        config,
        itemId.trim(),
        token,
        'id,name,size,file,parentReference'
    );

    const stream = await graphGetBinary<Readable>(
        `/drives/${encodeURIComponent(config.driveId)}/items/${encodeURIComponent(item.id)}/content`,
        token,
        'stream'
    );
    return {
        stream,
        name: item.name || 'download',
        mimeType: item.file?.mimeType || 'application/octet-stream',
    };
};

export const getPortalSharePointItemPreview = async (
    actor: PortalActor,
    projectId: string,
    itemId: string
) => {
    const { config, token } = await requireProjectAndPortalToken(actor, projectId);
    const { item } = await verifyPortalProjectItem(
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

export const streamPortalSharePointItemPdf = async (
    actor: PortalActor,
    projectId: string,
    itemId: string
): Promise<{ stream: Readable; name: string }> => {
    const { config, token } = await requireProjectAndPortalToken(actor, projectId);
    const { item } = await verifyPortalProjectItem(
        config,
        itemId.trim(),
        token,
        'id,name,file,parentReference'
    );
    const ext = (item.name || '').split('.').pop()?.toLowerCase() || '';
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

export const getPortalTeamsOverview = async (actor: PortalActor) => {
    const conn = await findPortalConnectionForActor(actor);
    if (!conn || conn.companyId !== actor.companyId) {
        return { connected: false, microsoftEmail: '', teams: [], chats: [] };
    }

    const token = await getPortalMicrosoftGraphToken(toPortalOwner(actor));
    const joined = await graphGet<{ value?: any[] }>('/me/joinedTeams', token, {
        $select: 'id,displayName,description,webUrl',
        $top: 25,
    }).catch(() => ({ value: [] }));

    const teams = await Promise.all(
        (Array.isArray(joined?.value) ? joined.value : []).slice(0, 10).map(async (team) => {
            const chRes = await graphGet<{ value?: any[] }>(
                `/teams/${encodeURIComponent(team.id)}/channels`,
                token,
                { $select: 'id,displayName,description,membershipType,webUrl' }
            ).catch(() => ({ value: [] }));
            return {
                id: team.id,
                name: team.displayName || team.id,
                description: team.description || '',
                webUrl: team.webUrl || '',
                channels: (Array.isArray(chRes?.value) ? chRes.value : []).map((ch) => ({
                    id: ch.id,
                    name: ch.displayName || ch.id,
                    membershipType: ch.membershipType || 'standard',
                    webUrl: ch.webUrl || '',
                })),
            };
        })
    );

    const chatsRes = await graphGet<{ value?: any[] }>('/me/chats', token, {
        $top: 20,
        $expand: 'members',
    }).catch(() => ({ value: [] }));

    const chats = (Array.isArray(chatsRes?.value) ? chatsRes.value : []).map((chat) => ({
        id: chat.id,
        topic:
            chat.topic ||
            (Array.isArray(chat.members)
                ? chat.members
                      .map((m: any) => m.displayName)
                      .filter(Boolean)
                      .slice(0, 3)
                      .join(', ')
                : 'Teams Chat') ||
            'Teams Chat',
        chatType: chat.chatType || 'oneOnOne',
        webUrl: chat.webUrl || '',
        lastUpdatedDateTime: chat.lastUpdatedDateTime || null,
    }));

    return {
        connected: true,
        microsoftEmail: conn.microsoftEmail,
        microsoftUserId: conn.microsoftUserId || '',
        teams,
        chats,
        notConnectedMessage: PORTAL_MICROSOFT_NOT_CONNECTED_MESSAGE,
    };
};

export const getPortalTeamChannelMessages = async (
    actor: PortalActor,
    rawTeamId: unknown,
    rawChannelId: unknown
) => {
    const teamId = assertSafeGraphId(rawTeamId, 'teamId');
    const channelId = assertSafeGraphId(rawChannelId, 'channelId');
    const token = await getPortalMicrosoftGraphToken(toPortalOwner(actor));

    const data = await graphGet<{ value?: any[] }>(
        `/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages`,
        token,
        { $top: 25 }
    );

    return (Array.isArray(data?.value) ? data.value : []).map((msg) => ({
        id: msg.id,
        createdDateTime: msg.createdDateTime || null,
        fromName: msg.from?.user?.displayName || 'User',
        subject: msg.subject || '',
        bodyText: String(msg.body?.content || '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 500),
        webUrl: msg.webUrl || '',
    }));
};

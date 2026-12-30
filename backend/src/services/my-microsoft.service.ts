import { Readable } from 'stream';
import prisma from '../prisma/client';
import { resolveUserGraphContext } from './graph-token.service';
import { graphGet, graphGetBinary, graphPatch, graphPost } from './graph.client';
import {
    GRAPH_PDF_CONVERTIBLE_EXTENSIONS,
    buildDriveItemPreviewMeta,
    classifyPreviewKind,
    extractParentDrivePath,
    normalizeSharePointPath,
    uploadDriveItemWithSession,
} from './sharepoint.service';
import { buildCreatableFileBuffer } from './sharepoint-file-template.service';

export interface RequestUserIdentity {
    id: string;
    companyId: string;
    email: string;
}

const httpError = (message: string, status: number): Error =>
    Object.assign(new Error(message), { status });

const isGraphAuthError = (err: any): boolean =>
    err?.status === 403 ||
    err?.status === 401 ||
    /access is denied|access denied|insufficient privileges|missing role permissions/i.test(
        String(err?.message || '')
    );

const isAppOnlyPermissionError = (ctx: { mode: string }, err: any): boolean =>
    ctx.mode === 'app_only' && isGraphAuthError(err);

const isDelegatedPermissionError = (ctx: { mode: string }, err: any): boolean =>
    ctx.mode === 'delegated' && isGraphAuthError(err);

const assertSafeGraphId = (value: unknown, label: string): string => {
    const cleaned = typeof value === 'string' ? value.trim() : '';
    if (!cleaned || cleaned === '.' || cleaned === '..' || /[\\/]/.test(cleaned) || cleaned.includes('..')) {
        throw httpError(`Invalid ${label}`, 400);
    }
    return cleaned;
};

const encodeGraphSegments = (p: string): string =>
    normalizeSharePointPath(p)
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');

const getCanonicalPersonalItemPath = (item: any): string => {
    const parentPath = extractParentDrivePath(item?.parentReference?.path);
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    const combined = [parentPath, name].filter(Boolean).join('/');
    return combined ? normalizeSharePointPath(combined) : '';
};

const assertPersonalItemInsideLock = (
    item: any,
    personalFolderPath?: string | null
): void => {
    if (!item || typeof item !== 'object' || !item.id) {
        throw httpError('OneDrive item not found', 404);
    }
    if (!personalFolderPath || !personalFolderPath.trim()) return;

    const lockedRoot = normalizeSharePointPath(personalFolderPath);
    const parentPath = extractParentDrivePath(item.parentReference?.path);
    const itemPath = getCanonicalPersonalItemPath(item);

    const isRootItself = itemPath === lockedRoot;
    const isDescendant =
        parentPath === lockedRoot || parentPath.startsWith(`${lockedRoot}/`);

    if (!isRootItself && !isDescendant) {
        throw httpError('Requested item is outside personal folder lock', 403);
    }
};

const loadAssignedProjectFolders = async (reqUser: RequestUserIdentity) => {
    const emp = await prisma.employee.findFirst({
        where: { companyId: reqUser.companyId, userId: reqUser.id },
        select: { id: true },
    });
    if (!emp) return [];

    const memberships = await prisma.projectMember.findMany({
        where: { employeeId: emp.id },
        include: {
            project: {
                select: {
                    id: true,
                    name: true,
                    companyId: true,
                    sharePointConfig: {
                        select: {
                            rootFolderPath: true,
                            driveName: true,
                            webUrl: true,
                            accessMode: true,
                        },
                    },
                },
            },
        },
    });

    return (memberships || [])
        .filter((m) => m.project?.companyId === reqUser.companyId && m.project?.sharePointConfig?.rootFolderPath)
        .map((m) => ({
            projectId: m.project.id,
            projectName: m.project.name,
            rootFolderPath: m.project.sharePointConfig!.rootFolderPath,
            driveName: m.project.sharePointConfig!.driveName || 'SharePoint',
            accessMode: m.project.sharePointConfig!.accessMode,
            webUrl: m.project.sharePointConfig!.webUrl || null,
        }));
};

const requirePersonalDriveItem = async (
    reqUser: RequestUserIdentity,
    itemId: string,
    select = 'id,name,size,file,folder,parentReference,webUrl'
) => {
    const ctx = await resolveUserGraphContext(reqUser);
    if (!ctx) throw httpError('Microsoft 365 is not connected for your account', 400);

    const conn = await prisma.userMicrosoftConnection.findUnique({ where: { userId: reqUser.id } });
    const personalFolderPath = conn?.personalFolderPath || null;

    const item = await graphGet(
        `${ctx.userPrefix}/drive/items/${encodeURIComponent(itemId.trim())}`,
        ctx.accessToken,
        { $select: select }
    );
    assertPersonalItemInsideLock(item, personalFolderPath);
    return { ctx, item, personalFolderPath };
};

export const listMyOneDriveAndProjectFolders = async (
    reqUser: RequestUserIdentity,
    folderId?: string
) => {
    const assignedProjects = await loadAssignedProjectFolders(reqUser);
    const ctx = await resolveUserGraphContext(reqUser);
    if (!ctx) {
        return {
            connected: false,
            mode: 'none' as const,
            personalFolderPath: '',
            currentFolderId: null,
            breadcrumbs: [],
            items: [],
            assignedProjects,
        };
    }

    const conn = await prisma.userMicrosoftConnection.findUnique({ where: { userId: reqUser.id } });
    const personalFolderPath = conn?.personalFolderPath?.trim() || '';

    let rootMeta: any;
    let children: { value?: any[] };
    try {
        if (folderId?.trim()) {
            rootMeta = await graphGet(
                `${ctx.userPrefix}/drive/items/${encodeURIComponent(folderId.trim())}`,
                ctx.accessToken,
                { $select: 'id,name,folder,parentReference,webUrl' }
            );
            assertPersonalItemInsideLock(rootMeta, personalFolderPath);
        } else if (personalFolderPath) {
            try {
                rootMeta = await graphGet(
                    `${ctx.userPrefix}/drive/root:/${encodeGraphSegments(personalFolderPath)}`,
                    ctx.accessToken,
                    { $select: 'id,name,folder,parentReference,webUrl' }
                );
            } catch (lockErr: any) {
                if (
                    lockErr?.status === 404 ||
                    /resource could not be found|itemnotfound/i.test(String(lockErr?.message || ''))
                ) {
                    return {
                        connected: true,
                        mode: ctx.mode,
                        folderLockNotFound: true,
                        personalFolderPath,
                        currentFolderId: null,
                        breadcrumbs: [],
                        items: [],
                        assignedProjects,
                    };
                }
                throw lockErr;
            }
        } else {
            rootMeta = await graphGet(`${ctx.userPrefix}/drive/root`, ctx.accessToken, {
                $select: 'id,name,folder,parentReference,webUrl',
            });
        }

        children = await graphGet<{ value?: any[] }>(
            `${ctx.userPrefix}/drive/items/${encodeURIComponent(rootMeta.id)}/children`,
            ctx.accessToken,
            { $select: 'id,name,size,file,folder,parentReference,webUrl,lastModifiedDateTime', $top: 200 }
        );
    } catch (err: any) {
        if (isAppOnlyPermissionError(ctx, err)) {
            return {
                connected: true,
                mode: ctx.mode,
                requiresPersonalConnect: true,
                personalFolderPath,
                currentFolderId: null,
                breadcrumbs: [],
                items: [],
                assignedProjects,
            };
        }
        if (isDelegatedPermissionError(ctx, err)) {
            return {
                connected: true,
                mode: ctx.mode,
                needsReconsent: true,
                personalFolderPath,
                currentFolderId: null,
                breadcrumbs: [],
                items: [],
                assignedProjects,
            };
        }
        throw err;
    }

    const items = (Array.isArray(children?.value) ? children.value : [])
        .map((entry) => ({
            itemId: entry.id,
            parentItemId: rootMeta.id,
            name: entry.name,
            isFolder: Boolean(entry.folder),
            size: typeof entry.size === 'number' ? entry.size : null,
            mimeType: entry.file?.mimeType || null,
            previewKind: entry.folder ? null : classifyPreviewKind(entry.name, entry.file?.mimeType),
            webUrl: entry.webUrl || null,
            lastModifiedAt: entry.lastModifiedDateTime || null,
        }))
        .sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name));

    const rootLabel = personalFolderPath ? personalFolderPath.split('/').pop() || personalFolderPath : 'OneDrive';
    const breadcrumbs: Array<{ id: string; name: string }> = [{ id: rootMeta.id, name: rootLabel }];
    if (folderId?.trim() && rootMeta.name && rootMeta.name !== rootLabel) {
        breadcrumbs[0] = { id: '', name: rootLabel };
        breadcrumbs.push({ id: rootMeta.id, name: rootMeta.name });
    }

    return {
        connected: true,
        mode: ctx.mode,
        personalFolderPath,
        currentFolderId: rootMeta.id,
        breadcrumbs,
        items,
        assignedProjects,
    };
};

export const uploadMyOneDriveFile = async (
    reqUser: RequestUserIdentity,
    folderId: string | undefined,
    file: { buffer: Buffer; originalname: string; mimetype?: string }
) => {
    const ctx = await resolveUserGraphContext(reqUser);
    if (!ctx) throw httpError('Microsoft 365 is not connected for your account', 400);

    const conn = await prisma.userMicrosoftConnection.findUnique({ where: { userId: reqUser.id } });
    const personalFolderPath = conn?.personalFolderPath?.trim() || '';

    let targetFolderId = folderId?.trim();
    if (targetFolderId) {
        await requirePersonalDriveItem(reqUser, targetFolderId, 'id,name,folder,parentReference');
    } else if (personalFolderPath) {
        const locked = await graphGet(
            `${ctx.userPrefix}/drive/root:/${encodeGraphSegments(personalFolderPath)}`,
            ctx.accessToken,
            { $select: 'id' }
        );
        targetFolderId = locked.id;
    } else {
        const root = await graphGet(`${ctx.userPrefix}/drive/root`, ctx.accessToken, { $select: 'id' });
        targetFolderId = root.id;
    }

    return uploadDriveItemWithSession(
        `${ctx.userPrefix}/drive/items/${encodeURIComponent(targetFolderId!)}`,
        file.originalname,
        file.buffer,
        file.mimetype,
        ctx.accessToken
    );
};

export const createMyOneDriveFile = async (
    reqUser: RequestUserIdentity,
    folderId: string | undefined,
    input: { name: unknown; fileType: unknown; content?: unknown }
) => {
    const ctx = await resolveUserGraphContext(reqUser);
    if (!ctx) throw httpError('Microsoft 365 is not connected for your account', 400);

    const conn = await prisma.userMicrosoftConnection.findUnique({ where: { userId: reqUser.id } });
    const personalFolderPath = conn?.personalFolderPath?.trim() || '';

    let targetFolderId = folderId?.trim();
    if (targetFolderId) {
        await requirePersonalDriveItem(reqUser, targetFolderId, 'id,name,folder,parentReference');
    } else if (personalFolderPath) {
        const locked = await graphGet(
            `${ctx.userPrefix}/drive/root:/${encodeGraphSegments(personalFolderPath)}`,
            ctx.accessToken,
            { $select: 'id' }
        );
        targetFolderId = locked.id;
    } else {
        const root = await graphGet(`${ctx.userPrefix}/drive/root`, ctx.accessToken, { $select: 'id' });
        targetFolderId = root.id;
    }

    const generated = await buildCreatableFileBuffer(input.name, input.fileType, input.content);
    const created = await uploadDriveItemWithSession(
        `${ctx.userPrefix}/drive/items/${encodeURIComponent(targetFolderId!)}`,
        generated.fileName,
        generated.buffer,
        generated.mimeType,
        ctx.accessToken
    );
    return {
        ...created,
        itemId: created?.id,
        previewKind: classifyPreviewKind(created?.name || generated.fileName, created?.file?.mimeType || generated.mimeType),
    };
};

export const createMyOneDriveFolder = async (
    reqUser: RequestUserIdentity,
    parentFolderId: string | undefined,
    folderName: string
) => {
    const ctx = await resolveUserGraphContext(reqUser);
    if (!ctx) throw httpError('Microsoft 365 is not connected for your account', 400);

    const conn = await prisma.userMicrosoftConnection.findUnique({ where: { userId: reqUser.id } });
    const personalFolderPath = conn?.personalFolderPath?.trim() || '';

    let targetParentId = parentFolderId?.trim();
    if (targetParentId) {
        await requirePersonalDriveItem(reqUser, targetParentId, 'id,name,folder,parentReference');
    } else if (personalFolderPath) {
        const locked = await graphGet(
            `${ctx.userPrefix}/drive/root:/${encodeGraphSegments(personalFolderPath)}`,
            ctx.accessToken,
            { $select: 'id' }
        );
        targetParentId = locked.id;
    } else {
        const root = await graphGet(`${ctx.userPrefix}/drive/root`, ctx.accessToken, { $select: 'id' });
        targetParentId = root.id;
    }

    const cleanName = folderName?.trim().replace(/[\\/:*?"<>|]+/g, '-');
    if (!cleanName) throw httpError('Folder name is required', 400);

    return graphPost(`${ctx.userPrefix}/drive/items/${encodeURIComponent(targetParentId!)}/children`, ctx.accessToken, {
        name: cleanName,
        folder: {},
        '@microsoft.graph.conflictBehavior': 'rename',
    });
};

export const streamMyOneDriveFile = async (reqUser: RequestUserIdentity, itemId: string) => {
    const { ctx, item } = await requirePersonalDriveItem(reqUser, itemId);
    const stream = await graphGetBinary<Readable>(
        `${ctx.userPrefix}/drive/items/${encodeURIComponent(item.id)}/content`,
        ctx.accessToken,
        'stream'
    );
    return {
        stream,
        name: item.name || 'download',
        mimeType: item.file?.mimeType || 'application/octet-stream',
    };
};

export const getMyOneDriveItemPreview = async (reqUser: RequestUserIdentity, itemId: string) => {
    const { ctx, item } = await requirePersonalDriveItem(reqUser, itemId);
    return buildDriveItemPreviewMeta(
        `${ctx.userPrefix}/drive/items/${encodeURIComponent(item.id)}`,
        item,
        ctx.accessToken
    );
};

export const streamMyOneDriveItemPdf = async (reqUser: RequestUserIdentity, itemId: string) => {
    const { ctx, item } = await requirePersonalDriveItem(reqUser, itemId, 'id,name,file,parentReference');
    const dot = typeof item.name === 'string' ? item.name.lastIndexOf('.') : -1;
    const ext = dot >= 0 ? item.name.slice(dot + 1).trim().toLowerCase() : '';
    if (!GRAPH_PDF_CONVERTIBLE_EXTENSIONS.has(ext)) {
        throw httpError('File type does not support Office PDF preview', 400);
    }

    const stream = await graphGetBinary<Readable>(
        `${ctx.userPrefix}/drive/items/${encodeURIComponent(item.id)}/content?format=pdf`,
        ctx.accessToken,
        'stream'
    );
    const baseName = item.name ? item.name.replace(/\.[^.]+$/, '') : 'preview';
    return { stream, name: `${baseName}.pdf` };
};

export const getMyOutlookEvents = async (
    reqUser: RequestUserIdentity,
    startIso?: string,
    endIso?: string
) => {
    const ctx = await resolveUserGraphContext(reqUser);
    if (!ctx) return { connected: false, events: [] };

    const now = new Date();
    const startDateTime = startIso || new Date(now.getTime() - 7 * 86400_000).toISOString();
    const endDateTime = endIso || new Date(now.getTime() + 30 * 86400_000).toISOString();

    let data: { value?: any[] };
    try {
        data = await graphGet<{ value?: any[] }>(`${ctx.userPrefix}/calendarView`, ctx.accessToken, {
            startDateTime,
            endDateTime,
            $select: 'id,subject,start,end,isAllDay,location,webLink,isOnlineMeeting,onlineMeeting',
            $orderby: 'start/dateTime',
            $top: 50,
        });
    } catch (err: any) {
        if (isAppOnlyPermissionError(ctx, err)) {
            return { connected: true, mode: ctx.mode, requiresPersonalConnect: true, events: [] };
        }
        if (isDelegatedPermissionError(ctx, err)) {
            return { connected: true, mode: ctx.mode, needsReconsent: true, events: [] };
        }
        throw err;
    }

    const events = (Array.isArray(data?.value) ? data.value : []).map((ev) => ({
        id: ev.id,
        subject: ev.subject || '(No title)',
        start: ev.start,
        end: ev.end,
        isAllDay: Boolean(ev.isAllDay),
        location: ev.location?.displayName || '',
        webLink: ev.webLink || '',
        isOnlineMeeting: Boolean(ev.isOnlineMeeting),
        joinUrl: ev.onlineMeeting?.joinUrl || null,
    }));

    return { connected: true, mode: ctx.mode, events };
};

export const syncMyTasksToOutlook = async (
    reqUser: RequestUserIdentity
): Promise<{ synced: number; updated: number; failed: number }> => {
    const ctx = await resolveUserGraphContext(reqUser);
    if (!ctx) throw httpError('Microsoft 365 is not connected for your account', 400);

    const tasks = await prisma.task.findMany({
        where: {
            dueDate: { not: null },
            status: { notIn: ['done', 'completed', 'cancelled', 'canceled'] },
            OR: [
                { assignedToId: reqUser.id },
                { assignees: { some: { userId: reqUser.id } } },
            ],
            project: { companyId: reqUser.companyId },
        },
        select: { id: true, title: true, dueDate: true, projectId: true, project: { select: { name: true } } },
        orderBy: { dueDate: 'asc' },
        take: 100,
    });

    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const existingData = await graphGet<{ value?: any[] }>(`${ctx.userPrefix}/events`, ctx.accessToken, {
        $filter: "categories/any(c:c eq 'Applizor My Tasks')",
        $select: 'id,transactionId',
        $top: 200,
    }).catch(() => ({ value: [] }));

    const byTransactionId = new Map<string, string>();
    for (const ev of existingData?.value || []) {
        if (ev?.transactionId && ev?.id) byTransactionId.set(ev.transactionId, ev.id);
    }

    let synced = 0;
    let updated = 0;
    let failed = 0;

    for (const task of tasks) {
        if (!task.dueDate) continue;
        const txId = `applizor-user-task-${task.id}`;
        const startDay = new Date(
            Date.UTC(task.dueDate.getUTCFullYear(), task.dueDate.getUTCMonth(), task.dueDate.getUTCDate())
        );
        const endDay = new Date(startDay.getTime() + 86400_000);
        const payload = {
            subject: `[${task.project?.name || 'Task'}] ${task.title}`,
            bodyPreview: `${frontendUrl}/projects/${task.projectId}/tasks?taskId=${task.id}`,
            isAllDay: true,
            start: { dateTime: `${startDay.toISOString().slice(0, 10)}T00:00:00`, timeZone: 'UTC' },
            end: { dateTime: `${endDay.toISOString().slice(0, 10)}T00:00:00`, timeZone: 'UTC' },
            categories: ['Applizor My Tasks'],
            transactionId: txId,
        };

        try {
            const existingEventId = byTransactionId.get(txId);
            if (existingEventId) {
                await graphPatch(`${ctx.userPrefix}/events/${encodeURIComponent(existingEventId)}`, ctx.accessToken, payload);
                updated += 1;
            } else {
                await graphPost(`${ctx.userPrefix}/events`, ctx.accessToken, payload);
                synced += 1;
            }
        } catch {
            failed += 1;
        }
    }

    return { synced, updated, failed };
};

export const getMyOutlookMessages = async (
    reqUser: RequestUserIdentity
): Promise<{ available: boolean; reason?: string; needsReconsent?: boolean; messages: any[] }> => {
    const ctx = await resolveUserGraphContext(reqUser);
    if (!ctx || ctx.mode !== 'delegated') {
        return { available: false, reason: 'personal_connect_required', messages: [] };
    }

    let data: { value?: any[] };
    try {
        data = await graphGet<{ value?: any[] }>('/me/messages', ctx.accessToken, {
            $top: 20,
            $orderby: 'receivedDateTime desc',
            $select: 'id,subject,from,receivedDateTime,bodyPreview,isRead,webLink',
        });
    } catch (err: any) {
        if (isDelegatedPermissionError(ctx, err)) {
            return { available: false, reason: 'needs_reconsent', needsReconsent: true, messages: [] };
        }
        throw err;
    }

    const messages = (Array.isArray(data?.value) ? data.value : []).map((msg) => ({
        id: msg.id,
        subject: msg.subject || '(No subject)',
        fromName: msg.from?.emailAddress?.name || '',
        fromEmail: msg.from?.emailAddress?.address || '',
        receivedDateTime: msg.receivedDateTime || null,
        bodyPreview: msg.bodyPreview || '',
        isRead: Boolean(msg.isRead),
        webLink: msg.webLink || '',
    }));

    return { available: true, messages };
};

export const sendMyOutlookEmail = async (
    reqUser: RequestUserIdentity,
    input: { to: string; subject: string; bodyHtml: string }
): Promise<void> => {
    const ctx = await resolveUserGraphContext(reqUser);
    if (!ctx || ctx.mode !== 'delegated') {
        throw httpError('Connect your personal Microsoft 365 account to send emails from Outlook', 403);
    }

    const toList = (input.to || '')
        .split(/[,;]/)
        .map((s) => s.trim())
        .filter(Boolean);
    if (toList.length === 0) throw httpError('Recipient email is required', 400);
    if (!input.subject?.trim()) throw httpError('Subject is required', 400);

    await graphPost('/me/sendMail', ctx.accessToken, {
        message: {
            subject: input.subject.trim(),
            body: { contentType: 'HTML', content: input.bodyHtml || '' },
            toRecipients: toList.map((address) => ({ emailAddress: { address } })),
        },
        saveToSentItems: true,
    });
};

export const getMyTeamsOverview = async (
    reqUser: RequestUserIdentity
): Promise<{
    connected: boolean;
    mode?: string;
    requiresPersonalConnect?: boolean;
    needsReconsent?: boolean;
    teams: any[];
    chats: any[];
    canReadChats: boolean;
}> => {
    const ctx = await resolveUserGraphContext(reqUser);
    if (!ctx) return { connected: false, teams: [], chats: [], canReadChats: false };

    let joined: { value?: any[] };
    try {
        joined = await graphGet<{ value?: any[] }>(`${ctx.userPrefix}/joinedTeams`, ctx.accessToken, {
            $select: 'id,displayName,description,webUrl',
        });
    } catch (err: any) {
        if (isAppOnlyPermissionError(ctx, err)) {
            return {
                connected: true,
                mode: ctx.mode,
                requiresPersonalConnect: true,
                teams: [],
                chats: [],
                canReadChats: false,
            };
        }
        if (isDelegatedPermissionError(ctx, err)) {
            return {
                connected: true,
                mode: ctx.mode,
                needsReconsent: true,
                teams: [],
                chats: [],
                canReadChats: false,
            };
        }
        throw err;
    }
    const rawTeams = Array.isArray(joined?.value) ? joined.value : [];

    const teams = await Promise.all(
        rawTeams.slice(0, 10).map(async (team) => {
            const chRes = await graphGet<{ value?: any[] }>(
                `/teams/${encodeURIComponent(team.id)}/channels`,
                ctx.accessToken,
                { $select: 'id,displayName,description,membershipType,webUrl' }
            ).catch(() => ({ value: [] }));
            return {
                id: team.id,
                name: team.displayName || team.id,
                description: team.description || '',
                webUrl: team.webUrl || '',
                channels: (Array.isArray(chRes?.value) ? chRes.value : [])
                    .filter((ch) => ctx.mode === 'delegated' || (ch?.membershipType || 'standard') === 'standard')
                    .map((ch) => ({
                        id: ch.id,
                        name: ch.displayName || ch.id,
                        membershipType: ch.membershipType || 'standard',
                        webUrl: ch.webUrl || '',
                    })),
            };
        })
    );

    let chats: any[] = [];
    const canReadChats = ctx.mode === 'delegated';
    if (canReadChats) {
        const chatsRes = await graphGet<{ value?: any[] }>('/me/chats', ctx.accessToken, {
            $top: 20,
            $expand: 'members',
        }).catch(() => ({ value: [] }));
        chats = (Array.isArray(chatsRes?.value) ? chatsRes.value : []).map((chat) => ({
            id: chat.id,
            topic:
                chat.topic ||
                (Array.isArray(chat.members)
                    ? chat.members
                          .map((m: any) => m.displayName)
                          .filter(Boolean)
                          .slice(0, 3)
                          .join(', ')
                    : 'Direct chat'),
            chatType: chat.chatType || 'oneOnOne',
            lastUpdatedDateTime: chat.lastUpdatedDateTime || null,
            webUrl: chat.webUrl || '',
        }));
    }

    return { connected: true, mode: ctx.mode, teams, chats, canReadChats };
};

export const getMyTeamChannelMessages = async (
    reqUser: RequestUserIdentity,
    teamId: string,
    channelId: string
) => {
    const safeTeamId = assertSafeGraphId(teamId, 'teamId');
    const safeChannelId = assertSafeGraphId(channelId, 'channelId');

    const ctx = await resolveUserGraphContext(reqUser);
    if (!ctx) throw httpError('Microsoft 365 is not connected for your account', 400);

    if (ctx.mode === 'app_only') {
        const joined = await graphGet<{ value?: any[] }>(`${ctx.userPrefix}/joinedTeams`, ctx.accessToken, {
            $select: 'id',
        });
        const isJoined = (Array.isArray(joined?.value) ? joined.value : []).some((t) => t?.id === safeTeamId);
        if (!isJoined) {
            throw httpError('Access denied: you are not a member of this Team', 403);
        }

        const ch = await graphGet<any>(
            `/teams/${encodeURIComponent(safeTeamId)}/channels/${encodeURIComponent(safeChannelId)}`,
            ctx.accessToken,
            { $select: 'id,membershipType' }
        );
        if ((ch?.membershipType || 'standard') !== 'standard') {
            throw httpError(
                'Connect your personal Microsoft 365 account to view private or shared channel messages',
                403
            );
        }
    }

    const data = await graphGet<{ value?: any[] }>(
        `/teams/${encodeURIComponent(safeTeamId)}/channels/${encodeURIComponent(safeChannelId)}/messages`,
        ctx.accessToken,
        { $top: 15 }
    );
    return (Array.isArray(data?.value) ? data.value : []).map((m) => ({
        id: m.id,
        from: m.from?.user?.displayName || 'Teams User',
        createdDateTime: m.createdDateTime || null,
        summary: (m.body?.content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 260),
        webUrl: m.webUrl || '',
    }));
};

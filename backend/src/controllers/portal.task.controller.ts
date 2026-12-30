import { Response, Request } from 'express';
import { ClientAuthRequest } from '../middleware/client.auth';
import prisma from '../prisma/client';
import { NotificationService } from '../services/notification.service';
import { AutomationService } from '../services/automation.service';
import { StorageService } from '../services/storage.service';
import { getProjectAccess, ProjectAccess } from '../utils/portal-access';
import { resolveDefaultProjectStatusKey } from '../utils/project-status';
import { isTaskVisibleToPortal, portalTaskVisibilityWhere } from '../utils/task-visibility';
import { sendClientMemberTaskAssigned } from '../services/email.service';
import { mapCustomFieldValues } from '../services/custom-field.service';
import { TICKET_ATTACHMENT_DENIED_MIME_TYPES, TICKET_ATTACHMENT_EXTENSIONS } from '../utils/upload';
import {
    getUserTaskOrder,
    isPortalTaskOrderViewMode,
    normalizeTaskOrderScopeKey,
    saveUserTaskOrder,
    scopeKeyProjectId,
} from '../services/user-task-order.service';
import path from 'path';

const escapeHtml = (value: unknown): string =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch] as string));

const validatePortalTaskFile = (file: Express.Multer.File): string | null => {
    const ext = path.extname(file.originalname || '').slice(1).toLowerCase();
    if (!ext || !TICKET_ATTACHMENT_EXTENSIONS.includes(ext)) return 'File type not allowed';
    if (TICKET_ATTACHMENT_DENIED_MIME_TYPES.has((file.mimetype || '').toLowerCase())) return 'File type not allowed';
    return null;
};

const isTodoCategory = async (projectId: string, status?: string | null): Promise<boolean> => {
    if (!status) return false;
    const row = await prisma.projectStatus.findFirst({
        where: { projectId, key: status },
        select: { category: true },
    });
    if (row) return row.category === 'todo' || row.category === 'backlog';
    return status === 'todo' || status === 'backlog';
};

const sanitizePortalTask = (task: any) => {
    if (!task || typeof task !== 'object') return task;
    const {
        estimateHours: _eh,
        storyPoints: _sp,
        externalId: _eid,
        externalProvider: _ep,
        externalThreadId: _et,
        externalChannelId: _ec,
        outlookEventId: _oe,
        lastReminderAt: _lr,
        createdById: _cb,
        assignedToId: _at,
        ...safeTask
    } = task;
    return safeTask;
};

const ALLOWED_PRIORITIES = new Set(['low', 'medium', 'high', 'urgent', 'critical']);

const SAFE_PORTAL_TASK_PROJECT_SELECT = {
    id: true,
    name: true,
    status: true,
    currency: true,
} as const;

type ParsedClientAssigneeIds = { ok: true; ids?: string[] } | { ok: false };

/** P3b: unbounded list cap (additive `?limit`, array response unchanged). */
const parseListLimit = (raw: unknown, fallback: number, max: number): number => {
    const parsed = parseInt(String(raw ?? ''), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
    return Math.min(parsed, max);
};

/**
 * `clientAssigneeIds` body field ko validate karta hai.
 * - absent        -> { ok: true } (no change)
 * - invalid shape -> { ok: false } (caller 400)
 * - valid         -> { ok: true, ids: unique ids }
 */
const parseClientAssigneeIds = (raw: unknown): ParsedClientAssigneeIds => {
    if (raw === undefined) return { ok: true };
    if (!Array.isArray(raw) || raw.some((id) => typeof id !== 'string' || id.trim() === '')) {
        return { ok: false };
    }
    return { ok: true, ids: Array.from(new Set(raw as string[])) };
};

/** Har id us project ka ProjectClientMember hona chahiye (cross-project assign reject). */
const allClientAssigneesInProject = async (projectId: string, ids: string[]): Promise<boolean> => {
    if (ids.length === 0) return true;
    const rows = await prisma.projectClientMember.findMany({
        where: { projectId, clientTeamMemberId: { in: ids } },
        select: { clientTeamMemberId: true },
    });
    const found = new Set(rows.map((row) => row.clientTeamMemberId));
    return ids.every((id) => found.has(id));
};

/** Client assignee set manage karne ki permission: main client ya canManageTasks wala member. */
const canManageClientAssignees = (access: ProjectAccess): boolean =>
    access.isMainClient || !!access.membership?.canManageTasks;

/** Portal board status -> project workflow category (legacy 3-column compatibility). */
const PORTAL_STATUS_CATEGORY: Record<string, string> = {
    'todo': 'todo',
    'in-progress': 'in_progress',
    'done': 'done',
};

/**
 * Resolves a portal-supplied task status to a valid project status key:
 * - If the project defines custom `ProjectStatus` rows, accepts any exact `key` with
 *   `portalVisible: true` (rejecting hidden/unknown keys), OR maps legacy
 *   `'todo' | 'in-progress' | 'done'` to the first matching `portalVisible` row.
 * - If the project is legacy (0 `ProjectStatus` rows), allows `'todo' | 'in-progress' | 'review' | 'done'`.
 */
const resolvePortalStatusTarget = async (
    projectId: string,
    rawStatus: string,
): Promise<{ key?: string; error?: string }> => {
    const statuses =
        (await prisma.projectStatus.findMany({
            where: { projectId },
            orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
            select: { key: true, category: true, portalVisible: true },
        })) || [];

    if (statuses.length === 0) {
        if (['todo', 'in-progress', 'review', 'done'].includes(rawStatus)) {
            return { key: rawStatus };
        }
        return { error: 'Invalid status. Allowed: todo, in-progress, review, done' };
    }

    const exact = statuses.find((s) => s.key === rawStatus);
    if (exact) {
        if (!exact.portalVisible) {
            return { error: 'This workflow status is not visible in the client portal' };
        }
        return { key: exact.key };
    }

    const legacyCategory = PORTAL_STATUS_CATEGORY[rawStatus];
    if (legacyCategory) {
        const visibleInCat = statuses.find((s) => s.category === legacyCategory && s.portalVisible);
        if (visibleInCat) return { key: visibleInCat.key };
        const fallbackInCat = statuses.find((s) => s.category === legacyCategory);
        if (fallbackInCat) return { key: fallbackInCat.key };
        return { key: rawStatus };
    }

    return { error: 'Invalid status for this project workflow' };
};

/**
 * Portal status ko project ke ProjectStatus.key me map karta hai:
 * pehla *portal-visible* status (category match, order asc); visible na mile to
 * usi category ka pehla status; project ke zero status rows ho (legacy) to raw
 * portal status hi save hota hai.
 */
const mapPortalStatusToProjectStatus = async (projectId: string, portalStatus: string): Promise<string> => {
    const category = PORTAL_STATUS_CATEGORY[portalStatus];
    if (!category) return portalStatus;

    const visible = await prisma.projectStatus.findFirst({
        where: { projectId, category, portalVisible: true },
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        select: { key: true },
    });
    if (visible) return visible.key;

    // Visible row nahi mili: ya sab hidden hain, ya project legacy hai.
    const statuses = await prisma.projectStatus.findMany({
        where: { projectId },
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        select: { key: true, category: true },
    });
    if (statuses.length === 0) return portalStatus;
    return statuses.find((status) => status.category === category)?.key ?? portalStatus;
};

/**
 * Board list wala hi rule detail/comments/history par: hidden status ke task par
 * portal 404 deta hai. Legacy status (ProjectStatus row nahi) visible rehta hai.
 */
const isTaskStatusHiddenFromPortal = async (
    projectId: string,
    status: string | null | undefined,
): Promise<boolean> => {
    if (!status) return false;
    const row = await prisma.projectStatus.findFirst({
        where: { projectId, key: status },
        select: { portalVisible: true },
    });
    return row ? !row.portalVisible : false;
};

/** Email me dikhne wala assigner name (main client ya member). */
const assignedByNameFor = (req: ClientAuthRequest): string =>
    req.portalActor!.actorType === 'client_member'
        ? (req.clientTeamMember?.name || 'Client Team Member')
        : (req.client?.name || 'Client');

/**
 * Naye assigned client members ko assignment email + in-app Notification (P7 / Phase 2.5).
 * Fire-and-forget: email send request ko kabhi block ya fail nahi karta; notification
 * fail bhi ho to assignment rehti hai (createNotification khud swallow karta hai).
 */
const notifyNewClientAssignees = async (
    ids: string[],
    task: { id: string; title: string },
    project: { id: string; name: string },
    assignedByName: string,
    companyId: string,
): Promise<void> => {
    if (ids.length === 0) return;
    const members = await prisma.clientTeamMember.findMany({
        where: { id: { in: ids }, companyId },
        select: { id: true, name: true, email: true },
    });
    for (const member of members) {
        sendClientMemberTaskAssigned(
            { name: member.name, email: member.email },
            {
                taskTitle: task.title,
                projectName: project.name,
                assignedByName: assignedByName,
                projectId: project.id,
                taskId: task.id,
                companyId,
            },
        ).catch(console.error);

        // In-app notification: socket emit `client_member:{id}` room me
        // NotificationService.createNotification ke andar hota hai.
        // Ek member ka notification fail ho to baaki assignments/emails na rukein.
        try {
            await NotificationService.createNotification({
                companyId,
                clientTeamMemberId: member.id,
                title: 'Task assigned',
                message: `You were assigned "${task.title}" in ${project.name} by ${assignedByName}.`,
                type: 'task_assigned',
                link: `/portal/projects/${project.id}?taskId=${task.id}`,
            });
        } catch (notificationError) {
            console.error('Portal assignment notification error:', notificationError);
        }
    }
};

const notifyPortalCommentRecipients = async (params: {
    task: { id: string; title: string; projectId?: string | null; project?: { id: string; name: string; clientId?: string | null; companyId: string } | null };
    actor: NonNullable<ClientAuthRequest['portalActor']>;
    commenterName: string;
    content: string;
}): Promise<void> => {
    const { task, actor, commenterName, content } = params;
    const project = task.project;
    if (!project || !task.projectId) return;

    try {
        const link = `/portal/projects/${project.id}?taskId=${task.id}`;
        const plainPreview = String(content ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
        const bodyMsg = `${commenterName} commented on "${task.title}"${plainPreview ? `: ${plainPreview}` : '.'}`;

        // Notify main client when a client team member comments
        if (actor.actorType === 'client_member' && project.clientId) {
            await NotificationService.createNotification({
                companyId: project.companyId,
                clientId: project.clientId,
                title: 'New comment on task',
                message: bodyMsg,
                type: 'task_update',
                link,
            });
        }

        // Notify assigned active client team members (except sender)
        const assignees = await prisma.taskClientAssignee?.findMany?.({
            where: { taskId: task.id },
            select: { clientTeamMemberId: true },
        }) ?? [];

        for (const row of assignees) {
            if (!row?.clientTeamMemberId) continue;
            if (actor.actorType === 'client_member' && row.clientTeamMemberId === actor.memberId) continue;
            await NotificationService.createNotification({
                companyId: project.companyId,
                clientTeamMemberId: row.clientTeamMemberId,
                title: 'New comment on task',
                message: bodyMsg,
                type: 'task_update',
                link,
            });
        }
    } catch (error) {
        console.error('Portal comment recipient notification error:', error);
    }
};

/**
 * PM-4: portal issue create hone par project managers/admins ko in-app
 * notification (socket emit `NotificationService.createNotification` ke andar).
 * Same user ek hi baar; notification error issue creation ko fail nahi karta.
 */
const notifyProjectStaffOfPortalIssue = async (
    project: { id: string; name: string; companyId: string },
    task: { id: string; title: string; priority?: string | null },
): Promise<void> => {
    try {
        const members = await prisma.projectMember.findMany({
            where: { projectId: project.id, role: { in: ['manager', 'admin'] } },
            select: { employee: { select: { userId: true } } },
        });
        const userIds = Array.from(new Set(
            members
                .map((m) => m.employee?.userId)
                .filter((id): id is string => typeof id === 'string' && id.length > 0),
        ));

        for (const userId of userIds) {
            await NotificationService.createNotification({
                companyId: project.companyId,
                userId,
                title: 'New client issue',
                message: `"${task.title}" (${task.priority || 'medium'}) was reported by the client in ${project.name}.`,
                type: 'warning',
                link: `/projects/${project.id}/tasks?taskId=${task.id}`,
            });
        }
    } catch (error) {
        console.error('Portal issue staff notification error:', error);
    }
};

export const createPortalTask = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { projectId, title, description, priority, type, tags, clientAssigneeIds } = req.body || {};
        const clientId = req.clientId!;
        const actor = req.portalActor!;

        if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
            return res.status(400).json({ error: 'Project ID is required' });
        }
        if (!title || typeof title !== 'string' || !title.trim()) {
            return res.status(400).json({ error: 'Title is required' });
        }

        const access = await getProjectAccess(actor, projectId.trim());
        if (!access) {
            return res.status(403).json({ error: 'Access denied to this project' });
        }
        if (!access.isMainClient && !access.membership?.canManageTasks) {
            return res.status(403).json({ error: 'You do not have permission to create tasks in this project' });
        }

        const safePriority = typeof priority === 'string' && ALLOWED_PRIORITIES.has(priority.toLowerCase())
            ? priority.toLowerCase()
            : 'medium';

        if (req.files && Array.isArray(req.files) && req.files.length > 0) {
            if (!access.isMainClient && !access.membership?.canUploadDocuments) {
                return res.status(403).json({ error: 'You do not have permission to upload attachments' });
            }
            for (const file of req.files as Express.Multer.File[]) {
                const err = validatePortalTaskFile(file);
                if (err) return res.status(400).json({ error: err });
            }
        }

        const parsedAssigneeIds = parseClientAssigneeIds(clientAssigneeIds);
        if (!parsedAssigneeIds.ok) {
            return res.status(400).json({ error: 'clientAssigneeIds must be an array of member ids' });
        }
        const assigneeIds = parsedAssigneeIds.ids ?? [];
        if (assigneeIds.length > 0 && !(await allClientAssigneesInProject(access.project.id, assigneeIds))) {
            return res.status(400).json({ error: 'One or more client assignees are not members of this project' });
        }

        const taskType = type || 'issue';

        const task = await prisma.task.create({
            data: {
                projectId: access.project.id,
                title: title.trim(),
                description: typeof description === 'string' ? description : '',
                status: await resolveDefaultProjectStatusKey(access.project.id),
                priority: safePriority,
                type: taskType,
                visibility: 'client',
                tags: tags ? (Array.isArray(tags) ? tags : [tags]) : [],
                createdClientId: clientId,
                ...(assigneeIds.length > 0 && {
                    clientAssignees: {
                        create: assigneeIds.map((clientTeamMemberId) => ({ clientTeamMemberId })),
                    },
                }),
            },
            include: {
                clientAssignees: {
                    include: { clientTeamMember: { select: { id: true, name: true } } },
                },
            },
        });

        // Real-time Update
        NotificationService.emitProjectUpdate(projectId, 'TASK_CREATED', task, access.project.companyId);

        // PM-4: project managers/admins ko staff notification (title/priority/link).
        await notifyProjectStaffOfPortalIssue(access.project, task);

        // Naye client assignees ko assignment email (fire-and-forget, request block nahi hota).
        notifyNewClientAssignees(assigneeIds, task, access.project, assignedByNameFor(req), access.project.companyId)
            .catch((err) => console.error('Portal assignment email error:', err));

        // 3. Handle Attachments
        if (req.files && Array.isArray(req.files)) {
            const files = req.files as Express.Multer.File[];
            await Promise.all(files.map(async (file) => {
                const fileName = `tasks/${task.id}/${Date.now()}_${file.originalname.replace(/[^a-zA-Z0-9-_\.]/g, '_')}`;
                const fileUrl = await StorageService.uploadFile(file.buffer, fileName, file.mimetype);

                return prisma.document.create({
                    data: {
                        projectId: access.project.id,
                        taskId: task.id,
                        name: file.originalname,
                        type: 'task_attachment',
                        filePath: fileUrl,
                        fileSize: file.size,
                        mimeType: file.mimetype,
                        companyId: req.client.companyId,
                        clientId: clientId,
                        clientMemberId: actor.actorType === 'client_member' ? actor.memberId ?? null : null,
                    }
                });
            }));
        }

        // 4. Trigger Automation (Task Created)
        AutomationService.evaluateRules(projectId, 'TASK_CREATED', {
            taskId: task.id,
            projectId: projectId,
            taskTitle: task.title,
            companyId: req.client.companyId,
            description: task.description || undefined,
            priority: task.priority || undefined,
            type: task.type || undefined,
            creatorName: actor.actorType === 'client_member'
                ? (req.clientTeamMember?.name || 'Team Member')
                : req.client.name,
        }).catch(err => console.error('Portal automation error:', err));

        res.status(201).json(sanitizePortalTask(task));

    } catch (error) {
        console.error("Portal: Create Task Error", error);
        res.status(500).json({ error: 'Failed to create issue' });
    }
};

export const getPortalTasks = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { projectId, status, search } = req.query;

        if (!projectId) return res.status(400).json({ error: 'Project ID required' });

        const access = await getProjectAccess(req.portalActor!, String(projectId));
        if (!access) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const statuses = await prisma.projectStatus.findMany({
            where: { projectId: access.project.id },
            select: { key: true, portalVisible: true },
        });
        const hiddenStatusKeys = statuses.filter((s) => !s.portalVisible).map((s) => s.key);

        const where: any = {
            projectId: access.project.id,
            project: { companyId: access.project.companyId },
            ...(hiddenStatusKeys.length > 0 ? { status: { notIn: hiddenStatusKeys } } : {}),
            ...portalTaskVisibilityWhere(),
        };
        if (typeof status === 'string' && status && status !== 'all' && !hiddenStatusKeys.includes(status)) {
            where.status = status;
        }
        if (typeof search === 'string' && search.trim()) {
            where.title = { contains: search.trim(), mode: 'insensitive' };
        }

        const tasks = await prisma.task.findMany({
            where,
            include: {
                assignee: { select: { firstName: true } },
                assignees: { include: { user: { select: { id: true, firstName: true, lastName: true } } } },
                clientAssignees: {
                    include: { clientTeamMember: { select: { id: true, name: true } } },
                },
                _count: {
                    select: {
                        comments: { where: { isInternal: false } },
                        documents: true,
                    },
                },
            },
            orderBy: { createdAt: 'desc' },
            take: parseListLimit(req.query.limit, 200, 500),
        });

        res.json(tasks.map(sanitizePortalTask));
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch tasks' });
    }
};

export const updatePortalTask = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id: taskId } = req.params;
        const { title, description, status, position, clientAssigneeIds } = req.body;

        const parsedAssigneeIds = parseClientAssigneeIds(clientAssigneeIds);
        if (!parsedAssigneeIds.ok) {
            return res.status(400).json({ error: 'clientAssigneeIds must be an array of member ids' });
        }

        const task = await prisma.task.findUnique({
            where: { id: taskId },
            include: { project: true }
        });

        if (!task || !task.project) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const access = await getProjectAccess(req.portalActor!, task.projectId || '');
        if (!access) {
            return res.status(403).json({ error: 'Access denied' });
        }

        if (!isTaskVisibleToPortal(task)) {
            return res.status(404).json({ error: 'Task not found' });
        }
        if (await isTaskStatusHiddenFromPortal(access.project.id, task.status)) {
            return res.status(404).json({ error: 'Task not found' });
        }

        if (!canManageClientAssignees(access)) {
            return res.status(403).json({ error: 'You do not have permission to update tasks' });
        }

        if (parsedAssigneeIds.ids !== undefined && !(await allClientAssigneesInProject(access.project.id, parsedAssigneeIds.ids))) {
            return res.status(400).json({ error: 'One or more client assignees are not members of this project' });
        }

        const isEditingText = title !== undefined || description !== undefined;
        if (isEditingText && !(await isTodoCategory(access.project.id, task.status))) {
            return res.status(400).json({ error: 'Title and description can only be modified when task is in to do status' });
        }

        let parsedPosition: number | undefined;
        if (position !== undefined) {
            const p = Number(position);
            if (!Number.isFinite(p)) return res.status(400).json({ error: 'Invalid position value' });
            parsedPosition = p;
        }

        let mappedStatus: string | undefined;
        if (status !== undefined && status !== null) {
            const resolved = await resolvePortalStatusTarget(task.projectId!, String(status));
            if (resolved.error) return res.status(400).json({ error: resolved.error });
            mappedStatus = resolved.key;
        }

        // Replace client assignee set atomically before reading/emitting final task state
        let newlyAssignedIds: string[] = [];
        if (parsedAssigneeIds.ids !== undefined) {
            const existing = await prisma.taskClientAssignee.findMany({
                where: { taskId },
                select: { clientTeamMemberId: true },
            });
            const existingIds = new Set(existing.map((row) => row.clientTeamMemberId));
            newlyAssignedIds = parsedAssigneeIds.ids.filter((id) => !existingIds.has(id));

            const operations: any[] = [
                prisma.taskClientAssignee.deleteMany({ where: { taskId } }),
            ];
            if (parsedAssigneeIds.ids.length > 0) {
                operations.push(
                    prisma.taskClientAssignee.createMany({
                        data: parsedAssigneeIds.ids.map((clientTeamMemberId) => ({ taskId, clientTeamMemberId })),
                    })
                );
            }
            await prisma.$transaction(operations);
        }

        const updated = await prisma.task.update({
            where: { id: taskId },
            data: {
                title: title !== undefined ? String(title).trim() : undefined,
                description: description !== undefined ? String(description) : undefined,
                status: mappedStatus,
                position: parsedPosition,
            },
            include: {
                assignee: { select: { firstName: true } },
                assignees: { include: { user: { select: { id: true, firstName: true, lastName: true } } } },
                clientAssignees: {
                    include: { clientTeamMember: { select: { id: true, name: true } } },
                },
            },
        });

        // Notify Team
        NotificationService.emitProjectUpdate(task.projectId!, 'TASK_UPDATED', updated, access.project.companyId);

        if (mappedStatus && mappedStatus !== task.status) {
            const isMember = req.portalActor!.actorType === 'client_member';
            AutomationService.evaluateRules(task.projectId!, 'TASK_STATUS_CHANGE', {
                taskId,
                projectId: task.projectId!,
                oldStatus: task.status,
                newStatus: mappedStatus,
                taskTitle: updated.title,
                companyId: access.project.companyId,
                priority: updated.priority || undefined,
                type: updated.type || undefined,
                description: updated.description || undefined,
            }).catch((err) => console.error('Portal updateTask automation error:', err));

            await HistoryService.recordTaskChanges(
                taskId,
                task,
                { ...task, status: mappedStatus },
                req.clientId!,
                isMember ? 'client_member' : 'client',
                isMember ? req.portalActor!.memberId : undefined,
            );
        }

        // Sirf naye assigned members ko email (fire-and-forget).
        notifyNewClientAssignees(
            newlyAssignedIds,
            { id: taskId, title: title !== undefined ? title : task.title },
            access.project,
            assignedByNameFor(req),
            access.project.companyId,
        ).catch((err) => console.error('Portal assignment email error:', err));

        res.json(sanitizePortalTask(updated));
    } catch (error) {
        console.error("Portal: Update Task Error", error);
        res.status(500).json({ error: 'Failed to update task' });
    }
};

export const getPortalProjectMembers = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { projectId } = req.params;

        // Verify Access — main client => own project, member => member project
        const access = await getProjectAccess(req.portalActor!, projectId);

        if (!access) return res.status(403).json({ error: 'Access denied' });

        // Respect Project Settings Client Portal visibility toggle (default hidden)
        const projectConfig = await prisma.project.findFirst({
            where: { id: access.project.id },
            select: { settings: true },
        });
        if ((projectConfig?.settings as any)?.portal?.showDeliveryTeam !== true) {
            return res.json([]);
        }

        const members = await prisma.projectMember.findMany({
            where: { projectId: access.project.id },
            include: {
                employee: {
                    select: { id: true, userId: true, firstName: true, lastName: true }
                }
            }
        });

        const users = members.map(m => ({
            id: m.employee.userId || m.employee.id,
            firstName: m.employee.firstName,
            lastName: m.employee.lastName,
        }));
        res.json(users);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch members' });
    }
};

export const uploadPortalTaskDocument = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const clientId = req.clientId!;

        if (!req.files || !Array.isArray(req.files) || req.files.length === 0) {
            return res.status(400).json({ error: 'No files provided' });
        }

        const task = await prisma.task.findUnique({
            where: { id },
            include: { project: true }
        });

        if (!task) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const access = await getProjectAccess(req.portalActor!, task.projectId || '');
        if (!access) {
            return res.status(403).json({ error: 'Access denied' });
        }

        if (!isTaskVisibleToPortal(task)) {
            return res.status(404).json({ error: 'Task not found' });
        }
        if (await isTaskStatusHiddenFromPortal(access.project.id, task.status)) {
            return res.status(404).json({ error: 'Task not found' });
        }
        if (!access.isMainClient && !access.membership?.canUploadDocuments) {
            return res.status(403).json({ error: 'You do not have permission to upload documents to this task' });
        }

        const files = req.files as Express.Multer.File[];
        for (const file of files) {
            const err = validatePortalTaskFile(file);
            if (err) return res.status(400).json({ error: err });
        }
        const actor = req.portalActor!;
        const uploadedDocuments = await Promise.all(files.map(async (file) => {
            const fileName = `tasks/${task.id}/${Date.now()}_${file.originalname.replace(/[^a-zA-Z0-9-_\.]/g, '_')}`;
            const fileUrl = await StorageService.uploadFile(file.buffer, fileName, file.mimetype);

            return prisma.document.create({
                data: {
                    projectId: task.projectId!,
                    taskId: task.id,
                    name: file.originalname,
                    type: 'task_attachment',
                    filePath: fileUrl,
                    fileSize: file.size,
                    mimeType: file.mimetype,
                    companyId: req.client.companyId,
                    clientId: clientId,
                    clientMemberId: actor.actorType === 'client_member' ? actor.memberId ?? null : null,
                }
            });
        }));

        NotificationService.emitProjectUpdate(task.projectId!, 'TASK_UPDATED', task, access.project.companyId);

        res.status(201).json(uploadedDocuments);

    } catch (error) {
        console.error("Portal: Upload Task Document Error:", error);
        res.status(500).json({ error: 'Failed to upload document' });
    }
};

// ... (existing code)

export const getPortalTaskDetails = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;

        const task = await prisma.task.findUnique({
            where: { id },
            include: {
                project: { select: SAFE_PORTAL_TASK_PROJECT_SELECT },
                assignee: { select: { firstName: true, lastName: true } },
                assignees: { include: { user: { select: { id: true, firstName: true, lastName: true } } } },
                clientAssignees: {
                    include: { clientTeamMember: { select: { id: true, name: true } } },
                },
                documents: {
                    where: { type: 'task_attachment' },
                    select: {
                        id: true,
                        name: true,
                        type: true,
                        fileSize: true,
                        mimeType: true,
                        createdAt: true,
                        clientId: true,
                        clientMemberId: true,
                        uploadedById: true,
                    },
                },
                _count: {
                    select: {
                        comments: { where: { isInternal: false } },
                    },
                },
                customFieldValues: {
                    include: { definition: { select: { key: true, name: true, type: true } } },
                },
                checklistItems: {
                    select: { id: true, title: true, isDone: true, order: true },
                    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
                },
            },
        });

        if (!task) return res.status(404).json({ error: 'Task not found' });

        // Security Check: project access (main client => own, member => member project)
        const access = await getProjectAccess(req.portalActor!, task.projectId || '');
        if (!access) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Board list wala hi visibility rule: hidden status ka task by id bhi 404.
        if (await isTaskStatusHiddenFromPortal(access.project.id, task.status)) {
            return res.status(404).json({ error: 'Task not found' });
        }

        // Internal task portal par nahi (client-created task exception ke saath).
        if (!isTaskVisibleToPortal(task)) {
            return res.status(404).json({ error: 'Task not found' });
        }

        const {
            customFieldValues,
            checklistItems,
            ...taskRest
        } = sanitizePortalTask(task);
        const checklist = checklistItems || [];
        res.json({
            ...taskRest,
            customFields: mapCustomFieldValues(customFieldValues),
            checklist,
            checklistProgress: {
                done: checklist.filter((item: any) => item.isDone).length,
                total: checklist.length,
            },
        });
    } catch (error) {
        console.error("Portal: Get Task Details Error", error);
        res.status(500).json({ error: 'Failed to fetch task details' });
    }
};

export const addPortalComment = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params; // taskId
        const { content, parentId } = req.body;
        const clientId = req.clientId!;
        const actor = req.portalActor!;
        const isMember = actor.actorType === 'client_member';

        // Verify Task Access via Project
        const task = await prisma.task.findUnique({
            where: { id },
            include: { project: true }
        });

        if (!task) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const access = await getProjectAccess(req.portalActor!, task.projectId || '');
        if (!access) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Internal task portal par nahi (read paths wala hi visibility rule).
        if (!isTaskVisibleToPortal(task)) {
            return res.status(404).json({ error: 'Task not found' });
        }
        if (await isTaskStatusHiddenFromPortal(access.project.id, task.status)) {
            return res.status(404).json({ error: 'Task not found' });
        }
        if (!access.isMainClient && !access.membership?.canComment) {
            return res.status(403).json({ error: 'You do not have permission to comment on tasks' });
        }

        // Flatten logic: parent same task ka hi hona chahiye, aur root tak walk karo
        // (staff addComment wala validation, portal me bhi same).
        let finalParentId = parentId || null;
        if (finalParentId) {
            let cursor: any = await prisma.taskComment.findFirst({
                where: { id: finalParentId, taskId: id },
                select: { parentId: true }
            });
            if (!cursor) {
                return res.status(400).json({ error: 'Invalid parent comment' });
            }
            let guard = 0;
            while (cursor.parentId && guard++ < 50) {
                finalParentId = cursor.parentId;
                cursor = await prisma.taskComment.findFirst({
                    where: { id: cursor.parentId, taskId: id },
                    select: { parentId: true }
                });
                if (!cursor) break;
            }
        }

        const comment = await prisma.taskComment.create({
            data: {
                taskId: id,
                content,
                parentId: finalParentId,
                // Member authorship alag column me (clientId sirf main client ke liye).
                clientId: isMember ? null : clientId,
                clientMemberId: isMember ? actor.memberId ?? null : null,
                isInternal: false // Client comments are never internal
            },
            include: {
                client: { select: { name: true } },
                clientMember: { select: { name: true } },
                user: { select: { firstName: true, lastName: true } }
            }
        });

        // Notify Team
        NotificationService.emitProjectUpdate(task.projectId!, 'COMMENT_ADDED', { taskId: id, comment, task }, access.project.companyId);

        // Handle Mentions (Client mentioning Team) & portal teammate notifications
        const commenterName = isMember
            ? `${req.clientTeamMember?.name || 'Client Team Member'} (Client)`
            : `${req.client!.name} (Client)`;
        NotificationService.handleMentions(content, commenterName, task, task.project, task.project!.companyId);
        notifyPortalCommentRecipients({ task, actor, commenterName, content })
            .catch((err) => console.error('Portal comment notification error:', err));

        res.status(201).json(comment);
    } catch (error) {
        res.status(500).json({ error: 'Failed to add comment' });
    }
};

export const getPortalComments = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params; // taskId

        // Verify Task Access
        const task = await prisma.task.findUnique({
            where: { id },
            include: { project: true }
        });

        if (!task) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const access = await getProjectAccess(req.portalActor!, task.projectId || '');
        if (!access) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Hidden workflow status ke task ke comments bhi 404 (board parity).
        if (await isTaskStatusHiddenFromPortal(access.project.id, task.status)) {
            return res.status(404).json({ error: 'Task not found' });
        }

        if (!isTaskVisibleToPortal(task)) {
            return res.status(404).json({ error: 'Task not found' });
        }

        const comments = await prisma.taskComment.findMany({
            where: {
                taskId: id,
                // companyId AND defense-in-depth (P1 QA note).
                task: { project: { companyId: access.project.companyId } },
                parentId: null, // Only get top-level
                isInternal: false // Hide internal comments from clients
            },
            include: {
                user: { select: { firstName: true, lastName: true } },
                client: { select: { name: true } },
                clientMember: { select: { id: true, name: true } },
                replies: {
                    where: { isInternal: false }, // Also filter internal replies
                    include: {
                        user: { select: { firstName: true, lastName: true } },
                        client: { select: { name: true } },
                        clientMember: { select: { id: true, name: true } },
                    },
                    orderBy: { createdAt: 'asc' }
                }
            },
            orderBy: { createdAt: 'asc' }
        });

        res.json(comments);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch comments' });
    }
};

import { HistoryService } from '../services/history.service';

// ... (existing code)

export const updatePortalTaskStatus = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { action, reason } = req.body; // action: 'approve' | 'reject'
        const clientId = req.clientId!;
        const actor = req.portalActor!;
        const isMember = actor.actorType === 'client_member';

        const task = await prisma.task.findUnique({
            where: { id },
            include: {
                project: true,
                assignee: { select: { email: true } }
            }
        });

        if (!task) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const access = await getProjectAccess(req.portalActor!, task.projectId || '');
        if (!access) {
            return res.status(403).json({ error: 'Access denied' });
        }

        if (!isTaskVisibleToPortal(task)) {
            return res.status(404).json({ error: 'Task not found' });
        }
        if (await isTaskStatusHiddenFromPortal(access.project.id, task.status)) {
            return res.status(404).json({ error: 'Task not found' });
        }

        if (!canManageClientAssignees(access)) {
            return res.status(403).json({ error: 'You do not have permission to approve or reject tasks' });
        }

        let newStatus: string;
        if (action === 'approve') {
            newStatus = await mapPortalStatusToProjectStatus(task.projectId!, 'done');
            await prisma.task.update({
                where: { id },
                data: { status: newStatus }
            });
        } else if (action === 'reject') {
            if (!reason || typeof reason !== 'string' || !reason.trim()) {
                return res.status(400).json({ error: 'Rejection reason required' });
            }

            await prisma.taskComment.create({
                data: {
                    taskId: id,
                    content: `<strong>Changes Requested:</strong> ${escapeHtml(reason.trim())}`,
                    clientId: isMember ? null : clientId,
                    clientMemberId: isMember ? actor.memberId ?? null : null,
                    isInternal: false
                }
            });

            // 2. Set status back to in-progress (project workflow mapping ke saath)
            newStatus = await mapPortalStatusToProjectStatus(task.projectId!, 'in-progress');
            await prisma.task.update({
                where: { id },
                data: { status: newStatus }
            });
        } else {
            return res.status(400).json({ error: 'Invalid action' });
        }

        // Real-time Update
        NotificationService.emitProjectUpdate(task.projectId!, 'TASK_UPDATED', { ...task, status: newStatus }, access.project.companyId);

        // Trigger Automation
        if (task.status !== newStatus) {
            AutomationService.evaluateRules(task.projectId!, 'TASK_STATUS_CHANGE', {
                taskId: id,
                projectId: task.projectId!,
                oldStatus: task.status,
                newStatus: newStatus,
                taskTitle: task.title,
                assigneeEmail: task.assignee?.email || undefined,
                companyId: task.project!.companyId,
                priority: task.priority || undefined,
                type: task.type || undefined,
                description: task.description || undefined,
            }).catch(err => console.error('Portal status change automation error:', err));

            // Record History
            await HistoryService.recordTaskChanges(
                id,
                task,
                { ...task, status: newStatus },
                req.clientId!,
                isMember ? 'client_member' : 'client',
                isMember ? actor.memberId : undefined
            );
        }

        res.json({ message: 'Task updated successfully' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Failed to update status' });
    }
};

export const getPortalTaskHistory = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;

        // Verify Access
        const task = await prisma.task.findUnique({
            where: { id },
            include: { project: true }
        });

        if (!task) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const access = await getProjectAccess(req.portalActor!, task.projectId || '');
        if (!access) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Hidden workflow status ke task ki history bhi 404 (board parity).
        if (await isTaskStatusHiddenFromPortal(access.project.id, task.status)) {
            return res.status(404).json({ error: 'Task not found' });
        }

        if (!isTaskVisibleToPortal(task)) {
            return res.status(404).json({ error: 'Task not found' });
        }

        const history = await prisma.taskHistory.findMany({
            where: {
                taskId: id,
                // companyId AND defense-in-depth (P1 QA note).
                task: { project: { companyId: access.project.companyId } }
            },
            include: {
                user: { select: { firstName: true } },
                client: { select: { name: true } },
                clientMember: { select: { id: true, name: true } },
            },
            orderBy: { createdAt: 'desc' }
        });
        res.json(history);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch history' });
    }
};

// --- Checklists (P3 item 27) ---
// Portal custom fields read-only hain; checklist writes sirf main client ya
// canManageTasks wala team member kar sakta hai.

const MAX_CHECKLIST_TITLE = 500;

const parseChecklistTitle = (raw: unknown): { value?: string; error?: string } => {
    if (typeof raw !== 'string' || raw.trim() === '') return { error: 'Title is required' };
    if (raw.trim().length > MAX_CHECKLIST_TITLE) {
        return { error: `Title must be at most ${MAX_CHECKLIST_TITLE} characters` };
    }
    return { value: raw.trim() };
};

const parseChecklistOrder = (raw: unknown): { value?: number; error?: string } => {
    if (raw === undefined) return {};
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isInteger(num) || num < 0) return { error: 'order must be a non-negative integer' };
    return { value: num };
};

/**
 * Portal checklist gate: task access + portal visibility + write permission
 * (main client ya canManageTasks member).
 */
const getPortalChecklistTask = async (
    req: ClientAuthRequest,
    taskId: string,
): Promise<{ task?: any; access?: ProjectAccess; status?: number; error?: string }> => {
    const task = await prisma.task.findUnique({ where: { id: taskId }, include: { project: true } });
    if (!task || !task.project) return { status: 403, error: 'Access denied' };

    const access = await getProjectAccess(req.portalActor!, task.projectId || '');
    if (!access) return { status: 403, error: 'Access denied' };

    if (await isTaskStatusHiddenFromPortal(access.project.id, task.status)) {
        return { status: 404, error: 'Task not found' };
    }
    if (!isTaskVisibleToPortal(task)) {
        return { status: 404, error: 'Task not found' };
    }
    if (!(access.isMainClient || !!access.membership?.canManageTasks)) {
        return { status: 403, error: 'You do not have permission to manage task checklist' };
    }
    return { task, access };
};

/** POST /api/portal/tasks/:id/checklist {title} */
export const addPortalChecklistItem = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const title = parseChecklistTitle(req.body?.title);
        if (title.error) return res.status(400).json({ error: title.error });

        const gate = await getPortalChecklistTask(req, id);
        if (gate.error) return res.status(gate.status!).json({ error: gate.error });

        const maxOrder = await prisma.taskChecklistItem.aggregate({
            where: { taskId: id },
            _max: { order: true },
        });
        const order = ((maxOrder as any)?._max?.order ?? -1) + 1;

        const item = await prisma.taskChecklistItem.create({
            data: { taskId: id, title: title.value!, order },
        });
        res.status(201).json(item);
    } catch (error) {
        console.error('Portal: Add Checklist Item Error', error);
        res.status(500).json({ error: 'Failed to add checklist item' });
    }
};

/** PUT /api/portal/tasks/:id/checklist/:itemId {title?, isDone?, order?} */
export const updatePortalChecklistItem = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id, itemId } = req.params;

        const gate = await getPortalChecklistTask(req, id);
        if (gate.error) return res.status(gate.status!).json({ error: gate.error });

        const item = await prisma.taskChecklistItem.findFirst({ where: { id: itemId, taskId: id } });
        if (!item) return res.status(404).json({ error: 'Checklist item not found' });

        const data: any = {};
        if (req.body?.title !== undefined) {
            const title = parseChecklistTitle(req.body.title);
            if (title.error) return res.status(400).json({ error: title.error });
            data.title = title.value;
        }
        if (req.body?.isDone !== undefined) {
            if (typeof req.body.isDone !== 'boolean') {
                return res.status(400).json({ error: 'isDone must be a boolean' });
            }
            data.isDone = req.body.isDone;
        }
        const order = parseChecklistOrder(req.body?.order);
        if (order.error) return res.status(400).json({ error: order.error });
        if (order.value !== undefined) data.order = order.value;

        if (Object.keys(data).length === 0) {
            return res.status(400).json({ error: 'No valid fields to update' });
        }

        const updated = await prisma.taskChecklistItem.update({ where: { id: itemId }, data });
        res.json(updated);
    } catch (error) {
        console.error('Portal: Update Checklist Item Error', error);
        res.status(500).json({ error: 'Failed to update checklist item' });
    }
};

/** DELETE /api/portal/tasks/:id/checklist/:itemId */
export const deletePortalChecklistItem = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id, itemId } = req.params;

        const gate = await getPortalChecklistTask(req, id);
        if (gate.error) return res.status(gate.status!).json({ error: gate.error });

        const item = await prisma.taskChecklistItem.findFirst({ where: { id: itemId, taskId: id } });
        if (!item) return res.status(404).json({ error: 'Checklist item not found' });

        await prisma.taskChecklistItem.delete({ where: { id: itemId } });
        res.json({ deleted: true, id: itemId });
    } catch (error) {
        console.error('Portal: Delete Checklist Item Error', error);
        res.status(500).json({ error: 'Failed to delete checklist item' });
    }
};

function portalOrderActorKey(actor: NonNullable<ClientAuthRequest['portalActor']>): string {
    return actor.actorType === 'client_member' && actor.memberId
        ? `client_member:${actor.memberId}`
        : `client:${actor.clientId}`;
}

/** Per-actor portal task ordering (isolated per client / client team member + project + board/table). */
export const getPortalTaskUserOrder = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const scopeKey = normalizeTaskOrderScopeKey(req.query.scopeKey);
        const viewMode = req.query.viewMode;
        const projectId = scopeKey ? scopeKeyProjectId(scopeKey) : null;
        if (!scopeKey || !projectId || !isPortalTaskOrderViewMode(viewMode)) {
            return res.status(400).json({ error: 'Valid project scopeKey and viewMode are required' });
        }

        const access = await getProjectAccess(actor, projectId);
        if (!access) return res.status(403).json({ error: 'Access denied' });

        const result = await getUserTaskOrder({
            companyId: access.project.companyId,
            actorKey: portalOrderActorKey(actor),
            scopeKey,
            viewMode,
        });
        res.json(result);
    } catch (error) {
        console.error('Portal: Get Task User Order Error', error);
        res.status(500).json({ error: 'Failed to fetch task order preferences' });
    }
};

export const putPortalTaskUserOrder = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const scopeKey = normalizeTaskOrderScopeKey(req.body?.scopeKey);
        const viewMode = req.body?.viewMode;
        const projectId = scopeKey ? scopeKeyProjectId(scopeKey) : null;
        if (!scopeKey || !projectId || !isPortalTaskOrderViewMode(viewMode)) {
            return res.status(400).json({ error: 'Valid project scopeKey and viewMode are required' });
        }

        const access = await getProjectAccess(actor, projectId);
        if (!access) return res.status(403).json({ error: 'Access denied' });

        const result = await saveUserTaskOrder({
            companyId: access.project.companyId,
            actorKey: portalOrderActorKey(actor),
            scopeKey,
            viewMode,
            rawState: req.body?.state ?? req.body,
        });
        res.json(result);
    } catch (error) {
        console.error('Portal: Save Task User Order Error', error);
        res.status(500).json({ error: 'Failed to save task order preferences' });
    }
};

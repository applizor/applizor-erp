import { Response } from 'express';
import Papa from 'papaparse';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';
import { AutomationService } from '../services/automation.service';
import { HistoryService } from '../services/history.service';
import { NotificationService } from '../services/notification.service';
import { StorageService } from '../services/storage.service';
import { TeamsService } from '../services/teams.service';
import { recordProjectActivity } from '../services/project-activity.service';
import { resolveDefaultProjectStatusKey } from '../utils/project-status';
import { isTaskVisibleToPortal, parseTaskVisibility } from '../utils/task-visibility';
import { escapeCsvFormula, hasNulByte, stripCsvBom, withCsvBom } from '../utils/csv';
import {
    ValidatedCustomFieldValue,
    getTaskCustomFieldValueMap,
    mapCustomFieldValues,
    upsertTaskCustomFieldValues,
    validateCustomFieldValues,
} from '../services/custom-field.service';
import {
    getUserTaskOrder,
    isStaffTaskOrderViewMode,
    normalizeTaskOrderScopeKey,
    saveUserTaskOrder,
    scopeKeyProjectId,
} from '../services/user-task-order.service';

/** Allowed kanban / board statuses for ProjectTask */
export const TASK_STATUSES = ['todo', 'in-progress', 'review', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

function isValidTaskStatus(status: unknown): status is TaskStatus {
    return typeof status === 'string' && (TASK_STATUSES as readonly string[]).includes(status);
}

/** Legacy status drift: 'completed' canonical 'done' me normalize hota hai (writers ke liye). */
export function normalizeTaskStatus(status: unknown): unknown {
    return status === 'completed' ? 'done' : status;
}

/**
 * Custom workflow: project task ka status us project ke ProjectStatus.key me
 * hona chahiye. Project ke paas koi status row na ho (legacy) ya task standalone
 * ho (projectId null) to purana TASK_STATUSES fallback.
 */
async function getProjectStatusKeys(projectId: string): Promise<string[]> {
    const rows = await prisma.projectStatus.findMany({
        where: { projectId },
        orderBy: [{ order: 'asc' }],
        select: { key: true },
    });
    return rows.map((row) => row.key);
}

async function validateTaskStatusInScope(
    projectId: string | null | undefined,
    rawStatus: unknown
): Promise<{ error?: string; status?: string }> {
    if (rawStatus === undefined || rawStatus === null) return {};
    const status = normalizeTaskStatus(rawStatus);
    if (typeof status !== 'string' || status === '') {
        return { error: `Invalid status. Allowed: ${TASK_STATUSES.join(', ')}` };
    }
    if (projectId) {
        const keys = await getProjectStatusKeys(projectId);
        if (keys.length > 0) {
            return keys.includes(status)
                ? { status }
                : { error: `Invalid status. Allowed: ${keys.join(', ')}` };
        }
    }
    return isValidTaskStatus(status)
        ? { status }
        : { error: `Invalid status. Allowed: ${TASK_STATUSES.join(', ')}` };
}

/**
 * P3a item 2: estimateHours validation (Decimal(6,2) => 0..9999.99, 2dp).
 * undefined = field absent (no change), null/'' = clear.
 */
const MAX_ESTIMATE_HOURS = 9999.99;
function parseEstimateHours(raw: unknown): { value?: number | null; error?: string } {
    if (raw === undefined) return {};
    if (raw === null || raw === '') return { value: null };
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(num) || num < 0 || num > MAX_ESTIMATE_HOURS) {
        return { error: `Invalid estimateHours. Allowed: 0 - ${MAX_ESTIMATE_HOURS}` };
    }
    return { value: Math.round(num * 100) / 100 };
}

/**
 * P3b: unbounded lists ke liye additive `?limit` cap. Response shape array hi
 * rehta hai (backward-compatible).
 */
function parseListLimit(raw: unknown, fallback: number, max: number): number {
    const parsed = parseInt(String(raw ?? ''), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
    return Math.min(parsed, max);
}

/** TaskLink relation types (P3a item 1). */
export const TASK_LINK_RELATION_TYPES = ['blocks', 'blocked_by', 'relates_to', 'duplicates'] as const;
export type TaskLinkRelationType = (typeof TASK_LINK_RELATION_TYPES)[number];

function isValidLinkRelationType(value: unknown): value is TaskLinkRelationType {
    return typeof value === 'string' && (TASK_LINK_RELATION_TYPES as readonly string[]).includes(value);
}

/**
 * Blocker math (P3a item 1). Link row: sourceId = task in URL, targetId = linked task.
 * - `blocked_by`: source is blocked by target  -> target is the blocker.
 * - `blocks`:     source blocks target         -> target is blocked by source.
 * Blocker sirf tab ginta hai jab blocker task `done` na ho.
 */
function computeBlockerCount(linksAsSource: any[] = [], linksAsTarget: any[] = []): number {
    let count = 0;
    for (const link of linksAsSource) {
        if (link?.relationType === 'blocked_by' && link.targetTask?.status !== 'done') count++;
    }
    for (const link of linksAsTarget) {
        if (link?.relationType === 'blocks' && link.sourceTask?.status !== 'done') count++;
    }
    return count;
}

/**
 * Normalized blocking graph (QA fix): semantic edge a -> b ("a blocks b") exists if
 *   (sourceId=a, targetId=b, blocks)  OR  (sourceId=b, targetId=a, blocked_by).
 * BFS from `start`; true agar `goal` reachable hai.
 */
async function hasBlockingPath(start: string, goal: string): Promise<boolean> {
    const seen = new Set<string>([start]);
    let frontier = [start];
    while (frontier.length > 0) {
        const [blockRows, blockedByRows] = await Promise.all([
            prisma.taskLink.findMany({
                where: { sourceId: { in: frontier }, relationType: 'blocks' },
                select: { targetId: true },
            }),
            prisma.taskLink.findMany({
                where: { targetId: { in: frontier }, relationType: 'blocked_by' },
                select: { sourceId: true },
            }),
        ]);
        const neighbours = [
            ...blockRows.map(row => row.targetId),
            ...blockedByRows.map(row => row.sourceId),
        ];
        const next: string[] = [];
        for (const neighbour of neighbours) {
            if (neighbour === goal) return true;
            if (!seen.has(neighbour)) {
                seen.add(neighbour);
                next.push(neighbour);
            }
        }
        frontier = next;
    }
    return false;
}

/**
 * Task mutation scope guard (QA fix) — same rules as updateTask: all scopE ya
 * project manager bypass; warna owned (assignee/standalone) ya added (creator).
 */
async function assertTaskUpdateScope(req: AuthRequest, task: any): Promise<string | null> {
    const scope: any = PermissionService.getPermissionScope(req.user, 'ProjectTask', 'update');
    const userId = req.user!.id;
    const isPM = task.projectId ? await PermissionService.isProjectManager(userId, task.projectId) : false;
    if (scope?.all || isPM) return null;

    const assigneeIds = new Set<string>([
        ...(task.assignedToId ? [task.assignedToId] : []),
        ...((task.assignees || []).map((a: any) => a.userId)),
    ]);
    const isAssigned = assigneeIds.has(userId);
    const isCreator = task.createdById === userId;

    const canEditOwned = scope?.owned && (isAssigned || !task.projectId);
    const canEditAdded = scope?.added && (isCreator || !task.projectId);
    if (canEditOwned || canEditAdded) return null;
    return 'Access denied: You do not have permission to update this task';
}

/** Assignee userIds caller company ke users hi ho sakte hain (FK 500 ki jagah 400). */
async function validateAssigneeIds(assigneeIds: string[], companyId: string): Promise<string | null> {
    if (assigneeIds.length === 0) return null;
    if (!assigneeIds.every(id => typeof id === 'string' && id.trim().length > 0)) {
        return 'Invalid assignee id';
    }
    const uniqueIds = [...new Set(assigneeIds)];
    const users = await prisma.user.findMany({
        where: { id: { in: uniqueIds }, companyId },
        select: { id: true }
    });
    if (users.length !== uniqueIds.length) {
        return 'Invalid assignee: user not found in your company';
    }
    return null;
}

/**
 * `clientAssigneeIds` body field (array ya JSON string) ko parse karta hai.
 * - absent/empty -> undefined (no change)
 * - invalid shape -> null (caller 400)
 * - valid -> unique ClientTeamMember ids
 */
function parseClientAssigneeIds(raw: unknown): string[] | undefined | null {
    if (raw === undefined || raw === null || raw === '') return undefined;
    let value: unknown = raw;
    if (typeof raw === 'string') {
        try {
            value = JSON.parse(raw);
        } catch {
            return null;
        }
    }
    if (!Array.isArray(value) || value.some(id => typeof id !== 'string' || id.trim() === '')) {
        return null;
    }
    return Array.from(new Set(value as string[]));
}

/**
 * Har client assignee us project ka ProjectClientMember hona chahiye aur
 * client team member caller company ka (cross-project/cross-tenant reject).
 */
async function validateClientAssigneeIds(ids: string[], projectId: string | null, companyId: string): Promise<string | null> {
    if (ids.length === 0) return null;
    if (!projectId) return 'Client assignees require a project';
    const rows = await prisma.projectClientMember.findMany({
        where: { projectId, clientTeamMemberId: { in: ids }, clientTeamMember: { companyId } },
        select: { clientTeamMemberId: true },
    });
    const found = new Set(rows.map(row => row.clientTeamMemberId));
    if (!ids.every(id => found.has(id))) {
        return 'Invalid client assignee: member not found in this project';
    }
    return null;
}

/** Assignee ko bhejne wali info (in-app + email). */
type TaskAssigneeNotifyInfo = { email?: string; name?: string };

/**
 * PM-4: assignment par default in-app + email notification — automation rule
 * ki zaroorat ke bina. Caller sirf *naye* assignees deta hai (dedupe wahan).
 * Email/notification errors task request ko kabhi fail nahi karte.
 */
async function notifyNewTaskAssignees(params: {
    companyId: string;
    task: {
        id: string; title: string; projectId?: string | null;
        priority?: string | null; status?: string | null;
        dueDate?: Date | null; description?: string | null;
    };
    assignees: Map<string, TaskAssigneeNotifyInfo>;
}): Promise<void> {
    const { companyId, task, assignees } = params;
    if (assignees.size === 0) return;

    try {
        let project: { id: string; name: string; companyId: string } | null = null;
        if (task.projectId) {
            project = await prisma.project.findFirst({
                where: { id: task.projectId, companyId },
                select: { id: true, name: true, companyId: true },
            });
        }

        const link = task.projectId
            ? `/projects/${task.projectId}/tasks?taskId=${task.id}`
            : `/tasks?taskId=${task.id}`;

        // Email service lazy load (standalone task par bhi bhejna hai).
        const { notifyTaskAssigned } = await import('../services/email.service');

        for (const [userId, info] of assignees) {
            await NotificationService.createNotification({
                companyId,
                userId,
                title: 'New Task Assigned',
                message: `You have been assigned to "${task.title}"${project ? ` in ${project.name}` : ''}.`,
                type: 'task_assigned',
                link,
            });

            if (info.email) {
                // Promise.resolve: agar email service mock/edge par non-promise de
                // to bhi .catch safe rahe.
                Promise.resolve(notifyTaskAssigned(
                    info.email,
                    {
                        id: task.id,
                        title: task.title,
                        description: task.description || '',
                        priority: task.priority || 'medium',
                        status: task.status || 'todo',
                        dueDate: task.dueDate || null,
                    },
                    // Standalone task: project context nahi hota, email template
                    // empty project id par /tasks?taskId= deep link use karta hai.
                    project || { id: '', name: 'Task', companyId },
                )).catch((error: any) => console.error('Task assignment email error:', error));
            }
        }
    } catch (error) {
        console.error('Task assignment notification error:', error);
    }
}

/**
 * Notify client portal users (main Client + assigned/eligible ClientTeamMembers)
 * when a portal-visible task receives client assignees, enters a review status,
 * or gets a public comment. Optional-chained against partial unit test mocks.
 */
async function notifyPortalUsersForTaskEvent(params: {
    companyId: string;
    projectId?: string | null;
    task: {
        id: string;
        title: string;
        visibility?: string | null;
        createdClientId?: string | null;
    };
    kind: 'assigned' | 'review' | 'comment';
    targetMemberIds?: string[];
    includeMainClient?: boolean;
    title: string;
    message: string;
    type?: 'info' | 'warning' | 'task_assigned' | 'task_update';
}): Promise<void> {
    const { companyId, projectId, task, targetMemberIds, includeMainClient, title, message, type } = params;
    if (!projectId) return;
    try {
        const link = `/portal/projects/${projectId}?taskId=${task.id}`;
        const notifiedMembers = new Set<string>();

        if (Array.isArray(targetMemberIds) && targetMemberIds.length > 0) {
            const members = (await prisma.clientTeamMember?.findMany?.({
                where: { id: { in: targetMemberIds }, companyId, status: 'active' },
                select: { id: true },
            })) ?? [];
            for (const m of members) {
                if (!m?.id || notifiedMembers.has(m.id)) continue;
                notifiedMembers.add(m.id);
                await NotificationService.createNotification?.({
                    companyId,
                    clientTeamMemberId: m.id,
                    title,
                    message,
                    type: type || 'task_update',
                    link,
                });
            }
        }

        if (includeMainClient) {
            const proj = await prisma.project?.findFirst?.({
                where: { id: projectId, companyId },
                select: { clientId: true },
            });
            if (proj?.clientId) {
                await NotificationService.createNotification?.({
                    companyId,
                    clientId: proj.clientId,
                    title,
                    message,
                    type: type || 'task_update',
                    link,
                });
            }
        }
    } catch (err) {
        console.error('Portal participant notification error:', err);
    }
}

// Basic Teams Webhook Stub
// In a real app, this would be a proper service capable of sending rich cards
const notifyTeams = async (webhookUrl: string, message: string) => {
    // console.log(`[Teams Notification] To: ${webhookUrl} | Msg: ${message}`);
    // Implementation would use axios.post(webhookUrl, { text: message });
};

type TaskRelationInput = {
    parentId?: unknown;
    epicId?: unknown;
    sprintId?: unknown;
    milestoneId?: unknown;
};

/**
 * PM-1: task relations (parent/epic/sprint/milestone) company aur project ke andar
 * hone chahiye. Parent cycle (naya parent task ka descendant) bhi detect hota hai.
 * Returns error (400) ya null.
 */
async function assertTaskRelationsInScope(
    companyId: string,
    projectId: string | null,
    relations: TaskRelationInput,
    currentTaskId?: string
): Promise<{ error: string; status: number } | null> {
    const asId = (value: unknown): string | null =>
        typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

    if (relations.parentId !== undefined && relations.parentId !== null && relations.parentId !== '' && !asId(relations.parentId)) {
        return { error: 'Invalid parent task', status: 400 };
    }
    const parentId = asId(relations.parentId);
    if (parentId) {
        const parent = await prisma.task.findFirst({
            where: { id: parentId },
            select: {
                id: true,
                projectId: true,
                project: { select: { companyId: true } },
                creator: { select: { companyId: true } },
            },
        });
        const parentCompanyId = parent?.project?.companyId ?? parent?.creator?.companyId;
        if (!parent || (parentCompanyId && parentCompanyId !== companyId)) {
            return { error: 'Invalid parent task', status: 400 };
        }
        if (projectId && parent.projectId !== projectId) {
            return { error: 'Parent task must belong to the same project', status: 400 };
        }
        if (currentTaskId) {
            // BFS up the new parent's chain: agar current task mil jaye to cycle hai.
            let cursor: string | null = parentId;
            const seen = new Set<string>();
            while (cursor) {
                if (cursor === currentTaskId) {
                    return { error: 'Parent cycle detected', status: 400 };
                }
                if (seen.has(cursor)) break;
                seen.add(cursor);
                const row: { parentId: string | null } | null = await prisma.task.findUnique({
                    where: { id: cursor },
                    select: { parentId: true },
                });
                cursor = row?.parentId ?? null;
            }
        }
    }

    const projectScope = projectId ? { id: projectId, companyId } : { companyId };

    const epicId = asId(relations.epicId);
    if (epicId) {
        const epic = await prisma.epic.findFirst({ where: { id: epicId, project: projectScope }, select: { id: true } });
        if (!epic) return { error: 'Invalid epic', status: 400 };
    }

    const sprintId = asId(relations.sprintId);
    if (sprintId) {
        const sprint = await prisma.sprint.findFirst({ where: { id: sprintId, project: projectScope }, select: { id: true } });
        if (!sprint) return { error: 'Invalid sprint', status: 400 };
    }

    const milestoneId = asId(relations.milestoneId);
    if (milestoneId) {
        const milestone = await prisma.milestone.findFirst({ where: { id: milestoneId, project: projectScope }, select: { id: true } });
        if (!milestone) return { error: 'Invalid milestone', status: 400 };
    }

    return null;
}

export const uploadTaskDocument = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        if (!req.files || !Array.isArray(req.files) || req.files.length === 0) {
            return res.status(400).json({ error: 'No files provided' });
        }

        const task = await prisma.task.findFirst({
            where: {
                id,
                OR: [
                    { project: { companyId: req.user!.companyId } },
                    { projectId: null, creator: { companyId: req.user!.companyId } }
                ]
            },
            select: { id: true, projectId: true, visibility: true, createdClientId: true }
        });

        if (!task) return res.status(404).json({ error: 'Task not found' });

        const scope = PermissionService.getPermissionScope(req.user, 'ProjectTask', 'update');
        if (!scope.all && !scope.owned && !scope.added) {
             return res.status(403).json({ error: 'Access denied: You do not have permission to update this task' });
        }

        const files = req.files as Express.Multer.File[];
        const uploadedDocuments = await Promise.all(files.map(async (file) => {
            const fileName = `tasks/${task.id}/${Date.now()}_${file.originalname.replace(/[^a-zA-Z0-9-_\.]/g, '_')}`;
            const fileUrl = await StorageService.uploadFile(file.buffer, fileName, file.mimetype);

            const employeeId = req.user?.employee?.id;

            const documentData: any = {
                taskId: task.id,
                name: file.originalname,
                type: 'task_attachment',
                filePath: fileUrl,
                fileSize: file.size,
                mimeType: file.mimetype,
                companyId: req.user!.companyId,
                employeeId: employeeId || undefined,
                uploadedById: req.user!.id
            };
            if (task.projectId) {
                documentData.projectId = task.projectId;
            }

            return prisma.document.create({ data: documentData });
        }));

        if (task.projectId) {
            NotificationService.emitProjectUpdate(task.projectId, 'TASK_UPDATED', task, req.user!.companyId);
        }

        res.status(201).json(uploadedDocuments);
    } catch (error) {
        console.error("Upload Task Document Error:", error);
        res.status(500).json({ error: 'Failed to upload document' });
    }
};

/**
 * POST /api/tasks/:id/documents/:docId/replace
 * Attachment versioning: naya file upload hota hai, purana file storage me
 * rehta hai (delete nahi), same Document row update hoti hai:
 * filePath/fileSize/mimeType + version increment + metadata.versions me purani entry.
 */
export const replaceTaskDocument = async (req: AuthRequest, res: Response) => {
    try {
        const { id, docId } = req.params;
        if (!req.file) return res.status(400).json({ error: 'No file provided' });

        const task = await prisma.task.findFirst({
            where: {
                id,
                OR: [
                    { project: { companyId: req.user!.companyId } },
                    { projectId: null, creator: { companyId: req.user!.companyId } }
                ]
            },
            select: { id: true, projectId: true, visibility: true, createdClientId: true }
        });
        if (!task) return res.status(404).json({ error: 'Task not found' });

        const scope = PermissionService.getPermissionScope(req.user, 'ProjectTask', 'update');
        if (!scope.all && !scope.owned && !scope.added) {
            return res.status(403).json({ error: 'Access denied: You do not have permission to update this task' });
        }

        // Document isi task aur caller company ka hona chahiye (foreign doc 404).
        const document = await prisma.document.findFirst({
            where: { id: docId, taskId: task.id, companyId: req.user!.companyId }
        });
        if (!document) return res.status(404).json({ error: 'Document not found' });

        const file = req.file;
        const fileName = `tasks/${task.id}/${Date.now()}_${file.originalname.replace(/[^a-zA-Z0-9-_\.]/g, '_')}`;
        const fileUrl = await StorageService.uploadFile(file.buffer, fileName, file.mimetype);

        const previousMetadata = document.metadata && typeof document.metadata === 'object' && !Array.isArray(document.metadata)
            ? (document.metadata as Record<string, any>)
            : {};
        const previousVersions = Array.isArray(previousMetadata.versions) ? previousMetadata.versions : [];

        // Purana file storage me hi rehta hai (delete nahi) taaki version history download ho sake.
        const updated = await prisma.document.update({
            where: { id: document.id },
            data: {
                filePath: fileUrl,
                fileSize: file.size,
                mimeType: file.mimetype,
                version: { increment: 1 },
                metadata: {
                    ...previousMetadata,
                    versions: [
                        ...previousVersions,
                        {
                            version: document.version,
                            filePath: document.filePath,
                            fileSize: document.fileSize,
                            mimeType: document.mimeType,
                            replacedAt: new Date().toISOString(),
                            replacedById: req.user!.id,
                        }
                    ]
                }
            }
        });

        if (task.projectId) {
            NotificationService.emitProjectUpdate(
                task.projectId,
                'TASK_UPDATED',
                { id: task.id, projectId: task.projectId, visibility: task.visibility, createdClientId: task.createdClientId },
                req.user!.companyId
            );
        }

        res.json(updated);
    } catch (error) {
        console.error('Replace Task Document Error:', error);
        res.status(500).json({ error: 'Failed to replace document' });
    }
};

// Phase A (T4b): task visibility — comments/history par company check ke saath membership/ownership bhi.
// Scope-all users company ke saare tasks dekh sakte hain; baaki sirf creator/assignee/watcher/project-member.
async function assertTaskVisible(req: AuthRequest, taskId: string) {
    const task: any = await prisma.task.findFirst({
        where: { id: taskId },
        include: {
            project: { select: { companyId: true, members: { select: { employeeId: true } } } },
            assignees: { select: { userId: true } },
            watchers: { select: { userId: true } },
            creator: { select: { companyId: true } },
        },
    });
    if (!task) return null;
    const callerCompanyId = req.user!.companyId;
    const taskCompanyId = task.project?.companyId ?? task.creator?.companyId;
    if (taskCompanyId && taskCompanyId !== callerCompanyId) return null;
    const scope: any = PermissionService.getPermissionScope(req.user, 'ProjectTask', 'read');
    if (scope?.all) return task;
    if (task.createdById === req.user!.id || task.assignedToId === req.user!.id) return task;
    if (task.assignees?.some((a: any) => a.userId === req.user!.id)) return task;
    if (task.watchers?.some((w: any) => w.userId === req.user!.id)) return task;
    let callerEmployeeId: string | undefined = (req.user as any)?.employee?.id;
    if (!callerEmployeeId) {
        const emp = await prisma.employee.findUnique({ where: { userId: req.user!.id }, select: { id: true } });
        callerEmployeeId = emp?.id;
    }
    if (callerEmployeeId && task.project?.members?.some((m: any) => m.employeeId === callerEmployeeId)) return task;
    return null;
}

const TASK_LINK_TASK_SELECT = { id: true, title: true, status: true } as const;

/** P3a item 1: GET /api/tasks/:id/links */
export const getTaskLinks = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const visibleTask = await assertTaskVisible(req, id);
        if (!visibleTask) return res.status(404).json({ error: 'Task not found' });

        const links = await prisma.taskLink.findMany({
            where: { OR: [{ sourceId: id }, { targetId: id }] },
            include: {
                sourceTask: { select: TASK_LINK_TASK_SELECT },
                targetTask: { select: TASK_LINK_TASK_SELECT },
            },
            orderBy: { createdAt: 'asc' },
        });
        res.json(links);
    } catch (error) {
        console.error('Get Task Links Error:', error);
        res.status(500).json({ error: 'Failed to fetch task links' });
    }
};

/** P3a item 1: POST /api/tasks/:id/links {targetId, relationType} */
export const createTaskLink = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { targetId, relationType } = req.body || {};

        const visibleTask = await assertTaskVisible(req, id);
        if (!visibleTask) return res.status(404).json({ error: 'Task not found' });

        // QA fix: link create bhi task mutation hai — updateTask wala scope guard.
        const scopeError = await assertTaskUpdateScope(req, visibleTask);
        if (scopeError) return res.status(403).json({ error: scopeError });

        if (typeof targetId !== 'string' || targetId.trim() === '') {
            return res.status(400).json({ error: 'Invalid target task' });
        }
        if (targetId === id) {
            return res.status(400).json({ error: 'Cannot link a task to itself' });
        }
        if (!isValidLinkRelationType(relationType)) {
            return res.status(400).json({ error: `Invalid relationType. Allowed: ${TASK_LINK_RELATION_TYPES.join(', ')}` });
        }

        // Target task caller company ke andar hona chahiye.
        const target = await prisma.task.findUnique({
            where: { id: targetId },
            select: {
                id: true,
                projectId: true,
                project: { select: { companyId: true } },
                creator: { select: { companyId: true } },
            },
        });
        const targetCompanyId = target?.project?.companyId ?? target?.creator?.companyId;
        if (!target || (targetCompanyId && targetCompanyId !== req.user!.companyId)) {
            return res.status(400).json({ error: 'Invalid target task' });
        }

        // QA fix: target par bhi caller ki task-read visibility (same 400 message,
        // taaki response existence oracle na bane).
        const targetVisible = await assertTaskVisible(req, targetId);
        if (!targetVisible) return res.status(400).json({ error: 'Invalid target task' });

        // Duplicate link idempotent nahi: 409. blocks/blocked_by ek hi semantic
        // edge ke do representations hain, isliye dono directions check hoti hain.
        const duplicateCandidates: any[] = [{ sourceId: id, targetId, relationType }];
        if (relationType === 'blocks') {
            duplicateCandidates.push({ sourceId: targetId, targetId: id, relationType: 'blocked_by' });
        } else if (relationType === 'blocked_by') {
            duplicateCandidates.push({ sourceId: targetId, targetId: id, relationType: 'blocks' });
        }
        const existing = await prisma.taskLink.findFirst({
            where: { OR: duplicateCandidates },
            select: { id: true },
        });
        if (existing) return res.status(409).json({ error: 'Link already exists' });

        // Normalized cycle detection: naya blocks = edge id->targetId, naya
        // blocked_by = edge targetId->id. Existing path ulta direction me ho to 400.
        const [cycleStart, cycleGoal] = relationType === 'blocks'
            ? [targetId, id]
            : relationType === 'blocked_by'
                ? [id, targetId]
                : [null, null];
        if (cycleStart && cycleGoal && await hasBlockingPath(cycleStart, cycleGoal)) {
            return res.status(400).json({ error: 'Task link cycle detected' });
        }

        const link = await prisma.taskLink.create({
            data: { sourceId: id, targetId, relationType },
            include: {
                sourceTask: { select: TASK_LINK_TASK_SELECT },
                targetTask: { select: TASK_LINK_TASK_SELECT },
            },
        });
        res.status(201).json(link);
    } catch (error) {
        console.error('Create Task Link Error:', error);
        res.status(500).json({ error: 'Failed to create task link' });
    }
};

/** P3a item 1: DELETE /api/tasks/links/:linkId */
export const deleteTaskLink = async (req: AuthRequest, res: Response) => {
    try {
        const { linkId } = req.params;
        const link = await prisma.taskLink.findUnique({
            where: { id: linkId },
            select: { id: true, sourceId: true, targetId: true },
        });
        if (!link) return res.status(404).json({ error: 'Link not found' });

        // Visibility same as task read: source task dikhna chahiye, warna 404 (leak nahi).
        const visibleTask = await assertTaskVisible(req, link.sourceId);
        if (!visibleTask) return res.status(404).json({ error: 'Link not found' });

        // QA fix: delete bhi task mutation hai — updateTask wala scope guard.
        const scopeError = await assertTaskUpdateScope(req, visibleTask);
        if (scopeError) return res.status(403).json({ error: scopeError });

        await prisma.taskLink.delete({ where: { id: linkId } });
        res.json({ message: 'Link deleted' });
    } catch (error) {
        console.error('Delete Task Link Error:', error);
        res.status(500).json({ error: 'Failed to delete task link' });
    }
};

/** P3a item 3: POST /api/tasks/:id/watch */
export const watchTask = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const visibleTask = await assertTaskVisible(req, id);
        if (!visibleTask) return res.status(404).json({ error: 'Task not found' });

        await prisma.taskWatcher.upsert({
            where: { taskId_userId: { taskId: id, userId: req.user!.id } },
            create: { taskId: id, userId: req.user!.id },
            update: {},
        });
        const watcherCount = await prisma.taskWatcher.count({ where: { taskId: id } });
        res.json({ watching: true, watcherCount });
    } catch (error) {
        console.error('Watch Task Error:', error);
        res.status(500).json({ error: 'Failed to watch task' });
    }
};

/** P3a item 3: DELETE /api/tasks/:id/watch */
export const unwatchTask = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const visibleTask = await assertTaskVisible(req, id);
        if (!visibleTask) return res.status(404).json({ error: 'Task not found' });

        await prisma.taskWatcher.deleteMany({ where: { taskId: id, userId: req.user!.id } });
        const watcherCount = await prisma.taskWatcher.count({ where: { taskId: id } });
        res.json({ watching: false, watcherCount });
    } catch (error) {
        console.error('Unwatch Task Error:', error);
        res.status(500).json({ error: 'Failed to unwatch task' });
    }
};

// --- Task checklists (P3 item 27) ---

const MAX_CHECKLIST_TITLE = 500;

function parseChecklistTitle(raw: unknown): { value?: string; error?: string } {
    if (typeof raw !== 'string' || raw.trim() === '') return { error: 'Title is required' };
    if (raw.trim().length > MAX_CHECKLIST_TITLE) {
        return { error: `Title must be at most ${MAX_CHECKLIST_TITLE} characters` };
    }
    return { value: raw.trim() };
}

function parseChecklistOrder(raw: unknown): { value?: number; error?: string } {
    if (raw === undefined) return {};
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isInteger(num) || num < 0) return { error: 'order must be a non-negative integer' };
    return { value: num };
}

/**
 * Checklist item access: item + task load; foreign tenant par 404, task update
 * scope fail par 403. Returns error object ya { item }.
 */
async function getChecklistItemForCaller(
    req: AuthRequest,
    itemId: string
): Promise<{ item?: any; status?: number; error?: string }> {
    const item: any = await prisma.taskChecklistItem.findFirst({
        where: { id: itemId },
        include: {
            task: {
                include: {
                    project: { select: { companyId: true } },
                    assignees: { select: { userId: true } },
                    creator: { select: { companyId: true } },
                },
            },
        },
    });
    if (!item || !item.task) return { status: 404, error: 'Checklist item not found' };

    const taskCompanyId = item.task.project?.companyId ?? item.task.creator?.companyId;
    if (taskCompanyId && taskCompanyId !== req.user!.companyId) {
        return { status: 404, error: 'Checklist item not found' };
    }

    const scopeError = await assertTaskUpdateScope(req, item.task);
    if (scopeError) return { status: 403, error: scopeError };
    return { item };
}

/** POST /api/tasks/:id/checklist {title} */
export const addChecklistItem = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const task = await assertTaskVisible(req, id);
        if (!task) return res.status(404).json({ error: 'Task not found' });

        const scopeError = await assertTaskUpdateScope(req, task);
        if (scopeError) return res.status(403).json({ error: scopeError });

        const title = parseChecklistTitle(req.body?.title);
        if (title.error) return res.status(400).json({ error: title.error });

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
        console.error('Add Checklist Item Error:', error);
        res.status(500).json({ error: 'Failed to add checklist item' });
    }
};

/** PUT /api/tasks/checklist/:itemId {title?, isDone?, order?} */
export const updateChecklistItem = async (req: AuthRequest, res: Response) => {
    try {
        const { itemId } = req.params;
        const access = await getChecklistItemForCaller(req, itemId);
        if (access.error) return res.status(access.status!).json({ error: access.error });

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
        console.error('Update Checklist Item Error:', error);
        res.status(500).json({ error: 'Failed to update checklist item' });
    }
};

/** DELETE /api/tasks/checklist/:itemId */
export const deleteChecklistItem = async (req: AuthRequest, res: Response) => {
    try {
        const { itemId } = req.params;
        const access = await getChecklistItemForCaller(req, itemId);
        if (access.error) return res.status(access.status!).json({ error: access.error });

        await prisma.taskChecklistItem.delete({ where: { id: itemId } });
        res.json({ deleted: true, id: itemId });
    } catch (error) {
        console.error('Delete Checklist Item Error:', error);
        res.status(500).json({ error: 'Failed to delete checklist item' });
    }
};

/** PUT /api/tasks/:id/checklist/reorder {ids} */
export const reorderChecklistItems = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { ids } = req.body || {};
        if (
            !Array.isArray(ids) ||
            ids.some((itemId: unknown) => typeof itemId !== 'string') ||
            new Set(ids).size !== ids.length
        ) {
            return res.status(400).json({ error: 'ids must be an array of unique checklist item ids' });
        }

        const task = await assertTaskVisible(req, id);
        if (!task) return res.status(404).json({ error: 'Task not found' });

        const scopeError = await assertTaskUpdateScope(req, task);
        if (scopeError) return res.status(403).json({ error: scopeError });

        // Har id isi task ka hona chahiye (foreign item mix reject).
        const existing = await prisma.taskChecklistItem.findMany({
            where: { taskId: id, id: { in: ids } },
            select: { id: true },
        });
        if (existing.length !== ids.length) {
            return res.status(400).json({ error: 'One or more checklist items do not belong to this task' });
        }

        await prisma.$transaction(async (tx) => {
            for (let index = 0; index < ids.length; index++) {
                await tx.taskChecklistItem.update({
                    where: { id: ids[index] },
                    data: { order: index },
                });
            }
        });

        res.json({ reordered: true });
    } catch (error) {
        console.error('Reorder Checklist Items Error:', error);
        res.status(500).json({ error: 'Failed to reorder checklist items' });
    }
};

export const createTask = async (req: AuthRequest, res: Response) => {
    try {
        const {
            projectId, title, description, status, priority, type, tags,
            assigneeId, assigneeIds, dueDate, milestoneId,
            storyPoints, parentId, epicId, sprintId, startDate, position,
            clientAssigneeIds, estimateHours, visibility, customFields
        } = req.body;

        const estimate = parseEstimateHours(estimateHours);
        if (estimate.error) return res.status(400).json({ error: estimate.error });

        const parsedVisibility = parseTaskVisibility(visibility);
        if (parsedVisibility.error) return res.status(400).json({ error: parsedVisibility.error });

        const parsedAssigneeIds = typeof assigneeIds === 'string'
            ? (() => { try { return JSON.parse(assigneeIds); } catch { return assigneeIds ? [assigneeIds] : []; } })()
            : (Array.isArray(assigneeIds) ? assigneeIds : []);
        const assigneeList = parsedAssigneeIds.length > 0
            ? parsedAssigneeIds.filter(Boolean)
            : (assigneeId ? [assigneeId] : []);
        const primaryAssigneeId = assigneeList[0] || null;

        const assigneeError = await validateAssigneeIds(assigneeList, req.user!.companyId);
        if (assigneeError) return res.status(400).json({ error: assigneeError });

        // PM-4: client team assignees (staff task create/update) — parse + project/company scope.
        const clientAssigneeList = parseClientAssigneeIds(clientAssigneeIds);
        if (clientAssigneeList === null) {
            return res.status(400).json({ error: 'Invalid clientAssigneeIds' });
        }
        const clientAssigneeError = await validateClientAssigneeIds(
            clientAssigneeList || [],
            projectId || null,
            req.user!.companyId
        );
        if (clientAssigneeError) return res.status(400).json({ error: clientAssigneeError });

        // Verify Project Access - allow if user has ProjectTask create permission OR project access
        const taskCreateScope = PermissionService.getPermissionScope(req.user, 'ProjectTask', 'create');
        if (projectId) {
            // PM-1: project company validation har scope par (global create scope bhi).
            const project = await prisma.project.findFirst({
                where: { id: projectId, companyId: req.user!.companyId },
                select: { id: true }
            });
            if (!project) return res.status(400).json({ error: 'Invalid project' });

            const hasProjectAccess = await PermissionService.checkProjectAccess(req.user!.id, projectId, 'edit');
            if (!taskCreateScope.all && !taskCreateScope.owned && !taskCreateScope.added && !hasProjectAccess) {
                return res.status(403).json({ error: 'Insufficient permissions' });
            }
        } else if (!taskCreateScope.all && !taskCreateScope.owned && !taskCreateScope.added) {
            return res.status(403).json({ error: 'Insufficient permissions' });
        }

        // Custom workflow: project status validation (standalone par TASK_STATUSES).
        const statusValidation = await validateTaskStatusInScope(projectId || null, status);
        if (statusValidation.error) return res.status(400).json({ error: statusValidation.error });

        // PM-1: parent/epic/sprint/milestone caller company (aur project) ke andar hone chahiye.
        const relationError = await assertTaskRelationsInScope(
            req.user!.companyId,
            projectId || null,
            { parentId, epicId, sprintId, milestoneId }
        );
        if (relationError) return res.status(relationError.status).json({ error: relationError.error });

        // Custom fields (P3 item 27): payload diya ho to active definitions se validate.
        let customFieldValues: ValidatedCustomFieldValue[] = [];
        if (customFields !== undefined) {
            const customFieldValidation = await validateCustomFieldValues({
                companyId: req.user!.companyId,
                customFields,
            });
            if (customFieldValidation.error) return res.status(400).json({ error: customFieldValidation.error });
            customFieldValues = customFieldValidation.values || [];
        }

        // Project ka default status (isDefault ?? first todo-category ?? 'todo').
        const defaultStatus = projectId ? await resolveDefaultProjectStatusKey(projectId) : 'todo';

        const task = await prisma.task.create({
            data: {
                projectId: projectId || null,
                title,
                description,
                status: status || defaultStatus,
                priority: priority || 'medium',
                type: type || 'task',
                tags: tags ? (Array.isArray(tags) ? tags : [tags]) : [],
                storyPoints: storyPoints ? parseInt(storyPoints) : 0,
                estimateHours: estimate.value,
                dueDate: dueDate ? new Date(dueDate) : null,
                startDate: startDate ? new Date(startDate) : null,
                position: position ? parseFloat(position) : 0,
                createdById: req.user!.id,
                assignedToId: primaryAssigneeId,
                visibility: parsedVisibility.value,
                assignees: assigneeList.length > 0 ? {
                    createMany: { data: assigneeList.map((uid: string) => ({ userId: uid })) }
                } : undefined,
                clientAssignees: clientAssigneeList && clientAssigneeList.length > 0 ? {
                    createMany: { data: clientAssigneeList.map((clientTeamMemberId: string) => ({ clientTeamMemberId })) }
                } : undefined,
                milestoneId: milestoneId || null,
                sprintId: sprintId || null,
                parentId: parentId || null,
                epicId: epicId || null
            },
            include: {
                assignee: { select: { firstName: true, lastName: true, email: true } },
                assignees: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } } },
                clientAssignees: { include: { clientTeamMember: { select: { id: true, name: true, email: true } } } },
                epic: { select: { title: true } },
                parent: { select: { title: true } }
            }
        });

        // Custom field values atomic upsert (task create ke baad, apne transaction me).
        if (customFieldValues.length > 0) {
            await prisma.$transaction(async (tx) => {
                await upsertTaskCustomFieldValues(tx, task.id, customFieldValues);
            });
        }

        // Handle Attachments if any (middleware puts them in req.files)
        if (req.files && Array.isArray(req.files)) {            const files = req.files as Express.Multer.File[];
            await Promise.all(files.map(async (file) => {
                const fileName = `tasks/${task.id}/${Date.now()}_${file.originalname.replace(/[^a-zA-Z0-9-_\.]/g, '_')}`;
                const fileUrl = await StorageService.uploadFile(file.buffer, fileName, file.mimetype);

                const documentData: any = {
                    taskId: task.id,
                    name: file.originalname,
                    type: 'task_attachment',
                    filePath: fileUrl,
                    fileSize: file.size,
                    mimeType: file.mimetype,
                    companyId: req.user!.companyId,
                    employeeId: req.user?.employee?.id || undefined
                };
                if (task.projectId) {
                    documentData.projectId = task.projectId;
                }

                return prisma.document.create({
                    data: documentData
                });
            }));
        }

        // Evaluate Automation Rules
        if (task.projectId) {
            recordProjectActivity(task.projectId, {
                userId: req.user!.id,
                taskId: task.id,
                type: 'task_created',
                message: `Task "${task.title}" created`,
                metadata: { status: task.status, priority: task.priority, visibility: task.visibility ?? 'internal' },
            });

            AutomationService.evaluateRules(task.projectId, 'TASK_CREATED', {
                taskId: task.id,
                projectId: task.projectId,
                taskTitle: title,
                assigneeId: assigneeId || undefined,
                assigneeEmail: task.assignee?.email || undefined,
                assigneeName: task.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}` : undefined,
                companyId: req.user!.companyId,
                newStatus: status || 'todo',
                description: description || undefined,
                creatorName: `${req.user!.firstName} ${req.user!.lastName}`,
                priority: task.priority || undefined,
                type: task.type || undefined,
                dueDate: task.dueDate || undefined
            }).catch(err => console.error('Automation error:', err));



            // Trigger TASK_ASSIGNED if assignee was set during creation
            if (primaryAssigneeId) {
                AutomationService.evaluateRules(task.projectId, 'TASK_ASSIGNED', {
                    taskId: task.id,
                    projectId: task.projectId,
                    taskTitle: title,
                    assigneeId: primaryAssigneeId,
                    assigneeEmail: task.assignee?.email || undefined,
                    assigneeName: task.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}` : undefined,
                    companyId: req.user!.companyId,
                    description: description || undefined,
                    creatorName: `${req.user!.firstName} ${req.user!.lastName}`,
                    priority: task.priority || undefined,
                    type: task.type || undefined,
                    dueDate: task.dueDate || undefined
                }).catch(err => console.error('Assign automation error:', err));
            }

            // Real-time Update
            NotificationService.emitProjectUpdate(task.projectId, 'TASK_CREATED', task, req.user!.companyId);
        }

        // PM-4: assignment notifications (in-app + email) bina automation rule ke.
        // Same user ek hi baar (primary + join union).
        const assignedInfo = new Map<string, TaskAssigneeNotifyInfo>();
        for (const row of ((task as any).assignees || [])) {
            if (row?.user?.id) {
                assignedInfo.set(row.user.id, {
                    email: row.user.email || undefined,
                    name: `${row.user.firstName || ''} ${row.user.lastName || ''}`.trim() || undefined,
                });
            }
        }
        if (task.assignedToId && !assignedInfo.has(task.assignedToId)) {
            assignedInfo.set(task.assignedToId, {
                email: task.assignee?.email || undefined,
                name: task.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}` : undefined,
            });
        }
        await notifyNewTaskAssignees({
            companyId: req.user!.companyId,
            task: {
                id: task.id, title: task.title, projectId: task.projectId,
                priority: task.priority, status: task.status,
                dueDate: task.dueDate, description: task.description,
            },
            assignees: assignedInfo,
        });

        if (task.projectId && isTaskVisibleToPortal(task) && clientAssigneeList && clientAssigneeList.length > 0) {
            await notifyPortalUsersForTaskEvent({
                companyId: req.user!.companyId,
                projectId: task.projectId,
                task,
                kind: 'assigned',
                targetMemberIds: clientAssigneeList,
                title: 'Task assigned',
                message: `You were assigned to "${task.title}".`,
                type: 'task_assigned',
            });
        }

        res.status(201).json(task);
    } catch (error) {
        console.error("Create Task Error", error);
        res.status(500).json({ error: 'Failed to create task' });
    }
};

export const updateTask = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;

        const visibleTask = await assertTaskVisible(req, id);
        if (!visibleTask) return res.status(404).json({ error: 'Task not found' });

        const {
            title, description, status, priority, type, tags,
            assigneeId, assigneeIds, dueDate, milestoneId,
            storyPoints, parentId, epicId, sprintId, startDate, position,
            clientAssigneeIds, estimateHours, visibility, customFields
        } = req.body;

        const estimate = parseEstimateHours(estimateHours);
        if (estimate.error) return res.status(400).json({ error: estimate.error });

        const parsedVisibility = parseTaskVisibility(visibility);
        if (parsedVisibility.error) return res.status(400).json({ error: parsedVisibility.error });

        const parsedAssigneeIds = typeof assigneeIds === 'string'
            ? (() => { try { return JSON.parse(assigneeIds); } catch { return assigneeIds ? [assigneeIds] : []; } })()
            : (Array.isArray(assigneeIds) ? assigneeIds : undefined);
        const hasAssigneeIds = parsedAssigneeIds !== undefined;
        const assigneeList = hasAssigneeIds
            ? parsedAssigneeIds.filter(Boolean)
            : (assigneeId !== undefined ? (assigneeId ? [assigneeId] : []) : undefined);
        const primaryAssigneeId = assigneeList ? (assigneeList[0] || null) : undefined;

        if (assigneeList !== undefined) {
            const assigneeError = await validateAssigneeIds(assigneeList, req.user!.companyId);
            if (assigneeError) return res.status(400).json({ error: assigneeError });
        }

        // PM-4: client assignee set replace (undefined = unchanged, [] = clear).
        const clientAssigneeList = parseClientAssigneeIds(clientAssigneeIds);
        if (clientAssigneeList === null) {
            return res.status(400).json({ error: 'Invalid clientAssigneeIds' });
        }
        const hasClientAssigneeIds = clientAssigneeList !== undefined;

        // Fetch old task to compare changes and check permissions
        const oldTask = await prisma.task.findUnique({
            where: { id },
            select: {
                status: true,
                visibility: true,
                createdClientId: true,
                assignedToId: true,
                createdById: true,
                projectId: true,
                assignee: { select: { email: true } },
                assignees: { select: { userId: true } },
                clientAssignees: { select: { clientTeamMemberId: true } },
            }
        });

        if (!oldTask) return res.status(404).json({ error: 'Task not found' });

        // Custom workflow: project status validation (standalone par TASK_STATUSES).
        const statusValidation = await validateTaskStatusInScope(oldTask.projectId, status);
        if (statusValidation.error) return res.status(400).json({ error: statusValidation.error });

        if (hasClientAssigneeIds) {
            const clientAssigneeError = await validateClientAssigneeIds(
                clientAssigneeList || [],
                oldTask.projectId,
                req.user!.companyId
            );
            if (clientAssigneeError) return res.status(400).json({ error: clientAssigneeError });
        }

        // Permission Scoping
        const scope = PermissionService.getPermissionScope(req.user, 'ProjectTask', 'update');
        const userId = req.user!.id;
        const isPM = oldTask.projectId ? await PermissionService.isProjectManager(userId, oldTask.projectId) : false;

        if (!scope.all && !isPM) {
            const oldAssigneeIds = new Set<string>([
                ...(oldTask.assignedToId ? [oldTask.assignedToId] : []),
                ...(oldTask.assignees || []).map((a: any) => a.userId),
            ]);
            const isAssigned = oldAssigneeIds.has(userId);
            const isCreator = oldTask.createdById === userId;

            const canEditOwned = scope.owned && (isAssigned || !oldTask.projectId);
            const canEditAdded = scope.added && (isCreator || !oldTask.projectId);

            if (!canEditOwned && !canEditAdded) {
                return res.status(403).json({ error: 'Access denied: You do not have permission to update this task' });
            }
        }

        // PM-1: relation changes (parent/epic/sprint/milestone) par bhi scope + cycle validation.
        if (parentId !== undefined || epicId !== undefined || sprintId !== undefined || milestoneId !== undefined) {
            const relationError = await assertTaskRelationsInScope(
                req.user!.companyId,
                oldTask.projectId,
                { parentId, epicId, sprintId, milestoneId },
                id
            );
            if (relationError) return res.status(relationError.status).json({ error: relationError.error });
        }

        // Custom fields (P3 item 27): provided keys validate; required existing value se bhi satisfy ho sakti hai.
        let customFieldValues: ValidatedCustomFieldValue[] = [];
        if (customFields !== undefined) {
            const existingValues = await getTaskCustomFieldValueMap(id);
            const customFieldValidation = await validateCustomFieldValues({
                companyId: req.user!.companyId,
                customFields,
                existingValues,
            });
            if (customFieldValidation.error) return res.status(400).json({ error: customFieldValidation.error });
            customFieldValues = customFieldValidation.values || [];
        }

        const [task] = await prisma.$transaction(async (tx) => {
            if (hasAssigneeIds) {
                await tx.taskAssignee.deleteMany({ where: { taskId: id } });
                if (assigneeList.length > 0) {
                    await tx.taskAssignee.createMany({
                        data: assigneeList.map((uid: string) => ({ taskId: id, userId: uid }))
                    });
                }
            }

            // Client assignee set atomically replace (delete + recreate).
            if (hasClientAssigneeIds) {
                await tx.taskClientAssignee.deleteMany({ where: { taskId: id } });
                if (clientAssigneeList.length > 0) {
                    await tx.taskClientAssignee.createMany({
                        data: clientAssigneeList.map((clientTeamMemberId: string) => ({ taskId: id, clientTeamMemberId }))
                    });
                }
            }

            const updated = await tx.task.update({
                where: { id },
                data: {
                    title, description, status, priority, type,
                    tags: tags ? (Array.isArray(tags) ? tags : [tags]) : undefined,
                    storyPoints: storyPoints !== undefined ? parseInt(storyPoints) : undefined,
                    estimateHours: estimate.value === undefined ? undefined : estimate.value,
                    dueDate: dueDate ? new Date(dueDate) : undefined,
                    startDate: startDate ? new Date(startDate) : undefined,
                    position: position !== undefined ? parseFloat(position) : undefined,
                    assignedToId: primaryAssigneeId,
                    visibility: parsedVisibility.value,
                    milestoneId: milestoneId !== undefined ? (milestoneId || null) : undefined,
                    sprintId: sprintId !== undefined ? (sprintId || null) : undefined,
                    parentId: parentId !== undefined ? (parentId || null) : undefined,
                    epicId: epicId !== undefined ? (epicId || null) : undefined
                },
                include: {
                    assignee: { select: { firstName: true, lastName: true, email: true } },
                    assignees: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } } },
                    clientAssignees: { include: { clientTeamMember: { select: { id: true, name: true, email: true } } } },
                    epic: { select: { title: true } },
                    parent: { select: { title: true } },
                    creator: { select: { firstName: true, lastName: true } }
                }
            });

            if (customFieldValues.length > 0) {
                await upsertTaskCustomFieldValues(tx, id, customFieldValues);
            }

            return [updated];
        });

        // Project activity trail (fire-and-forget)
        if (task.projectId) {
            recordProjectActivity(task.projectId, {
                userId: req.user!.id,
                taskId: task.id,
                type: 'task_updated',
                message: `Task "${task.title}" updated`,
                metadata: { status: task.status, previousStatus: oldTask?.status ?? null },
            });
        }

        // Trigger Automation (Status Change)
        if (oldTask && oldTask.status !== task.status) {
            if (task.projectId) {
                AutomationService.evaluateRules(task.projectId, 'TASK_STATUS_CHANGE', {
                    taskId: task.id,
                    projectId: task.projectId,
                    oldStatus: oldTask.status,
                    newStatus: task.status,
                    taskTitle: task.title,
                    assigneeEmail: task.assignee?.email || undefined,
                    assigneeName: task.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}` : undefined,
                    companyId: req.user!.companyId,
                    description: task.description || undefined,
                    creatorName: task.creator ? `${task.creator.firstName} ${task.creator.lastName}` : undefined,
                    priority: task.priority || undefined,
                    type: task.type || undefined,
                    dueDate: task.dueDate || undefined
                }).catch(err => console.error('Status change automation error:', err));
            }
        }

        // Trigger Automation (Assignee Change) + PM-4 default assignment notifications.
        // Primary assignee + TaskAssignee join dono ka union compare karte hain
        // taaki ek hi assignee ke liye duplicate fire na ho.
        if (oldTask) {
            const oldAssignedIds = new Set<string>([
                ...(oldTask.assignedToId ? [oldTask.assignedToId] : []),
                ...(oldTask.assignees || []).map((a: any) => a.userId),
            ]);
            const newAssignees = new Map<string, { email?: string; name?: string }>();
            for (const a of ((task as any).assignees || [])) {
                if (a.user?.id) {
                    newAssignees.set(a.user.id, {
                        email: a.user.email || undefined,
                        name: `${a.user.firstName || ''} ${a.user.lastName || ''}`.trim() || undefined
                    });
                }
            }
            if (task.assignedToId) {
                newAssignees.set(task.assignedToId, {
                    email: task.assignee?.email || undefined,
                    name: task.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}` : undefined
                });
            }
            const newlyAssigned = new Map<string, { email?: string; name?: string }>();
            for (const [assigneeId, info] of newAssignees) {
                if (oldAssignedIds.has(assigneeId)) continue;
                newlyAssigned.set(assigneeId, info);
                if (task.projectId) {
                    AutomationService.evaluateRules(task.projectId, 'TASK_ASSIGNED', {
                        taskId: task.id,
                        projectId: task.projectId,
                        taskTitle: task.title,
                        assigneeId,
                        assigneeEmail: info.email,
                        assigneeName: info.name,
                        companyId: req.user!.companyId,
                        description: task.description || undefined,
                        creatorName: task.creator ? `${task.creator.firstName} ${task.creator.lastName}` : undefined,
                        priority: task.priority || undefined,
                        type: task.type || undefined,
                        dueDate: task.dueDate || undefined
                    }).catch(err => console.error('Assignee change automation error:', err));
                }
            }

            await notifyNewTaskAssignees({
                companyId: req.user!.companyId,
                task: {
                    id: task.id, title: task.title, projectId: task.projectId,
                    priority: task.priority, status: task.status,
                    dueDate: task.dueDate, description: task.description,
                },
                assignees: newlyAssigned,
            });
        }

        // Real-time Update
        if (task.projectId) {
            NotificationService.emitProjectUpdate(task.projectId, 'TASK_UPDATED', task, req.user!.companyId);

            // If visibility switched from client-visible back to internal, tell Client Portal
            // room alone to drop it without touching staff boards or leaking payload details.
            if (oldTask && isTaskVisibleToPortal(oldTask) && !isTaskVisibleToPortal(task)) {
                NotificationService.emitPortalProjectUpdate?.(
                    task.projectId,
                    'TASK_DELETED',
                    { id: task.id, projectId: task.projectId }
                );
            }

            if (isTaskVisibleToPortal(task)) {
                if (hasClientAssigneeIds && clientAssigneeList && oldTask) {
                    const oldClientIds = new Set<string>(
                        ((oldTask as any).clientAssignees || []).map((c: any) => c.clientTeamMemberId)
                    );
                    const newlyAddedClientIds = clientAssigneeList.filter((cid: string) => !oldClientIds.has(cid));
                    if (newlyAddedClientIds.length > 0) {
                        await notifyPortalUsersForTaskEvent({
                            companyId: req.user!.companyId,
                            projectId: task.projectId,
                            task,
                            kind: 'assigned',
                            targetMemberIds: newlyAddedClientIds,
                            title: 'Task assigned',
                            message: `You were assigned to "${task.title}".`,
                            type: 'task_assigned',
                        });
                    }
                }

                if (oldTask && oldTask.status !== task.status) {
                    const statusRow = await prisma.projectStatus?.findFirst?.({
                        where: { projectId: task.projectId, key: task.status },
                        select: { category: true, portalVisible: true, name: true },
                    });
                    const enteredReview = statusRow
                        ? statusRow.portalVisible && statusRow.category === 'review'
                        : task.status === 'review';
                    if (enteredReview) {
                        const reviewMembers = (await prisma.projectClientMember?.findMany?.({
                            where: { projectId: task.projectId, canManageTasks: true },
                            select: { clientTeamMemberId: true },
                        })) ?? [];
                        const assignedClientIds = ((task as any).clientAssignees || [])
                            .map((c: any) => c.clientTeamMemberId)
                            .filter(Boolean);
                        const memberIds = Array.from(new Set([
                            ...reviewMembers.map((m: any) => m.clientTeamMemberId),
                            ...assignedClientIds,
                        ]));
                        await notifyPortalUsersForTaskEvent({
                            companyId: req.user!.companyId,
                            projectId: task.projectId,
                            task,
                            kind: 'review',
                            targetMemberIds: memberIds,
                            includeMainClient: true,
                            title: 'Ready for review',
                            message: `"${task.title}" moved to ${statusRow?.name || 'Review'} and needs your feedback.`,
                            type: 'task_update',
                        });
                    }
                }
            }
        }

        res.json(task);
    } catch (error) {
        console.error("Update Task Error:", error);
        res.status(500).json({ error: 'Failed to update task' });
    }
};

export const deleteTask = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;

        const visibleTask = await assertTaskVisible(req, id);
        if (!visibleTask) return res.status(404).json({ error: 'Task not found' });

        const task = await prisma.task.findUnique({
            where: { id },
            select: {
                id: true, title: true, projectId: true, assignedToId: true, createdById: true,
                visibility: true, createdClientId: true,
                assignees: { select: { userId: true } }
            }
        });
        if (!task) return res.status(404).json({ error: 'Task not found' });

        const assignedUserIds = new Set<string>([
            ...(task.assignedToId ? [task.assignedToId] : []),
            ...(task.assignees || []).map((a: any) => a.userId),
        ]);
        const isAssignee = assignedUserIds.has(req.user!.id);

        // Permission Scoping
        const scope = PermissionService.getPermissionScope(req.user, 'ProjectTask', 'delete');
        const userId = req.user!.id;
        const isPM = task.projectId ? await PermissionService.isProjectManager(userId, task.projectId) : false;

        if (!scope.all && !isPM) {
            const isAssigned = isAssignee;
            const isCreator = task.createdById === userId;

            const canDeleteOwned = scope.owned && (isAssigned || !task.projectId);
            const canDeleteAdded = scope.added && (isCreator || !task.projectId);

            if (!canDeleteOwned && !canDeleteAdded) {
                return res.status(403).json({ error: 'Access denied: You do not have permission to delete this task' });
            }
        }

        await prisma.task.delete({ where: { id } });

        // Project activity trail (fire-and-forget)
        if (task.projectId) {
            recordProjectActivity(task.projectId, {
                userId: req.user!.id,
                taskId: task.id,
                type: 'task_deleted',
                message: `Task "${task.title}" deleted`,
            });
        }

        // Real-time Update
        if (task.projectId) {
            NotificationService.emitProjectUpdate(
                task.projectId,
                'TASK_DELETED',
                { id, projectId: task.projectId, visibility: task.visibility, createdClientId: task.createdClientId },
                req.user!.companyId
            );
        }

        res.json({ message: 'Task deleted' });
    } catch (error) {
        res.status(500).json({ error: 'Failed to delete task' });
    }
};

export const getTaskCounts = async (req: AuthRequest, res: Response) => {
    try {
        const { projectId, sprintId } = req.query;
        const companyId = req.user!.companyId;
        const userId = req.user!.id;
        const scope = PermissionService.getPermissionScope(req.user, 'ProjectTask', 'read');

        // Build base where — same logic as getTasks
        let where: any = {
            OR: [
                { project: { companyId } },
                { projectId: null, creator: { companyId } }
            ]
        };

        // PM-1: projectId company/membership filter ko REPLACE nahi karta, AND me judta hai.
        if (!scope.all) {
            // Non-admin: only tasks from projects they are a member of
            const employee = await prisma.employee.findUnique({ where: { userId } });
            if (!employee) {
                where = { createdById: userId, projectId: null };
            } else {
                const memberProjects = await prisma.projectMember.findMany({
                    where: { employeeId: employee.id },
                    select: { projectId: true }
                });
                const accessibleProjectIds = memberProjects.map(m => m.projectId);
                where = {
                    OR: [
                        { projectId: { in: accessibleProjectIds } },
                        { projectId: null, createdById: userId }
                    ]
                };
            }
        }

        if (projectId && projectId !== 'all') {
            where = { AND: [where, { projectId: String(projectId) }] };
        }

        applySprintIdFilter(where, sprintId);

        // Apply same filters as getTasks for accurate counts
        const { type, priority, assigneeId, search, updatedFrom, updatedTo, dueFrom, dueTo } = req.query;
        if (type && type !== 'all') where.type = String(type);
        if (priority && priority !== 'all') where.priority = String(priority);
        if (search) where.title = { contains: String(search), mode: 'insensitive' };
        if (assigneeId && assigneeId !== 'all') {
            const assigneeFilter = assigneeId === 'unassigned'
                ? { assignedToId: null, assignees: { none: {} } }
                : { OR: [{ assignedToId: String(assigneeId) }, { assignees: { some: { userId: String(assigneeId) } } }] };
            where.AND = [where.AND || {}, assigneeFilter];
        }
        const updatedAtRange = buildDateRangeFilter(updatedFrom, updatedTo);
        if (updatedAtRange) where.updatedAt = updatedAtRange;
        const dueDateRange = buildDateRangeFilter(dueFrom, dueTo);
        if (dueDateRange) where.dueDate = dueDateRange;

        const counts = await prisma.task.groupBy({
            by: ['status'],
            where,
            _count: { id: true }
        });

        const result: Record<string, number> = {};
        counts.forEach(c => { result[c.status] = c._count.id; });
        res.json(result);
    } catch (error) {
        console.error('Task counts error:', error);
        res.status(500).json({ error: 'Failed to fetch task counts' });
    }
};

/** Parse yyyy-MM-dd or ISO into inclusive day bounds for Prisma date filters. */
function buildDateRangeFilter(from?: unknown, to?: unknown): { gte?: Date; lte?: Date } | null {
    if (!from && !to) return null;
    const range: { gte?: Date; lte?: Date } = {};
    if (from) {
        const start = new Date(String(from));
        if (!Number.isNaN(start.getTime())) {
            if (String(from).length <= 10) start.setHours(0, 0, 0, 0);
            range.gte = start;
        }
    }
    if (to) {
        const end = new Date(String(to));
        if (!Number.isNaN(end.getTime())) {
            if (String(to).length <= 10) end.setHours(23, 59, 59, 999);
            range.lte = end;
        }
    }
    return range.gte || range.lte ? range : null;
}

/** Shared sprintId filter: supports `none`/`null`/`unassigned` (backlog) and comma-separated IDs. */
function applySprintIdFilter(where: any, sprintId: unknown) {
    if (!sprintId || sprintId === 'all') return;
    const raw = String(sprintId).trim();
    if (!raw || raw === 'all') return;
    if (raw === 'none' || raw === 'null' || raw === 'unassigned') {
        where.sprintId = null;
        return;
    }
    if (raw.includes(',')) {
        const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
        if (ids.length === 1) where.sprintId = ids[0];
        else if (ids.length > 1) where.sprintId = { in: ids };
        return;
    }
    where.sprintId = raw;
}

/**
 * P3b: list aur CSV export dono ke liye same scope + filters.
 * `null` = caller ko koi task nahi dikh sakta (empty response).
 */
async function buildTaskListWhere(req: AuthRequest, query: any): Promise<{ where: any } | null> {
    const {
        projectId, sprintId, assigneeId, type, priority, status, search,
        updatedFrom, updatedTo, dueFrom, dueTo,
    } = query;

    const scope = PermissionService.getPermissionScope(req.user, 'ProjectTask', 'read');
    const userId = req.user!.id;
    const companyId = req.user!.companyId;

    let where: any = {
        OR: [
            { project: { companyId } }, // Tasks belonging to projects within the user's company
            { projectId: null, creator: { companyId } } // Tasks not tied to a project, but created by someone in the company
        ]
    };

    // Apply global filters
    applySprintIdFilter(where, sprintId);
    if (type && type !== 'all') where.type = String(type);
    if (priority && priority !== 'all') where.priority = String(priority);
    if (search) {
        where.title = { contains: String(search), mode: 'insensitive' };
    }

    const assigneeFilter = assigneeId && assigneeId !== 'all' ? (
        assigneeId === 'unassigned'
            ? { assignedToId: null, assignees: { none: {} } }
            : { OR: [{ assignedToId: String(assigneeId) }, { assignees: { some: { userId: String(assigneeId) } } }] }
    ) : null;
    if (assigneeFilter) {
        where.AND = [where.AND || {}, assigneeFilter];
    }

    const updatedAtRange = buildDateRangeFilter(updatedFrom, updatedTo);
    if (updatedAtRange) where.updatedAt = updatedAtRange;
    const dueDateRange = buildDateRangeFilter(dueFrom, dueTo);
    if (dueDateRange) where.dueDate = dueDateRange;

    // Apply status filter if provided (supports comma-separated for export: todo,in-progress,review)
    if (status && status !== 'all') {
        const statuses = String(status).split(',').map(s => s.trim()).filter(Boolean);
        if (statuses.length === 1) {
            where.status = statuses[0];
        } else if (statuses.length > 1) {
            where.status = { in: statuses };
        }
    }

    // --- Permission-based project filtering ---
    // If projectId is specifically requested and not 'all', filter by that project
    if (projectId && projectId !== 'all') {
        where.projectId = String(projectId);
        // Additionally, ensure this specific project is accessible based on scope
        if (!scope.all) {
            const employee = await prisma.employee.findUnique({ where: { userId } });
            if (!employee) return null;

            const memberProject = await prisma.projectMember.findFirst({
                where: { employeeId: employee.id, projectId: String(projectId) },
                select: { projectId: true, role: true }
            });

            if (!memberProject) {
                // Not a member of this specific project, so no access
                return null;
            }
            // If a member, further task-level permissions (owned/added) will be applied below
        }
    } else if (!scope.all) {
        // For non-admin/non-superadmin users, if 'all projects' or no project specified,
        // filter tasks by projects they are a member of.
        const employee = await prisma.employee.findUnique({ where: { userId } });
        if (!employee) {
            // If user is not an employee, they can only see tasks they created
            where.createdById = userId;
            where.projectId = null; // And only if task is not part of any project
        } else {
            const memberProjects = await prisma.projectMember.findMany({
                where: { employeeId: employee.id },
                select: { projectId: true }
            });
            const accessibleProjectIds = memberProjects.map(m => m.projectId);

            // Allow tasks from accessible projects OR tasks not in a project created by the user
            where.OR = [
                { projectId: { in: accessibleProjectIds } },
                { projectId: null, createdById: userId }
            ];
        }
    }
    // If scope.all is true, no project-level filtering needed beyond initial companyId

    // Apply task-level permissions (owned/added) if not 'all' access and not filtering by a specific project they manage
    if (!scope.all && (!projectId || projectId === 'all')) {
        const orConditions: any[] = [];
        if (scope.owned) {
            orConditions.push({ assignedToId: userId });
            orConditions.push({ assignees: { some: { userId } } });
            orConditions.push({ assignedToId: null });
        }
        if (scope.added) {
            orConditions.push({ createdById: userId });
        }
        if (orConditions.length > 0) {
            where.AND = [where.AND || {}, { OR: orConditions }];
        } else if (!scope.all) {
            // If no conditions match and not all scope, return empty result
            return null;
        }
    }

    return { where };
}

export const getTasks = async (req: AuthRequest, res: Response) => {
    try {
        const { page, limit, compact, sort } = req.query;
        const isCompact = compact === '1' || compact === 'true';

        const effectivePage = parseInt(page as string) || 1;
        // Cap at 1000 so board export / bulk fetches stay bounded
        const effectiveLimit = Math.min(parseInt(limit as string) || 50, 1000);
        const skip = (effectivePage - 1) * effectiveLimit;

        const built = await buildTaskListWhere(req, req.query);
        if (!built) return res.json({ tasks: [], pagination: { totalPages: 0, totalTasks: 0 } });
        const { where } = built;

        // Count total tasks for pagination
        const totalTasks = await prisma.task.count({ where });
        const totalPages = Math.ceil(totalTasks / effectiveLimit);

        const orderBy =
            sort === 'position'
                ? [{ position: 'asc' as const }, { updatedAt: 'desc' as const }]
                : [{ updatedAt: 'desc' as const }, { position: 'asc' as const }];

        const compactInclude = {
            assignee: { select: { id: true, firstName: true, lastName: true } },
            assignees: { include: { user: { select: { id: true, firstName: true, lastName: true } } } },
            epic: { select: { id: true, title: true } },
            _count: { select: { comments: true, documents: true, subtasks: true } },
            comments: {
                orderBy: { createdAt: 'desc' as const },
                take: 1,
                select: { clientId: true, clientMemberId: true, userId: true },
            },
        };

        const fullInclude = {
            ...compactInclude,
            project: { select: { id: true, name: true } },
            sprint: { select: { id: true, name: true } },
            clientAssignees: {
                include: {
                    clientTeamMember: { select: { id: true, name: true, email: true } },
                },
            },
            // P3a item 1: blocker info (sirf blocking relation types, minimal fields).
            linksAsSource: {
                where: { relationType: 'blocked_by' },
                select: { relationType: true, targetTask: { select: { status: true } } },
            },
            linksAsTarget: {
                where: { relationType: 'blocks' },
                select: { relationType: true, sourceTask: { select: { status: true } } },
            },
            // P3 item 27: custom field values + checklist rollup.
            customFieldValues: {
                include: { definition: { select: { key: true, name: true, type: true } } },
            },
            checklistItems: {
                select: { id: true, title: true, isDone: true, order: true },
                orderBy: [{ order: 'asc' as const }, { createdAt: 'asc' as const }],
            },
        };

        const tasks = await prisma.task.findMany({
            where,
            orderBy,
            skip,
            take: effectiveLimit,
            include: isCompact ? compactInclude : fullInclude,
        });

        const tasksWithUnansweredComments = tasks.map(task => {
            const lastComment = task.comments[0];
            const isClientComment = lastComment
                ? (lastComment.clientId !== null || lastComment.clientMemberId !== null) && lastComment.userId === null
                : false;
            const { comments, linksAsSource, linksAsTarget, customFieldValues, checklistItems, ...rest } = task as any;
            if (isCompact) {
                return {
                    ...rest,
                    hasUnansweredComment: isClientComment,
                };
            }
            const blockerCount = computeBlockerCount(linksAsSource, linksAsTarget);
            const checklist = checklistItems || [];
            return {
                ...rest,
                hasUnansweredComment: isClientComment,
                isBlocked: blockerCount > 0,
                blockerCount,
                customFields: mapCustomFieldValues(customFieldValues),
                checklist,
                checklistProgress: {
                    done: checklist.filter((item: any) => item.isDone).length,
                    total: checklist.length,
                },
            };
        });

        res.json({
            tasks: tasksWithUnansweredComments,
            pagination: {
                totalTasks,
                totalPages,
                currentPage: effectivePage,
                hasNextPage: effectivePage < totalPages,
                hasPrevPage: effectivePage > 1
            }
        });

    } catch (error) {
        console.error('Error fetching tasks:', error);
        res.status(500).json({ error: 'Failed to fetch tasks' });
    }
};

// --- CSV Export / Import (P3b, audit P3 item 30) ---

const TASK_CSV_COLUMNS = ['id', 'title', 'status', 'priority', 'type', 'assignees', 'estimate', 'dueDate', 'project'];

/** Task CSV export: list ke same scope/filters, sirf safe columns (no description/money). */
export const exportTasksCsv = async (req: AuthRequest, res: Response) => {
    try {
        const built = await buildTaskListWhere(req, req.query);
        const tasks = built
            ? await prisma.task.findMany({
                where: built.where,
                orderBy: [{ updatedAt: 'desc' }, { position: 'asc' }],
                take: 5000,
                include: {
                    project: { select: { name: true } },
                    assignee: { select: { email: true } },
                    assignees: { include: { user: { select: { email: true } } } },
                },
            })
            : [];

        const rows = tasks.map(task => ({
            id: escapeCsvFormula(task.id),
            title: escapeCsvFormula(task.title),
            status: escapeCsvFormula(task.status),
            priority: escapeCsvFormula(task.priority),
            type: escapeCsvFormula(task.type),
            assignees: escapeCsvFormula(Array.from(new Set([
                task.assignee?.email,
                ...task.assignees.map(assignee => assignee.user?.email),
            ].filter(Boolean))).join(';')),
            estimate: task.storyPoints ?? '',
            dueDate: task.dueDate ? task.dueDate.toISOString().slice(0, 10) : '',
            project: escapeCsvFormula(task.project?.name ?? ''),
        }));
        const csv = rows.length > 0 ? Papa.unparse(rows, { columns: TASK_CSV_COLUMNS }) : TASK_CSV_COLUMNS.join(',') + '\n';

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename=tasks_export.csv');
        if (tasks.length >= 5000) res.setHeader('X-Export-Truncated', 'true');
        return res.send(withCsvBom(csv));
    } catch (error) {
        res.status(500).json({ error: 'Failed to export tasks' });
    }
};

/**
 * Task CSV import (multipart `file`).
 * Row rules: title required, project company-check (id ya exact name), status
 * project ke ProjectStatus.key whitelist se (legacy/standalone rows par
 * TASK_STATUSES fallback; khaali status = project default), assignee emails
 * company users se resolve hote hain. Har row alag try hoti hai;
 * failures row number ke saath report hote hain, baaki rows chalte rehte hain.
 */
export const importTasksCsv = async (req: AuthRequest, res: Response) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
        if (hasNulByte(req.file.buffer)) return res.status(400).json({ error: 'File must be UTF-8 CSV' });

        const parsed = Papa.parse(stripCsvBom(req.file.buffer.toString('utf8')), { header: true, skipEmptyLines: true });
        const rows = parsed.data as any[];
        if (rows.length === 0) return res.status(400).json({ error: 'CSV file is empty' });
        if (rows.length > 1000) return res.status(400).json({ error: 'Too many rows (max 1000)' });

        const headers = parsed.meta.fields || [];
        if (!headers.includes('title')) return res.status(400).json({ error: 'Missing required CSV column: title' });

        const companyId = req.user!.companyId;
        const projectIds = Array.from(new Set(rows.map(row => String(row.projectId || '').trim()).filter(Boolean)));
        const projectNames = Array.from(new Set(rows.map(row => String(row.project || '').trim()).filter(Boolean)));
        const [projectsById, projectsByName] = await Promise.all([
            projectIds.length > 0
                ? prisma.project.findMany({ where: { id: { in: projectIds }, companyId }, select: { id: true, name: true } })
                : [],
            projectNames.length > 0
                ? prisma.project.findMany({ where: { name: { in: projectNames }, companyId }, select: { id: true, name: true } })
                : [],
        ]);
        const projectIdSet = new Set(projectsById.map(project => project.id));
        const projectIdByName = new Map(projectsByName.map(project => [project.name, project.id]));

        // Custom workflow: resolved projects ke status keys/default ek hi query me
        // (TASK_STATUSES fallback sirf legacy/standalone rows ke liye).
        const resolvedProjectIds = Array.from(new Set([...projectIdSet, ...Array.from(projectIdByName.values())]));
        const projectStatusRows = resolvedProjectIds.length > 0
            ? await prisma.projectStatus.findMany({
                where: { projectId: { in: resolvedProjectIds } },
                orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
                select: { projectId: true, key: true, category: true, isDefault: true },
            })
            : [];
        const statusRowsByProject = new Map<string, { key: string; category: string; isDefault: boolean }[]>();
        for (const statusRow of projectStatusRows) {
            const list = statusRowsByProject.get(statusRow.projectId) ?? [];
            list.push(statusRow);
            statusRowsByProject.set(statusRow.projectId, list);
        }
        const statusKeysByProject = new Map<string, string[]>();
        const defaultStatusByProject = new Map<string, string>();
        for (const [projectId, rows] of statusRowsByProject) {
            statusKeysByProject.set(projectId, rows.map(statusRow => statusRow.key));
            // Same rule as resolveDefaultProjectStatusKey: isDefault ?? first todo category ?? 'todo'.
            defaultStatusByProject.set(
                projectId,
                rows.find(statusRow => statusRow.isDefault)?.key
                    ?? rows.find(statusRow => statusRow.category === 'todo')?.key
                    ?? 'todo'
            );
        }

        const emails = Array.from(new Set(rows.flatMap(row =>
            String(row.assignees || row.assigneeEmails || '')
                .split(/[;,]/).map(email => email.trim().toLowerCase()).filter(Boolean)
        )));
        const users = emails.length > 0
            ? await prisma.user.findMany({ where: { email: { in: emails }, companyId }, select: { id: true, email: true } })
            : [];
        const userIdByEmail = new Map(users.map(user => [user.email.toLowerCase(), user.id]));

        const failures: { row: number; error: string }[] = [];
        let successCount = 0;

        for (let index = 0; index < rows.length; index++) {
            const row = rows[index];
            const rowNumber = index + 2; // header = row 1

            const title = typeof row.title === 'string' ? row.title.trim() : '';
            if (!title) {
                failures.push({ row: rowNumber, error: 'title is required' });
                continue;
            }

            let projectId: string | null = null;
            if (String(row.projectId || '').trim()) {
                projectId = String(row.projectId).trim();
                if (!projectIdSet.has(projectId)) {
                    failures.push({ row: rowNumber, error: 'Project not found in your company' });
                    continue;
                }
            } else if (String(row.project || '').trim()) {
                projectId = projectIdByName.get(String(row.project).trim()) ?? null;
                if (!projectId) {
                    failures.push({ row: rowNumber, error: 'Project not found in your company' });
                    continue;
                }
            }

            // Custom workflow: project resolve hone ke baad uske status keys se validate.
            // Standalone / legacy project (koi status row nahi) par TASK_STATUSES.
            const projectStatusKeys = projectId ? (statusKeysByProject.get(projectId) ?? []) : [];
            const allowedStatuses: readonly string[] = projectStatusKeys.length > 0 ? projectStatusKeys : TASK_STATUSES;
            const normalizedRowStatus = normalizeTaskStatus(String(row.status || '').trim());
            const status = (typeof normalizedRowStatus === 'string' && normalizedRowStatus)
                || (projectId ? (defaultStatusByProject.get(projectId) ?? 'todo') : 'todo');
            if (!allowedStatuses.includes(status)) {
                failures.push({ row: rowNumber, error: `Invalid status '${status}' (allowed: ${allowedStatuses.join(', ')})` });
                continue;
            }

            const rowEmails = Array.from(new Set(String(row.assignees || row.assigneeEmails || '')
                .split(/[;,]/).map(email => email.trim().toLowerCase()).filter(Boolean)));
            const assigneeIds: string[] = [];
            let assigneeError: string | null = null;
            for (const email of rowEmails) {
                const userId = userIdByEmail.get(email);
                if (!userId) {
                    assigneeError = `Assignee not found: ${email}`;
                    break;
                }
                assigneeIds.push(userId);
            }
            if (assigneeError) {
                failures.push({ row: rowNumber, error: assigneeError });
                continue;
            }

            const estimateRaw = row.estimate ?? row.storyPoints;
            let storyPoints: number | null = null;
            if (estimateRaw !== undefined && String(estimateRaw).trim() !== '') {
                storyPoints = parseInt(String(estimateRaw), 10);
                if (!Number.isFinite(storyPoints) || storyPoints < 0) {
                    failures.push({ row: rowNumber, error: 'Invalid estimate' });
                    continue;
                }
            }

            let dueDate: Date | null = null;
            if (String(row.dueDate || '').trim()) {
                const parsedDate = new Date(String(row.dueDate).trim());
                if (Number.isNaN(parsedDate.getTime())) {
                    failures.push({ row: rowNumber, error: 'Invalid dueDate' });
                    continue;
                }
                dueDate = parsedDate;
            }

            const rawVisibility = row.visibility === undefined || String(row.visibility).trim() === ''
                ? undefined
                : String(row.visibility).trim().toLowerCase();
            const parsedVisibility = parseTaskVisibility(rawVisibility);
            if (parsedVisibility.error) {
                failures.push({ row: rowNumber, error: parsedVisibility.error });
                continue;
            }
            const visibility = parsedVisibility.value ?? 'internal';

            try {
                // XOR-safe: scalar fields (unchecked input), phir multi-assignee join rows.
                const createdTask = await prisma.task.create({
                    data: {
                        title,
                        status,
                        priority: String(row.priority || 'medium').trim() || 'medium',
                        type: String(row.type || 'task').trim() || 'task',
                        visibility,
                        projectId,
                        createdById: req.user!.id,
                        storyPoints,
                        dueDate,
                        assignedToId: assigneeIds[0] ?? null,
                    },
                    select: { id: true },
                });
                if (assigneeIds.length > 0) {
                    await prisma.taskAssignee.createMany({
                        data: assigneeIds.map(userId => ({ taskId: createdTask.id, userId })),
                        skipDuplicates: true,
                    });
                }
                successCount++;
            } catch (error) {
                console.error('Task import row error:', error);
                failures.push({ row: rowNumber, error: 'Failed to create task' });
            }
        }

        res.json({ successCount, failureCount: failures.length, failures });
    } catch (error) {
        res.status(500).json({ error: 'Failed to import tasks' });
    }
};

export const getTaskById = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const scope = PermissionService.getPermissionScope(req.user, 'ProjectTask', 'read');
        const userId = req.user!.id;

        const task = await prisma.task.findFirst({
            where: { id, OR: [{ project: { companyId: req.user!.companyId } }, { projectId: null, creator: { companyId: req.user!.companyId } }] },
            include: {
                assignee: { select: { id: true, firstName: true, lastName: true } },
                assignees: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } } },
                clientAssignees: {
                    include: {
                        clientTeamMember: { select: { id: true, name: true, email: true } }
                    }
                },
                epic: true,
                subtasks: {
                    include: {
                        assignee: { select: { id: true, firstName: true, lastName: true } },
                        assignees: { include: { user: { select: { id: true, firstName: true, lastName: true } } } }
                    },
                    orderBy: { position: 'asc' }
                },
                parent: { select: { id: true, title: true } },
                creator: { select: { id: true, firstName: true, lastName: true } },
                clientCreator: { select: { id: true, name: true } },
                documents: true,
                // P3a item 1: links (blocker flags + normalized response).
                linksAsSource: {
                    include: { targetTask: { select: TASK_LINK_TASK_SELECT } },
                },
                linksAsTarget: {
                    include: { sourceTask: { select: TASK_LINK_TASK_SELECT } },
                },
                // P3a item 3: watchers (isWatching + count response me).
                watchers: {
                    select: { userId: true, user: { select: { id: true, firstName: true, lastName: true } } },
                },
                activeTimers: {
                    include: {
                        employee: { select: { firstName: true, lastName: true } }
                    }
                },
                comments: {
                    where: { parentId: null }, // Only get top-level comments
                    take: parseListLimit(req.query.limit, 100, 200), // P3b: capped
                    include: {
                        user: { select: { firstName: true, lastName: true, email: true } },
                        client: { select: { name: true, email: true } },
                        clientMember: { select: { name: true, email: true } },
                        replies: {
                            include: {
                                user: { select: { firstName: true, lastName: true, email: true } },
                                client: { select: { name: true, email: true } },
                                clientMember: { select: { name: true, email: true } },
                                replies: true
                            },
                            orderBy: { createdAt: 'asc' }
                        }
                    },
                    orderBy: { createdAt: 'asc' }
                },
                // P3 item 27: custom field values + checklist rollup.
                customFieldValues: {
                    include: { definition: { select: { key: true, name: true, type: true } } },
                },
                checklistItems: {
                    select: { id: true, title: true, isDone: true, order: true },
                    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
                }
            }
        });

        if (!task) return res.status(404).json({ error: 'Task not found' });

        // Enforce same scope visibility check for individual task access (Admin or PM bypass)
        if (!scope.all) {
            const isPM = task.projectId ? await PermissionService.isProjectManager(userId, task.projectId) : false;
            if (!isPM) {
                const isAssigned = task.assignedToId === userId;
                const isUnassigned = task.assignedToId === null;
                const isCreator = task.createdById === userId;
                const isInAssignees = task.assignees?.some((a: any) => a.user?.id === userId);

                const canSeeByOwned = scope.owned && (isAssigned || isUnassigned || isInAssignees);
                const canSeeByAdded = scope.added && isCreator;

                if (!canSeeByOwned && !canSeeByAdded) {
                    return res.status(403).json({ error: 'Access denied: You do not have permission to view this task' });
                }
            }
        }

        // P3a item 2: approved timesheet hours + remaining estimate.
        const timesheetAggregate = await prisma.timesheet.aggregate({
            where: { taskId: id, status: 'approved' },
            _sum: { hours: true },
        });
        const loggedHours = Math.round((Number(timesheetAggregate?._sum?.hours) || 0) * 100) / 100;
        const estimateHoursValue = (task as any).estimateHours === null || (task as any).estimateHours === undefined
            ? null
            : Number((task as any).estimateHours);
        const remainingEstimate = estimateHoursValue === null
            ? null
            : Math.round((estimateHoursValue - loggedHours) * 100) / 100;

        // Resolve URLs for task attachments (handles S3/local paths dynamically)
        if (task.documents && Array.isArray(task.documents)) {
            for (const doc of task.documents) {
                if (doc.filePath) {
                    doc.filePath = await StorageService.getFileUrl(doc.filePath, req.user!.companyId);
                }
            }
        }

        // P3a item 1/3: blocker flags, normalized links, watcher state (raw arrays response me nahi).
        const { linksAsSource, linksAsTarget, watchers, customFieldValues, checklistItems, ...taskRest } = task as any;
        const blockerCount = computeBlockerCount(linksAsSource, linksAsTarget);
        const watcherRows = watchers || [];
        const checklist = checklistItems || [];
        const links = [
            ...(linksAsSource || []).map((link: any) => ({
                id: link.id,
                relationType: link.relationType,
                direction: 'outgoing',
                task: link.targetTask,
                createdAt: link.createdAt,
            })),
            ...(linksAsTarget || []).map((link: any) => ({
                id: link.id,
                relationType: link.relationType,
                direction: 'incoming',
                task: link.sourceTask,
                createdAt: link.createdAt,
            })),
        ];

        res.json({
            ...taskRest,
            isBlocked: blockerCount > 0,
            blockerCount,
            links,
            isWatching: watcherRows.some((w: any) => w.userId === userId),
            watcherCount: watcherRows.length,
            loggedHours,
            remainingEstimate,
            customFields: mapCustomFieldValues(customFieldValues),
            checklist,
            checklistProgress: {
                done: checklist.filter((item: any) => item.isDone).length,
                total: checklist.length,
            },
        });
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch task details' });
    }
};

export const bulkUpdateTasks = async (req: AuthRequest, res: Response) => {
    try {
        const { taskIds, status } = req.body;
        if (!taskIds || !Array.isArray(taskIds) || taskIds.length === 0) {
            return res.status(400).json({ error: 'Invalid task IDs' });
        }
        if (!status) return res.status(400).json({ error: 'Status required' });
        if (typeof status !== 'string' || status.trim() === '') {
            return res.status(400).json({ error: 'Status required' });
        }

        const uniqueIds = Array.from(new Set(taskIds.map(String)));
        const userId = req.user!.id;

        // Verify permissions for each task (company-scoped)
        const tasks = await prisma.task.findMany({
            where: {
                id: { in: uniqueIds },
                OR: [{ project: { companyId: req.user!.companyId } }, { projectId: null, creator: { companyId: req.user!.companyId } }]
            },
            select: {
                id: true, projectId: true, assignedToId: true, createdById: true,
                status: true, title: true, priority: true, type: true, description: true,
                visibility: true, createdClientId: true,
                assignee: { select: { email: true, firstName: true, lastName: true } },
                creator: { select: { firstName: true, lastName: true } },
                assignees: { select: { userId: true } },
            }
        });

        if (tasks.length !== uniqueIds.length) {
            return res.status(404).json({ error: 'One or more tasks were not found' });
        }

        // Custom workflow: har project ke apne status keys (standalone TASK_STATUSES).
        const statusKeysByProject = new Map<string, string[]>();
        for (const projectId of Array.from(new Set(tasks.map(t => t.projectId).filter((id): id is string => !!id)))) {
            statusKeysByProject.set(projectId, await getProjectStatusKeys(projectId));
        }
        for (const task of tasks) {
            const projectKeys = task.projectId ? statusKeysByProject.get(task.projectId) : undefined;
            const allowed = projectKeys && projectKeys.length > 0 ? projectKeys : [...TASK_STATUSES];
            if (!allowed.includes(status)) {
                return res.status(400).json({ error: `Invalid status. Allowed: ${allowed.join(', ')}` });
            }
        }

        const scope = PermissionService.getPermissionScope(req.user, 'ProjectTask', 'update');
        for (const task of tasks) {
            const isPM = !scope.all && task.projectId
                ? await PermissionService.isProjectManager(userId, task.projectId)
                : false;
            if (!scope.all && !isPM) {
                const isAssigned = task.assignedToId === userId
                    || (task.assignees || []).some((a: any) => a.userId === userId);
                const isCreator = task.createdById === userId;
                if (!((scope.owned && (isAssigned || !task.projectId)) || (scope.added && (isCreator || !task.projectId)))) {
                    return res.status(403).json({ error: `Permission denied for task ${task.id}` });
                }
            }
        }

        const affected = tasks.filter(t => t.status !== status);

        await prisma.task.updateMany({
            where: {
                id: { in: uniqueIds },
                OR: [{ project: { companyId: req.user!.companyId } }, { projectId: null, creator: { companyId: req.user!.companyId } }]
            },
            data: { status }
        });

        // Bulk update ke side effects (pehle chupke se status badal jata tha):
        // TaskHistory + project-wise grouped TASK_STATUS_CHANGE automation + socket emit.
        if (affected.length > 0) {
            await prisma.taskHistory.createMany({
                data: affected.map(t => ({
                    taskId: t.id,
                    userId,
                    field: 'status',
                    oldValue: t.status,
                    newValue: status,
                }))
            });

            const byProject = new Map<string, typeof affected>();
            for (const t of affected) {
                if (!t.projectId) continue;
                const bucket = byProject.get(t.projectId) || [];
                bucket.push(t);
                byProject.set(t.projectId, bucket);
            }

            for (const [projectId, projectTasks] of byProject) {
                for (const t of projectTasks) {
                    AutomationService.evaluateRules(projectId, 'TASK_STATUS_CHANGE', {
                        taskId: t.id,
                        projectId,
                        oldStatus: t.status,
                        newStatus: status,
                        taskTitle: t.title,
                        assigneeEmail: t.assignee?.email || undefined,
                        assigneeName: t.assignee ? `${t.assignee.firstName} ${t.assignee.lastName}` : undefined,
                        companyId: req.user!.companyId,
                        description: t.description || undefined,
                        creatorName: t.creator ? `${t.creator.firstName} ${t.creator.lastName}` : undefined,
                        priority: t.priority || undefined,
                        type: t.type || undefined,
                    }).catch(err => console.error('Bulk status automation error:', err));

                    NotificationService.emitProjectUpdate(
                        projectId,
                        'TASK_UPDATED',
                        { id: t.id, status, projectId, visibility: t.visibility, createdClientId: t.createdClientId },
                        req.user!.companyId
                    );
                }

                recordProjectActivity(projectId, {
                    userId,
                    type: 'tasks_bulk_status_updated',
                    message: `Bulk status update to "${status}" (${projectTasks.length} task${projectTasks.length === 1 ? '' : 's'})`,
                    metadata: { status, taskIds: projectTasks.map((t) => t.id), count: projectTasks.length },
                });
            }
        }

        res.json({ message: 'Bulk update successful', updated: affected.length });
    } catch (error) {
        console.error("Bulk Update Error:", error);
        res.status(500).json({ error: 'Failed to bulk update tasks' });
    }
};

export const addComment = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params; // taskId

        const visibleTask = await assertTaskVisible(req, id);
        if (!visibleTask) return res.status(404).json({ error: 'Task not found' });

        const { content, parentId, isInternal } = req.body;

        // Flatten logic: parent same task ka hi hona chahiye, aur root tak walk karo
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
                isInternal: isInternal === undefined ? true : !!isInternal, // Default to internal for admin-side
                userId: req.user!.id
            },
            include: {
                user: { select: { firstName: true, lastName: true } },
                client: { select: { name: true, email: true } }
            }
        });

        const task = await prisma.task.findUnique({
            where: { id },
            include: {
                project: true,
                assignee: { select: { id: true, email: true, firstName: true } },
                assignees: { include: { user: { select: { id: true, email: true, firstName: true } } } },
                clientAssignees: { select: { clientTeamMemberId: true } },
                creator: { select: { firstName: true, lastName: true } },
                watchers: { select: { userId: true } }
            }
        });

        if (task) {
            if (task.projectId) {
                NotificationService.emitProjectUpdate(task.projectId, 'COMMENT_ADDED', { taskId: id, comment, task }, req.user!.companyId);

                if (comment.isInternal === false && isTaskVisibleToPortal(task)) {
                    const staffName = `${(req.user as any).firstName || ''} ${(req.user as any).lastName || ''}`.trim() || 'Delivery Team';
                    const assignedClientIds = ((task as any).clientAssignees || [])
                        .map((c: any) => c.clientTeamMemberId)
                        .filter(Boolean);
                    const targetMemberIds = assignedClientIds.length > 0
                        ? assignedClientIds
                        : ((await prisma.projectClientMember?.findMany?.({
                            where: { projectId: task.projectId },
                            select: { clientTeamMemberId: true },
                        })) ?? []).map((m: any) => m.clientTeamMemberId).filter(Boolean);
                    await notifyPortalUsersForTaskEvent({
                        companyId: req.user!.companyId,
                        projectId: task.projectId,
                        task,
                        kind: 'comment',
                        targetMemberIds,
                        includeMainClient: true,
                        title: 'New comment on task',
                        message: `${staffName} commented on "${task.title}"`,
                        type: 'task_update',
                    });
                }

                // Trigger COMMENT_ADDED automation rules
                const { AutomationService } = await import('../services/automation.service');
                const allAssigneeEmails = [
                    ...(task.assignee?.email ? [task.assignee.email] : []),
                    ...(task.assignees?.map((a: any) => a.user?.email).filter(Boolean) || [])
                ].filter((v: string, i: number, a: string[]) => a.indexOf(v) === i);
                AutomationService.evaluateRules(task.projectId, 'COMMENT_ADDED', {
                    taskId: id,
                    projectId: task.projectId,
                    taskTitle: task.title,
                    commenterName: `${(req.user as any).firstName} ${(req.user as any).lastName}`,
                    commentContent: content,
                    assigneeEmail: allAssigneeEmails[0] || task.assignee?.email || undefined,
                    assigneeId: task.assignedToId || undefined,
                    companyId: (req.user as any).companyId,
                    description: task.description || undefined,
                    creatorName: task.creator ? `${task.creator.firstName} ${task.creator.lastName}` : undefined,
                    priority: task.priority || undefined,
                    type: task.type || undefined
                }).catch(err => console.error('Comment automation error:', err));
            }

            // Handle Mentions
            const commenterName = `${(req.user as any).firstName} ${(req.user as any).lastName}`;
            NotificationService.handleMentions(content, commenterName, task, task.project ?? undefined, (req.user as any).companyId);

            // P3a item 3: watchers ko in-app notification (commenter ko nahi) — fire-and-forget.
            const watcherLink = task.projectId
                ? `/projects/${task.projectId}/tasks?taskId=${id}`
                : `/tasks?taskId=${id}`;
            for (const watcher of ((task as any).watchers || [])) {
                if (!watcher?.userId || watcher.userId === req.user!.id) continue;
                Promise.resolve(NotificationService.createNotification({
                    companyId: req.user!.companyId,
                    userId: watcher.userId,
                    title: 'New comment on task',
                    message: `${commenterName} commented on "${task.title}": ${String(content ?? '').slice(0, 140)}`,
                    type: 'task_update',
                    link: watcherLink,
                })).catch(() => {});
            }
        }

        res.status(201).json(comment);
    } catch (error) {
        res.status(500).json({ error: 'Failed to add comment' });
    }
};

export const getComments = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params; // taskId

        const visibleTask = await assertTaskVisible(req, id);
        if (!visibleTask) return res.status(404).json({ error: 'Task not found' });

        const comments = await prisma.taskComment.findMany({
            where: {
                taskId: id,
                parentId: null // Top-level only
            },
            orderBy: { createdAt: 'asc' },
            take: parseListLimit(req.query.limit, 100, 200), // P3b: capped
            include: {
                user: { select: { firstName: true, lastName: true } },
                client: { select: { name: true } },
                clientMember: { select: { id: true, name: true } },
                replies: {
                    include: {
                        user: { select: { firstName: true, lastName: true } },
                        client: { select: { name: true } },
                        clientMember: { select: { id: true, name: true } }
                    },
                    orderBy: { createdAt: 'asc' }
                }
            }
        });
        res.json(comments);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch comments' });
    }
};

export const getTaskHistory = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;

        const visibleTask = await assertTaskVisible(req, id);
        if (!visibleTask) return res.status(404).json({ error: 'Task not found' });

        const history = await prisma.taskHistory.findMany({
            where: { taskId: id },
            include: {
                user: { select: { firstName: true, lastName: true } },
                client: { select: { name: true } },
                clientMember: { select: { id: true, name: true } }
            },
            orderBy: { createdAt: 'desc' },
            take: parseListLimit(req.query.limit, 100, 200), // P3b: capped
        });
        res.json(history);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch history' });
    }
};

export const deleteTaskComment = async (req: AuthRequest, res: Response) => {
    try {
        const { id, commentId } = req.params;
        const userId = req.user!.id;

        const comment = await prisma.taskComment.findFirst({
            where: { id: commentId, task: { OR: [{ project: { companyId: req.user!.companyId } }, { projectId: null, creator: { companyId: req.user!.companyId } }] } },
        });

        if (!comment) return res.status(404).json({ error: 'Comment not found' });

        // Permission Check: Owner OR 'delete: all'
        const isOwner = comment.userId === userId;
        const scope = PermissionService.getPermissionScope(req.user, 'ProjectTask', 'delete');

        if (!isOwner && !scope.all) {
            return res.status(403).json({ error: 'Access denied' });
        }

        await prisma.taskComment.delete({ where: { id: commentId } });

        // Emit Real-time Event
        const task = await prisma.task.findUnique({ where: { id }, select: { projectId: true } });
        if (task && task.projectId) {
            NotificationService.emitProjectUpdate(task.projectId, 'COMMENT_DELETED', { taskId: id, commentId }, req.user!.companyId);
        }

        res.json({ message: 'Comment deleted' });
    } catch (error) {
        console.error('Delete comment error:', error);
        res.status(500).json({ error: 'Failed to delete comment' });
    }
};

export const getMyTaskAnalysis = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;

        const tasks = await prisma.task.findMany({
            where: {
                OR: [
                    { assignedToId: userId },
                    { assignees: { some: { userId } } }
                ],
                project: { companyId: req.user!.companyId }
            },
            include: { project: { select: { name: true } } },
            take: 500, // P3b: analysis cap
        });

        const now = new Date();
        const projectIds = Array.from(
            new Set(tasks.map((t) => t.projectId).filter((pid): pid is string => Boolean(pid)))
        );
        const rawWorkflowStatuses =
            projectIds.length > 0 && prisma.projectStatus?.findMany
                ? await prisma.projectStatus.findMany({
                      where: { projectId: { in: projectIds } },
                      select: { projectId: true, key: true, category: true },
                  })
                : [];
        const statusCategoryMap = new Map<string, string>();
        if (Array.isArray(rawWorkflowStatuses)) {
            for (const row of rawWorkflowStatuses) {
                statusCategoryMap.set(`${row.projectId}:${row.key}`, row.category);
            }
        }
        // Custom workflows classify done/in_progress/todo/blocked/review/backlog/cancelled by ProjectStatus.category; fallback to legacy strings.
        const resolveCategory = (task: { projectId?: string | null; status: string }) => {
            if (task.projectId) {
                const cat = statusCategoryMap.get(`${task.projectId}:${task.status}`);
                if (cat) return cat;
            }
            const raw = (task.status || '').toLowerCase();
            if (raw === 'done' || raw === 'completed') return 'done';
            if (raw === 'cancelled' || raw === 'canceled') return 'cancelled';
            if (raw === 'in-progress' || raw === 'in_progress') return 'in_progress';
            if (raw === 'blocked' || raw === 'on-hold' || raw === 'on_hold') return 'blocked';
            if (raw === 'review' || raw === 'in-review') return 'review';
            if (raw === 'backlog') return 'backlog';
            return 'todo';
        };
        const isCompletedStatus = (task: { projectId?: string | null; status: string }) =>
            resolveCategory(task) === 'done';
        const isClosedStatus = (task: { projectId?: string | null; status: string }) => {
            const cat = resolveCategory(task);
            return cat === 'done' || cat === 'cancelled';
        };
        const stats = {
            total: tasks.length,
            backlog: tasks.filter(t => resolveCategory(t) === 'backlog').length,
            todo: tasks.filter(t => resolveCategory(t) === 'todo').length,
            inProgress: tasks.filter(t => resolveCategory(t) === 'in_progress').length,
            blocked: tasks.filter(t => resolveCategory(t) === 'blocked').length,
            review: tasks.filter(t => resolveCategory(t) === 'review').length,
            completed: tasks.filter(t => isCompletedStatus(t)).length,
            cancelled: tasks.filter(t => resolveCategory(t) === 'cancelled').length,
            overdue: tasks.filter(t => !isClosedStatus(t) && t.dueDate && new Date(t.dueDate) < now).length,
            highPriority: tasks.filter(t => t.priority === 'high').length,
            lowPriority: tasks.filter(t => t.priority === 'low').length,
            mediumPriority: tasks.filter(t => t.priority === 'medium').length,
        };

        // Project Distribution
        const projectMap: Record<string, number> = {};
        tasks.forEach(t => {
            if (t.project?.name) {
                projectMap[t.project.name] = (projectMap[t.project.name] || 0) + 1;
            }
        });

        const projectData = Object.entries(projectMap)
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 5);

        // Recent Updates
        const recentTasks = tasks
            .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
            .slice(0, 5)
            .map(t => ({
                id: t.id,
                title: t.title,
                status: t.status,
                updatedAt: t.updatedAt,
                projectName: t.project?.name,
                projectId: t.projectId
            }));

        res.json({ stats, projectData, recentTasks });
    } catch (error) {
        console.error("Task Analysis Error:", error);
        res.status(500).json({ error: 'Failed to fetch task analysis' });
    }
};

/** Per-user task ordering (strictly isolated by staff user + scope + board/list). */
export const getTaskUserOrder = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        const userId = req.user?.id;
        if (!companyId || !userId) return res.status(401).json({ error: 'Unauthorized' });

        const scopeKey = normalizeTaskOrderScopeKey(req.query.scopeKey);
        const viewMode = req.query.viewMode;
        if (!scopeKey || !isStaffTaskOrderViewMode(viewMode)) {
            return res.status(400).json({ error: 'Valid scopeKey and viewMode are required' });
        }

        const projectId = scopeKeyProjectId(scopeKey);
        if (projectId) {
            const project = await prisma.project.findFirst({
                where: { id: projectId, companyId },
                select: { id: true },
            });
            if (!project) return res.status(404).json({ error: 'Project not found' });
        }

        const result = await getUserTaskOrder({
            companyId,
            actorKey: `staff:${userId}`,
            scopeKey,
            viewMode,
        });
        res.json(result);
    } catch (error) {
        console.error('Get Task User Order Error:', error);
        res.status(500).json({ error: 'Failed to fetch task order preferences' });
    }
};

export const putTaskUserOrder = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        const userId = req.user?.id;
        if (!companyId || !userId) return res.status(401).json({ error: 'Unauthorized' });

        const scopeKey = normalizeTaskOrderScopeKey(req.body?.scopeKey);
        const viewMode = req.body?.viewMode;
        if (!scopeKey || !isStaffTaskOrderViewMode(viewMode)) {
            return res.status(400).json({ error: 'Valid scopeKey and viewMode are required' });
        }

        const projectId = scopeKeyProjectId(scopeKey);
        if (projectId) {
            const project = await prisma.project.findFirst({
                where: { id: projectId, companyId },
                select: { id: true },
            });
            if (!project) return res.status(404).json({ error: 'Project not found' });
        }

        const result = await saveUserTaskOrder({
            companyId,
            actorKey: `staff:${userId}`,
            scopeKey,
            viewMode,
            rawState: req.body?.state ?? req.body,
        });
        res.json(result);
    } catch (error) {
        console.error('Save Task User Order Error:', error);
        res.status(500).json({ error: 'Failed to save task order preferences' });
    }
};

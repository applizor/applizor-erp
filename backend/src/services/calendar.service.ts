import prisma from '../prisma/client';
import { MICROSOFT_NOT_CONNECTED_MESSAGE, getMicrosoftGraphToken } from './graph-token.service';
import { graphDelete, graphPatch, graphPost } from './graph.client';

/**
 * Outlook Calendar sync for a project (Microsoft 365, per-tenant Graph token).
 *
 * - Active tasks (dueDate set, not done, capped at 100) and milestones (dueDate
 *   set, not completed) become all-day events on the connected user's calendar.
 * - Items that already have `outlookEventId` are patched (never re-created), so
 *   repeated syncs are idempotent.
 * - Items that became done or lost their dueDate get their event deleted and
 *   `outlookEventId` cleared.
 * - Graph calls run in batches of `CALENDAR_SYNC_BATCH_SIZE`; a per-item error
 *   is counted in `failed` and never aborts the rest of the sync.
 */
export interface CalendarSyncSummary {
    synced: number;
    updated: number;
    removed: number;
    failed: number;
}

export const CALENDAR_SYNC_BATCH_SIZE = 5;
export const CALENDAR_SYNC_TASK_LIMIT = 100;
export const CALENDAR_EVENT_CATEGORY = 'Applizor';

const DONE_TASK_STATUSES = ['done', 'completed'];
const COMPLETED_MILESTONE_STATUS = 'completed';
const DAY_MS = 24 * 60 * 60 * 1000;

type CalendarItemKind = 'task' | 'milestone';

interface CalendarItem {
    kind: CalendarItemKind;
    id: string;
    title: string;
    dueDate: Date | null;
    outlookEventId: string | null;
    /** Done ya dueDate hat gaya: Outlook event delete karna hai. */
    remove: boolean;
}

const httpError = (message: string, status: number): Error => Object.assign(new Error(message), { status });

const eventPath = (eventId: string) => `/me/events/${encodeURIComponent(eventId)}`;

/**
 * All-day event: start dueDate ke UTC din ka 00:00, end agle din 00:00
 * (Graph all-day events me end exclusive hota hai), dono timeZone UTC.
 */
const toGraphAllDayRange = (dueDate: Date) => {
    const start = new Date(Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate()));
    const end = new Date(start.getTime() + DAY_MS);
    const dateTime = (value: Date) => `${value.toISOString().slice(0, 10)}T00:00:00`;
    return {
        isAllDay: true,
        start: { dateTime: dateTime(start), timeZone: 'UTC' },
        end: { dateTime: dateTime(end), timeZone: 'UTC' },
    };
};

const buildEventPayload = (project: { id: string; name: string }, item: CalendarItem) => {
    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
    return {
        subject: `[${project.name}] ${item.title}`,
        bodyPreview: `${frontendUrl}/projects/${project.id}`,
        ...toGraphAllDayRange(item.dueDate as Date),
        categories: [CALENDAR_EVENT_CATEGORY],
    };
};

const runInBatches = async <T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> => {
    for (let index = 0; index < items.length; index += limit) {
        await Promise.all(items.slice(index, index + limit).map(worker));
    }
};

const persistOutlookEventId = (item: CalendarItem, outlookEventId: string | null) =>
    item.kind === 'task'
        ? prisma.task.update({ where: { id: item.id }, data: { outlookEventId } })
        : prisma.milestone.update({ where: { id: item.id }, data: { outlookEventId } });

const syncItem = async (
    project: { id: string; name: string },
    accessToken: string,
    item: CalendarItem,
    summary: CalendarSyncSummary
): Promise<void> => {
    try {
        if (item.remove && item.outlookEventId) {
            try {
                await graphDelete(eventPath(item.outlookEventId), accessToken);
            } catch (error: any) {
                // 404: event Outlook me pehle hi nahi hai; local id phir bhi clear karo.
                if (error?.status !== 404) throw error;
            }
            await persistOutlookEventId(item, null);
            summary.removed += 1;
            return;
        }

        if (!item.dueDate) return;

        const payload = buildEventPayload(project, item);
        if (item.outlookEventId) {
            await graphPatch(eventPath(item.outlookEventId), accessToken, payload);
            summary.updated += 1;
            return;
        }

        const event = await graphPost<{ id?: string }>('/me/events', accessToken, payload);
        if (!event?.id) throw new Error('Microsoft Graph returned no event id');
        await persistOutlookEventId(item, event.id);
        summary.synced += 1;
    } catch (error: any) {
        summary.failed += 1;
        console.error(`[CalendarSync] ${item.kind} ${item.id} failed:`, error?.message || error);
    }
};

export const syncProjectCalendar = async (projectId: string, companyId: string): Promise<CalendarSyncSummary> => {
    if (typeof projectId !== 'string' || !projectId.trim() || typeof companyId !== 'string' || !companyId.trim()) {
        throw httpError('Project not found', 404);
    }

    const project = await prisma.project.findFirst({
        where: { id: projectId, companyId },
        select: { id: true, name: true },
    });
    if (!project) throw httpError('Project not found', 404);

    let accessToken: string;
    try {
        accessToken = await getMicrosoftGraphToken(companyId);
    } catch (error: any) {
        if (error?.message === MICROSOFT_NOT_CONNECTED_MESSAGE) {
            throw httpError(MICROSOFT_NOT_CONNECTED_MESSAGE, 400);
        }
        throw error;
    }

    const [activeTasks, staleTasks, activeMilestones, staleMilestones] = await Promise.all([
        prisma.task.findMany({
            where: { projectId, dueDate: { not: null }, status: { notIn: DONE_TASK_STATUSES } },
            select: { id: true, title: true, dueDate: true, outlookEventId: true },
            orderBy: { dueDate: 'asc' },
            take: CALENDAR_SYNC_TASK_LIMIT,
        }),
        prisma.task.findMany({
            where: {
                projectId,
                outlookEventId: { not: null },
                OR: [{ dueDate: null }, { status: { in: DONE_TASK_STATUSES } }],
            },
            select: { id: true, title: true, dueDate: true, outlookEventId: true },
        }),
        prisma.milestone.findMany({
            where: { projectId, dueDate: { not: null }, status: { not: COMPLETED_MILESTONE_STATUS } },
            select: { id: true, title: true, dueDate: true, outlookEventId: true },
            orderBy: { dueDate: 'asc' },
        }),
        prisma.milestone.findMany({
            where: {
                projectId,
                outlookEventId: { not: null },
                OR: [{ dueDate: null }, { status: COMPLETED_MILESTONE_STATUS }],
            },
            select: { id: true, title: true, dueDate: true, outlookEventId: true },
        }),
    ]);

    const items: CalendarItem[] = [
        ...activeTasks.map((task) => ({ kind: 'task' as const, ...task, remove: false })),
        ...staleTasks.map((task) => ({ kind: 'task' as const, ...task, remove: true })),
        ...activeMilestones.map((milestone) => ({ kind: 'milestone' as const, ...milestone, remove: false })),
        ...staleMilestones.map((milestone) => ({ kind: 'milestone' as const, ...milestone, remove: true })),
    ];

    const summary: CalendarSyncSummary = { synced: 0, updated: 0, removed: 0, failed: 0 };
    await runInBatches(items, CALENDAR_SYNC_BATCH_SIZE, (item) => syncItem(project, accessToken, item, summary));
    return summary;
};

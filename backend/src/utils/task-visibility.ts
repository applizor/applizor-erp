/**
 * Task visibility (PM batch): `internal` (default) tasks sirf staff ko dikhte
 * hain, `client` tasks portal par bhi. Portal additionally apne banaye tasks
 * (createdClientId not null) dekhta hai taaki client ka apna issue na chhupe.
 */
import { Prisma } from '@prisma/client';

export const TASK_VISIBILITIES = ['internal', 'client'] as const;
export type TaskVisibility = (typeof TASK_VISIBILITIES)[number];

export function isValidTaskVisibility(value: unknown): value is TaskVisibility {
    return typeof value === 'string' && (TASK_VISIBILITIES as readonly string[]).includes(value);
}

/** Body field validation: absent = no change, invalid = error. */
export function parseTaskVisibility(raw: unknown): { value?: TaskVisibility; error?: string } {
    if (raw === undefined || raw === null) return {};
    if (!isValidTaskVisibility(raw)) {
        return { error: `Invalid visibility. Allowed: ${TASK_VISIBILITIES.join(', ')}` };
    }
    return { value: raw };
}

/**
 * Portal visibility rule (list + by-id detail/comments/history ke liye ek hi source):
 * client-visible task ya client-created task.
 */
export function isTaskVisibleToPortal(task: {
    visibility?: string | null;
    createdClientId?: string | null;
}): boolean {
    return task.visibility === 'client' || !!task.createdClientId;
}

/** Prisma where fragment for the portal task list (same rule as `isTaskVisibleToPortal`). */
export const portalTaskVisibilityWhere = (): Prisma.TaskWhereInput => ({
    OR: [{ visibility: 'client' }, { createdClientId: { not: null } }],
});

import prisma from '../prisma/client';

export type TaskOrderViewMode = 'board' | 'list' | 'portal-board' | 'portal-table';

export interface UserTaskOrderState {
    ranks: Record<string, number>;
    updatedAt: number;
}

const MAX_ORDER_ENTRIES = 1500;
const STAFF_VIEW_MODES = new Set<TaskOrderViewMode>(['board', 'list']);
const PORTAL_VIEW_MODES = new Set<TaskOrderViewMode>(['portal-board', 'portal-table']);

export function isStaffTaskOrderViewMode(raw: unknown): raw is 'board' | 'list' {
    return typeof raw === 'string' && STAFF_VIEW_MODES.has(raw as TaskOrderViewMode);
}

export function isPortalTaskOrderViewMode(raw: unknown): raw is 'portal-board' | 'portal-table' {
    return typeof raw === 'string' && PORTAL_VIEW_MODES.has(raw as TaskOrderViewMode);
}

/** Normalize order scope key ("global" or "project:<id>"). Returns null when invalid. */
export function normalizeTaskOrderScopeKey(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 120) return null;
    if (trimmed === 'global') return 'global';
    if (trimmed.startsWith('project:')) {
        const pid = trimmed.slice('project:'.length).trim();
        if (!pid || pid.length > 80) return null;
        return `project:${pid}`;
    }
    return null;
}

/** Extract projectId from a normalized scopeKey, or null for "global". */
export function scopeKeyProjectId(scopeKey: string): string | null {
    return scopeKey.startsWith('project:') ? scopeKey.slice('project:'.length) : null;
}

/** Validate and clamp client-supplied rank state before persisting to JSONB. */
export function sanitizeUserTaskOrderState(raw: unknown): UserTaskOrderState {
    const empty: UserTaskOrderState = { ranks: {}, updatedAt: Date.now() };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
    const record = raw as Record<string, unknown>;
    const rawRanks = record.ranks;
    const ranks: Record<string, number> = {};
    if (rawRanks && typeof rawRanks === 'object' && !Array.isArray(rawRanks)) {
        const entries = Object.entries(rawRanks as Record<string, unknown>);
        const limit = Math.min(entries.length, MAX_ORDER_ENTRIES);
        for (let i = 0; i < limit; i++) {
            const [k, v] = entries[i];
            if (!k || k.length > 160) continue;
            if (typeof v === 'number' && Number.isFinite(v)) {
                ranks[k] = v;
            }
        }
    }
    const rawUpdated = Number(record.updatedAt);
    const updatedAt = Number.isFinite(rawUpdated) && rawUpdated >= 0 ? Math.round(rawUpdated) : Date.now();
    return { ranks, updatedAt };
}

function isMissingUserTaskOrderTableError(err: unknown): boolean {
    const code = (err as { code?: string })?.code;
    if (code === 'P2021') return true;
    const msg = (err as { message?: string })?.message || '';
    return msg.includes('UserTaskOrder') && msg.toLowerCase().includes('does not exist');
}

export async function getUserTaskOrder(params: {
    companyId: string;
    actorKey: string;
    scopeKey: string;
    viewMode: TaskOrderViewMode;
}): Promise<{ state: UserTaskOrderState | null; updatedAt: Date | null }> {
    const { companyId, actorKey, scopeKey, viewMode } = params;
    try {
        const row = await prisma.userTaskOrder.findUnique({
            where: {
                companyId_actorKey_scopeKey_viewMode: {
                    companyId,
                    actorKey,
                    scopeKey,
                    viewMode,
                },
            },
            select: { state: true, updatedAt: true },
        });
        if (!row) return { state: null, updatedAt: null };
        return {
            state: sanitizeUserTaskOrderState(row.state),
            updatedAt: row.updatedAt,
        };
    } catch (err) {
        if (isMissingUserTaskOrderTableError(err)) {
            return { state: null, updatedAt: null };
        }
        throw err;
    }
}

export async function saveUserTaskOrder(params: {
    companyId: string;
    actorKey: string;
    scopeKey: string;
    viewMode: TaskOrderViewMode;
    rawState: unknown;
}): Promise<{ state: UserTaskOrderState; updatedAt: Date }> {
    const { companyId, actorKey, scopeKey, viewMode, rawState } = params;
    const state = sanitizeUserTaskOrderState(rawState);
    try {
        const row = await prisma.userTaskOrder.upsert({
            where: {
                companyId_actorKey_scopeKey_viewMode: {
                    companyId,
                    actorKey,
                    scopeKey,
                    viewMode,
                },
            },
            create: {
                companyId,
                actorKey,
                scopeKey,
                viewMode,
                state: state as any,
            },
            update: {
                state: state as any,
            },
            select: { state: true, updatedAt: true },
        });
        return {
            state: sanitizeUserTaskOrderState(row.state),
            updatedAt: row.updatedAt,
        };
    } catch (err) {
        if (isMissingUserTaskOrderTableError(err)) {
            return { state, updatedAt: new Date() };
        }
        throw err;
    }
}

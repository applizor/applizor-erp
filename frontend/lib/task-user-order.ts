'use client';

export const TASK_ORDER_STEP = 1000;
const MIN_RANK_GAP = 1e-3;
const STORAGE_PREFIX = 'task_order:v2:';

export type TaskOrderViewMode = 'board' | 'list' | 'portal-board' | 'portal-table';

export interface UserTaskOrderState {
    ranks: Record<string, number>;
    updatedAt: number;
}

export const EMPTY_USER_TASK_ORDER: UserTaskOrderState = {
    ranks: {},
    updatedAt: 0,
};

export function normalizeOrderScopeKey(projectId?: string | null): string {
    if (!projectId || projectId === 'all') return 'global';
    return `project:${projectId}`;
}

export function buildTaskOrderStorageKey(
    actorKey: string,
    scopeKey: string,
    viewMode: TaskOrderViewMode,
): string {
    return `${STORAGE_PREFIX}${actorKey}:${scopeKey}:${viewMode}`;
}

/** Normalize raw JSON (also migrates legacy flat Record<string, number> maps). */
export function normalizeUserTaskOrderState(raw: unknown): UserTaskOrderState {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { ...EMPTY_USER_TASK_ORDER };
    }
    const obj = raw as Record<string, unknown>;
    const looksWrapped = 'ranks' in obj && obj.ranks && typeof obj.ranks === 'object' && !Array.isArray(obj.ranks);
    const source = (looksWrapped ? obj.ranks : obj) as Record<string, unknown>;
    const ranks: Record<string, number> = {};
    for (const [key, val] of Object.entries(source)) {
        if (key === 'updatedAt') continue;
        if (typeof val === 'number' && Number.isFinite(val)) {
            ranks[key] = val;
        }
    }
    const rawUpdated = looksWrapped ? Number(obj.updatedAt) : 0;
    const updatedAt = Number.isFinite(rawUpdated) && rawUpdated >= 0
        ? Math.round(rawUpdated)
        : Object.keys(ranks).length > 0
            ? Date.now()
            : 0;
    return { ranks, updatedAt };
}

export function readLocalUserTaskOrder(
    actorKey: string,
    scopeKey: string,
    viewMode: TaskOrderViewMode,
    legacyStorageKey?: string,
): UserTaskOrderState {
    if (typeof window === 'undefined') return { ...EMPTY_USER_TASK_ORDER };
    const primaryKey = buildTaskOrderStorageKey(actorKey, scopeKey, viewMode);
    try {
        const raw = window.localStorage.getItem(primaryKey);
        if (raw) {
            return normalizeUserTaskOrderState(JSON.parse(raw));
        }
        if (legacyStorageKey) {
            const legacyRaw = window.localStorage.getItem(legacyStorageKey);
            if (legacyRaw) {
                const migrated = normalizeUserTaskOrderState(JSON.parse(legacyRaw));
                window.localStorage.setItem(primaryKey, JSON.stringify(migrated));
                return migrated;
            }
        }
    } catch {
        // Ignore storage quota / malformed JSON errors
    }
    return { ...EMPTY_USER_TASK_ORDER };
}

export function writeLocalUserTaskOrder(
    actorKey: string,
    scopeKey: string,
    viewMode: TaskOrderViewMode,
    state: UserTaskOrderState,
): void {
    if (typeof window === 'undefined') return;
    try {
        const key = buildTaskOrderStorageKey(actorKey, scopeKey, viewMode);
        window.localStorage.setItem(key, JSON.stringify(state));
    } catch {
        // Ignore storage errors
    }
}

/**
 * Stable per-user sort:
 * - Ranked tasks sort by their user-specific numeric rank.
 * - Newly created tasks (createdAt > state.updatedAt) without a rank sort at the TOP so new work stays visible.
 * - Older unranked tasks (e.g. from later pagination pages) stay at the BOTTOM in server order.
 */
export function applyUserTaskOrder<T extends { createdAt?: string; updatedAt?: string }>(
    items: T[],
    state: UserTaskOrderState,
    getKey: (item: T) => string,
): T[] {
    if (items.length < 2) return items;
    const rankEntries = Object.keys(state.ranks);
    if (rankEntries.length === 0) return items;

    return items
        .map((item, index) => {
            const rank = state.ranks[getKey(item)];
            if (typeof rank === 'number' && Number.isFinite(rank)) {
                return { item, index, effRank: rank };
            }
            const createdMs = item.createdAt ? Date.parse(item.createdAt) : 0;
            const isNewlyCreated =
                state.updatedAt > 0 &&
                Number.isFinite(createdMs) &&
                createdMs > state.updatedAt;
            return {
                item,
                index,
                effRank: isNewlyCreated ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
            };
        })
        .sort((a, b) => (a.effRank !== b.effRank ? a.effRank - b.effRank : a.index - b.index))
        .map((entry) => entry.item);
}

/**
 * Compute updated `ranks` after placing `movedKey` at `insertIndex` inside `orderedSlice`
 * (where `orderedSlice` is ALREADY in its desired post-drop visual sequence).
 *
 * Guarantees `applyUserTaskOrder(orderedSlice)` evaluates in exact `orderedSlice` order —
 * re-indexing cleanly whenever unranked neighbors or tight fractional gaps appear.
 */
export function computeReorderedTaskRanks<T>(
    orderedSlice: T[],
    insertIndex: number,
    getKey: (item: T) => string,
    prevState: UserTaskOrderState,
    options?: { removeKey?: string },
): UserTaskOrderState {
    const nextRanks: Record<string, number> = { ...prevState.ranks };
    if (options?.removeKey) {
        delete nextRanks[options.removeKey];
    }

    if (orderedSlice.length === 0) {
        return { ranks: nextRanks, updatedAt: Date.now() };
    }

    const clampedIdx = Math.max(0, Math.min(insertIndex, orderedSlice.length - 1));
    const movedKey = getKey(orderedSlice[clampedIdx]);

    const otherRanks = orderedSlice.map((item, idx) =>
        idx === clampedIdx ? undefined : nextRanks[getKey(item)],
    );

    const prevRank = clampedIdx > 0 ? otherRanks[clampedIdx - 1] : undefined;
    const nextRank = clampedIdx < orderedSlice.length - 1 ? otherRanks[clampedIdx + 1] : undefined;

    // Fast path: moved between/beside already-ranked neighbors with strict room and monotonic order
    let prevNeighborOk = true;
    for (let i = 0; i < clampedIdx - 1; i++) {
        const a = otherRanks[i];
        const b = otherRanks[i + 1];
        if (a === undefined || b === undefined || a >= b) {
            prevNeighborOk = false;
            break;
        }
    }
    let nextNeighborOk = true;
    for (let i = clampedIdx + 1; i < orderedSlice.length - 1; i++) {
        const a = otherRanks[i];
        const b = otherRanks[i + 1];
        if (a === undefined || b === undefined || a >= b) {
            nextNeighborOk = false;
            break;
        }
    }

    const allNeighborsRanked =
        (clampedIdx === 0 || prevRank !== undefined) &&
        (clampedIdx === orderedSlice.length - 1 || nextRank !== undefined);

    if (prevNeighborOk && nextNeighborOk && allNeighborsRanked) {
        let candidate: number;
        if (prevRank !== undefined && nextRank !== undefined) {
            candidate = nextRank - prevRank >= MIN_RANK_GAP ? (prevRank + nextRank) / 2 : Number.NaN;
        } else if (prevRank !== undefined) {
            candidate = prevRank + TASK_ORDER_STEP;
        } else if (nextRank !== undefined) {
            candidate = nextRank - TASK_ORDER_STEP;
        } else {
            candidate = 0;
        }
        if (Number.isFinite(candidate)) {
            nextRanks[movedKey] = candidate;
            return { ranks: nextRanks, updatedAt: Date.now() };
        }
    }

    // Safe full-slice normalization: keeps every element strictly increasing inside this slice,
    // shifted cleanly relative to any unranked or already-ordered pages.
    let existingMin = 0;
    let hasExisting = false;
    for (const r of otherRanks) {
        if (typeof r === 'number' && Number.isFinite(r)) {
            if (!hasExisting || r < existingMin) {
                existingMin = r;
                hasExisting = true;
            }
        }
    }
    const base = hasExisting ? Math.min(0, Math.floor(existingMin / TASK_ORDER_STEP) * TASK_ORDER_STEP) : 0;
    orderedSlice.forEach((item, idx) => {
        nextRanks[getKey(item)] = base + idx * TASK_ORDER_STEP;
    });

    return { ranks: nextRanks, updatedAt: Date.now() };
}

/** Place an incoming card at the very top of a column for the current user. */
export function computeTopColumnRank<T>(
    destItems: T[],
    movedKey: string,
    getKey: (item: T) => string,
    prevState: UserTaskOrderState,
    options?: { removeKey?: string },
): UserTaskOrderState {
    const nextRanks: Record<string, number> = { ...prevState.ranks };
    if (options?.removeKey) {
        delete nextRanks[options.removeKey];
    }

    let firstRank: number | undefined;
    for (const item of destItems) {
        const r = nextRanks[getKey(item)];
        if (typeof r === 'number' && Number.isFinite(r)) {
            firstRank = firstRank === undefined ? r : Math.min(firstRank, r);
        }
    }
    nextRanks[movedKey] = firstRank !== undefined ? firstRank - TASK_ORDER_STEP : 0;
    return { ranks: nextRanks, updatedAt: Date.now() };
}

import type { ApiCollectionNode, ApiRequestSummary, ApiTreeFolder } from './api-workspace';

/**
 * "NEW / recently updated" badges for the API explorer tree.
 *
 * A request shows NEW when it was created within the window AND the current
 * user has not opened it since creation, and Updated when it was modified
 * within the window (after creation) and not opened since that edit. The
 * seen map is per actor + project in localStorage for now (Phase 1); the
 * per-user server session can take over later without changing callers.
 */

export const REQUEST_BADGE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type SeenRequestsMap = Record<string, number>;

export type RequestBadge = 'new' | 'updated' | null;

function seenStorageKey(projectId: string, actorKey: string): string {
    return `api_seen_requests:${actorKey || 'anon'}:${projectId}`;
}

export function readSeenMapStorage(key: string): SeenRequestsMap {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        const out: SeenRequestsMap = {};
        for (const [id, ts] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof ts === 'number' && Number.isFinite(ts)) out[id] = ts;
        }
        return out;
    } catch {
        return {};
    }
}

export function writeSeenMapStorage(key: string, map: SeenRequestsMap): void {
    try {
        localStorage.setItem(key, JSON.stringify(map));
    } catch {
        // Best effort (private mode / quota) — badges simply reappear next load.
    }
}

export function readSeenRequests(projectId: string, actorKey: string): SeenRequestsMap {
    if (!projectId) return {};
    return readSeenMapStorage(seenStorageKey(projectId, actorKey));
}

export function writeSeenRequests(projectId: string, actorKey: string, map: SeenRequestsMap): void {
    if (!projectId) return;
    writeSeenMapStorage(seenStorageKey(projectId, actorKey), map);
}

function parseTime(value?: string): number | null {
    if (!value) return null;
    const t = new Date(value).getTime();
    return Number.isFinite(t) ? t : null;
}

export function getRequestBadge(
    req: Pick<ApiRequestSummary, 'id' | 'createdAt' | 'updatedAt'>,
    seen: SeenRequestsMap,
    now: number = Date.now(),
): RequestBadge {
    const created = parseTime(req.createdAt);
    const updated = parseTime(req.updatedAt);
    const seenAt = seen[req.id] ?? 0;
    const windowStart = now - REQUEST_BADGE_WINDOW_MS;
    if (created !== null && created >= windowStart && seenAt < created) return 'new';
    if (updated !== null && updated >= windowStart && seenAt < updated) {
        // Modified after creation (1s grace so equal create/update stamps on
        // import don't look like edits), or no createdAt available.
        if (created === null || updated > created + 1000) return 'updated';
    }
    return null;
}

export function countTreeBadges(
    folders: ApiTreeFolder[],
    requests: ApiRequestSummary[],
    seen: SeenRequestsMap,
    now: number = Date.now(),
): { newCount: number; updatedCount: number } {
    let newCount = 0;
    let updatedCount = 0;
    const visitRequest = (r: ApiRequestSummary) => {
        const badge = getRequestBadge(r, seen, now);
        if (badge === 'new') newCount += 1;
        else if (badge === 'updated') updatedCount += 1;
    };
    const visitFolder = (f: ApiTreeFolder) => {
        (f.requests ?? []).forEach(visitRequest);
        (f.folders ?? []).forEach(visitFolder);
    };
    (requests ?? []).forEach(visitRequest);
    (folders ?? []).forEach(visitFolder);
    return { newCount, updatedCount };
}

export function collectAllRequestIds(collections: ApiCollectionNode[]): string[] {
    const ids: string[] = [];
    const visitFolder = (f: ApiTreeFolder) => {
        (f.requests ?? []).forEach((r) => ids.push(r.id));
        (f.folders ?? []).forEach(visitFolder);
    };
    (collections ?? []).forEach((c) => {
        (c.requests ?? []).forEach((r) => ids.push(r.id));
        (c.folders ?? []).forEach(visitFolder);
    });
    return ids;
}

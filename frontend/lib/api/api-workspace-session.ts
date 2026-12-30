/**
 * Shared per-user, per-project API Workspace tab & session persistence.
 *
 * Isolates open request tabs, active selection, inner RequestEditor tab,
 * selected environment, and execution mode by BOTH `projectId` and authenticated
 * `actorKey` (`staff:<id>` | `client:<id>` | `client_member:<id>`).
 *
 * Combines:
 * 1. Synchronous `localStorage` cache (instant zero-flicker reload recovery)
 * 2. PostgreSQL user-session API (`/session`) for cross-browser persistence
 * 3. Tree/doc/environment reconciliation so deleted or revoked items prune cleanly
 */

import type {
    ApiCollectionNode,
    ApiDocRecord,
    ApiEnvironmentRecord,
    ApiRequestSummary,
    ApiTreeFolder,
} from './api-workspace';

export type ApiWorkspaceSelection =
    | { kind: 'collection'; id: string }
    | { kind: 'folder'; id: string }
    | { kind: 'request'; id: string }
    | { kind: 'doc'; id: string }
    | null;

export interface ApiOpenRequestTab {
    id: string;
    name: string;
    method: string;
}

export type ApiRequestInnerTab =
    | 'params'
    | 'headers'
    | 'body'
    | 'auth'
    | 'scripts'
    | 'docs'
    | 'examples'
    | 'settings';

export type ApiSessionExecutionMode = 'server' | 'browser';

export interface ApiWorkspaceUserSessionState {
    openRequestTabs: ApiOpenRequestTab[];
    selection: ApiWorkspaceSelection;
    selectedEnvId?: string;
    executionMode?: ApiSessionExecutionMode;
    requestInnerTabs?: Record<string, ApiRequestInnerTab>;
    updatedAt: number;
}

const MAX_TABS = 20;
const STORAGE_PREFIX = 'api_ws_session:v1:';
const VALID_INNER_TABS = new Set<string>([
    'params',
    'headers',
    'body',
    'auth',
    'scripts',
    'docs',
    'examples',
    'settings',
]);
const VALID_SEL_KINDS = new Set<string>(['collection', 'folder', 'request', 'doc']);

export function getCurrentApiActorKey(): string {
    if (typeof window === 'undefined') return 'anonymous';
    try {
        const portalType = localStorage.getItem('portalType');
        const raw = localStorage.getItem('user');
        if (!raw || raw === 'undefined') return 'anonymous';
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (portalType === 'client') {
            if (parsed.type === 'client_member') {
                const memberId = parsed.memberId || parsed.id;
                if (typeof memberId === 'string' && memberId.trim()) {
                    return `client_member:${memberId.trim()}`;
                }
            }
            const clientId = parsed.clientId || parsed.id;
            if (typeof clientId === 'string' && clientId.trim()) {
                return `client:${clientId.trim()}`;
            }
        }
        if (typeof parsed.id === 'string' && parsed.id.trim()) {
            return `staff:${parsed.id.trim()}`;
        }
    } catch {
        // ignore storage errors
    }
    return 'anonymous';
}

function storageKey(projectId: string, actorKey: string): string {
    return `${STORAGE_PREFIX}${projectId}:${actorKey}`;
}

export function normalizeWorkspaceSessionState(raw: unknown): ApiWorkspaceUserSessionState | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;

    const openRequestTabs: ApiOpenRequestTab[] = [];
    if (Array.isArray(obj.openRequestTabs)) {
        const seen = new Set<string>();
        for (const item of obj.openRequestTabs.slice(0, MAX_TABS)) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
            const rec = item as Record<string, unknown>;
            const id = typeof rec.id === 'string' ? rec.id.trim() : '';
            if (!id || seen.has(id)) continue;
            seen.add(id);
            openRequestTabs.push({
                id,
                name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : 'Request',
                method: typeof rec.method === 'string' && rec.method.trim() ? rec.method.toUpperCase() : 'GET',
            });
        }
    }

    let selection: ApiWorkspaceSelection = null;
    if (obj.selection && typeof obj.selection === 'object' && !Array.isArray(obj.selection)) {
        const sel = obj.selection as Record<string, unknown>;
        const kind = typeof sel.kind === 'string' ? sel.kind : '';
        const id = typeof sel.id === 'string' ? sel.id.trim() : '';
        if (VALID_SEL_KINDS.has(kind) && id) {
            selection = { kind: kind as NonNullable<ApiWorkspaceSelection>['kind'], id };
        }
    }

    const selectedEnvId =
        typeof obj.selectedEnvId === 'string' && obj.selectedEnvId.trim() ? obj.selectedEnvId.trim() : undefined;
    const executionMode =
        obj.executionMode === 'browser' || obj.executionMode === 'server' ? obj.executionMode : undefined;

    const requestInnerTabs: Record<string, ApiRequestInnerTab> = {};
    if (obj.requestInnerTabs && typeof obj.requestInnerTabs === 'object' && !Array.isArray(obj.requestInnerTabs)) {
        for (const [k, v] of Object.entries(obj.requestInnerTabs as Record<string, unknown>).slice(0, 40)) {
            if (k && typeof v === 'string' && VALID_INNER_TABS.has(v)) {
                requestInnerTabs[k] = v as ApiRequestInnerTab;
            }
        }
    }

    const updatedAt =
        typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt > 0
            ? obj.updatedAt
            : 1;

    return {
        openRequestTabs,
        selection,
        ...(selectedEnvId ? { selectedEnvId } : {}),
        ...(executionMode ? { executionMode } : {}),
        ...(Object.keys(requestInnerTabs).length > 0 ? { requestInnerTabs } : {}),
        updatedAt,
    };
}

export function readLocalWorkspaceSession(projectId: string, actorKey: string): ApiWorkspaceUserSessionState | null {
    if (typeof window === 'undefined' || !projectId) return null;
    try {
        const raw = localStorage.getItem(storageKey(projectId, actorKey));
        if (raw) {
            return normalizeWorkspaceSessionState(JSON.parse(raw));
        }
        // Check legacy execution mode preference if no unified session exists yet
        const legacyMode = localStorage.getItem(`api_exec_mode:${projectId}`);
        if (legacyMode === 'browser' || legacyMode === 'server') {
            return {
                openRequestTabs: [],
                selection: null,
                executionMode: legacyMode,
                updatedAt: 1,
            };
        }
    } catch {
        // ignore parse/storage failure
    }
    return null;
}

export function writeLocalWorkspaceSession(
    projectId: string,
    actorKey: string,
    state: ApiWorkspaceUserSessionState
): void {
    if (typeof window === 'undefined' || !projectId) return;
    try {
        localStorage.setItem(storageKey(projectId, actorKey), JSON.stringify(state));
        if (state.executionMode) {
            localStorage.setItem(`api_exec_mode:${projectId}`, state.executionMode);
        }
    } catch {
        // ignore storage quota errors
    }
}

export function pickNewerWorkspaceSession(
    localState: ApiWorkspaceUserSessionState | null,
    remoteState: ApiWorkspaceUserSessionState | null
): ApiWorkspaceUserSessionState | null {
    if (!localState) return remoteState;
    if (!remoteState) return localState;
    return localState.updatedAt >= remoteState.updatedAt ? localState : remoteState;
}

function findRequestSummaryInTree(collections: ApiCollectionNode[], requestId: string): ApiRequestSummary | null {
    const walkFolders = (folders: ApiTreeFolder[]): ApiRequestSummary | null => {
        for (const f of folders) {
            const match = (f.requests ?? []).find((r) => r.id === requestId);
            if (match) return match;
            const nested = walkFolders(f.folders ?? []);
            if (nested) return nested;
        }
        return null;
    };
    for (const c of collections) {
        const rootMatch = (c.requests ?? []).find((r) => r.id === requestId);
        if (rootMatch) return rootMatch;
        const found = walkFolders(c.folders ?? []);
        if (found) return found;
    }
    return null;
}

function hasCollectionOrFolder(
    collections: ApiCollectionNode[],
    id: string,
    kind: 'collection' | 'folder'
): boolean {
    const walkFolders = (folders: ApiTreeFolder[]): boolean => {
        for (const f of folders) {
            if (f.id === id) return true;
            if (walkFolders(f.folders ?? [])) return true;
        }
        return false;
    };
    for (const c of collections) {
        if (kind === 'collection') {
            if (c.id === id) return true;
        } else if (walkFolders(c.folders ?? [])) {
            return true;
        }
    }
    return false;
}

export function upsertOpenTab(
    tabs: ApiOpenRequestTab[],
    nextTab: ApiOpenRequestTab
): ApiOpenRequestTab[] {
    const idx = tabs.findIndex((t) => t.id === nextTab.id);
    if (idx !== -1) {
        return tabs.map((t, i) => (i === idx ? { id: nextTab.id, name: nextTab.name, method: nextTab.method } : t));
    }
    const next = [...tabs, nextTab];
    return next.length > MAX_TABS ? next.slice(next.length - MAX_TABS) : next;
}

export function computeNextSelectionAfterTabClose(
    tabs: ApiOpenRequestTab[],
    closedTabId: string,
    currentSelection: ApiWorkspaceSelection
): { nextTabs: ApiOpenRequestTab[]; nextSelection: ApiWorkspaceSelection } {
    const closedIdx = tabs.findIndex((t) => t.id === closedTabId);
    const nextTabs = tabs.filter((t) => t.id !== closedTabId);
    const isClosingActive = currentSelection?.kind === 'request' && currentSelection.id === closedTabId;
    if (!isClosingActive) {
        return { nextTabs, nextSelection: currentSelection };
    }
    if (nextTabs.length === 0) {
        return { nextTabs, nextSelection: null };
    }
    const neighborIdx = Math.min(Math.max(closedIdx, 0), nextTabs.length - 1);
    return {
        nextTabs,
        nextSelection: { kind: 'request', id: nextTabs[neighborIdx].id },
    };
}

export function reconcileSessionWithTree(
    session: ApiWorkspaceUserSessionState | null,
    collections: ApiCollectionNode[],
    docs: ApiDocRecord[],
    environments: ApiEnvironmentRecord[],
    deepLinkRequestId?: string | null
): {
    openRequestTabs: ApiOpenRequestTab[];
    selection: ApiWorkspaceSelection;
    selectedEnvId: string;
    executionMode: ApiSessionExecutionMode;
    requestInnerTabs: Record<string, ApiRequestInnerTab>;
} {
    let openRequestTabs: ApiOpenRequestTab[] = [];
    if (session?.openRequestTabs?.length) {
        for (const tab of session.openRequestTabs) {
            const live = findRequestSummaryInTree(collections, tab.id);
            if (live) {
                openRequestTabs.push({ id: live.id, name: live.name, method: live.method });
            }
        }
    }

    let selection: ApiWorkspaceSelection = session?.selection ?? null;

    if (deepLinkRequestId) {
        const linked = findRequestSummaryInTree(collections, deepLinkRequestId);
        if (linked) {
            // Shared-link landing opens ONLY the linked request (like a direct
            // Postman share link), replacing any previously open workspace tabs.
            // Requests themselves are untouched — they stay in the explorer tree.
            openRequestTabs = [{ id: linked.id, name: linked.name, method: linked.method }];
            selection = { kind: 'request', id: linked.id };
        }
    } else if (selection) {
        if (selection.kind === 'request') {
            const live = findRequestSummaryInTree(collections, selection.id);
            if (live) {
                openRequestTabs = upsertOpenTab(openRequestTabs, {
                    id: live.id,
                    name: live.name,
                    method: live.method,
                });
            } else {
                selection = openRequestTabs.length > 0
                    ? { kind: 'request', id: openRequestTabs[openRequestTabs.length - 1].id }
                    : null;
            }
        } else if (selection.kind === 'collection' || selection.kind === 'folder') {
            if (!hasCollectionOrFolder(collections, selection.id, selection.kind)) {
                selection = openRequestTabs.length > 0
                    ? { kind: 'request', id: openRequestTabs[openRequestTabs.length - 1].id }
                    : null;
            }
        } else if (selection.kind === 'doc') {
            if (!docs.some((d) => d.id === selection!.id)) {
                selection = openRequestTabs.length > 0
                    ? { kind: 'request', id: openRequestTabs[openRequestTabs.length - 1].id }
                    : null;
            }
        }
    } else if (openRequestTabs.length > 0) {
        selection = { kind: 'request', id: openRequestTabs[openRequestTabs.length - 1].id };
    }

    const validEnv =
        session?.selectedEnvId && environments.some((e) => e.id === session.selectedEnvId)
            ? session.selectedEnvId
            : (environments.find((e) => e.isActive)?.id ?? environments[0]?.id ?? '');

    const requestInnerTabs: Record<string, ApiRequestInnerTab> = {};
    if (session?.requestInnerTabs) {
        for (const [reqId, tab] of Object.entries(session.requestInnerTabs)) {
            if (findRequestSummaryInTree(collections, reqId)) {
                requestInnerTabs[reqId] = tab;
            }
        }
    }

    return {
        openRequestTabs,
        selection,
        selectedEnvId: validEnv,
        executionMode: session?.executionMode === 'browser' ? 'browser' : 'server',
        requestInnerTabs,
    };
}

/**
 * Typed API Workspace wrappers (project-scoped API collections, docs,
 * environments and server-side execution).
 *
 * Backend routes (see backend/src/routes/api-workspace.routes.ts and the
 * project-scoped router mounted from project.routes.ts):
 *   GET    /projects/:id/api/collections
 *   POST   /projects/:id/api/collections                    { name, description? }
 *   PUT    /api-workspace/collections/:collectionId         { name?, description?, documentation? }
 *   DELETE /api-workspace/collections/:collectionId
 *   POST   /api-workspace/collections/:collectionId/folders { name, parentId?, description? }
 *   PUT    /api-workspace/folders/:folderId
 *   DELETE /api-workspace/folders/:folderId
 *   POST   /api-workspace/collections/:collectionId/requests { name, folderId?, method?, url? }
 *   GET    /api-workspace/requests/:requestId               (Phase A5)
 *   PUT    /api-workspace/requests/:requestId
 *   DELETE /api-workspace/requests/:requestId
 *   POST   /api-workspace/requests/:requestId/duplicate
 *   POST   /api-workspace/execute                           { requestId }
 *   GET    /projects/:id/api/docs                           (Phase A5)
 *   POST   /projects/:id/api/docs
 *   GET/PUT/DELETE /api-workspace/docs/:docId
 *   GET    /projects/:id/api/environments                   (Phase A3)
 *   POST/PUT /api-workspace/environments[/:envId]           (Phase A3)
 *   GET/PUT/DELETE /api-workspace/collections|folders/:id/access[/:grantId] (Phase A6)
 *   GET/PUT/DELETE /api-workspace/docs/:docId/access[/:grantId]       (doc sharing)
 *   POST   /api-collection-io/import-postman                (Phase A7)
 *   GET    /api-collection-io/export-postman?collectionId=  (Phase A7)
 *
 * Shapes that the backend does not freeze yet are marked below; the UI must
 * degrade honestly (inline notice) instead of assuming the endpoint exists.
 */
import { isAxiosError } from 'axios';
import api from '@/lib/api';

// ---------------------------------------------------------------------------
// Access levels (ascending: view < execute < edit < manage)
// ---------------------------------------------------------------------------

export type ApiAccessLevel = 'view' | 'execute' | 'edit' | 'manage';

export const API_ACCESS_RANK: Record<ApiAccessLevel, number> = {
    view: 0,
    execute: 1,
    edit: 2,
    manage: 3,
};

/** True when `level` grants at least `required`. UI-only gate; server enforces. */
export const hasApiAccess = (
    level: ApiAccessLevel | null | undefined,
    required: ApiAccessLevel
): boolean => {
    if (!level) return false;
    return API_ACCESS_RANK[level] >= API_ACCESS_RANK[required];
};

/** Display labels for levels (badges, selects, matrix headers). */
export const API_ACCESS_LEVEL_LABELS: Record<ApiAccessLevel, string> = {
    view: 'View',
    execute: 'Run',
    edit: 'Edit',
    manage: 'Manage',
};

/** Highest level in a list (workspace-level UI approximation; the server enforces). */
export const maxApiAccess = (
    levels: Array<ApiAccessLevel | null | undefined>
): ApiAccessLevel | null => {
    let best: ApiAccessLevel | null = null;
    levels.forEach((level) => {
        if (level && (best === null || API_ACCESS_RANK[level] > API_ACCESS_RANK[best])) best = level;
    });
    return best;
};

// ---------------------------------------------------------------------------
// Tree / request / docs / environment records
// ---------------------------------------------------------------------------

/** headers / queryParams items are free-form objects on the backend; the UI stores `{ key, value, enabled }`. */
export interface ApiKeyValue {
    key: string;
    value: string;
    enabled?: boolean;
    description?: string;
}

export interface ApiRequestSummary {
    id: string;
    name: string;
    method: string;
    myAccess: ApiAccessLevel;
}

/** Nested folder / collection node returned by `GET /projects/:id/api/collections`. */
export interface ApiTreeFolder {
    id: string;
    name: string;
    description: string | null;
    myAccess: ApiAccessLevel;
    folders: ApiTreeFolder[];
    requests: ApiRequestSummary[];
}

export type ApiCollectionNode = ApiTreeFolder;

/** Request row (ApiRequest model). `myAccess` is only present when the detail endpoint resolves it (A5). */
export interface ApiRequestDetail {
    id: string;
    collectionId: string;
    folderId?: string | null;
    name: string;
    method: string;
    url: string;
    headers?: unknown;
    queryParams?: unknown;
    body?: unknown;
    auth?: unknown;
    documentation?: string | null;
    order?: number;
    createdAt?: string;
    updatedAt?: string;
    myAccess?: ApiAccessLevel | null;
}

/** `PUT /api-workspace/requests/:requestId` body (all fields optional / partial). */
export interface ApiRequestInput {
    name?: string;
    method?: string;
    url?: string;
    folderId?: string | null;
    headers?: ApiKeyValue[] | null;
    queryParams?: ApiKeyValue[] | null;
    body?: Record<string, unknown> | null;
    auth?: Record<string, unknown> | null;
    documentation?: string | null;
}

/** ApiDoc row. The list endpoint returns a nested tree (`children`), detail is flat. */
export interface ApiDocRecord {
    id: string;
    projectId?: string;
    parentId?: string | null;
    title: string;
    content?: string;
    order?: number;
    children?: ApiDocRecord[];
    /**
     * Resolved access of the caller on this doc (doc ACL defaults + explicit
     * grants). Docs the caller cannot see are filtered out by the backend.
     */
    myAccessLevel?: ApiAccessLevel | null;
    createdAt?: string;
    updatedAt?: string;
}

/** Flattened doc tree row (`depth` keeps the tree indentation for lists). */
export interface FlatDocRecord extends ApiDocRecord {
    depth: number;
}

/**
 * The docs list endpoint returns a nested tree (`children`), so flatten it by
 * walking children in order (depth preserved). Siblings sort by `order`, then title.
 */
export const flattenDocTree = (docs: ApiDocRecord[]): FlatDocRecord[] => {
    const out: FlatDocRecord[] = [];
    const sortDocs = (list: ApiDocRecord[]) =>
        [...list].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.title.localeCompare(b.title));
    const walk = (list: ApiDocRecord[], depth: number) => {
        sortDocs(list).forEach((doc) => {
            out.push({ ...doc, depth });
            if (doc.children?.length) walk(doc.children, depth + 1);
        });
    };
    walk(docs, 0);
    return out;
};

/** Find one doc anywhere in the nested docs tree. */
export const findDocRecord = (docs: ApiDocRecord[], id: string): FlatDocRecord | null =>
    flattenDocTree(docs).find((doc) => doc.id === id) ?? null;

export interface ApiDocInput {
    title: string;
    content?: string;
    parentId?: string | null;
    order?: number;
}

/** ApiEnvironment row. Secret variable values are masked by the backend (A3). */
export interface ApiEnvironmentVariable {
    key: string;
    value: string;
    secret?: boolean;
}

export interface ApiEnvironmentRecord {
    id: string;
    projectId?: string;
    name: string;
    variables: ApiEnvironmentVariable[] | unknown;
    isActive?: boolean;
}

/** Server-side execution result (`POST /api-workspace/execute`, A4). */
export interface ApiExecutionResult {
    status: number;
    statusText?: string;
    headers?: unknown;
    body?: unknown;
    durationMs: number;
    size: number;
}

/**
 * `ApiRequestHistory` row as exposed by the read endpoint. The backend stores
 * `requestId, projectId, actorUserId, actorClientMemberId, method, url,
 * requestSnapshot, responseStatus, durationMs, responseSize, error, createdAt`
 * (design spec data model); actor display names and the snapshot are optional
 * until the read route freezes its shape, so every field is normalized
 * defensively and the raw row is kept for the details view.
 */
export interface ApiHistoryEntry {
    id: string;
    requestId: string | null;
    method: string;
    url: string;
    status: number | null;
    durationMs: number | null;
    responseSize: number | null;
    error: string | null;
    actorName: string | null;
    createdAt: string | null;
    /** Sanitized request snapshot (secrets redacted server-side) when included. */
    requestSnapshot: unknown;
    raw: unknown;
}

// ---------------------------------------------------------------------------
// Access grants (Phase A6)
// ---------------------------------------------------------------------------

/** ACL table a grant call targets (collection, folder or standalone doc). */
export type ApiAccessScope = 'collections' | 'folders' | 'docs';

/** Singular noun for a scope, used in grant panel copy. */
export const API_ACCESS_SCOPE_LABEL: Record<ApiAccessScope, string> = {
    collections: 'collection',
    folders: 'folder',
    docs: 'documentation page',
};

export interface ApiAccessGrantUser {
    id: string;
    firstName?: string;
    lastName?: string;
    email?: string;
}

export interface ApiAccessGrantClientMember {
    id: string;
    name?: string;
    email?: string;
}

/**
 * One explicit grant row (`GET /api-workspace/collections|folders/:id/access`).
 * Exactly one of `user` / `clientTeamMember` is present.
 */
export interface ApiAccessGrant {
    id: string;
    level: ApiAccessLevel;
    user?: ApiAccessGrantUser | null;
    clientTeamMember?: ApiAccessGrantClientMember | null;
}

/** `PUT .../access` body: identify the grantee and the level to upsert. */
export interface ApiAccessGrantInput {
    userId?: string;
    clientTeamMemberId?: string;
    level: ApiAccessLevel;
}

/** Company user row from `GET /auth` (auth.routes.ts -> listUsers). */
export interface CompanyUserSummary {
    id: string;
    name?: string;
    email?: string;
    isActive?: boolean;
}

// ---------------------------------------------------------------------------
// Postman import / export (Phase A7)
// ---------------------------------------------------------------------------

/**
 * A7 routes. The backend mount is still in progress, so every path lives here:
 * when the final contract lands, only this block changes.
 */
// Project-scoped routes (backend: projectApiCollectionRouter) - QA fix: pehle
// non-existent /api-collection-io mount par ja rahe the.
export const API_COLLECTION_IO = {
    importPostman: (projectId: string) => `/projects/${projectId}/api/import-postman`,
    exportPostman: (projectId: string) => `/projects/${projectId}/api/export-postman`,
};

/** Import file size cap from the design spec (backend enforces too). */
export const API_IMPORT_MAX_BYTES = 5 * 1024 * 1024;

/**
 * History read endpoints. Both are specced (`GET /projects/:id/api/history`
 * and `GET /api-workspace/history?projectId&page`); the wrapper below prefers
 * the project-scoped route and falls back to the workspace route on 404 so
 * either backend mount works without another frontend change.
 */
export const API_HISTORY_PATHS = {
    project: (projectId: string) => `/projects/${projectId}/api/history`,
    workspace: '/api-workspace/history',
};

/**
 * Import response shape is not frozen yet (A7 in progress), so the UI only
 * reads the fields it understands and keeps the raw payload for the summary
 * dialog instead of inventing a shape.
 */
export interface ApiImportSummary {
    collections?: number;
    folders?: number;
    requests?: number;
    skipped?: number;
    warnings: string[];
    raw: unknown;
}

const summaryCount = (record: Record<string, unknown>, key: string): number | undefined => {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (Array.isArray(value)) return value.length;
    return undefined;
};

export const normalizeImportSummary = (value: unknown): ApiImportSummary => {
    if (!isRecord(value)) return { warnings: [], raw: value };

    const warningsRaw = value.warnings ?? value.errors;
    const warnings = Array.isArray(warningsRaw)
        ? warningsRaw.map((warning) =>
              typeof warning === 'string' ? warning : JSON.stringify(warning)
          )
        : typeof warningsRaw === 'string'
        ? [warningsRaw]
        : [];

    return {
        collections: summaryCount(value, 'collections') ?? summaryCount(value, 'importedCollections'),
        folders: summaryCount(value, 'folders'),
        requests: summaryCount(value, 'requests'),
        skipped: summaryCount(value, 'skipped') ?? summaryCount(value, 'skippedItems'),
        warnings,
        raw: value,
    };
};

/** `Content-Disposition: attachment; filename="x.json"` -> x.json. */
const filenameFromDisposition = (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(value);
    if (!match?.[1]) return null;
    try {
        return decodeURIComponent(match[1].trim());
    } catch {
        return match[1].trim();
    }
};

// ---------------------------------------------------------------------------
// Normalizers (Json columns are free-form)
// ---------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** headers / queryParams Json -> editor rows. Accepts `[{key,value,enabled}]` or `{ key: value }`. */
export const toKeyValueRows = (value: unknown): ApiKeyValue[] => {
    if (Array.isArray(value)) {
        return value.filter(isRecord).map((item) => ({
            key: typeof item.key === 'string' ? item.key : '',
            value:
                typeof item.value === 'string'
                    ? item.value
                    : item.value == null
                    ? ''
                    : JSON.stringify(item.value),
            enabled: item.enabled !== false,
            description: typeof item.description === 'string' ? item.description : undefined,
        }));
    }
    if (isRecord(value)) {
        return Object.entries(value).map(([key, item]) => ({
            key,
            value: typeof item === 'string' ? item : JSON.stringify(item),
            enabled: true,
        }));
    }
    return [];
};

/** Editor rows -> API payload: drops empty keys and disabled rows. */
export const fromKeyValueRows = (rows: ApiKeyValue[]): ApiKeyValue[] =>
    rows
        .filter((row) => row.enabled !== false && row.key.trim())
        .map((row) => ({ key: row.key.trim(), value: row.value }));

export const environmentVariables = (environment: ApiEnvironmentRecord | null): ApiEnvironmentVariable[] => {
    if (!environment || !Array.isArray(environment.variables)) return [];
    return environment.variables.filter(isRecord).map((variable) => ({
        key: typeof variable.key === 'string' ? variable.key : '',
        value: typeof variable.value === 'string' ? variable.value : '',
        secret: variable.secret === true,
    }));
};

/** Backend masks secrets as `************` (design spec). */
export const isMaskedSecret = (value: unknown): boolean =>
    typeof value === 'string' && value.length > 0 && /^\*+$/.test(value);

const numberOrNull = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;

const stringOrNull = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value : null;

/** Actor display name from whichever relation the history route resolves. */
const historyActorName = (row: Record<string, unknown>): string | null => {
    const direct = stringOrNull(row.actorName);
    if (direct) return direct;
    const actor = isRecord(row.actor) ? row.actor : null;
    const user = isRecord(row.actorUser)
        ? row.actorUser
        : actor && isRecord(actor.user)
        ? actor.user
        : null;
    const member = isRecord(row.actorClientMember)
        ? row.actorClientMember
        : isRecord(row.clientTeamMember)
        ? row.clientTeamMember
        : actor && isRecord(actor.clientTeamMember)
        ? actor.clientTeamMember
        : null;
    if (user) {
        const full = [user.firstName, user.lastName]
            .filter((part): part is string => typeof part === 'string' && Boolean(part))
            .join(' ')
            .trim();
        return full || stringOrNull(user.name) || stringOrNull(user.email);
    }
    if (member) return stringOrNull(member.name) || stringOrNull(member.email);
    return null;
};

/**
 * History list response -> rows. Accepts a bare array or the common wrappers
 * (`history` / `items` / `data` / `executions`) so the UI is honest about the
 * not-yet-frozen response shape instead of inventing one.
 */
export const normalizeHistoryEntries = (value: unknown): ApiHistoryEntry[] => {
    let list: unknown[] = [];
    if (Array.isArray(value)) {
        list = value;
    } else if (isRecord(value)) {
        for (const key of ['history', 'items', 'data', 'executions'] as const) {
            const candidate = value[key];
            if (Array.isArray(candidate)) {
                list = candidate;
                break;
            }
        }
    }
    return list.filter(isRecord).map((row, index) => ({
        id: stringOrNull(row.id) ?? `history-${index}`,
        requestId: stringOrNull(row.requestId),
        method: (stringOrNull(row.method) ?? 'GET').toUpperCase(),
        url: stringOrNull(row.url) ?? '',
        status: numberOrNull(row.responseStatus ?? row.status),
        durationMs: numberOrNull(row.durationMs ?? row.duration),
        responseSize: numberOrNull(row.responseSize ?? row.size),
        error: stringOrNull(row.error),
        actorName: historyActorName(row),
        createdAt: stringOrNull(row.createdAt),
        requestSnapshot: row.requestSnapshot ?? null,
        raw: row,
    }));
};

// ---------------------------------------------------------------------------
// Error helpers
// ---------------------------------------------------------------------------

export const httpStatusOf = (error: unknown): number | undefined =>
    isAxiosError(error) ? error.response?.status : undefined;

export const apiErrorMessage = (error: unknown, fallback = 'Something went wrong'): string => {
    if (isAxiosError(error)) {
        const data = error.response?.data as { error?: string; message?: string } | undefined;
        return data?.error || data?.message || error.message || fallback;
    }
    return error instanceof Error ? error.message : fallback;
};

// ---------------------------------------------------------------------------
// Wrappers
// ---------------------------------------------------------------------------

export const apiWorkspaceApi = {
    // Collections
    listCollections: (projectId: string): Promise<ApiCollectionNode[]> =>
        api.get(`/projects/${projectId}/api/collections`).then((res) => res.data),

    createCollection: (
        projectId: string,
        input: { name: string; description?: string }
    ): Promise<ApiCollectionNode> =>
        api.post(`/projects/${projectId}/api/collections`, input).then((res) => res.data),

    updateCollection: (
        collectionId: string,
        input: { name?: string; description?: string | null; documentation?: string | null }
    ): Promise<unknown> =>
        api.put(`/api-workspace/collections/${collectionId}`, input).then((res) => res.data),

    deleteCollection: (collectionId: string, force = false): Promise<void> =>
        api
            .delete(`/api-workspace/collections/${collectionId}`, force ? { params: { force: true } } : undefined)
            .then(() => undefined),

    // Folders
    createFolder: (
        collectionId: string,
        input: { name: string; parentId?: string | null; description?: string }
    ): Promise<ApiTreeFolder> =>
        api.post(`/api-workspace/collections/${collectionId}/folders`, input).then((res) => res.data),

    updateFolder: (
        folderId: string,
        input: { name?: string; description?: string | null; documentation?: string | null }
    ): Promise<unknown> =>
        api.put(`/api-workspace/folders/${folderId}`, input).then((res) => res.data),

    deleteFolder: (folderId: string, force = false): Promise<void> =>
        api
            .delete(`/api-workspace/folders/${folderId}`, force ? { params: { force: true } } : undefined)
            .then(() => undefined),

    // Requests
    createRequest: (
        collectionId: string,
        input: { name: string; folderId?: string | null; method?: string; url?: string }
    ): Promise<ApiRequestDetail> =>
        api.post(`/api-workspace/collections/${collectionId}/requests`, input).then((res) => res.data),

    getRequest: (requestId: string): Promise<ApiRequestDetail> =>
        api.get(`/api-workspace/requests/${requestId}`).then((res) => res.data),

    updateRequest: (requestId: string, input: ApiRequestInput): Promise<ApiRequestDetail> =>
        api.put(`/api-workspace/requests/${requestId}`, input).then((res) => res.data),

    deleteRequest: (requestId: string): Promise<void> =>
        api.delete(`/api-workspace/requests/${requestId}`).then(() => undefined),

    duplicateRequest: (requestId: string): Promise<ApiRequestDetail> =>
        api.post(`/api-workspace/requests/${requestId}/duplicate`).then((res) => res.data),

    // Execution
    execute: (input: { requestId: string }): Promise<ApiExecutionResult> =>
        api.post('/api-workspace/execute', input).then((res) => res.data),

    // Standalone docs
    listDocs: (projectId: string): Promise<ApiDocRecord[]> =>
        api.get(`/projects/${projectId}/api/docs`).then((res) => res.data),

    createDoc: (projectId: string, input: ApiDocInput): Promise<ApiDocRecord> =>
        api.post(`/projects/${projectId}/api/docs`, input).then((res) => res.data),

    getDoc: (docId: string): Promise<ApiDocRecord> =>
        api.get(`/api-workspace/docs/${docId}`).then((res) => res.data),

    updateDoc: (docId: string, input: Partial<ApiDocInput>): Promise<ApiDocRecord> =>
        api.put(`/api-workspace/docs/${docId}`, input).then((res) => res.data),

    deleteDoc: (docId: string): Promise<void> =>
        api.delete(`/api-workspace/docs/${docId}`).then(() => undefined),

    // Environments
    listEnvironments: (projectId: string): Promise<ApiEnvironmentRecord[]> =>
        api.get(`/projects/${projectId}/api/environments`).then((res) => res.data),

    /** POST `/api-workspace/environments` (projectId lives in the body; A3). */
    createEnvironment: (
        projectId: string,
        input: { name: string; variables: ApiEnvironmentVariable[] }
    ): Promise<ApiEnvironmentRecord> =>
        api.post('/api-workspace/environments', { projectId, ...input }).then((res) => res.data),

    /** PUT `/api-workspace/environments/:envId` (masked secrets are preserved server-side). */
    updateEnvironment: (
        envId: string,
        input: { name?: string; variables?: ApiEnvironmentVariable[] }
    ): Promise<ApiEnvironmentRecord> =>
        api.put(`/api-workspace/environments/${envId}`, input).then((res) => res.data),

    /** POST `/api-workspace/environments/:envId/activate` (one active env per project). */
    activateEnvironment: (envId: string): Promise<ApiEnvironmentRecord> =>
        api.post(`/api-workspace/environments/${envId}/activate`).then((res) => res.data),

    /** DELETE `/api-workspace/environments/:envId` (variables including secrets go with it). */
    deleteEnvironment: (envId: string): Promise<void> =>
        api.delete(`/api-workspace/environments/${envId}`).then(() => undefined),

    // Execution history (project trail; sanitized server-side)
    listHistory: async (projectId: string, page = 1): Promise<ApiHistoryEntry[]> => {
        const params = page > 1 ? { page } : undefined;
        try {
            const res = await api.get(API_HISTORY_PATHS.project(projectId), { params });
            return normalizeHistoryEntries(res.data);
        } catch (error) {
            if (httpStatusOf(error) !== 404) throw error;
            const res = await api.get(API_HISTORY_PATHS.workspace, { params: { projectId, page } });
            return normalizeHistoryEntries(res.data);
        }
    },

    // Access grants (A6): manage-level only, server enforces.
    listAccess: (scope: ApiAccessScope, targetId: string): Promise<ApiAccessGrant[]> =>
        api
            .get(`/api-workspace/${scope}/${targetId}/access`)
            .then((res) => (Array.isArray(res.data) ? res.data : [])),

    upsertAccess: (
        scope: ApiAccessScope,
        targetId: string,
        input: ApiAccessGrantInput
    ): Promise<ApiAccessGrant> =>
        api.put(`/api-workspace/${scope}/${targetId}/access`, input).then((res) => res.data),

    deleteAccess: (scope: ApiAccessScope, targetId: string, grantId: string): Promise<void> =>
        api.delete(`/api-workspace/${scope}/${targetId}/access/${grantId}`).then(() => undefined),

    // Doc access grants (ApiDocAccess, api-workspace/docs/:docId/access).
    // Same grant shape as collection/folder grants; manage-level only.
    listDocAccess: (docId: string): Promise<ApiAccessGrant[]> =>
        api
            .get(`/api-workspace/docs/${docId}/access`)
            .then((res) => (Array.isArray(res.data) ? res.data : [])),

    upsertDocAccess: (docId: string, input: ApiAccessGrantInput): Promise<ApiAccessGrant> =>
        api.put(`/api-workspace/docs/${docId}/access`, input).then((res) => res.data),

    deleteDocAccess: (docId: string, grantId: string): Promise<void> =>
        api.delete(`/api-workspace/docs/${docId}/access/${grantId}`).then(() => undefined),

    /**
     * Company users for grant pickers. Verified route: `GET /api/auth`
     * (auth.routes.ts `router.get('/', authenticate, listUsers)`), which returns
     * `[{ id, email, name, isActive, createdAt }]` scoped to the caller's company.
     */
    listCompanyUsers: (): Promise<CompanyUserSummary[]> =>
        api.get('/auth').then((res) => (Array.isArray(res.data) ? res.data : [])),

    // Postman import / export (A7)
    importPostman: (projectId: string, file: File): Promise<unknown> => {
        const form = new FormData();
        form.append('file', file);
        return api.post(API_COLLECTION_IO.importPostman(projectId), form).then((res) => res.data);
    },

    exportPostman: (projectId: string, collectionId: string): Promise<{ blob: Blob; filename: string | null }> =>
        api
            .get(API_COLLECTION_IO.exportPostman(projectId), {
                params: { collectionId },
                responseType: 'blob',
            })
            .then((res) => ({
                blob: res.data as Blob,
                filename: filenameFromDisposition(res.headers?.['content-disposition']),
            })),
};

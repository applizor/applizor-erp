/**
 * Enterprise typed API Workspace client wrappers.
 * Supports pre-creation permissions, EmployeeTeam grants, batched paginated access matrix,
 * dual execution modes (server proxy + browser direct), personal/project environments,
 * cURL & Postman IO, optimistic locking (`expectedVersion`), search, reorder, and full history.
 */
import { isAxiosError } from 'axios';
import api from '@/lib/api';

// ---------------------------------------------------------------------------
// Access levels (ascending: view < execute < edit < manage)
// ---------------------------------------------------------------------------

export type ApiAccessLevel = 'view' | 'execute' | 'edit' | 'manage';
export type ApiWorkspaceDefaultLevel = 'none' | ApiAccessLevel;

export const API_ACCESS_RANK: Record<ApiAccessLevel, number> = {
    view: 0,
    execute: 1,
    edit: 2,
    manage: 3,
};

export const hasApiAccess = (
    level: ApiAccessLevel | null | undefined,
    required: ApiAccessLevel
): boolean => {
    if (!level) return false;
    return API_ACCESS_RANK[level] >= API_ACCESS_RANK[required];
};

export const API_ACCESS_LEVEL_LABELS: Record<ApiAccessLevel, string> = {
    view: 'View',
    execute: 'Run',
    edit: 'Edit',
    manage: 'Manage',
};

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
// Settings, Pre-Creation Capabilities & Enterprise Permissions
// ---------------------------------------------------------------------------

export interface ApiWorkspaceSettings {
    projectId: string;
    staffDefaultCollectionLevel: ApiWorkspaceDefaultLevel;
    staffDefaultDocLevel: 'none' | 'view' | 'edit' | 'manage';
    staffCanCreateCollections: boolean;
    staffCanCreateEnvironments: boolean;
    staffCanCreateDocs: boolean;
    staffCanViewEnvironments: boolean;
    clientApiEnabled?: boolean;
    clientDefaultCollectionLevel?: ApiWorkspaceDefaultLevel;
    clientDefaultDocLevel?: 'none' | 'view' | 'edit' | 'manage';
    clientMemberDefaultCollectionLevel: ApiWorkspaceDefaultLevel;
    clientMemberDefaultDocLevel: 'none' | 'view' | 'edit' | 'manage';
    allowLocalExecution: boolean;
    historyRetentionDays: number;
    executionRateLimitPerMin: number;
}

export interface ApiWorkspaceCapabilities {
    isFullAdmin: boolean;
    defaultCollectionLevel: ApiAccessLevel | null;
    defaultDocLevel: ApiAccessLevel | null;
    canViewCollections: boolean;
    canCreateCollections: boolean;
    canManageCollections: boolean;
    canViewEnvironments: boolean;
    canCreateEnvironments: boolean;
    canManageEnvironments: boolean;
    canManageVariables: boolean;
    canCreateDocs: boolean;
    canManageDocs: boolean;
    canExecute: boolean;
    canViewAllHistory: boolean;
    canManageAccess: boolean;
    teamIds: string[];
    actorKind?: 'staff' | 'client' | 'client_member';
    serverLocalhostAllowed?: boolean;
    settings: ApiWorkspaceSettings;
}

export type WorkspaceCapabilityKey =
    | 'canViewCollections'
    | 'canCreateCollections'
    | 'canManageCollections'
    | 'canViewEnvironments'
    | 'canCreateEnvironments'
    | 'canManageEnvironments'
    | 'canManageVariables'
    | 'canCreateDocs'
    | 'canManageDocs'
    | 'canExecute'
    | 'canViewAllHistory'
    | 'canManageAccess';

export const WORKSPACE_CAPABILITY_META: ReadonlyArray<{
    key: WorkspaceCapabilityKey;
    label: string;
    description: string;
    group: 'collections' | 'environments' | 'docs' | 'execution' | 'admin';
}> = [
    { key: 'canViewCollections', label: 'View Collections', description: 'See collections without item-level grants', group: 'collections' },
    { key: 'canCreateCollections', label: 'Create Collections', description: 'Create & import collections before any exist', group: 'collections' },
    { key: 'canManageCollections', label: 'Manage Collections', description: 'Edit, delete & manage all collections', group: 'collections' },
    { key: 'canViewEnvironments', label: 'View Environments', description: 'See project environments & non-secret vars', group: 'environments' },
    { key: 'canCreateEnvironments', label: 'Create Environments', description: 'Create shared project environments', group: 'environments' },
    { key: 'canManageVariables', label: 'Manage Variables', description: 'Add/update variables inside existing envs', group: 'environments' },
    { key: 'canManageEnvironments', label: 'Manage Environments', description: 'Rename, delete & activate project envs', group: 'environments' },
    { key: 'canCreateDocs', label: 'Create Docs', description: 'Create root API documentation pages', group: 'docs' },
    { key: 'canManageDocs', label: 'Manage Docs', description: 'Edit, delete & share all API docs', group: 'docs' },
    { key: 'canExecute', label: 'Execute Requests', description: 'Run API requests against endpoints', group: 'execution' },
    { key: 'canViewAllHistory', label: 'View All History', description: 'See sanitized runs from all project members', group: 'execution' },
    { key: 'canManageAccess', label: 'Manage API Access', description: 'Delegate API permission & settings admin', group: 'admin' },
];

export interface ApiWorkspacePermissionRow {
    id: string;
    projectId: string;
    userId?: string;
    clientTeamMemberId?: string;
    teamId?: string;
    user?: ApiAccessGrantUser | null;
    clientTeamMember?: ApiAccessGrantClientMember | null;
    team?: ApiAccessGrantTeam | null;
    canViewCollections: boolean;
    canCreateCollections: boolean;
    canManageCollections: boolean;
    canViewEnvironments: boolean;
    canCreateEnvironments: boolean;
    canManageEnvironments: boolean;
    canManageVariables: boolean;
    canCreateDocs: boolean;
    canManageDocs: boolean;
    canExecute: boolean;
    canViewAllHistory: boolean;
    canManageAccess: boolean;
    createdAt?: string;
    updatedAt?: string;
}

export interface ApiWorkspacePermissionInput {
    userId?: string;
    clientTeamMemberId?: string;
    teamId?: string;
    canViewCollections?: boolean;
    canCreateCollections?: boolean;
    canManageCollections?: boolean;
    canViewEnvironments?: boolean;
    canCreateEnvironments?: boolean;
    canManageEnvironments?: boolean;
    canManageVariables?: boolean;
    canCreateDocs?: boolean;
    canManageDocs?: boolean;
    canExecute?: boolean;
    canViewAllHistory?: boolean;
    canManageAccess?: boolean;
}

export interface AccessCandidate {
    kind: 'staff' | 'team' | 'client';
    id: string;
    label: string;
    email?: string;
    role?: string;
    memberCount?: number;
}

export interface AccessMatrixTarget {
    scope: ApiAccessScope;
    id: string;
    label: string;
    collectionId?: string;
    parentId?: string | null;
}

export interface AccessMatrixMember {
    key: string;
    kind: 'staff' | 'team' | 'client';
    id: string;
    label: string;
    email?: string;
    role?: string;
    memberCount?: number;
}

export interface AccessMatrixResponse {
    settings: ApiWorkspaceSettings;
    targets: AccessMatrixTarget[];
    members: AccessMatrixMember[];
    grants: Record<string, Record<string, { id: string; level: ApiAccessLevel }>>;
    capabilities: Record<string, Record<string, boolean>>;
    total: number;
    page: number;
    pageSize: number;
}

export interface BatchAccessChange {
    scope: ApiAccessScope;
    targetId: string;
    userId?: string;
    teamId?: string;
    clientTeamMemberId?: string;
    level: ApiAccessLevel | null;
}

// ---------------------------------------------------------------------------
// Tree / Request / Docs / Environment / Execution records
// ---------------------------------------------------------------------------

export interface ApiKeyValue {
    key: string;
    value: string;
    enabled?: boolean;
    description?: string;
}

export interface ApiAuth {
    type?: string;
    token?: string;
    username?: string;
    password?: string;
    key?: string;
    value?: string;
    in?: 'header' | 'query' | string;
    accessToken?: string;
    refreshToken?: string;
    clientSecret?: string;
    [k: string]: unknown;
}

export interface ApiRequestBody {
    mode?: 'none' | 'raw' | 'json' | 'urlencoded' | 'formdata' | 'graphql' | string;
    raw?: string;
    language?: string;
    urlencoded?: ApiKeyValue[];
    formdata?: ApiKeyValue[];
    query?: string;
    variables?: string | Record<string, unknown>;
    [k: string]: unknown;
}

export interface ApiSavedExample {
    id: string;
    name: string;
    status: number | null;
    headers?: Record<string, string>;
    body?: string;
    createdAt: string;
}

export interface ApiScripts {
    preRequest?: string;
    postResponse?: string;
}

export interface ApiInheritedScriptNode {
    scope: 'collection' | 'folder';
    id: string;
    name: string;
    scripts: ApiScripts;
}

export interface ApiRequestSummary {
    id: string;
    name: string;
    method: string;
    url?: string;
    order?: number;
    version?: number;
    hasDocumentation?: boolean;
    hasScripts?: boolean;
    myAccess: ApiAccessLevel;
    createdAt?: string;
    updatedAt?: string;
}

export interface ApiTreeFolder {
    id: string;
    name: string;
    description: string | null;
    order?: number;
    version?: number;
    hasDocumentation?: boolean;
    hasScripts?: boolean;
    hasAuth?: boolean;
    variableCount?: number;
    isContainer?: boolean;
    myAccess: ApiAccessLevel;
    createdAt?: string;
    updatedAt?: string;
    folders: ApiTreeFolder[];
    requests: ApiRequestSummary[];
}

export type ApiCollectionNode = ApiTreeFolder;

export interface ApiCollectionDetail {
    id: string;
    projectId?: string;
    name: string;
    description?: string | null;
    documentation?: string | null;
    collectionAuth?: ApiAuth | null;
    variables?: ApiEnvironmentVariable[] | null;
    scripts?: ApiScripts | null;
    order?: number;
    version?: number;
}

export interface ApiFolderDetail {
    id: string;
    collectionId?: string;
    parentId?: string | null;
    name: string;
    description?: string | null;
    documentation?: string | null;
    folderAuth?: ApiAuth | null;
    scripts?: ApiScripts | null;
    order?: number;
    version?: number;
}

export interface ApiRequestDetail {
    id: string;
    collectionId: string;
    folderId?: string | null;
    name: string;
    method: string;
    url: string;
    headers?: unknown;
    queryParams?: unknown;
    pathParams?: unknown;
    body?: unknown;
    auth?: unknown;
    examples?: ApiSavedExample[] | unknown;
    scripts?: ApiScripts | null;
    inheritedScripts?: ApiInheritedScriptNode[];
    collectionVariables?: ApiEnvironmentVariable[];
    documentation?: string | null;
    order?: number;
    version?: number;
    createdAt?: string;
    updatedAt?: string;
    myAccess?: ApiAccessLevel | null;
}

export interface ApiRequestInput {
    name?: string;
    method?: string;
    url?: string;
    collectionId?: string;
    folderId?: string | null;
    order?: number;
    headers?: ApiKeyValue[] | null;
    queryParams?: ApiKeyValue[] | null;
    pathParams?: ApiKeyValue[] | null;
    body?: unknown;
    auth?: Record<string, unknown> | null;
    examples?: ApiSavedExample[] | null;
    scripts?: ApiScripts | null;
    documentation?: string | null;
    expectedVersion?: number;
}

export interface ApiDocRecord {
    id: string;
    projectId?: string;
    parentId?: string | null;
    title: string;
    content?: string;
    order?: number;
    version?: number;
    children?: ApiDocRecord[];
    myAccessLevel?: ApiAccessLevel | null;
    myAccess?: ApiAccessLevel | null;
    createdAt?: string;
    updatedAt?: string;
}

export interface FlatDocRecord extends ApiDocRecord {
    depth: number;
}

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

export const findDocRecord = (docs: ApiDocRecord[], id: string): FlatDocRecord | null =>
    flattenDocTree(docs).find((doc) => doc.id === id) ?? null;

export interface ApiDocInput {
    title: string;
    content?: string;
    parentId?: string | null;
    order?: number;
    expectedVersion?: number;
}

export interface ApiEnvironmentVariable {
    key: string;
    value: string;
    secret?: boolean;
    enabled?: boolean;
    description?: string;
    hasValue?: boolean;
    clearSecret?: boolean;
}

export interface ApiEnvironmentRecord {
    id: string;
    projectId?: string;
    name: string;
    description?: string | null;
    scope?: 'project' | 'personal';
    ownerUserId?: string | null;
    ownerClientMemberId?: string | null;
    variables: ApiEnvironmentVariable[] | unknown;
    isActive?: boolean;
    version?: number;
    updatedAt?: string;
}

export interface ApiExecutionCookie {
    name: string;
    value: string;
    flags?: string;
}

export interface ApiExecutionScriptTest {
    name: string;
    passed: boolean;
    error?: string;
    durationMs?: number;
    source?: string;
}

export interface ApiExecutionScriptLog {
    level: 'log' | 'info' | 'warn' | 'error';
    message: string;
    source?: string;
}

export interface ApiExecutionResult {
    status: number | null;
    statusText?: string;
    headers?: unknown;
    cookies?: ApiExecutionCookie[];
    body?: unknown;
    durationMs: number;
    size: number;
    truncated?: boolean;
    isBinary?: boolean;
    bodyEncoding?: 'utf8' | 'base64';
    contentType?: string;
    error?: string;
    errorCode?: string;
    suggestion?: string;
    executionMode?: 'server' | 'browser';
    testResults?: ApiExecutionScriptTest[];
    scriptLogs?: ApiExecutionScriptLog[];
    scriptError?: string;
    envUpdates?: Array<{ key: string; target: 'local' | 'environment' | 'collection' | 'session'; persisted: boolean }>;
}

export interface ApiExecuteInput {
    requestId?: string;
    environmentId?: string | null;
    runtimeVariables?: Record<string, string | null>;
    method?: string;
    url?: string;
    headers?: ApiKeyValue[];
    queryParams?: ApiKeyValue[];
    pathParams?: ApiKeyValue[];
    body?: unknown;
    auth?: Record<string, unknown> | null;
    timeoutMs?: number;
    followRedirects?: boolean;
}

export interface ApiVariablePatchInput {
    set?: Array<{
        key: string;
        value: string;
        secret?: boolean;
        enabled?: boolean;
        description?: string;
        clearSecret?: boolean;
    }>;
    unset?: string[];
    expectedVersion?: number;
}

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
    requestSnapshot: unknown;
    raw: unknown;
}

export interface ApiHistoryPage {
    items: ApiHistoryEntry[];
    total: number;
    page: number;
    pageSize: number;
}

export interface ApiHistoryFilter {
    page?: number;
    pageSize?: number;
    method?: string;
    status?: string;
    requestId?: string;
    search?: string;
    scope?: 'mine' | 'all';
}

export interface ApiWorkspaceSearchResult {
    collections: Array<{ id: string; name: string; description?: string | null; myAccess: ApiAccessLevel }>;
    folders: Array<{ id: string; collectionId: string; name: string; myAccess: ApiAccessLevel }>;
    requests: Array<{ id: string; collectionId: string; folderId?: string | null; name: string; method: string; url: string; myAccess: ApiAccessLevel }>;
    docs: Array<{ id: string; title: string; parentId?: string | null; myAccess: ApiAccessLevel }>;
}

// ---------------------------------------------------------------------------
// Access grants (collection / folder / doc)
// ---------------------------------------------------------------------------

export type ApiAccessScope = 'collections' | 'folders' | 'docs';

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

export interface ApiAccessGrantTeam {
    id: string;
    name?: string;
}

export interface ApiAccessGrant {
    id: string;
    level: ApiAccessLevel;
    user?: ApiAccessGrantUser | null;
    clientTeamMember?: ApiAccessGrantClientMember | null;
    team?: ApiAccessGrantTeam | null;
}

export interface ApiAccessGrantInput {
    userId?: string;
    clientTeamMemberId?: string;
    teamId?: string;
    level: ApiAccessLevel;
}

export interface CompanyUserSummary {
    id: string;
    name?: string;
    email?: string;
    isActive?: boolean;
}

// ---------------------------------------------------------------------------
// Postman / cURL Import & Export
// ---------------------------------------------------------------------------

export const API_COLLECTION_IO = {
    importPostman: (projectId: string) => `/projects/${projectId}/api/import-postman`,
    exportPostman: (projectId: string) => `/projects/${projectId}/api/export-postman`,
    importPostmanEnv: '/api-workspace/import-postman-environment',
    exportPostmanEnv: (envId: string) => `/api-workspace/environments/${envId}/export-postman`,
    importCurl: (collectionId: string) => `/api-workspace/collections/${collectionId}/import-curl`,
    exportCurl: (requestId: string) => `/api-workspace/requests/${requestId}/curl`,
};

export const API_IMPORT_MAX_BYTES = 25 * 1024 * 1024;
export const API_IMPORT_MAX_REQUESTS = 5000;

export const API_HISTORY_PATHS = {
    project: (projectId: string) => `/projects/${projectId}/api/history`,
    workspace: '/api-workspace/history',
};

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
        ? warningsRaw.map((warning) => (typeof warning === 'string' ? warning : JSON.stringify(warning)))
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

export const filenameFromDisposition = (value: unknown): string | null => {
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
// Normalizers
// ---------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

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
            description: typeof item.description === 'string' ? item.description : '',
        }));
    }
    if (isRecord(value)) {
        return Object.entries(value).map(([key, item]) => ({
            key,
            value: typeof item === 'string' ? item : JSON.stringify(item),
            enabled: true,
            description: '',
        }));
    }
    return [];
};

/**
 * Preserves disabled rows (`enabled: false`) and `description` so toggling a
 * header/param off NEVER permanently deletes it from the DB!
 */
export const fromKeyValueRows = (rows: ApiKeyValue[]): ApiKeyValue[] =>
    rows
        .filter((row) => row.key.trim().length > 0)
        .map((row) => {
            const out: ApiKeyValue = {
                key: row.key.trim(),
                value: row.value,
                enabled: row.enabled !== false,
            };
            if (row.description?.trim()) out.description = row.description.trim();
            return out;
        });

export const environmentVariables = (environment: ApiEnvironmentRecord | null): ApiEnvironmentVariable[] => {
    if (!environment || !Array.isArray(environment.variables)) return [];
    return environment.variables.filter(isRecord).map((variable) => ({
        key: typeof variable.key === 'string' ? variable.key : '',
        value: typeof variable.value === 'string' ? variable.value : '',
        secret: variable.secret === true,
        enabled: variable.enabled !== false,
        description: typeof variable.description === 'string' ? variable.description : '',
        hasValue: typeof variable.hasValue === 'boolean' ? variable.hasValue : Boolean(variable.value),
    }));
};

export const isMaskedSecret = (value: unknown): boolean =>
    typeof value === 'string' && value.length > 0 && /^\*+$/.test(value);

const numberOrNull = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;

const stringOrNull = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value : null;

const historyActorName = (row: Record<string, unknown>): string | null => {
    const direct = stringOrNull(row.actorName);
    if (direct) return direct;
    const actor = isRecord(row.actor) ? row.actor : null;
    const user = isRecord(row.actorUser) ? row.actorUser : actor && isRecord(actor.user) ? actor.user : null;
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

export const normalizeHistoryPage = (value: unknown, fallbackPage = 1): ApiHistoryPage => {
    const items = normalizeHistoryEntries(value);
    if (isRecord(value)) {
        return {
            items,
            total: typeof value.total === 'number' ? value.total : items.length,
            page: typeof value.page === 'number' ? value.page : fallbackPage,
            pageSize: typeof value.pageSize === 'number' ? value.pageSize : items.length || 20,
        };
    }
    return { items, total: items.length, page: fallbackPage, pageSize: items.length || 20 };
};

// ---------------------------------------------------------------------------
// Error helpers (preserves structured SSRF error codes & suggestions!)
// ---------------------------------------------------------------------------

export const httpStatusOf = (error: unknown): number | undefined =>
    isAxiosError(error) ? error.response?.status : undefined;

export const apiErrorDetails = (
    error: unknown,
    fallback = 'Something went wrong'
): { message: string; code?: string; suggestion?: string } => {
    if (isAxiosError(error)) {
        const data = error.response?.data as
            | { error?: string; message?: string; code?: string; suggestion?: string }
            | undefined;
        return {
            message: data?.error || data?.message || error.message || fallback,
            code: data?.code,
            suggestion: data?.suggestion,
        };
    }
    return { message: error instanceof Error ? error.message : fallback };
};

export const apiErrorMessage = (error: unknown, fallback = 'Something went wrong'): string =>
    apiErrorDetails(error, fallback).message;

// ---------------------------------------------------------------------------
// Staff API Workspace Client
// ---------------------------------------------------------------------------

export const apiWorkspaceApi = {
    // Settings & Pre-Creation Permissions
    getSettings: (projectId: string): Promise<ApiWorkspaceSettings> =>
        api.get(`/projects/${projectId}/api/settings`).then((res) => res.data),

    updateSettings: (projectId: string, input: Partial<ApiWorkspaceSettings>): Promise<ApiWorkspaceSettings> =>
        api.put(`/projects/${projectId}/api/settings`, input).then((res) => res.data),

    getMyPermissions: (projectId: string): Promise<ApiWorkspaceCapabilities> =>
        api.get(`/projects/${projectId}/api/permissions/me`).then((res) => res.data),

    listPermissions: (projectId: string): Promise<ApiWorkspacePermissionRow[]> =>
        api.get(`/projects/${projectId}/api/permissions`).then((res) => (Array.isArray(res.data) ? res.data : [])),

    upsertPermission: (
        projectId: string,
        input: ApiWorkspacePermissionInput
    ): Promise<ApiWorkspacePermissionRow> =>
        api.put(`/projects/${projectId}/api/permissions`, input).then((res) => res.data),

    deletePermission: (projectId: string, permId: string): Promise<void> =>
        api.delete(`/projects/${projectId}/api/permissions/${permId}`).then(() => undefined),

    listCandidates: (
        projectId: string,
        params: { q?: string; type?: 'all' | 'staff' | 'team' | 'client'; page?: number; pageSize?: number } = {}
    ): Promise<{ items: AccessCandidate[]; total: number; page: number; pageSize: number }> =>
        api.get(`/projects/${projectId}/api/candidates`, { params }).then((res) => res.data),

    getAccessMatrix: (
        projectId: string,
        params: { q?: string; type?: 'all' | 'staff' | 'team' | 'client'; scope?: 'all' | 'collections' | 'folders' | 'docs'; page?: number; pageSize?: number } = {}
    ): Promise<AccessMatrixResponse> =>
        api.get(`/projects/${projectId}/api/access-matrix`, { params }).then((res) => res.data),

    batchUpdateAccessMatrix: (
        projectId: string,
        changes: BatchAccessChange[]
    ): Promise<{ updated: number }> =>
        api.put(`/projects/${projectId}/api/access-matrix/batch`, { changes }).then((res) => res.data),

    // Collections
    listCollections: (projectId: string): Promise<ApiCollectionNode[]> =>
        api.get(`/projects/${projectId}/api/collections`).then((res) => (Array.isArray(res.data) ? res.data : [])),

    getCollection: (collectionId: string): Promise<ApiCollectionDetail> =>
        api.get(`/api-workspace/collections/${collectionId}`).then((res) => res.data),

    createCollection: (
        projectId: string,
        input: { name: string; description?: string; documentation?: string }
    ): Promise<ApiCollectionNode> =>
        api.post(`/projects/${projectId}/api/collections`, input).then((res) => res.data),

    updateCollection: (
        collectionId: string,
        input: {
            name?: string;
            description?: string | null;
            documentation?: string | null;
            collectionAuth?: ApiAuth | null;
            variables?: ApiEnvironmentVariable[] | null;
            scripts?: ApiScripts | null;
            expectedVersion?: number;
        }
    ): Promise<ApiCollectionDetail> =>
        api.put(`/api-workspace/collections/${collectionId}`, input).then((res) => res.data),

    patchCollectionVariables: (
        collectionId: string,
        input: ApiVariablePatchInput
    ): Promise<ApiCollectionDetail> =>
        api.patch(`/api-workspace/collections/${collectionId}/variables`, input).then((res) => res.data),

    deleteCollection: (collectionId: string, force = false): Promise<void> =>
        api
            .delete(`/api-workspace/collections/${collectionId}`, force ? { params: { force: true } } : undefined)
            .then(() => undefined),

    duplicateCollection: (collectionId: string): Promise<ApiCollectionDetail> =>
        api.post(`/api-workspace/collections/${collectionId}/duplicate`).then((res) => res.data),

    // Folders
    getFolder: (folderId: string): Promise<ApiFolderDetail> =>
        api.get(`/api-workspace/folders/${folderId}`).then((res) => res.data),

    createFolder: (
        collectionId: string,
        input: { name: string; parentId?: string | null; description?: string; documentation?: string }
    ): Promise<ApiTreeFolder> =>
        api.post(`/api-workspace/collections/${collectionId}/folders`, input).then((res) => res.data),

    updateFolder: (
        folderId: string,
        input: {
            name?: string;
            description?: string | null;
            documentation?: string | null;
            folderAuth?: ApiAuth | null;
            scripts?: ApiScripts | null;
            parentId?: string | null;
            order?: number;
            expectedVersion?: number;
        }
    ): Promise<ApiFolderDetail> =>
        api.put(`/api-workspace/folders/${folderId}`, input).then((res) => res.data),

    deleteFolder: (folderId: string, force = false): Promise<void> =>
        api
            .delete(`/api-workspace/folders/${folderId}`, force ? { params: { force: true } } : undefined)
            .then(() => undefined),

    duplicateFolder: (folderId: string): Promise<ApiFolderDetail> =>
        api.post(`/api-workspace/folders/${folderId}/duplicate`).then((res) => res.data),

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

    // Search & Reorder
    search: (projectId: string, q: string, method?: string): Promise<ApiWorkspaceSearchResult> =>
        api
            .get(`/projects/${projectId}/api/search`, { params: { q, ...(method ? { method } : {}) } })
            .then((res) => res.data),

    reorder: (
        projectId: string,
        entity: 'collections' | 'folders' | 'requests' | 'docs',
        items: Array<{ id: string; order: number }>,
        collectionId?: string
    ): Promise<{ updated: number }> =>
        api
            .put(`/projects/${projectId}/api/reorder`, { entity, items, collectionId })
            .then((res) => res.data),

    // Per-user tab & workspace session persistence
    getSession: (projectId: string): Promise<{ state: unknown | null; updatedAt: string | null }> =>
        api.get(`/projects/${projectId}/api/session`).then((res) => res.data),

    putSession: (projectId: string, state: unknown): Promise<{ state: unknown; updatedAt: string }> =>
        api.put(`/projects/${projectId}/api/session`, { state }).then((res) => res.data),

    // Execution (passes environmentId + supports AbortSignal!)
    execute: (input: ApiExecuteInput, signal?: AbortSignal): Promise<ApiExecutionResult> =>
        api.post('/api-workspace/execute', input, { signal }).then((res) => res.data),

    // Standalone docs
    listDocs: (projectId: string): Promise<ApiDocRecord[]> =>
        api.get(`/projects/${projectId}/api/docs`).then((res) => (Array.isArray(res.data) ? res.data : [])),

    createDoc: (projectId: string, input: ApiDocInput): Promise<ApiDocRecord> =>
        api.post(`/projects/${projectId}/api/docs`, input).then((res) => res.data),

    getDoc: (docId: string): Promise<ApiDocRecord> =>
        api.get(`/api-workspace/docs/${docId}`).then((res) => res.data),

    updateDoc: (docId: string, input: Partial<ApiDocInput>): Promise<ApiDocRecord> =>
        api.put(`/api-workspace/docs/${docId}`, input).then((res) => res.data),

    deleteDoc: (docId: string, force = false): Promise<void> =>
        api
            .delete(`/api-workspace/docs/${docId}`, force ? { params: { force: true } } : undefined)
            .then(() => undefined),

    // Environments
    listEnvironments: (projectId: string): Promise<ApiEnvironmentRecord[]> =>
        api.get(`/projects/${projectId}/api/environments`).then((res) => (Array.isArray(res.data) ? res.data : [])),

    createEnvironment: (
        projectId: string,
        input: { name: string; description?: string; scope?: 'project' | 'personal'; variables: ApiEnvironmentVariable[] }
    ): Promise<ApiEnvironmentRecord> =>
        api.post('/api-workspace/environments', { projectId, ...input }).then((res) => res.data),

    updateEnvironment: (
        envId: string,
        input: { name?: string; description?: string; variables?: ApiEnvironmentVariable[]; expectedVersion?: number }
    ): Promise<ApiEnvironmentRecord> =>
        api.put(`/api-workspace/environments/${envId}`, input).then((res) => res.data),

    patchEnvironmentVariables: (
        envId: string,
        input: ApiVariablePatchInput
    ): Promise<ApiEnvironmentRecord> =>
        api.patch(`/api-workspace/environments/${envId}/variables`, input).then((res) => res.data),

    duplicateEnvironment: (envId: string, scope?: 'project' | 'personal'): Promise<ApiEnvironmentRecord> =>
        api.post(`/api-workspace/environments/${envId}/duplicate`, scope ? { scope } : {}).then((res) => res.data),

    activateEnvironment: (envId: string): Promise<ApiEnvironmentRecord> =>
        api.post(`/api-workspace/environments/${envId}/activate`).then((res) => res.data),

    deleteEnvironment: (envId: string): Promise<void> =>
        api.delete(`/api-workspace/environments/${envId}`).then(() => undefined),

    // Execution history (paginated + filtered + clear!)
    listHistoryPage: async (projectId: string, filter: ApiHistoryFilter = {}): Promise<ApiHistoryPage> => {
        const params: Record<string, any> = {};
        if (filter.page && filter.page > 1) params.page = filter.page;
        if (filter.pageSize) params.pageSize = filter.pageSize;
        if (filter.method) params.method = filter.method;
        if (filter.status) params.status = filter.status;
        if (filter.requestId) params.requestId = filter.requestId;
        if (filter.search) params.search = filter.search;
        if (filter.scope) params.scope = filter.scope;
        const res = await api.get(API_HISTORY_PATHS.project(projectId), { params });
        return normalizeHistoryPage(res.data, filter.page ?? 1);
    },

    listHistory: async (projectId: string, page = 1): Promise<ApiHistoryEntry[]> => {
        const pageRes = await apiWorkspaceApi.listHistoryPage(projectId, { page });
        return pageRes.items;
    },

    clearHistory: (projectId: string, scope: 'mine' | 'all' = 'mine'): Promise<{ deleted: number }> =>
        api.delete(API_HISTORY_PATHS.project(projectId), { params: { scope } }).then((res) => res.data),

    // Access grants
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

    listDocAccess: (docId: string): Promise<ApiAccessGrant[]> =>
        api
            .get(`/api-workspace/docs/${docId}/access`)
            .then((res) => (Array.isArray(res.data) ? res.data : [])),

    upsertDocAccess: (docId: string, input: ApiAccessGrantInput): Promise<ApiAccessGrant> =>
        api.put(`/api-workspace/docs/${docId}/access`, input).then((res) => res.data),

    deleteDocAccess: (docId: string, grantId: string): Promise<void> =>
        api.delete(`/api-workspace/docs/${docId}/access/${grantId}`).then(() => undefined),

    listCompanyUsers: (): Promise<CompanyUserSummary[]> =>
        api.get('/auth').then((res) => (Array.isArray(res.data) ? res.data : [])),

    // Postman & cURL IO
    importPostman: (projectId: string, file: File): Promise<unknown> => {
        const form = new FormData();
        form.append('file', file);
        return api.post(API_COLLECTION_IO.importPostman(projectId), form).then((res) => res.data);
    },

    exportPostman: (
        projectId: string,
        collectionId: string,
        includeSecrets = false
    ): Promise<{ blob: Blob; filename: string | null }> =>
        api
            .get(API_COLLECTION_IO.exportPostman(projectId), {
                params: { collectionId, ...(includeSecrets ? { includeSecrets: 'true' } : {}) },
                responseType: 'blob',
            })
            .then((res) => ({
                blob: res.data as Blob,
                filename: filenameFromDisposition(res.headers?.['content-disposition']),
            })),

    importPostmanEnvironment: (
        projectId: string,
        file: File,
        scope: 'project' | 'personal' = 'project'
    ): Promise<unknown> => {
        const form = new FormData();
        form.append('file', file);
        form.append('projectId', projectId);
        form.append('scope', scope);
        return api.post(API_COLLECTION_IO.importPostmanEnv, form).then((res) => res.data);
    },

    exportPostmanEnvironment: (
        envId: string,
        includeSecrets = false
    ): Promise<{ blob: Blob; filename: string | null }> =>
        api
            .get(API_COLLECTION_IO.exportPostmanEnv(envId), {
                params: includeSecrets ? { includeSecrets: 'true' } : undefined,
                responseType: 'blob',
            })
            .then((res) => ({
                blob: res.data as Blob,
                filename: filenameFromDisposition(res.headers?.['content-disposition']),
            })),

    importCurl: (
        collectionId: string,
        input: { curl: string; folderId?: string | null; name?: string }
    ): Promise<ApiRequestDetail> =>
        api.post(API_COLLECTION_IO.importCurl(collectionId), input).then((res) => res.data),

    exportCurl: (requestId: string): Promise<{ curl: string }> =>
        api.get(API_COLLECTION_IO.exportCurl(requestId)).then((res) => res.data),
};

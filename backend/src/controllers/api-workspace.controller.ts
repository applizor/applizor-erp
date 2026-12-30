/**
 * API Workspace controller (Enterprise-grade: RBAC + Pre-Creation ACL + Team Grants
 * + Optimistic Locking + Batched O(N) Tree + Secret Preservation + Realtime Sync).
 */

import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { ClientAuthRequest } from '../middleware/client.auth';
import { NotificationService } from '../services/notification.service';
import {
    API_ACCESS_LEVELS,
    API_WORKSPACE_DEFAULT_LEVELS,
    ApiAccessError,
    ApiAccessLevel,
    ApiActor,
    ApiWorkspaceCapabilities,
    assertProjectApiActor,
    canManageWorkspaceAccess,
    getApiAccessLevel,
    getApiWorkspaceSettings,
    getDocAccessLevels,
    hasLevel,
    levelRank,
    requireApiAccess,
    requireDocAccess,
    resolveApiActor,
    resolveDocAccessLevel,
    resolveProjectTreeAccess,
    resolveWorkspaceCapabilities,
} from '../services/api-access.service';
import {
    AUTH_SECRET_MASK,
    encryptAuthSecrets,
    encryptRequestHeaders,
    encryptSecretValue,
    isMaskedSecret,
    isUnsafeKey,
    maskAuthSecrets,
    maskHeaders,
    mergeAuthSecrets,
    mergeRequestHeaders,
} from '../utils/api-secrets';

export type ApiWorkspaceRequest = AuthRequest & ClientAuthRequest;

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
const MAX_TREE_DEPTH = 30;
const MAX_DOC_CONTENT = 200000;
const MAX_DOC_CHAIN_DEPTH = 20;
const MAX_DOC_TREE_DEPTH = 50;
const MAX_JSON_BYTES = 5 * 1024 * 1024;
const MAX_ENV_VARIABLES = 500;
const MAX_SCRIPT_LENGTH = 50_000;
const MAX_CANDIDATE_PAGE_SIZE = 100;
const MAX_MATRIX_PAGE_SIZE = 100;
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SAFE_URL_SCHEME_PATTERN = /^(https?:\/\/|\{\{|\.|\/|$)/i;
const FORBIDDEN_URL_SCHEME_PATTERN = /^(javascript|data|file|vbscript|ftp|gopher):/i;
const SELF_DOWNGRADE_MESSAGE = 'You cannot lower your own access below manage. Ask another manager to change it.';

class WorkspaceValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'WorkspaceValidationError';
    }
}

type RequestNode = {
    id: string;
    name: string;
    method: string;
    url: string;
    order: number;
    version: number;
    hasDocumentation: boolean;
    hasScripts?: boolean;
    myAccess: ApiAccessLevel;
    createdAt?: string;
    updatedAt?: string;
};

type TreeNode = {
    id: string;
    name: string;
    description: string | null;
    order: number;
    version: number;
    hasDocumentation: boolean;
    hasScripts?: boolean;
    hasAuth: boolean;
    variableCount?: number;
    myAccess: ApiAccessLevel;
    isContainer?: boolean;
    createdAt?: string;
    updatedAt?: string;
    folders: TreeNode[];
    requests: RequestNode[];
};

function toIsoDateString(value: Date | string | null | undefined): string | undefined {
    if (!value) return undefined;
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

type ApiScriptsPayload = {
    preRequest?: string;
    postResponse?: string;
};

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function getActor(req: ApiWorkspaceRequest): ApiActor {
    const actor = resolveApiActor(req);
    if (!actor) throw new ApiAccessError(401, 'Authentication required');
    return actor;
}

function getParamProjectId(req: ApiWorkspaceRequest): string | undefined {
    const id = req.params?.id;
    return typeof id === 'string' && id.trim() ? id.trim() : undefined;
}

function emitWorkspaceChange(projectId: string, companyId: string, entity: string, action: string, entityId?: string) {
    try {
        NotificationService.emitProjectUpdate(
            projectId,
            'API_WORKSPACE_UPDATED',
            { entity, action, entityId, projectId },
            companyId,
        );
    } catch {
        // Non-blocking realtime notification
    }
}

function errorResponse(res: Response, error: unknown): void {
    if (error instanceof ApiAccessError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
    }
    if (error instanceof WorkspaceValidationError) {
        res.status(400).json({ error: error.message });
        return;
    }
    if (error && typeof error === 'object' && (error as any).code === 'P2002') {
        res.status(409).json({ error: 'Conflict: a record with the same unique value already exists' });
        return;
    }
    if (error && typeof error === 'object' && (error as any).code === 'P2025') {
        res.status(409).json({ error: 'Conflict: record was modified or deleted by another user. Please refresh.' });
        return;
    }
    const errCode = (error as any)?.code || (error as any)?.name || 'UnknownError';
    console.error('API workspace error:', errCode);
    res.status(500).json({ error: 'Internal server error' });
}

function actorSubjectId(actor: ApiActor): string {
    if (actor.kind === 'staff') return actor.userId;
    if (actor.kind === 'client_member') return actor.memberId;
    return actor.clientId;
}

function actorTypeLabel(actor: ApiActor): string {
    return actor.kind;
}

function requiredName(value: unknown, field = 'name'): string {
    if (typeof value !== 'string') throw new WorkspaceValidationError(`${field} is required`);
    const name = value.trim();
    if (name.length < 1 || name.length > 200) {
        throw new WorkspaceValidationError(`${field} must be 1-200 characters`);
    }
    return name;
}

function optionalString(value: unknown, field: string, max = 20000): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'string') throw new WorkspaceValidationError(`${field} must be a string`);
    if (value.length > max) throw new WorkspaceValidationError(`${field} must be at most ${max} characters`);
    return value;
}

function optionalId(value: unknown, field: string): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'string' || !value.trim()) {
        throw new WorkspaceValidationError(`${field} must be a non-empty string`);
    }
    return value.trim();
}

function optionalExpectedVersion(body: any): number | undefined {
    const raw = body?.expectedVersion;
    if (raw === undefined || raw === null) return undefined;
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
        throw new WorkspaceValidationError('expectedVersion must be a positive integer');
    }
    return raw;
}

function assertVersionMatch(currentVersion: number | undefined, expectedVersion: number | undefined, entity: string): void {
    if (expectedVersion !== undefined && typeof currentVersion === 'number' && currentVersion !== expectedVersion) {
        throw new ApiAccessError(
            409,
            `Conflict: this ${entity} was modified by another teammate (expected v${expectedVersion}, current v${currentVersion}). Reload to merge changes.`,
        );
    }
}

function validateMethod(value: unknown): string | undefined {
    if (value === undefined) return undefined;
    const method = typeof value === 'string' ? value.toUpperCase() : '';
    if (!(HTTP_METHODS as readonly string[]).includes(method)) {
        throw new WorkspaceValidationError(`method must be one of ${HTTP_METHODS.join(', ')}`);
    }
    return method;
}

function validateUrl(value: unknown): string | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'string') throw new WorkspaceValidationError('url must be a string');
    if (value.length > 4000) throw new WorkspaceValidationError('url must be at most 4000 characters');
    const trimmed = value.trim();
    if (trimmed && FORBIDDEN_URL_SCHEME_PATTERN.test(trimmed)) {
        throw new WorkspaceValidationError('Unsupported URL scheme (only http://, https://, relative paths, or {{variables}} allowed)');
    }
    if (trimmed && !SAFE_URL_SCHEME_PATTERN.test(trimmed) && /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
        // Allow host:port like localhost:5000 if prefixed nicely, reject weird schemes
        if (!/^localhost:\d+/i.test(trimmed) && !/^127\.0\.0\.1:\d+/i.test(trimmed)) {
            throw new WorkspaceValidationError('Only http://, https://, relative paths, or {{variables}} are allowed');
        }
    }
    return trimmed;
}

function assertJsonSize(value: unknown, field: string): void {
    try {
        const bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
        if (bytes > MAX_JSON_BYTES) {
            throw new WorkspaceValidationError(`${field} exceeds the 5MB size limit`);
        }
    } catch (error) {
        if (error instanceof WorkspaceValidationError) throw error;
        throw new WorkspaceValidationError(`${field} must be valid JSON`);
    }
}

function optionalJson(value: unknown, field: string, kind: 'array' | 'object' | 'any'): any {
    if (value === undefined) return undefined;
    if (value === null) return null;
    assertJsonSize(value, field);
    if (kind === 'array') {
        const valid =
            Array.isArray(value) &&
            value.every((item) => typeof item === 'object' && item !== null && !Array.isArray(item));
        if (!valid) throw new WorkspaceValidationError(`${field} must be an array of objects`);
        return value;
    }
    if (kind === 'object') {
        if (typeof value !== 'object' || Array.isArray(value)) {
            throw new WorkspaceValidationError(`${field} must be an object`);
        }
        return value;
    }
    return value;
}

function optionalScripts(value: unknown): ApiScriptsPayload | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'object' || Array.isArray(value)) {
        throw new WorkspaceValidationError('scripts must be an object');
    }
    const raw = value as Record<string, unknown>;
    const out: ApiScriptsPayload = {};
    for (const field of ['preRequest', 'postResponse'] as const) {
        if (raw[field] === undefined || raw[field] === null) continue;
        if (typeof raw[field] !== 'string') {
            throw new WorkspaceValidationError(`scripts.${field} must be a string`);
        }
        if (raw[field].length > MAX_SCRIPT_LENGTH) {
            throw new WorkspaceValidationError(`scripts.${field} must be at most ${MAX_SCRIPT_LENGTH} characters`);
        }
        if (raw[field].trim().length > 0) {
            out[field] = raw[field];
        }
    }
    return Object.keys(out).length > 0 ? out : null;
}

function hasAnyScripts(raw: unknown): boolean {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    const obj = raw as Record<string, unknown>;
    return (
        (typeof obj.preRequest === 'string' && obj.preRequest.trim().length > 0) ||
        (typeof obj.postResponse === 'string' && obj.postResponse.trim().length > 0)
    );
}

function assertProjectMatch(paramProjectId: string | undefined, resourceProjectId: string, label: string): void {
    if (paramProjectId && paramProjectId !== resourceProjectId) {
        throw new ApiAccessError(404, `${label} not found`);
    }
}

async function loadCollection(collectionId: string) {
    const collection = await prisma.apiCollection.findFirst({ where: { id: collectionId } });
    if (!collection) throw new ApiAccessError(404, 'Collection not found');
    return collection;
}

async function loadFolder(folderId: string) {
    const folder = await prisma.apiFolder.findFirst({ where: { id: folderId } });
    if (!folder) throw new ApiAccessError(404, 'Folder not found');
    return folder;
}

async function loadRequest(requestId: string) {
    const request = await prisma.apiRequest.findFirst({ where: { id: requestId } });
    if (!request) throw new ApiAccessError(404, 'Request not found');
    return request;
}

async function requireCollectionLevel(
    actor: ApiActor,
    collectionId: string,
    level: ApiAccessLevel,
    paramProjectId?: string,
) {
    const collection = await loadCollection(collectionId);
    assertProjectMatch(paramProjectId, collection.projectId, 'Collection');
    await assertProjectApiActor(actor, collection.projectId);
    await requireApiAccess(actor, collectionId, level);
    return collection;
}

async function requireFolderLevel(
    actor: ApiActor,
    folderId: string,
    level: ApiAccessLevel,
    paramProjectId?: string,
) {
    const folder = await loadFolder(folderId);
    const collection = await loadCollection(folder.collectionId);
    assertProjectMatch(paramProjectId, collection.projectId, 'Folder');
    await assertProjectApiActor(actor, collection.projectId);
    await requireApiAccess(actor, folder.collectionId, level, folder.id);
    return { folder, collection };
}

async function requireRequestLevel(
    actor: ApiActor,
    requestId: string,
    level: ApiAccessLevel,
    paramProjectId?: string,
) {
    const request = await loadRequest(requestId);
    const collection = await loadCollection(request.collectionId);
    assertProjectMatch(paramProjectId, collection.projectId, 'Request');
    await assertProjectApiActor(actor, collection.projectId);
    await requireApiAccess(actor, request.collectionId, level, request.folderId ?? undefined);
    return { request, collection };
}

async function nextCollectionOrder(projectId: string): Promise<number> {
    const last = await prisma.apiCollection.findFirst({
        where: { projectId },
        orderBy: { order: 'desc' },
        select: { order: true },
    });
    return (last?.order ?? 0) + 1;
}

async function nextFolderOrder(collectionId: string, parentId: string | null): Promise<number> {
    const last = await prisma.apiFolder.findFirst({
        where: { collectionId, parentId },
        orderBy: { order: 'desc' },
        select: { order: true },
    });
    return (last?.order ?? 0) + 1;
}

async function nextRequestOrder(collectionId: string, folderId: string | null): Promise<number> {
    const last = await prisma.apiRequest.findFirst({
        where: { collectionId, folderId },
        orderBy: { order: 'desc' },
        select: { order: true },
    });
    return (last?.order ?? 0) + 1;
}

async function assertFolderInCollection(folderId: string, collectionId: string): Promise<void> {
    const folder = await prisma.apiFolder.findFirst({ where: { id: folderId, collectionId }, select: { id: true } });
    if (!folder) throw new WorkspaceValidationError('Folder must belong to the same collection');
}

async function assertFolderMoveNoCycle(folderId: string, newParentId: string, collectionId: string): Promise<void> {
    let cursor: string | null = newParentId;
    let depth = 0;
    const visited = new Set<string>();
    while (cursor && depth < MAX_TREE_DEPTH && !visited.has(cursor)) {
        if (cursor === folderId) throw new WorkspaceValidationError('Cannot move a folder into itself or its descendant');
        visited.add(cursor);
        depth += 1;
        const parent: { id: string; parentId: string | null } | null = await prisma.apiFolder.findFirst({
            where: { id: cursor, collectionId },
            select: { id: true, parentId: true },
        });
        if (!parent) throw new WorkspaceValidationError('Target parent folder must belong to the same collection');
        cursor = parent.parentId;
    }
    if (depth >= MAX_TREE_DEPTH) {
        throw new WorkspaceValidationError('Maximum folder nesting depth reached');
    }
}

async function requireAccessManager(actor: ApiActor, projectId: string): Promise<ApiWorkspaceCapabilities> {
    assertGrantActorAllowed(actor);
    await assertProjectApiActor(actor, projectId);
    const caps = await resolveWorkspaceCapabilities(actor, projectId);
    if (!canManageWorkspaceAccess(actor, caps)) {
        throw new ApiAccessError(403, 'API access denied: workspace access administration required');
    }
    return caps;
}

function hasPersonalEnvAccess(caps: ApiWorkspaceCapabilities): boolean {
    return caps.isFullAdmin || caps.canViewCollections || caps.canExecute || caps.canCreateEnvironments;
}

function toPortalSettingsSubset(
    settings: ApiWorkspaceCapabilities['settings'],
    caps: Pick<ApiWorkspaceCapabilities, 'canExecute'>,
) {
    return {
        projectId: settings.projectId,
        clientApiEnabled: settings.clientApiEnabled,
        clientDefaultCollectionLevel: settings.clientDefaultCollectionLevel,
        clientDefaultDocLevel: settings.clientDefaultDocLevel,
        clientMemberDefaultCollectionLevel: settings.clientMemberDefaultCollectionLevel,
        clientMemberDefaultDocLevel: settings.clientMemberDefaultDocLevel,
        canExecute: caps.canExecute,
    };
}

// ---------------------------------------------------------------------------
// Environment & variable helpers
// ---------------------------------------------------------------------------

type EnvVariable = {
    key: string;
    value: string;
    secret: boolean;
    enabled?: boolean;
    description?: string;
    clearSecret?: boolean;
};

function validateEnvVariables(value: unknown): EnvVariable[] {
    if (!Array.isArray(value)) throw new WorkspaceValidationError('variables must be an array');
    if (value.length > MAX_ENV_VARIABLES) {
        throw new WorkspaceValidationError(`variables must have at most ${MAX_ENV_VARIABLES} entries`);
    }

    const seen = new Set<string>();
    return value.map((item: any, index: number) => {
        if (typeof item !== 'object' || item === null || Array.isArray(item)) {
            throw new WorkspaceValidationError(`variables[${index}] must be an object`);
        }
        if (typeof item.key !== 'string' || !ENV_KEY_PATTERN.test(item.key)) {
            throw new WorkspaceValidationError(
                `variables[${index}].key must match ${ENV_KEY_PATTERN} (letters, digits, underscore; not starting with a digit)`,
            );
        }
        if (isUnsafeKey(item.key)) {
            throw new WorkspaceValidationError(`Forbidden variable key: ${item.key}`);
        }
        if (seen.has(item.key)) throw new WorkspaceValidationError(`Duplicate variable key: ${item.key}`);
        seen.add(item.key);
        if (typeof item.value !== 'string') {
            throw new WorkspaceValidationError(`variables[${index}].value must be a string`);
        }
        if (typeof item.secret !== 'boolean') {
            throw new WorkspaceValidationError(`variables[${index}].secret must be a boolean`);
        }
        const enabled = item.enabled === undefined ? true : Boolean(item.enabled);
        const description = typeof item.description === 'string' ? item.description.slice(0, 500) : undefined;
        const clearSecret = item.clearSecret === true;
        return { key: item.key, value: item.value, secret: item.secret, enabled, description, clearSecret };
    });
}

function toStoredEnvVariables(incoming: EnvVariable[], existing: unknown) {
    const previous = Array.isArray(existing) ? (existing as any[]) : [];
    return incoming.map((variable) => {
        const base: Record<string, any> = {
            key: variable.key,
            secret: variable.secret,
            enabled: variable.enabled !== false,
        };
        if (variable.description) base.description = variable.description;

        if (!variable.secret) {
            base.value = variable.value;
            return base;
        }

        if (variable.clearSecret) {
            base.value = '';
            return base;
        }

        if (variable.value !== '' && !isMaskedSecret(variable.value)) {
            base.value = encryptSecretValue(variable.value);
            return base;
        }

        const match = previous.find((item) => item && item.key === variable.key);
        base.value =
            typeof match?.value === 'string' && match.value !== ''
                ? match.value
                : variable.value === ''
                  ? ''
                  : encryptSecretValue('');
        return base;
    });
}

function maskEnvVariables(variables: unknown) {
    if (!Array.isArray(variables)) return [];
    return variables.map((item: any) => {
        const secret = Boolean(item?.secret);
        const hasValue = typeof item?.value === 'string' && item.value.length > 0;
        return {
            key: typeof item?.key === 'string' ? item.key : '',
            value: secret ? (hasValue ? AUTH_SECRET_MASK : '') : typeof item?.value === 'string' ? item.value : '',
            secret,
            enabled: item?.enabled !== false,
            description: typeof item?.description === 'string' ? item.description : '',
            hasValue,
        };
    });
}

function maskEnvironment(environment: any) {
    return {
        id: environment.id,
        name: environment.name,
        description: environment.description ?? null,
        scope: environment.scope ?? 'project',
        ownerUserId: environment.ownerUserId ?? null,
        ownerClientMemberId: environment.ownerClientMemberId ?? null,
        isActive: Boolean(environment.isActive),
        version: environment.version ?? 1,
        variables: maskEnvVariables(environment.variables),
        updatedAt: environment.updatedAt,
    };
}

function isPersonalEnvOwner(actor: ApiActor, environment: any): boolean {
    if (environment.scope !== 'personal') return false;
    if (actor.kind === 'staff') return environment.ownerUserId === actor.userId;
    if (actor.kind === 'client_member') return environment.ownerClientMemberId === actor.memberId;
    return false;
}

async function loadEnvironment(envId: string) {
    const environment = await prisma.apiEnvironment.findFirst({ where: { id: envId } });
    if (!environment) throw new ApiAccessError(404, 'Environment not found');
    return environment;
}

async function assertEnvironmentNameFree(
    projectId: string,
    name: string,
    scope: 'project' | 'personal',
    actor: ApiActor,
    excludeId?: string,
): Promise<void> {
    const where: any = { projectId, name, scope };
    if (scope === 'personal') {
        if (actor.kind === 'staff') where.ownerUserId = actor.userId;
        else if (actor.kind === 'client_member') where.ownerClientMemberId = actor.memberId;
    }
    const existing = await prisma.apiEnvironment.findFirst({ where, select: { id: true } });
    if (existing && existing.id !== excludeId) {
        throw new ApiAccessError(409, 'Environment name already exists in this scope');
    }
}

function shapeRequestForResponse(row: any): any {
    if (!row || typeof row !== 'object') return row;
    return {
        ...row,
        auth: maskAuthSecrets(row.auth),
        headers: maskHeaders(row.headers),
    };
}

function shapeCollectionForResponse(row: any): any {
    if (!row || typeof row !== 'object') return row;
    return {
        ...row,
        collectionAuth: maskAuthSecrets(row.collectionAuth),
        variables: maskEnvVariables(row.variables),
    };
}

function shapeFolderForResponse(row: any): any {
    if (!row || typeof row !== 'object') return row;
    return {
        ...row,
        folderAuth: maskAuthSecrets(row.folderAuth),
    };
}

type VariablePatchEntry = {
    key: string;
    value: string;
    secret?: boolean;
    enabled?: boolean;
    description?: string;
    clearSecret?: boolean;
};

function validateVariablePatchBody(body: any): { set: VariablePatchEntry[]; unset: string[] } {
    const rawSet = body?.set;
    const rawUnset = body?.unset;

    const set: VariablePatchEntry[] = [];
    if (rawSet !== undefined) {
        if (!Array.isArray(rawSet)) throw new WorkspaceValidationError('set must be an array');
        if (rawSet.length > MAX_ENV_VARIABLES) {
            throw new WorkspaceValidationError(`set must have at most ${MAX_ENV_VARIABLES} entries`);
        }
        for (let i = 0; i < rawSet.length; i += 1) {
            const item = rawSet[i];
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
                throw new WorkspaceValidationError(`set[${i}] must be an object`);
            }
            const key = typeof item.key === 'string' ? item.key.trim() : '';
            if (!ENV_KEY_PATTERN.test(key) || isUnsafeKey(key)) {
                throw new WorkspaceValidationError(`set[${i}].key "${key}" is invalid`);
            }
            const value = item.value === undefined || item.value === null ? '' : String(item.value);
            const secret = typeof item.secret === 'boolean' ? item.secret : undefined;
            const enabled = typeof item.enabled === 'boolean' ? item.enabled : undefined;
            const description =
                typeof item.description === 'string' ? item.description.slice(0, 500) : undefined;
            const clearSecret = item.clearSecret === true;
            set.push({ key, value, secret, enabled, description, clearSecret });
        }
    }

    const unset: string[] = [];
    if (rawUnset !== undefined) {
        if (!Array.isArray(rawUnset)) throw new WorkspaceValidationError('unset must be an array');
        for (let i = 0; i < rawUnset.length; i += 1) {
            const key = typeof rawUnset[i] === 'string' ? rawUnset[i].trim() : '';
            if (!key || isUnsafeKey(key)) continue;
            unset.push(key);
        }
    }

    return { set, unset };
}

function mergePatchedStoredVariables(
    existing: unknown,
    set: VariablePatchEntry[],
    unset: string[],
): any[] {
    const unsetSet = new Set(unset);
    const list: any[] = [];
    const indexByKey = new Map<string, number>();

    if (Array.isArray(existing)) {
        for (const raw of existing) {
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
            const key = typeof (raw as any).key === 'string' ? (raw as any).key.trim() : '';
            if (!key || isUnsafeKey(key) || unsetSet.has(key) || indexByKey.has(key)) continue;
            indexByKey.set(key, list.length);
            list.push({ ...(raw as Record<string, any>), key });
        }
    }

    for (const patch of set) {
        const existingIdx = indexByKey.get(patch.key);
        const existingRow = existingIdx !== undefined ? list[existingIdx] : undefined;
        const secret = patch.secret !== undefined ? patch.secret : Boolean(existingRow?.secret);
        const enabled = patch.enabled !== undefined ? patch.enabled : true;
        const description =
            patch.description !== undefined ? patch.description : existingRow?.description;

        let storedVal: string;
        if (!secret) {
            storedVal = patch.clearSecret ? '' : patch.value;
        } else if (patch.clearSecret) {
            storedVal = '';
        } else if (patch.value !== '' && !isMaskedSecret(patch.value)) {
            storedVal = encryptSecretValue(patch.value);
        } else {
            storedVal =
                typeof existingRow?.value === 'string' && existingRow.value !== ''
                    ? existingRow.value
                    : patch.value === ''
                      ? ''
                      : encryptSecretValue('');
        }

        const merged: Record<string, any> = { key: patch.key, value: storedVal, secret, enabled };
        if (description) merged.description = description;

        if (existingIdx !== undefined) {
            list[existingIdx] = merged;
        } else {
            if (list.length >= MAX_ENV_VARIABLES) {
                throw new WorkspaceValidationError(`variables must have at most ${MAX_ENV_VARIABLES} entries`);
            }
            indexByKey.set(patch.key, list.length);
            list.push(merged);
        }
    }

    return list;
}

async function resolveRequestScriptChain(request: any, collection: any) {
    const chain: Array<{ scope: 'collection' | 'folder'; id: string; name: string; scripts: ApiScriptsPayload }> = [];
    if (hasAnyScripts(collection?.scripts)) {
        chain.push({
            scope: 'collection',
            id: collection.id,
            name: collection.name,
            scripts: collection.scripts,
        });
    }

    const folderChain: Array<{ id: string; name: string; scripts: ApiScriptsPayload }> = [];
    let currentFolderId: string | null = request?.folderId ?? null;
    const visited = new Set<string>();
    let depth = 0;

    while (currentFolderId && depth < 20 && !visited.has(currentFolderId)) {
        visited.add(currentFolderId);
        depth += 1;
        const folder = await prisma.apiFolder?.findFirst?.({
            where: { id: currentFolderId, collectionId: request.collectionId },
            select: { id: true, name: true, parentId: true, scripts: true },
        });
        if (!folder) break;
        if (hasAnyScripts(folder.scripts)) {
            folderChain.unshift({
                id: folder.id,
                name: folder.name,
                scripts: folder.scripts as ApiScriptsPayload,
            });
        }
        currentFolderId = folder.parentId ?? null;
    }

    for (const f of folderChain) {
        chain.push({ scope: 'folder', ...f });
    }
    return chain;
}

// ---------------------------------------------------------------------------
// Docs helpers
// ---------------------------------------------------------------------------

type DocNode = {
    id: string;
    title: string;
    parentId: string | null;
    order: number;
    version: number;
    myAccess: ApiAccessLevel | null;
    children: DocNode[];
};

function requiredTitle(value: unknown): string {
    if (typeof value !== 'string') throw new WorkspaceValidationError('title is required');
    const title = value.trim();
    if (title.length < 1 || title.length > 200) {
        throw new WorkspaceValidationError('title must be 1-200 characters');
    }
    return title;
}

function optionalOrder(value: unknown): number | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw new WorkspaceValidationError('order must be a non-negative integer');
    }
    return value;
}

async function loadDoc(docId: string) {
    const doc = await prisma.apiDoc.findFirst({ where: { id: docId } });
    if (!doc) throw new ApiAccessError(404, 'Doc not found');
    return doc;
}

async function nextDocOrder(projectId: string, parentId: string | null): Promise<number> {
    const last = await prisma.apiDoc.findFirst({
        where: { projectId, parentId },
        orderBy: { order: 'desc' },
        select: { order: true },
    });
    return (last?.order ?? 0) + 1;
}

async function assertDocParentSafe(parentId: string, docId: string | null, projectId: string): Promise<void> {
    let cursor: string | null = parentId;
    let depth = 0;
    const visited = new Set<string>();

    while (cursor && depth < MAX_DOC_CHAIN_DEPTH && !visited.has(cursor)) {
        if (docId && cursor === docId) throw new WorkspaceValidationError('parentId would create a cycle');
        visited.add(cursor);
        depth += 1;

        const parent: { id: string; parentId: string | null } | null = await prisma.apiDoc.findFirst({
            where: { id: cursor, projectId },
            select: { id: true, parentId: true },
        });
        if (!parent) throw new WorkspaceValidationError('Parent doc must belong to the same project');
        cursor = parent.parentId;
    }
    if (depth >= MAX_DOC_CHAIN_DEPTH) {
        throw new WorkspaceValidationError('Maximum doc nesting depth reached');
    }
}

function buildDocTree(
    rows: Array<{ id: string; title: string; parentId: string | null; order: number; version?: number }>,
    levels?: Map<string, ApiAccessLevel | null>,
): DocNode[] {
    const byParent = new Map<string | null, typeof rows>();
    for (const row of rows) {
        const key = row.parentId ?? null;
        const bucket = byParent.get(key) ?? [];
        bucket.push(row);
        byParent.set(key, bucket);
    }

    const visited = new Set<string>();
    const build = (parentId: string | null, depth: number): DocNode[] => {
        if (depth > MAX_DOC_TREE_DEPTH) return [];
        return (byParent.get(parentId) ?? [])
            .filter((row) => !visited.has(row.id))
            .map((row) => {
                visited.add(row.id);
                return {
                    id: row.id,
                    title: row.title,
                    parentId: row.parentId ?? null,
                    order: row.order,
                    version: row.version ?? 1,
                    myAccess: levels?.get(row.id) ?? null,
                    children: build(row.id, depth + 1),
                };
            });
    };

    return build(null, 0);
}

// ---------------------------------------------------------------------------
// Fast O(N) Tree Builder (NO N+1, NO full body/header/auth blobs!)
// ---------------------------------------------------------------------------

function highestLevel(levels: Array<ApiAccessLevel | null>): ApiAccessLevel {
    let best: ApiAccessLevel = 'view';
    for (const level of levels) {
        if (level && levelRank(level) > levelRank(best)) best = level;
    }
    return best;
}

export const listProjectCollections = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await assertProjectApiActor(actor, projectId);
        if (actor.kind !== 'staff') {
            const settings = await getApiWorkspaceSettings(projectId);
            if (!settings.clientApiEnabled) return res.json([]);
        }

        const collections = await prisma.apiCollection.findMany({
            where: { projectId },
            orderBy: { order: 'asc' },
            select: {
                id: true,
                name: true,
                description: true,
                documentation: true,
                collectionAuth: true,
                variables: true,
                scripts: true,
                order: true,
                version: true,
                createdAt: true,
                updatedAt: true,
            },
        });
        const collectionIds = collections.map((c) => c.id);

        const [folders, requests] = await Promise.all([
            collectionIds.length
                ? prisma.apiFolder.findMany({
                      where: { collectionId: { in: collectionIds } },
                      orderBy: { order: 'asc' },
                      select: {
                          id: true,
                          collectionId: true,
                          parentId: true,
                          name: true,
                          description: true,
                          documentation: true,
                          folderAuth: true,
                          scripts: true,
                          order: true,
                          version: true,
                          createdAt: true,
                          updatedAt: true,
                      },
                  })
                : [],
            collectionIds.length
                ? prisma.apiRequest.findMany({
                      where: { collectionId: { in: collectionIds } },
                      orderBy: { order: 'asc' },
                      select: {
                          id: true,
                          collectionId: true,
                          folderId: true,
                          name: true,
                          method: true,
                          url: true,
                          documentation: true,
                          scripts: true,
                          order: true,
                          version: true,
                          createdAt: true,
                          updatedAt: true,
                      },
                  })
                : [],
        ]);

        // <= 6 DB queries total regardless of 50 collections x 500 folders!
        const { collectionLevels, folderLevels } = await resolveProjectTreeAccess(actor, projectId, collections, folders);

        // Pre-index O(N) maps
        const foldersByKey = new Map<string, typeof folders>();
        for (const f of folders) {
            const k = `${f.collectionId}:${f.parentId ?? ''}`;
            const list = foldersByKey.get(k) ?? [];
            list.push(f);
            foldersByKey.set(k, list);
        }
        const requestsByKey = new Map<string, typeof requests>();
        for (const r of requests) {
            const k = `${r.collectionId}:${r.folderId ?? ''}`;
            const list = requestsByKey.get(k) ?? [];
            list.push(r);
            requestsByKey.set(k, list);
        }

        const buildFolderNodesFast = (
            collectionId: string,
            parentId: string | null,
            depth: number,
            visited: Set<string>,
        ): TreeNode[] => {
            if (depth > MAX_TREE_DEPTH) return [];
            const siblings = foldersByKey.get(`${collectionId}:${parentId ?? ''}`) ?? [];
            const nodes: TreeNode[] = [];
            for (const folder of siblings) {
                if (visited.has(folder.id)) continue;
                visited.add(folder.id);
                const folderLevel = folderLevels.get(folder.id) ?? null;
                const children = buildFolderNodesFast(collectionId, folder.id, depth + 1, visited);
                const folderReqs = requestsByKey.get(`${collectionId}:${folder.id}`) ?? [];
                const requestNodes: RequestNode[] = folderLevel
                    ? folderReqs.map((r) => ({
                          id: r.id,
                          name: r.name,
                          method: r.method,
                          url: r.url ?? '',
                          order: r.order ?? 0,
                          version: r.version ?? 1,
                          hasDocumentation: Boolean(r.documentation && r.documentation.trim().length > 0),
                          ...(hasAnyScripts(r.scripts) ? { hasScripts: true } : {}),
                          myAccess: folderLevel,
                          createdAt: toIsoDateString(r.createdAt),
                          updatedAt: toIsoDateString(r.updatedAt),
                      }))
                    : [];

                if (folderLevel === null && children.length === 0 && requestNodes.length === 0) continue;

                nodes.push({
                    id: folder.id,
                    name: folder.name,
                    description: folder.description ?? null,
                    order: folder.order ?? 0,
                    version: folder.version ?? 1,
                    hasDocumentation: Boolean(folder.documentation && folder.documentation.trim().length > 0),
                    ...(hasAnyScripts(folder.scripts) ? { hasScripts: true } : {}),
                    hasAuth: Boolean(folder.folderAuth && (folder.folderAuth as any)?.type !== 'none'),
                    myAccess:
                        folderLevel ??
                        highestLevel([
                            ...children.map((c) => c.myAccess),
                            ...requestNodes.map((n) => n.myAccess),
                        ]),
                    isContainer: folderLevel === null,
                    createdAt: toIsoDateString(folder.createdAt),
                    updatedAt: toIsoDateString(folder.updatedAt),
                    folders: children,
                    requests: requestNodes,
                });
            }
            return nodes;
        };

        const tree: TreeNode[] = [];
        for (const col of collections) {
            const colLevel = collectionLevels.get(col.id) ?? null;
            const visited = new Set<string>();
            const folderNodes = buildFolderNodesFast(col.id, null, 0, visited);
            const rootReqs = requestsByKey.get(`${col.id}:`) ?? [];
            const requestNodes: RequestNode[] = colLevel
                ? rootReqs.map((r) => ({
                      id: r.id,
                      name: r.name,
                      method: r.method,
                      url: r.url ?? '',
                      order: r.order ?? 0,
                      version: r.version ?? 1,
                      hasDocumentation: Boolean(r.documentation && r.documentation.trim().length > 0),
                      ...(hasAnyScripts(r.scripts) ? { hasScripts: true } : {}),
                      myAccess: colLevel,
                      createdAt: toIsoDateString(r.createdAt),
                      updatedAt: toIsoDateString(r.updatedAt),
                  }))
                : [];

            if (colLevel === null && folderNodes.length === 0 && requestNodes.length === 0) continue;

            tree.push({
                id: col.id,
                name: col.name,
                description: col.description ?? null,
                order: col.order ?? 0,
                version: col.version ?? 1,
                hasDocumentation: Boolean(col.documentation && col.documentation.trim().length > 0),
                ...(hasAnyScripts(col.scripts) ? { hasScripts: true } : {}),
                hasAuth: Boolean(col.collectionAuth && (col.collectionAuth as any)?.type !== 'none'),
                variableCount: Array.isArray(col.variables) ? col.variables.length : 0,
                myAccess:
                    colLevel ??
                    highestLevel([
                        ...folderNodes.map((f) => f.myAccess),
                        ...requestNodes.map((n) => n.myAccess),
                    ]),
                isContainer: colLevel === null,
                createdAt: toIsoDateString(col.createdAt),
                updatedAt: toIsoDateString(col.updatedAt),
                folders: folderNodes,
                requests: requestNodes,
            });
        }

        res.json(tree);
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Collection CRUD + Detail + Duplicate
// ---------------------------------------------------------------------------

export const getCollectionDetail = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        const collection = await requireCollectionLevel(actor, collectionId, 'view', getParamProjectId(req));
        res.json(shapeCollectionForResponse(collection));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const createProjectCollection = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        const project = await assertProjectApiActor(actor, projectId);
        const caps = await resolveWorkspaceCapabilities(actor, projectId);

        if (!caps.isFullAdmin && !caps.canCreateCollections && !caps.canManageCollections) {
            throw new ApiAccessError(
                403,
                'You do not have permission to create collections in this project. Ask a project manager to enable "Create Collections" in API Access Settings.',
            );
        }

        const name = requiredName(req.body?.name);
        const description = optionalString(req.body?.description, 'description');
        const documentation = optionalString(req.body?.documentation, 'documentation', MAX_DOC_CONTENT);
        const collectionAuthRaw = optionalJson(req.body?.collectionAuth, 'collectionAuth', 'object');
        const variablesRaw = req.body?.variables === undefined ? undefined : validateEnvVariables(req.body.variables);
        const scriptsRaw = optionalScripts(req.body?.scripts);
        const order = await nextCollectionOrder(projectId);

        const collection = await prisma.$transaction(async (tx) => {
            const created = await tx.apiCollection.create({
                data: {
                    projectId,
                    name,
                    description: description ?? null,
                    documentation: documentation ?? null,
                    collectionAuth: collectionAuthRaw ? encryptAuthSecrets(collectionAuthRaw) : undefined,
                    variables: variablesRaw ? (toStoredEnvVariables(variablesRaw, []) as any) : undefined,
                    ...(scriptsRaw ? { scripts: scriptsRaw as any } : {}),
                    order,
                    createdById: actorSubjectId(actor),
                },
            });
            // If a non-admin member created it via pre-creation grant, grant them `manage` on their new collection!
            if (!caps.isFullAdmin && !caps.canManageCollections) {
                if (actor.kind === 'staff') {
                    await tx.apiCollectionAccess.create({
                        data: {
                            collectionId: created.id,
                            userId: actor.userId,
                            level: 'manage',
                            grantedById: actor.userId,
                            grantedByType: 'staff',
                        },
                    });
                } else if (actor.kind === 'client_member') {
                    await tx.apiCollectionAccess.create({
                        data: {
                            collectionId: created.id,
                            clientTeamMemberId: actor.memberId,
                            level: 'manage',
                            grantedById: actor.memberId,
                            grantedByType: 'client_member',
                        },
                    });
                }
            }
            return created;
        });

        emitWorkspaceChange(projectId, project.companyId, 'collection', 'created', collection.id);
        res.status(201).json(shapeCollectionForResponse(collection));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const updateCollection = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        const collection = await requireCollectionLevel(actor, collectionId, 'manage', getParamProjectId(req));
        assertVersionMatch(collection.version, optionalExpectedVersion(req.body), 'collection');

        const data: Record<string, any> = { version: { increment: 1 } };
        if (req.body?.name !== undefined) data.name = requiredName(req.body.name);
        if (req.body?.description !== undefined) {
            data.description = optionalString(req.body.description, 'description');
        }
        if (req.body?.documentation !== undefined) {
            data.documentation = optionalString(req.body.documentation, 'documentation', MAX_DOC_CONTENT);
        }
        if (req.body?.collectionAuth !== undefined) {
            const incomingAuth = optionalJson(req.body.collectionAuth, 'collectionAuth', 'object');
            data.collectionAuth = mergeAuthSecrets(collection.collectionAuth, incomingAuth);
        }
        if (req.body?.variables !== undefined) {
            const incomingVars = validateEnvVariables(req.body.variables);
            data.variables = toStoredEnvVariables(incomingVars, collection.variables);
        }
        if (req.body?.scripts !== undefined) {
            data.scripts = optionalScripts(req.body.scripts) ?? null;
        }

        const updated = await prisma.apiCollection.update({ where: { id: collectionId }, data });
        emitWorkspaceChange(collection.projectId, actor.companyId, 'collection', 'updated', collectionId);
        res.json(shapeCollectionForResponse(updated));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const patchCollectionVariables = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        const collection = await requireCollectionLevel(actor, collectionId, 'edit', getParamProjectId(req));
        assertVersionMatch(collection.version, optionalExpectedVersion(req.body), 'collection');

        const { set, unset } = validateVariablePatchBody(req.body ?? {});
        const mergedVars = mergePatchedStoredVariables(collection.variables, set, unset);

        const updated = await prisma.apiCollection.update({
            where: { id: collectionId },
            data: { variables: mergedVars as any, version: { increment: 1 } },
        });
        emitWorkspaceChange(collection.projectId, actor.companyId, 'collection', 'updated', collectionId);
        res.json(shapeCollectionForResponse(updated));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const deleteCollection = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        const collection = await requireCollectionLevel(actor, collectionId, 'manage', getParamProjectId(req));

        const [folders, requests] = await Promise.all([
            prisma.apiFolder.count({ where: { collectionId } }),
            prisma.apiRequest.count({ where: { collectionId } }),
        ]);
        const force = String(req.query?.force ?? '') === 'true';
        if (!force && (folders > 0 || requests > 0)) {
            throw new ApiAccessError(
                409,
                `Collection is not empty (${folders} folder(s), ${requests} request(s)). Delete its contents first, or retry with force=true.`,
            );
        }

        await prisma.apiCollection.delete({ where: { id: collectionId } });
        emitWorkspaceChange(collection.projectId, actor.companyId, 'collection', 'deleted', collectionId);
        res.json({ message: 'Collection deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

export const duplicateCollection = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        const source = await requireCollectionLevel(actor, collectionId, 'view', getParamProjectId(req));
        const caps = await resolveWorkspaceCapabilities(actor, source.projectId);
        if (!caps.isFullAdmin && !caps.canCreateCollections && !caps.canManageCollections) {
            throw new ApiAccessError(403, 'You do not have permission to duplicate collections in this project');
        }

        const [folders, requests] = await Promise.all([
            prisma.apiFolder.findMany({ where: { collectionId }, orderBy: { order: 'asc' } }),
            prisma.apiRequest.findMany({ where: { collectionId }, orderBy: { order: 'asc' } }),
        ]);
        const order = await nextCollectionOrder(source.projectId);
        const suffix = ' copy';
        const copyName =
            source.name.length + suffix.length <= 200
                ? `${source.name}${suffix}`
                : `${source.name.slice(0, 200 - suffix.length)}${suffix}`;

        const copy = await prisma.$transaction(async (tx) => {
            const newCol = await tx.apiCollection.create({
                data: {
                    projectId: source.projectId,
                    name: copyName,
                    description: source.description,
                    documentation: source.documentation,
                    collectionAuth: source.collectionAuth ?? undefined,
                    variables: source.variables ?? undefined,
                    scripts: source.scripts ?? undefined,
                    order,
                    createdById: actorSubjectId(actor),
                },
            });
            const folderIdMap = new Map<string, string>();
            const pending = [...folders];
            let guard = 0;
            while (pending.length > 0 && guard < folders.length + 5) {
                guard += 1;
                const nextPass: typeof folders = [];
                for (const f of pending) {
                    if (f.parentId && !folderIdMap.has(f.parentId)) {
                        nextPass.push(f);
                        continue;
                    }
                    const createdFolder = await tx.apiFolder.create({
                        data: {
                            collectionId: newCol.id,
                            parentId: f.parentId ? folderIdMap.get(f.parentId) ?? null : null,
                            name: f.name,
                            description: f.description,
                            documentation: f.documentation,
                            folderAuth: f.folderAuth ?? undefined,
                            scripts: f.scripts ?? undefined,
                            order: f.order,
                        },
                    });
                    folderIdMap.set(f.id, createdFolder.id);
                }
                if (nextPass.length === pending.length) break;
                pending.length = 0;
                pending.push(...nextPass);
            }
            if (requests.length > 0) {
                await tx.apiRequest.createMany({
                    data: requests.map((r) => ({
                        collectionId: newCol.id,
                        folderId: r.folderId ? folderIdMap.get(r.folderId) ?? null : null,
                        name: r.name,
                        method: r.method,
                        url: r.url,
                        headers: r.headers ?? undefined,
                        queryParams: r.queryParams ?? undefined,
                        pathParams: r.pathParams ?? undefined,
                        body: r.body ?? undefined,
                        auth: r.auth ?? undefined,
                        documentation: r.documentation ?? undefined,
                        examples: r.examples ?? undefined,
                        scripts: r.scripts ?? undefined,
                        order: r.order,
                    })) as any,
                });
            }
            return newCol;
        }, { timeout: 30_000 });

        emitWorkspaceChange(source.projectId, actor.companyId, 'collection', 'created', copy.id);
        res.status(201).json(shapeCollectionForResponse(copy));
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Folders CRUD + Detail + Duplicate
// ---------------------------------------------------------------------------

export const getFolderDetail = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const folderId = String(req.params.folderId || '');
        const { folder } = await requireFolderLevel(actor, folderId, 'view', getParamProjectId(req));
        res.json(shapeFolderForResponse(folder));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const createFolder = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        const collection = await loadCollection(collectionId);
        assertProjectMatch(getParamProjectId(req), collection.projectId, 'Collection');
        await assertProjectApiActor(actor, collection.projectId);

        const parentId = optionalId(req.body?.parentId, 'parentId');
        if (parentId) await assertFolderInCollection(parentId, collectionId);

        await requireApiAccess(actor, collectionId, 'edit', parentId ?? undefined);

        const name = requiredName(req.body?.name);
        const description = optionalString(req.body?.description, 'description');
        const documentation = optionalString(req.body?.documentation, 'documentation', MAX_DOC_CONTENT);
        const folderAuthRaw = optionalJson(req.body?.folderAuth, 'folderAuth', 'object');
        const scriptsRaw = optionalScripts(req.body?.scripts);
        const order = await nextFolderOrder(collectionId, parentId ?? null);

        const folder = await prisma.apiFolder.create({
            data: {
                collectionId,
                parentId: parentId ?? null,
                name,
                description: description ?? null,
                documentation: documentation ?? null,
                folderAuth: folderAuthRaw ? encryptAuthSecrets(folderAuthRaw) : undefined,
                ...(scriptsRaw ? { scripts: scriptsRaw as any } : {}),
                order,
            },
        });

        emitWorkspaceChange(collection.projectId, actor.companyId, 'folder', 'created', folder.id);
        res.status(201).json(shapeFolderForResponse(folder));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const updateFolder = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const folderId = String(req.params.folderId || '');
        const { folder, collection } = await requireFolderLevel(actor, folderId, 'edit', getParamProjectId(req));
        assertVersionMatch(folder.version, optionalExpectedVersion(req.body), 'folder');

        const data: Record<string, any> = { version: { increment: 1 } };
        if (req.body?.name !== undefined) data.name = requiredName(req.body.name);
        if (req.body?.description !== undefined) {
            data.description = optionalString(req.body.description, 'description');
        }
        if (req.body?.documentation !== undefined) {
            data.documentation = optionalString(req.body.documentation, 'documentation', MAX_DOC_CONTENT);
        }
        if (req.body?.folderAuth !== undefined) {
            const incomingAuth = optionalJson(req.body.folderAuth, 'folderAuth', 'object');
            data.folderAuth = mergeAuthSecrets(folder.folderAuth, incomingAuth);
        }
        if (req.body?.scripts !== undefined) {
            data.scripts = optionalScripts(req.body.scripts) ?? null;
        }
        if (req.body?.parentId !== undefined) {
            const newParentId = optionalId(req.body.parentId, 'parentId') ?? null;
            if (newParentId) {
                await assertFolderMoveNoCycle(folderId, newParentId, folder.collectionId);
                await requireApiAccess(actor, folder.collectionId, 'edit', newParentId);
            } else {
                // Moving to collection root requires edit at collection root!
                await requireApiAccess(actor, folder.collectionId, 'edit');
            }
            data.parentId = newParentId;
        }
        if (req.body?.order !== undefined) data.order = optionalOrder(req.body.order);

        const updated = await prisma.apiFolder.update({ where: { id: folderId }, data });
        emitWorkspaceChange(collection.projectId, actor.companyId, 'folder', 'updated', folderId);
        res.json(shapeFolderForResponse(updated));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const deleteFolder = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const folderId = String(req.params.folderId || '');
        const { folder, collection } = await requireFolderLevel(actor, folderId, 'manage', getParamProjectId(req));

        const [subfolders, requests] = await Promise.all([
            prisma.apiFolder.count({ where: { parentId: folderId } }),
            prisma.apiRequest.count({ where: { folderId } }),
        ]);
        const force = String(req.query?.force ?? '') === 'true';
        const orphanMode = String(req.query?.orphanMode ?? 'delete');

        if (!force && (subfolders > 0 || requests > 0)) {
            throw new ApiAccessError(
                409,
                `Folder is not empty (${subfolders} subfolder(s), ${requests} request(s)). Delete its contents first, or retry with force=true.`,
            );
        }

        if (orphanMode === 'root') {
            await requireApiAccess(actor, collection.id, 'manage');
            await prisma.apiFolder.delete({ where: { id: folderId } });
        } else {
            // Fix ACL leak: collect all descendant folders + explicitly delete their requests
            // instead of letting `onDelete: SetNull` silently expose restricted requests at root!
            const allFolders = await prisma.apiFolder.findMany({
                where: { collectionId: folder.collectionId },
                select: { id: true, parentId: true },
            });
            const toDelete = new Set<string>([folderId]);
            const queue = [folderId];
            while (queue.length > 0) {
                const current = queue.shift()!;
                for (const candidate of allFolders) {
                    if (candidate.parentId === current && !toDelete.has(candidate.id)) {
                        toDelete.add(candidate.id);
                        queue.push(candidate.id);
                    }
                }
            }
            const folderIdList = Array.from(toDelete);
            await prisma.$transaction(async (tx) => {
                await tx.apiRequest.deleteMany({
                    where: { collectionId: folder.collectionId, folderId: { in: folderIdList } },
                });
                await tx.apiFolder.delete({ where: { id: folderId } });
            });
        }

        emitWorkspaceChange(collection.projectId, actor.companyId, 'folder', 'deleted', folderId);
        res.json({ message: 'Folder deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

export const duplicateFolder = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const folderId = String(req.params.folderId || '');
        const { folder, collection } = await requireFolderLevel(actor, folderId, 'edit', getParamProjectId(req));

        const allFolders = await prisma.apiFolder.findMany({
            where: { collectionId: folder.collectionId },
            orderBy: { order: 'asc' },
        });
        const descendantIds = new Set<string>([folder.id]);
        const queue = [folder.id];
        while (queue.length > 0) {
            const cur = queue.shift()!;
            for (const cand of allFolders) {
                if (cand.parentId === cur && !descendantIds.has(cand.id)) {
                    descendantIds.add(cand.id);
                    queue.push(cand.id);
                }
            }
        }
        const subFolders = allFolders.filter((f) => descendantIds.has(f.id));
        const requests = await prisma.apiRequest.findMany({
            where: { collectionId: folder.collectionId, folderId: { in: Array.from(descendantIds) } },
            orderBy: { order: 'asc' },
        });
        const order = await nextFolderOrder(folder.collectionId, folder.parentId ?? null);
        const suffix = ' copy';
        const copyName =
            folder.name.length + suffix.length <= 200
                ? `${folder.name}${suffix}`
                : `${folder.name.slice(0, 200 - suffix.length)}${suffix}`;

        const rootCopy = await prisma.$transaction(async (tx) => {
            const idMap = new Map<string, string>();
            const createdRoot = await tx.apiFolder.create({
                data: {
                    collectionId: folder.collectionId,
                    parentId: folder.parentId ?? null,
                    name: copyName,
                    description: folder.description,
                    documentation: folder.documentation,
                    folderAuth: folder.folderAuth ?? undefined,
                    scripts: folder.scripts ?? undefined,
                    order,
                },
            });
            idMap.set(folder.id, createdRoot.id);
            const rest = subFolders.filter((f) => f.id !== folder.id);
            let guard = 0;
            while (rest.length > 0 && guard < subFolders.length + 5) {
                guard += 1;
                const next: typeof rest = [];
                for (const f of rest) {
                    if (!f.parentId || !idMap.has(f.parentId)) {
                        next.push(f);
                        continue;
                    }
                    const created = await tx.apiFolder.create({
                        data: {
                            collectionId: folder.collectionId,
                            parentId: idMap.get(f.parentId)!,
                            name: f.name,
                            description: f.description,
                            documentation: f.documentation,
                            folderAuth: f.folderAuth ?? undefined,
                            scripts: f.scripts ?? undefined,
                            order: f.order,
                        },
                    });
                    idMap.set(f.id, created.id);
                }
                if (next.length === rest.length) break;
                rest.length = 0;
                rest.push(...next);
            }
            if (requests.length > 0) {
                await tx.apiRequest.createMany({
                    data: requests.map((r) => ({
                        collectionId: folder.collectionId,
                        folderId: r.folderId ? idMap.get(r.folderId) ?? createdRoot.id : createdRoot.id,
                        name: r.name,
                        method: r.method,
                        url: r.url,
                        headers: r.headers ?? undefined,
                        queryParams: r.queryParams ?? undefined,
                        pathParams: r.pathParams ?? undefined,
                        body: r.body ?? undefined,
                        auth: r.auth ?? undefined,
                        documentation: r.documentation ?? undefined,
                        examples: r.examples ?? undefined,
                        scripts: r.scripts ?? undefined,
                        order: r.order,
                    })) as any,
                });
            }
            return createdRoot;
        }, { timeout: 30_000 });

        emitWorkspaceChange(collection.projectId, actor.companyId, 'folder', 'created', rootCopy.id);
        res.status(201).json(shapeFolderForResponse(rootCopy));
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Requests CRUD (fixes masked secret overwrite, JSON arrays, root move check)
// ---------------------------------------------------------------------------

function buildRequestData(body: any, partial: boolean, existing?: any): Record<string, any> {
    const data: Record<string, any> = {};

    if (!partial || body?.name !== undefined) data.name = requiredName(body?.name);

    const method = validateMethod(body?.method);
    if (method !== undefined) data.method = method;
    else if (!partial) data.method = 'GET';

    const url = validateUrl(body?.url);
    if (url !== undefined) data.url = url;
    else if (!partial) data.url = '';

    const headers = optionalJson(body?.headers, 'headers', 'array');
    if (headers !== undefined) {
        data.headers = partial && existing ? mergeRequestHeaders(existing.headers, headers) : encryptRequestHeaders(headers);
    }

    const queryParams = optionalJson(body?.queryParams, 'queryParams', 'array');
    if (queryParams !== undefined) data.queryParams = queryParams;

    const pathParams = optionalJson(body?.pathParams, 'pathParams', 'array');
    if (pathParams !== undefined) data.pathParams = pathParams;

    // Allow JSON objects, arrays, and primitives inside body (bulk POST/PUT payloads!)
    const requestBody = optionalJson(body?.body, 'body', 'any');
    if (requestBody !== undefined) data.body = requestBody;

    const auth = optionalJson(body?.auth, 'auth', 'object');
    if (auth !== undefined) {
        data.auth = partial && existing ? mergeAuthSecrets(existing.auth, auth) : encryptAuthSecrets(auth);
    }

    const examples = optionalJson(body?.examples, 'examples', 'array');
    if (examples !== undefined) {
        if (Array.isArray(examples) && examples.length > 25) {
            throw new WorkspaceValidationError('A request can have at most 25 saved examples');
        }
        data.examples = examples;
    }

    const documentation = optionalString(body?.documentation, 'documentation', MAX_DOC_CONTENT);
    if (documentation !== undefined) data.documentation = documentation;

    if (body?.scripts !== undefined) {
        data.scripts = optionalScripts(body.scripts) ?? null;
    }

    return data;
}

export const createRequest = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        const collection = await loadCollection(collectionId);
        assertProjectMatch(getParamProjectId(req), collection.projectId, 'Collection');
        await assertProjectApiActor(actor, collection.projectId);

        const folderId = optionalId(req.body?.folderId, 'folderId');
        if (folderId) await assertFolderInCollection(folderId, collectionId);

        await requireApiAccess(actor, collectionId, 'edit', folderId ?? undefined);

        const data = buildRequestData(req.body ?? {}, false);
        const order = await nextRequestOrder(collectionId, folderId ?? null);

        const request = await prisma.apiRequest.create({
            data: { ...data, collectionId, folderId: folderId ?? null, order } as any,
        });

        emitWorkspaceChange(collection.projectId, actor.companyId, 'request', 'created', request.id);
        res.status(201).json(shapeRequestForResponse(request));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const updateRequest = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const requestId = String(req.params.requestId || '');
        const { request, collection } = await requireRequestLevel(actor, requestId, 'edit', getParamProjectId(req));
        assertVersionMatch(request.version, optionalExpectedVersion(req.body), 'request');

        const data = buildRequestData(req.body ?? {}, true, request);
        data.version = { increment: 1 };

        // Optional cross-collection move within same project
        let targetCollectionId = request.collectionId;
        if (req.body?.collectionId !== undefined) {
            const requestedColId = optionalId(req.body.collectionId, 'collectionId');
            if (requestedColId && requestedColId !== request.collectionId) {
                const targetCol = await loadCollection(requestedColId);
                if (targetCol.projectId !== collection.projectId) {
                    throw new WorkspaceValidationError('Target collection must belong to the same project');
                }
                targetCollectionId = requestedColId;
                data.collectionId = requestedColId;
            }
        }

        const folderId = optionalId(req.body?.folderId, 'folderId');
        if (folderId !== undefined) {
            if (folderId) {
                await assertFolderInCollection(folderId, targetCollectionId);
                await requireApiAccess(actor, targetCollectionId, 'edit', folderId);
            } else {
                // Moving request to collection root requires edit access at collection root!
                await requireApiAccess(actor, targetCollectionId, 'edit');
            }
            data.folderId = folderId ?? null;
        } else if (targetCollectionId !== request.collectionId) {
            await requireApiAccess(actor, targetCollectionId, 'edit');
            data.folderId = null;
        }

        if (req.body?.order !== undefined) data.order = optionalOrder(req.body.order);

        const updated = await prisma.apiRequest.update({ where: { id: requestId }, data });
        emitWorkspaceChange(collection.projectId, actor.companyId, 'request', 'updated', requestId);
        res.json(shapeRequestForResponse(updated));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const deleteRequest = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const requestId = String(req.params.requestId || '');
        const { collection } = await requireRequestLevel(actor, requestId, 'manage', getParamProjectId(req));

        await prisma.apiRequest.delete({ where: { id: requestId } });
        emitWorkspaceChange(collection.projectId, actor.companyId, 'request', 'deleted', requestId);
        res.json({ message: 'Request deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

export const duplicateRequest = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const requestId = String(req.params.requestId || '');
        const { request, collection } = await requireRequestLevel(actor, requestId, 'edit', getParamProjectId(req));

        const suffix = ' copy';
        const name =
            request.name.length + suffix.length <= 200
                ? `${request.name}${suffix}`
                : `${request.name.slice(0, 200 - suffix.length)}${suffix}`;
        const order = await nextRequestOrder(request.collectionId, request.folderId ?? null);

        const copy = await prisma.apiRequest.create({
            data: {
                collectionId: request.collectionId,
                folderId: request.folderId ?? null,
                name,
                method: request.method,
                url: request.url,
                headers: request.headers ?? undefined,
                queryParams: request.queryParams ?? undefined,
                pathParams: request.pathParams ?? undefined,
                body: request.body ?? undefined,
                auth: request.auth ?? undefined,
                documentation: request.documentation ?? undefined,
                examples: request.examples ?? undefined,
                scripts: request.scripts ?? undefined,
                order,
            },
        });

        emitWorkspaceChange(collection.projectId, actor.companyId, 'request', 'created', copy.id);
        res.status(201).json(shapeRequestForResponse(copy));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const getRequestDetail = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const requestId = String(req.params.requestId || '');
        const { request, collection } = await requireRequestLevel(actor, requestId, 'view', getParamProjectId(req));

        const [inheritedScripts] = await Promise.all([resolveRequestScriptChain(request, collection)]);
        const shaped = shapeRequestForResponse(request);
        if (inheritedScripts.length > 0) shaped.inheritedScripts = inheritedScripts;
        if (Array.isArray(collection?.variables) && collection.variables.length > 0) {
            shaped.collectionVariables = maskEnvVariables(collection.variables);
        }

        res.json(shaped);
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Reorder & Workspace Search
// ---------------------------------------------------------------------------

export const reorderWorkspaceItems = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await assertProjectApiActor(actor, projectId);
        const entity = String(req.body?.entity || '');
        const items = req.body?.items;

        if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
            throw new WorkspaceValidationError('items must be a non-empty array of { id, order } (max 500)');
        }
        const parsed = items.map((it: any) => {
            if (!it?.id || typeof it.id !== 'string' || typeof it.order !== 'number' || !Number.isInteger(it.order) || it.order < 0) {
                throw new WorkspaceValidationError('Each item must have string id and non-negative integer order');
            }
            return { id: it.id, order: it.order };
        });

        if (entity === 'collections') {
            const caps = await resolveWorkspaceCapabilities(actor, projectId);
            if (!caps.isFullAdmin && !caps.canManageCollections) {
                throw new ApiAccessError(403, 'Reordering collections requires manage permission');
            }
            await prisma.$transaction(
                parsed.map((it) =>
                    prisma.apiCollection.updateMany({ where: { id: it.id, projectId }, data: { order: it.order } }),
                ),
            );
        } else if (entity === 'folders') {
            const collectionId = optionalId(req.body?.collectionId, 'collectionId');
            if (!collectionId) throw new WorkspaceValidationError('collectionId is required for reordering folders');
            await requireCollectionLevel(actor, collectionId, 'edit', projectId);
            await prisma.$transaction(
                parsed.map((it) =>
                    prisma.apiFolder.updateMany({ where: { id: it.id, collectionId }, data: { order: it.order } }),
                ),
            );
        } else if (entity === 'requests') {
            const collectionId = optionalId(req.body?.collectionId, 'collectionId');
            if (!collectionId) throw new WorkspaceValidationError('collectionId is required for reordering requests');
            await requireCollectionLevel(actor, collectionId, 'edit', projectId);
            await prisma.$transaction(
                parsed.map((it) =>
                    prisma.apiRequest.updateMany({ where: { id: it.id, collectionId }, data: { order: it.order } }),
                ),
            );
        } else if (entity === 'docs') {
            const caps = await resolveWorkspaceCapabilities(actor, projectId);
            if (!caps.isFullAdmin && !caps.canManageDocs) {
                throw new ApiAccessError(403, 'Reordering docs requires manage permission');
            }
            await prisma.$transaction(
                parsed.map((it) =>
                    prisma.apiDoc.updateMany({ where: { id: it.id, projectId }, data: { order: it.order } }),
                ),
            );
        } else {
            throw new WorkspaceValidationError('entity must be collections, folders, requests, or docs');
        }

        emitWorkspaceChange(projectId, actor.companyId, entity, 'reordered');
        res.json({ updated: parsed.length });
    } catch (error) {
        errorResponse(res, error);
    }
};

export const searchWorkspace = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await assertProjectApiActor(actor, projectId);
        if (actor.kind !== 'staff') {
            const settings = await getApiWorkspaceSettings(projectId);
            if (!settings.clientApiEnabled) {
                return res.json({ collections: [], folders: [], requests: [], docs: [] });
            }
        }

        const q = String(req.query?.q ?? '').trim();
        const methodFilter = String(req.query?.method ?? '').trim().toUpperCase();
        if (!q && !methodFilter) {
            return res.json({ collections: [], folders: [], requests: [], docs: [] });
        }

        const collections = await prisma.apiCollection.findMany({
            where: { projectId },
            select: { id: true, name: true, description: true },
        });
        const colIds = collections.map((c) => c.id);
        const folders = colIds.length
            ? await prisma.apiFolder.findMany({
                  where: { collectionId: { in: colIds } },
                  select: { id: true, collectionId: true, parentId: true, name: true, description: true },
              })
            : [];
        const { collectionLevels, folderLevels } = await resolveProjectTreeAccess(actor, projectId, collections, folders);

        const reqWhere: any = { collectionId: { in: colIds } };
        if (q) {
            reqWhere.OR = [
                { name: { contains: q, mode: 'insensitive' } },
                { url: { contains: q, mode: 'insensitive' } },
            ];
        }
        if (methodFilter && (HTTP_METHODS as readonly string[]).includes(methodFilter)) {
            reqWhere.method = methodFilter;
        }

        const [matchedRequests, matchedDocs] = await Promise.all([
            colIds.length
                ? prisma.apiRequest.findMany({
                      where: reqWhere,
                      take: 100,
                      select: { id: true, collectionId: true, folderId: true, name: true, method: true, url: true },
                  })
                : [],
            q
                ? prisma.apiDoc.findMany({
                      where: {
                          projectId,
                          OR: [
                              { title: { contains: q, mode: 'insensitive' } },
                              { content: { contains: q, mode: 'insensitive' } },
                          ],
                      },
                      take: 50,
                      select: { id: true, title: true, parentId: true },
                  })
                : [],
        ]);

        const docLevels = await getDocAccessLevels(
            actor,
            projectId,
            matchedDocs.map((d) => d.id),
        );
        const qLower = q.toLowerCase();

        res.json({
            collections: q
                ? collections
                      .filter((c) => collectionLevels.get(c.id) && (c.name.toLowerCase().includes(qLower) || (c.description ?? '').toLowerCase().includes(qLower)))
                      .map((c) => ({ ...c, myAccess: collectionLevels.get(c.id) }))
                : [],
            folders: q
                ? folders
                      .filter((f) => folderLevels.get(f.id) && f.name.toLowerCase().includes(qLower))
                      .map((f) => ({ id: f.id, collectionId: f.collectionId, name: f.name, myAccess: folderLevels.get(f.id) }))
                : [],
            requests: matchedRequests
                .filter((r) => {
                    const lvl = r.folderId ? folderLevels.get(r.folderId) : collectionLevels.get(r.collectionId);
                    return Boolean(lvl);
                })
                .map((r) => ({
                    ...r,
                    myAccess: r.folderId ? folderLevels.get(r.folderId) : collectionLevels.get(r.collectionId),
                })),
            docs: matchedDocs
                .filter((d) => Boolean(docLevels.get(d.id)))
                .map((d) => ({ ...d, myAccess: docLevels.get(d.id) })),
        });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Environments (Project + Personal scopes + granular capability checks!)
// ---------------------------------------------------------------------------

export const listProjectEnvironments = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await assertProjectApiActor(actor, projectId);
        const caps = await resolveWorkspaceCapabilities(actor, projectId);
        if (actor.kind !== 'staff' && !caps.settings.clientApiEnabled) {
            return res.json([]);
        }

        const orConditions: any[] = [];
        if (caps.canViewEnvironments || caps.isFullAdmin || caps.canCreateEnvironments || caps.canManageEnvironments || caps.canManageVariables) {
            orConditions.push({ scope: 'project' });
        }
        if (hasPersonalEnvAccess(caps)) {
            if (actor.kind === 'staff') {
                orConditions.push({ scope: 'personal', ownerUserId: actor.userId });
            } else if (actor.kind === 'client_member') {
                orConditions.push({ scope: 'personal', ownerClientMemberId: actor.memberId });
            }
        }

        if (orConditions.length === 0) {
            return res.json([]);
        }

        const environments = await prisma.apiEnvironment.findMany({
            where: { projectId, OR: orConditions },
            orderBy: [{ scope: 'asc' }, { createdAt: 'asc' }],
        });

        res.json(environments.map(maskEnvironment));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const createEnvironment = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const paramProjectId = getParamProjectId(req);
        const projectId = paramProjectId ?? optionalId(req.body?.projectId, 'projectId');
        if (!projectId) throw new WorkspaceValidationError('projectId is required');
        await assertProjectApiActor(actor, projectId);

        const scope = req.body?.scope === 'personal' ? 'personal' : 'project';
        const caps = await resolveWorkspaceCapabilities(actor, projectId);
        if (scope === 'project') {
            if (!caps.isFullAdmin && !caps.canCreateEnvironments && !caps.canManageEnvironments) {
                throw new ApiAccessError(
                    403,
                    'You do not have permission to create project environments. Ask a project manager to enable "Create Environments" in API Access Settings (or create a Personal environment).',
                );
            }
        } else {
            if (!hasPersonalEnvAccess(caps)) {
                throw new ApiAccessError(
                    403,
                    'API access denied: API workspace access is required to create personal environments',
                );
            }
        }

        const name = requiredName(req.body?.name);
        const description = optionalString(req.body?.description, 'description', 1000);
        const variables = req.body?.variables === undefined ? [] : validateEnvVariables(req.body.variables);
        await assertEnvironmentNameFree(projectId, name, scope, actor);

        const environment = await prisma.apiEnvironment.create({
            data: {
                projectId,
                name,
                description: description ?? null,
                scope,
                ownerUserId: scope === 'personal' && actor.kind === 'staff' ? actor.userId : null,
                ownerClientMemberId: scope === 'personal' && actor.kind === 'client_member' ? actor.memberId : null,
                variables: toStoredEnvVariables(variables, []) as any,
                isActive: false,
            },
        });

        emitWorkspaceChange(projectId, actor.companyId, 'environment', 'created', environment.id);
        res.status(201).json(maskEnvironment(environment));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const updateEnvironment = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const envId = String(req.params.envId || '');
        const environment = await loadEnvironment(envId);
        assertProjectMatch(getParamProjectId(req), environment.projectId, 'Environment');
        await assertProjectApiActor(actor, environment.projectId);
        assertVersionMatch(environment.version, optionalExpectedVersion(req.body), 'environment');

        if (environment.scope === 'personal') {
            if (!isPersonalEnvOwner(actor, environment)) {
                throw new ApiAccessError(403, 'Only the owner can modify a personal environment');
            }
            const caps = await resolveWorkspaceCapabilities(actor, environment.projectId);
            if (!hasPersonalEnvAccess(caps)) {
                throw new ApiAccessError(
                    403,
                    'API access denied: API workspace access is required to modify personal environments',
                );
            }
        } else {
            const caps = await resolveWorkspaceCapabilities(actor, environment.projectId);
            const canManageEnv = caps.isFullAdmin || caps.canManageEnvironments;
            const wantsMetaChange = req.body?.name !== undefined || req.body?.description !== undefined;
            if (!canManageEnv) {
                if (wantsMetaChange || !caps.canManageVariables) {
                    throw new ApiAccessError(
                        403,
                        'You do not have permission to edit this environment. Ask a project manager for "Manage Environments" or "Manage Variables".',
                    );
                }
            }
        }

        const data: Record<string, any> = { version: { increment: 1 } };

        if (req.body?.name !== undefined) {
            const name = requiredName(req.body.name);
            await assertEnvironmentNameFree(
                environment.projectId,
                name,
                environment.scope === 'personal' ? 'personal' : 'project',
                actor,
                envId,
            );
            data.name = name;
        }
        if (req.body?.description !== undefined) {
            data.description = optionalString(req.body.description, 'description', 1000);
        }
        if (req.body?.variables !== undefined) {
            const incoming = validateEnvVariables(req.body.variables);
            data.variables = toStoredEnvVariables(incoming, environment.variables);
        }

        const updated = await prisma.apiEnvironment.update({ where: { id: envId }, data });
        emitWorkspaceChange(environment.projectId, actor.companyId, 'environment', 'updated', envId);
        res.json(maskEnvironment(updated));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const patchEnvironmentVariables = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const envId = String(req.params.envId || '');
        const environment = await loadEnvironment(envId);
        assertProjectMatch(getParamProjectId(req), environment.projectId, 'Environment');
        await assertProjectApiActor(actor, environment.projectId);
        assertVersionMatch(environment.version, optionalExpectedVersion(req.body), 'environment');

        if (environment.scope === 'personal') {
            if (!isPersonalEnvOwner(actor, environment)) {
                throw new ApiAccessError(403, 'Only the owner can modify a personal environment');
            }
            const caps = await resolveWorkspaceCapabilities(actor, environment.projectId);
            if (!hasPersonalEnvAccess(caps)) {
                throw new ApiAccessError(
                    403,
                    'API access denied: API workspace access is required to modify personal environments',
                );
            }
        } else {
            const caps = await resolveWorkspaceCapabilities(actor, environment.projectId);
            if (!caps.isFullAdmin && !caps.canManageEnvironments && !caps.canManageVariables) {
                throw new ApiAccessError(
                    403,
                    'You do not have permission to update project environment variables. Ask a project manager for "Manage Variables" or use a Personal environment.',
                );
            }
        }

        const { set, unset } = validateVariablePatchBody(req.body ?? {});
        const mergedVars = mergePatchedStoredVariables(environment.variables, set, unset);

        const updated = await prisma.apiEnvironment.update({
            where: { id: envId },
            data: { variables: mergedVars as any, version: { increment: 1 } },
        });
        emitWorkspaceChange(environment.projectId, actor.companyId, 'environment', 'updated', envId);
        res.json(maskEnvironment(updated));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const deleteEnvironment = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const envId = String(req.params.envId || '');
        const environment = await loadEnvironment(envId);
        assertProjectMatch(getParamProjectId(req), environment.projectId, 'Environment');
        await assertProjectApiActor(actor, environment.projectId);

        if (environment.scope === 'personal') {
            if (!isPersonalEnvOwner(actor, environment)) {
                throw new ApiAccessError(403, 'Only the owner can delete a personal environment');
            }
            const caps = await resolveWorkspaceCapabilities(actor, environment.projectId);
            if (!hasPersonalEnvAccess(caps)) {
                throw new ApiAccessError(
                    403,
                    'API access denied: API workspace access is required to delete personal environments',
                );
            }
        } else {
            const caps = await resolveWorkspaceCapabilities(actor, environment.projectId);
            if (!caps.isFullAdmin && !caps.canManageEnvironments) {
                throw new ApiAccessError(403, 'Deleting project environments requires "Manage Environments" permission');
            }
        }

        await prisma.apiEnvironment.delete({ where: { id: envId } });
        emitWorkspaceChange(environment.projectId, actor.companyId, 'environment', 'deleted', envId);
        res.json({ message: 'Environment deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

export const duplicateEnvironment = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const envId = String(req.params.envId || '');
        const source = await loadEnvironment(envId);
        assertProjectMatch(getParamProjectId(req), source.projectId, 'Environment');
        await assertProjectApiActor(actor, source.projectId);

        if (source.scope === 'personal' && !isPersonalEnvOwner(actor, source)) {
            throw new ApiAccessError(404, 'Environment not found');
        }
        const caps = await resolveWorkspaceCapabilities(actor, source.projectId);
        const targetScope: 'project' | 'personal' =
            req.body?.scope === 'personal' || (!caps.isFullAdmin && !caps.canCreateEnvironments && !caps.canManageEnvironments)
                ? 'personal'
                : 'project';

        if (targetScope === 'project' && !caps.isFullAdmin && !caps.canCreateEnvironments && !caps.canManageEnvironments) {
            throw new ApiAccessError(403, 'Permission denied to duplicate as a project environment');
        }
        if (targetScope === 'personal' && !hasPersonalEnvAccess(caps)) {
            throw new ApiAccessError(
                403,
                'API access denied: API workspace access is required to duplicate personal environments',
            );
        }
        if (source.scope === 'project' && !caps.canViewEnvironments && !caps.isFullAdmin) {
            throw new ApiAccessError(403, 'API access denied');
        }

        const baseName = `${source.name.slice(0, 185)} copy`;
        let name = baseName;
        let suffix = 1;
        while (suffix <= 20) {
            const exists = await prisma.apiEnvironment.findFirst({
                where: {
                    projectId: source.projectId,
                    name,
                    scope: targetScope,
                    ...(targetScope === 'personal' && actor.kind === 'staff' ? { ownerUserId: actor.userId } : {}),
                    ...(targetScope === 'personal' && actor.kind === 'client_member'
                        ? { ownerClientMemberId: actor.memberId }
                        : {}),
                },
                select: { id: true },
            });
            if (!exists) break;
            suffix += 1;
            name = `${baseName} ${suffix}`;
        }

        const copy = await prisma.apiEnvironment.create({
            data: {
                projectId: source.projectId,
                name,
                description: source.description,
                scope: targetScope,
                ownerUserId: targetScope === 'personal' && actor.kind === 'staff' ? actor.userId : null,
                ownerClientMemberId: targetScope === 'personal' && actor.kind === 'client_member' ? actor.memberId : null,
                variables: source.variables ?? [],
                isActive: false,
            },
        });

        emitWorkspaceChange(source.projectId, actor.companyId, 'environment', 'created', copy.id);
        res.status(201).json(maskEnvironment(copy));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const activateEnvironment = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const envId = String(req.params.envId || '');
        const environment = await loadEnvironment(envId);
        assertProjectMatch(getParamProjectId(req), environment.projectId, 'Environment');
        await assertProjectApiActor(actor, environment.projectId);

        if (environment.scope === 'personal') {
            if (!isPersonalEnvOwner(actor, environment)) {
                throw new ApiAccessError(403, 'Only the owner can activate a personal environment');
            }
            const caps = await resolveWorkspaceCapabilities(actor, environment.projectId);
            if (!hasPersonalEnvAccess(caps)) {
                throw new ApiAccessError(
                    403,
                    'API access denied: API workspace access is required to activate personal environments',
                );
            }
            const updated = await prisma.$transaction(async (tx) => {
                await tx.apiEnvironment.updateMany({
                    where: {
                        projectId: environment.projectId,
                        scope: 'personal',
                        ...(actor.kind === 'staff'
                            ? { ownerUserId: actor.userId }
                            : actor.kind === 'client_member'
                              ? { ownerClientMemberId: actor.memberId }
                              : {}),
                        isActive: true,
                    },
                    data: { isActive: false },
                });
                return tx.apiEnvironment.update({ where: { id: envId }, data: { isActive: true } });
            });
            res.json(maskEnvironment(updated));
            return;
        }

        const caps = await resolveWorkspaceCapabilities(actor, environment.projectId);
        if (!caps.isFullAdmin && !caps.canManageEnvironments) {
            throw new ApiAccessError(403, 'Setting the project default environment requires "Manage Environments" permission');
        }

        const updated = await prisma.$transaction(async (tx) => {
            await tx.apiEnvironment.updateMany({
                where: { projectId: environment.projectId, scope: 'project', isActive: true },
                data: { isActive: false },
            });
            return tx.apiEnvironment.update({ where: { id: envId }, data: { isActive: true } });
        });

        emitWorkspaceChange(environment.projectId, actor.companyId, 'environment', 'activated', envId);
        res.json(maskEnvironment(updated));
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Docs CRUD (fixes root move check & child delete guard!)
// ---------------------------------------------------------------------------

async function requireDocLevel(
    actor: ApiActor,
    docId: string,
    level: ApiAccessLevel,
    paramProjectId?: string,
) {
    const doc = await loadDoc(docId);
    assertProjectMatch(paramProjectId, doc.projectId, 'Doc');
    await requireDocAccess(actor, docId, level);
    return doc;
}

export const listProjectDocs = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await assertProjectApiActor(actor, projectId);
        if (actor.kind !== 'staff') {
            const settings = await getApiWorkspaceSettings(projectId);
            if (!settings.clientApiEnabled) return res.json([]);
        }

        const docs = await prisma.apiDoc.findMany({
            where: { projectId },
            orderBy: { order: 'asc' },
            select: { id: true, title: true, parentId: true, order: true, version: true },
        });
        const levels = await getDocAccessLevels(
            actor,
            projectId,
            docs.map((doc) => doc.id),
        );

        const visible = new Set<string>();
        for (const doc of docs) if (levels.get(doc.id)) visible.add(doc.id);

        const byId = new Map(docs.map((doc) => [doc.id, doc]));
        for (const id of [...visible]) {
            let cursor = byId.get(id)?.parentId ?? null;
            let depth = 0;
            const seen = new Set<string>([id]);
            while (cursor && depth < MAX_DOC_CHAIN_DEPTH && !seen.has(cursor)) {
                seen.add(cursor);
                visible.add(cursor);
                depth += 1;
                cursor = byId.get(cursor)?.parentId ?? null;
            }
        }

        res.json(buildDocTree(docs.filter((doc) => visible.has(doc.id)), levels));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const createProjectDoc = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await assertProjectApiActor(actor, projectId);

        const title = requiredTitle(req.body?.title);
        const content = optionalString(req.body?.content, 'content', MAX_DOC_CONTENT) ?? '';
        const parentId = optionalId(req.body?.parentId, 'parentId') ?? null;
        const caps = await resolveWorkspaceCapabilities(actor, projectId);

        if (parentId) {
            const parent = await loadDoc(parentId);
            if (parent.projectId !== projectId) {
                throw new WorkspaceValidationError('Parent doc must belong to the same project');
            }
            await assertDocParentSafe(parentId, null, projectId);
            await requireDocAccess(actor, parentId, 'edit');
        } else {
            if (!caps.isFullAdmin && !caps.canCreateDocs && !caps.canManageDocs && !hasLevel(caps.defaultDocLevel, 'edit')) {
                throw new ApiAccessError(
                    403,
                    'You do not have permission to create root docs. Ask a project manager to enable "Create Docs" in API Access Settings.',
                );
            }
        }

        const order = optionalOrder(req.body?.order) ?? (await nextDocOrder(projectId, parentId));
        const doc = await prisma.$transaction(async (tx) => {
            const created = await tx.apiDoc.create({ data: { projectId, parentId, title, content, order } });
            if (!caps.isFullAdmin && !caps.canManageDocs && !parentId) {
                if (actor.kind === 'staff') {
                    await tx.apiDocAccess.create({
                        data: {
                            docId: created.id,
                            userId: actor.userId,
                            level: 'manage',
                            grantedById: actor.userId,
                            grantedByType: 'staff',
                        },
                    });
                } else if (actor.kind === 'client_member') {
                    await tx.apiDocAccess.create({
                        data: {
                            docId: created.id,
                            clientTeamMemberId: actor.memberId,
                            level: 'manage',
                            grantedById: actor.memberId,
                            grantedByType: 'client_member',
                        },
                    });
                }
            }
            return created;
        });

        emitWorkspaceChange(projectId, actor.companyId, 'doc', 'created', doc.id);
        res.status(201).json(doc);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const getDoc = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const docId = String(req.params.docId || '');
        const doc = await requireDocLevel(actor, docId, 'view', getParamProjectId(req));
        res.json(doc);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const updateDoc = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const docId = String(req.params.docId || '');
        const doc = await requireDocLevel(actor, docId, 'edit', getParamProjectId(req));
        assertVersionMatch(doc.version, optionalExpectedVersion(req.body), 'doc');

        const data: Record<string, any> = { version: { increment: 1 } };

        if (req.body?.title !== undefined) data.title = requiredTitle(req.body.title);
        if (req.body?.content !== undefined) {
            data.content = optionalString(req.body.content, 'content', MAX_DOC_CONTENT) ?? '';
        }
        if (req.body?.order !== undefined) data.order = optionalOrder(req.body.order);
        if (req.body?.parentId !== undefined) {
            const parentId = optionalId(req.body.parentId, 'parentId') ?? null;
            if (parentId) {
                await assertDocParentSafe(parentId, docId, doc.projectId);
                await requireDocAccess(actor, parentId, 'edit');
            } else {
                // Promoting a child doc to root requires root create/manage privilege!
                const caps = await resolveWorkspaceCapabilities(actor, doc.projectId);
                if (!caps.isFullAdmin && !caps.canCreateDocs && !caps.canManageDocs && !hasLevel(caps.defaultDocLevel, 'edit')) {
                    throw new ApiAccessError(403, 'Moving a doc to root requires root doc edit permission');
                }
            }
            data.parentId = parentId;
        }

        const updated = await prisma.apiDoc.update({ where: { id: docId }, data });
        emitWorkspaceChange(doc.projectId, actor.companyId, 'doc', 'updated', docId);
        res.json(updated);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const deleteDoc = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const docId = String(req.params.docId || '');
        const doc = await requireDocLevel(actor, docId, 'manage', getParamProjectId(req));

        const childCount = await prisma.apiDoc.count({ where: { parentId: docId } });
        const force = String(req.query?.force ?? '') === 'true';
        if (!force && childCount > 0) {
            throw new ApiAccessError(
                409,
                `Doc has ${childCount} child doc(s). Delete children first, or retry with force=true.`,
            );
        }

        if (childCount > 0) {
            const allDocs = await prisma.apiDoc.findMany({
                where: { projectId: doc.projectId },
                select: { id: true, parentId: true },
            });
            const descendantIds: string[] = [];
            const queue = [docId];
            const seen = new Set<string>([docId]);
            while (queue.length > 0) {
                const cur = queue.shift()!;
                for (const d of allDocs) {
                    if (d.parentId === cur && !seen.has(d.id)) {
                        seen.add(d.id);
                        descendantIds.push(d.id);
                        queue.push(d.id);
                    }
                }
            }
            const levels = await getDocAccessLevels(actor, doc.projectId, descendantIds);
            for (const id of descendantIds) {
                if (!hasLevel(levels.get(id), 'manage')) {
                    throw new ApiAccessError(403, 'Cannot force-delete: you lack manage access on a nested child doc');
                }
            }
        }

        await prisma.apiDoc.delete({ where: { id: docId } });
        emitWorkspaceChange(doc.projectId, actor.companyId, 'doc', 'deleted', docId);
        res.json({ message: 'Doc deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Project Settings & Pre-Creation Capability Permissions (100+ Member Ready!)
// ---------------------------------------------------------------------------

export const getWorkspaceSettings = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await assertProjectApiActor(actor, projectId);
        const settings = await getApiWorkspaceSettings(projectId);
        if (actor.kind !== 'staff') {
            const caps = await resolveWorkspaceCapabilities(actor, projectId, settings);
            return res.json(toPortalSettingsSubset(settings, caps));
        }
        res.json(settings);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const updateWorkspaceSettings = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await requireAccessManager(actor, projectId);
        assertGrantActorAllowed(actor);

        const body = req.body ?? {};
        const data: Record<string, any> = { updatedById: actorSubjectId(actor) };

        if (body.staffDefaultCollectionLevel !== undefined) {
            if (!(API_WORKSPACE_DEFAULT_LEVELS as readonly string[]).includes(body.staffDefaultCollectionLevel)) {
                throw new WorkspaceValidationError('Invalid staffDefaultCollectionLevel');
            }
            data.staffDefaultCollectionLevel = body.staffDefaultCollectionLevel;
        }
        if (body.staffDefaultDocLevel !== undefined) {
            if (!['none', 'view', 'edit', 'manage'].includes(body.staffDefaultDocLevel)) {
                throw new WorkspaceValidationError('Invalid staffDefaultDocLevel');
            }
            data.staffDefaultDocLevel = body.staffDefaultDocLevel;
        }
        if (body.staffCanCreateCollections !== undefined) data.staffCanCreateCollections = Boolean(body.staffCanCreateCollections);
        if (body.staffCanCreateEnvironments !== undefined) data.staffCanCreateEnvironments = Boolean(body.staffCanCreateEnvironments);
        if (body.staffCanCreateDocs !== undefined) data.staffCanCreateDocs = Boolean(body.staffCanCreateDocs);
        if (body.staffCanViewEnvironments !== undefined) data.staffCanViewEnvironments = Boolean(body.staffCanViewEnvironments);

        if (body.clientApiEnabled !== undefined) {
            if (typeof body.clientApiEnabled !== 'boolean') {
                throw new WorkspaceValidationError('clientApiEnabled must be a boolean');
            }
            data.clientApiEnabled = body.clientApiEnabled;
        }
        if (body.clientDefaultCollectionLevel !== undefined) {
            if (!(API_WORKSPACE_DEFAULT_LEVELS as readonly string[]).includes(body.clientDefaultCollectionLevel)) {
                throw new WorkspaceValidationError('Invalid clientDefaultCollectionLevel');
            }
            data.clientDefaultCollectionLevel = body.clientDefaultCollectionLevel;
        }
        if (body.clientDefaultDocLevel !== undefined) {
            if (!['none', 'view', 'edit', 'manage'].includes(body.clientDefaultDocLevel)) {
                throw new WorkspaceValidationError('Invalid clientDefaultDocLevel');
            }
            data.clientDefaultDocLevel = body.clientDefaultDocLevel;
        }
        if (body.clientMemberDefaultCollectionLevel !== undefined) {
            if (!(API_WORKSPACE_DEFAULT_LEVELS as readonly string[]).includes(body.clientMemberDefaultCollectionLevel)) {
                throw new WorkspaceValidationError('Invalid clientMemberDefaultCollectionLevel');
            }
            data.clientMemberDefaultCollectionLevel = body.clientMemberDefaultCollectionLevel;
        }
        if (body.clientMemberDefaultDocLevel !== undefined) {
            if (!['none', 'view', 'edit', 'manage'].includes(body.clientMemberDefaultDocLevel)) {
                throw new WorkspaceValidationError('Invalid clientMemberDefaultDocLevel');
            }
            data.clientMemberDefaultDocLevel = body.clientMemberDefaultDocLevel;
        }
        if (body.allowLocalExecution !== undefined) data.allowLocalExecution = Boolean(body.allowLocalExecution);
        if (body.historyRetentionDays !== undefined) {
            const days = Number(body.historyRetentionDays);
            if (!Number.isInteger(days) || days < 1 || days > 365) {
                throw new WorkspaceValidationError('historyRetentionDays must be an integer between 1 and 365');
            }
            data.historyRetentionDays = days;
        }
        if (body.executionRateLimitPerMin !== undefined) {
            const rpm = Number(body.executionRateLimitPerMin);
            if (!Number.isInteger(rpm) || rpm < 10 || rpm > 600) {
                throw new WorkspaceValidationError('executionRateLimitPerMin must be an integer between 10 and 600');
            }
            data.executionRateLimitPerMin = rpm;
        }

        const updated = await prisma.apiWorkspaceSettings.upsert({
            where: { projectId },
            create: { projectId, ...data },
            update: data,
        });

        emitWorkspaceChange(projectId, actor.companyId, 'settings', 'updated', projectId);
        res.json(updated);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const getMyWorkspacePermissions = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await assertProjectApiActor(actor, projectId);
        const caps = await resolveWorkspaceCapabilities(actor, projectId);
        if (actor.kind !== 'staff') {
            return res.json({
                ...caps,
                settings: toPortalSettingsSubset(caps.settings, caps),
                actorKind: actor.kind,
                serverLocalhostAllowed: false,
            });
        }
        res.json({
            ...caps,
            actorKind: actor.kind,
            serverLocalhostAllowed:
                process.env.API_EXEC_ALLOW_LOCALHOST === 'true' ||
                (process.env.NODE_ENV !== 'production' && process.env.API_EXEC_ALLOW_LOCALHOST !== 'false'),
        });
    } catch (error) {
        errorResponse(res, error);
    }
};

const WORKSPACE_PERM_INCLUDE = {
    user: { select: { id: true, firstName: true, lastName: true, email: true, isActive: true } },
    clientTeamMember: { select: { id: true, name: true, email: true, status: true } },
    team: { select: { id: true, name: true, isActive: true } },
};

const CAPABILITY_FIELDS = [
    'canViewCollections',
    'canCreateCollections',
    'canManageCollections',
    'canViewEnvironments',
    'canCreateEnvironments',
    'canManageEnvironments',
    'canManageVariables',
    'canCreateDocs',
    'canManageDocs',
    'canExecute',
    'canViewAllHistory',
    'canManageAccess',
] as const;

function shapeWorkspacePermission(row: any, actor: ApiActor) {
    const isPortal = actor.kind !== 'staff';
    const out: Record<string, any> = {
        id: row.id,
        projectId: row.projectId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    };
    for (const f of CAPABILITY_FIELDS) out[f] = Boolean(row[f]);
    if (row.userId) out.userId = row.userId;
    if (row.user && !isPortal) {
        out.user = {
            id: row.user.id,
            firstName: row.user.firstName,
            lastName: row.user.lastName,
            email: row.user.email,
        };
    }
    if (row.clientTeamMemberId) out.clientTeamMemberId = row.clientTeamMemberId;
    if (row.clientTeamMember) {
        out.clientTeamMember = {
            id: row.clientTeamMember.id,
            name: row.clientTeamMember.name,
            email: row.clientTeamMember.email,
        };
    }
    if (row.teamId) out.teamId = row.teamId;
    if (row.team && !isPortal) {
        out.team = { id: row.team.id, name: row.team.name };
    }
    return out;
}

export const listWorkspacePermissions = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await requireAccessManager(actor, projectId);
        assertGrantActorAllowed(actor);

        const where: any = { projectId };
        if (actor.kind === 'client') {
            where.clientTeamMember = { clientId: actor.clientId };
        }
        const rows = await prisma.apiWorkspacePermission.findMany({
            where,
            include: WORKSPACE_PERM_INCLUDE,
            orderBy: { createdAt: 'asc' },
        });
        res.json(rows.map((r) => shapeWorkspacePermission(r, actor)));
    } catch (error) {
        errorResponse(res, error);
    }
};

type ExtendedGrantTarget = { userId: string } | { clientTeamMemberId: string } | { teamId: string };

function parseGrantTarget(body: any): ExtendedGrantTarget {
    const userId = optionalId(body?.userId, 'userId');
    const clientTeamMemberId = optionalId(body?.clientTeamMemberId, 'clientTeamMemberId');
    const teamId = optionalId(body?.teamId, 'teamId');

    const count =
        (userId ? 1 : 0) + (clientTeamMemberId ? 1 : 0) + (teamId ? 1 : 0);
    if (count !== 1) {
        throw new WorkspaceValidationError('Exactly one of userId, clientTeamMemberId, or teamId is required');
    }
    if (userId) return { userId };
    if (teamId) return { teamId };
    return { clientTeamMemberId: clientTeamMemberId! };
}

async function assertGrantTargetAllowed(actor: ApiActor, target: ExtendedGrantTarget): Promise<void> {
    const clientActor = actor.kind === 'client' || actor.kind === 'client_member';

    if ('userId' in target) {
        if (clientActor) {
            throw new WorkspaceValidationError('Only client team members can be granted from the portal');
        }
        const user = await prisma.user.findFirst({
            where: { id: target.userId, companyId: actor.companyId },
            select: { id: true, isActive: true },
        });
        if (!user) throw new WorkspaceValidationError('Target user must belong to your company');
        if (user.isActive === false) {
            throw new WorkspaceValidationError('Cannot grant access to an inactive user');
        }
        return;
    }

    if ('teamId' in target) {
        if (clientActor) {
            throw new WorkspaceValidationError('Only client team members can be granted from the portal');
        }
        const team = await prisma.employeeTeam.findFirst({
            where: { id: target.teamId, companyId: actor.companyId },
            select: { id: true, isActive: true },
        });
        if (!team) throw new WorkspaceValidationError('Target team must belong to your company');
        if (team.isActive === false) {
            throw new WorkspaceValidationError('Cannot grant access to an inactive team');
        }
        return;
    }

    const member = await prisma.clientTeamMember.findFirst({
        where: { id: target.clientTeamMemberId },
        select: { id: true, companyId: true, clientId: true, status: true },
    });
    if (!member || member.companyId !== actor.companyId) {
        throw new WorkspaceValidationError('Target team member must belong to your company');
    }
    if (member.status === 'disabled') {
        throw new WorkspaceValidationError('Cannot grant access to a disabled client team member');
    }
    if (clientActor && member.clientId !== actor.clientId) {
        throw new WorkspaceValidationError('Target team member must belong to your client');
    }
}

export const upsertWorkspacePermission = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await requireAccessManager(actor, projectId);
        assertGrantActorAllowed(actor);

        const target = parseGrantTarget(req.body ?? {});
        await assertGrantTargetAllowed(actor, target);

        // Never grant workspace admin / all-history privileges to portal client team members.
        const flags: Record<string, boolean> = {};
        for (const f of CAPABILITY_FIELDS) {
            if (req.body?.[f] !== undefined) flags[f] = Boolean(req.body[f]);
        }
        if ('clientTeamMemberId' in target) {
            flags.canManageAccess = false;
            flags.canViewAllHistory = false;
        }

        const grantedById = actorSubjectId(actor);
        const grantedByType = actorTypeLabel(actor);

        let row;
        if ('userId' in target) {
            row = await prisma.apiWorkspacePermission.upsert({
                where: { projectId_userId: { projectId, userId: target.userId } },
                create: { projectId, userId: target.userId, ...flags, grantedById, grantedByType },
                update: { ...flags, grantedById, grantedByType },
                include: WORKSPACE_PERM_INCLUDE,
            });
        } else if ('teamId' in target) {
            row = await prisma.apiWorkspacePermission.upsert({
                where: { projectId_teamId: { projectId, teamId: target.teamId } },
                create: { projectId, teamId: target.teamId, ...flags, grantedById, grantedByType },
                update: { ...flags, grantedById, grantedByType },
                include: WORKSPACE_PERM_INCLUDE,
            });
        } else {
            row = await prisma.apiWorkspacePermission.upsert({
                where: { projectId_clientTeamMemberId: { projectId, clientTeamMemberId: target.clientTeamMemberId } },
                create: { projectId, clientTeamMemberId: target.clientTeamMemberId, ...flags, grantedById, grantedByType },
                update: { ...flags, grantedById, grantedByType },
                include: WORKSPACE_PERM_INCLUDE,
            });
        }

        emitWorkspaceChange(projectId, actor.companyId, 'permissions', 'updated', row.id);
        res.json(shapeWorkspacePermission(row, actor));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const deleteWorkspacePermission = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        const permId = String(req.params.permId || '');
        await requireAccessManager(actor, projectId);
        assertGrantActorAllowed(actor);

        const existing = await prisma.apiWorkspacePermission.findFirst({
            where: { id: permId, projectId },
            include: { clientTeamMember: { select: { clientId: true } } },
        });
        if (!existing) throw new ApiAccessError(404, 'Permission record not found');
        if (actor.kind === 'client' && existing.clientTeamMember?.clientId !== actor.clientId) {
            throw new ApiAccessError(403, 'API access denied');
        }

        await prisma.apiWorkspacePermission.delete({ where: { id: permId } });
        emitWorkspaceChange(projectId, actor.companyId, 'permissions', 'deleted', permId);
        res.json({ message: 'Workspace permission deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Paginated / Searchable Candidates & Batch Access Matrix (100+ Member Scale!)
// ---------------------------------------------------------------------------

export const listAccessCandidates = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await requireAccessManager(actor, projectId);
        assertGrantActorAllowed(actor);

        const q = String(req.query?.q ?? '').trim();
        const type = String(req.query?.type ?? 'all'); // all | staff | team | client
        const page = Math.max(1, parseInt(String(req.query?.page ?? '1'), 10) || 1);
        const pageSize = Math.min(MAX_CANDIDATE_PAGE_SIZE, Math.max(1, parseInt(String(req.query?.pageSize ?? '50'), 10) || 50));

        const items: Array<{
            kind: 'staff' | 'team' | 'client';
            id: string;
            label: string;
            email?: string;
            role?: string;
            memberCount?: number;
        }> = [];

        if (actor.kind === 'staff' && (type === 'all' || type === 'staff')) {
            const pmRows = await prisma.projectMember.findMany({
                where: {
                    projectId,
                    employee: {
                        companyId: actor.companyId,
                        user: {
                            isActive: true,
                            ...(q
                                ? {
                                      OR: [
                                          { firstName: { contains: q, mode: 'insensitive' } },
                                          { lastName: { contains: q, mode: 'insensitive' } },
                                          { email: { contains: q, mode: 'insensitive' } },
                                      ],
                                  }
                                : {}),
                        },
                    },
                },
                include: {
                    employee: {
                        select: {
                            user: { select: { id: true, firstName: true, lastName: true, email: true } },
                        },
                    },
                },
            });
            for (const row of pmRows) {
                const u = row.employee?.user;
                if (!u) continue;
                items.push({
                    kind: 'staff',
                    id: u.id,
                    label: `${u.firstName} ${u.lastName}`.trim() || u.email,
                    email: u.email,
                    role: row.role,
                });
            }
        }

        if (actor.kind === 'staff' && (type === 'all' || type === 'team')) {
            const teams = await prisma.employeeTeam.findMany({
                where: {
                    companyId: actor.companyId,
                    isActive: true,
                    ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
                },
                select: { id: true, name: true, _count: { select: { members: true } } },
                orderBy: { name: 'asc' },
            });
            for (const t of teams) {
                items.push({
                    kind: 'team',
                    id: t.id,
                    label: t.name,
                    memberCount: t._count?.members ?? 0,
                });
            }
        }

        if (type === 'all' || type === 'client') {
            const pcmRows = await prisma.projectClientMember.findMany({
                where: {
                    projectId,
                    clientTeamMember: {
                        companyId: actor.companyId,
                        status: { not: 'disabled' },
                        ...(actor.kind === 'client' ? { clientId: actor.clientId } : {}),
                        ...(q
                            ? {
                                  OR: [
                                      { name: { contains: q, mode: 'insensitive' } },
                                      { email: { contains: q, mode: 'insensitive' } },
                                  ],
                              }
                            : {}),
                    },
                },
                include: {
                    clientTeamMember: { select: { id: true, name: true, email: true } },
                },
            });
            for (const row of pcmRows) {
                const m = row.clientTeamMember;
                if (!m) continue;
                items.push({
                    kind: 'client',
                    id: m.id,
                    label: m.name || m.email,
                    email: m.email,
                    role: row.role,
                });
            }
        }

        const total = items.length;
        const start = (page - 1) * pageSize;
        res.json({ items: items.slice(start, start + pageSize), total, page, pageSize });
    } catch (error) {
        errorResponse(res, error);
    }
};

export const getAccessMatrix = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await requireAccessManager(actor, projectId);
        assertGrantActorAllowed(actor);

        const q = String(req.query?.q ?? '').trim().toLowerCase();
        const type = String(req.query?.type ?? 'all'); // all | staff | team | client
        const scope = String(req.query?.scope ?? 'all'); // all | collections | folders | docs
        const page = Math.max(1, parseInt(String(req.query?.page ?? '1'), 10) || 1);
        const pageSize = Math.min(MAX_MATRIX_PAGE_SIZE, Math.max(1, parseInt(String(req.query?.pageSize ?? '25'), 10) || 25));

        const [collections, docs, settings] = await Promise.all([
            scope === 'docs'
                ? []
                : prisma.apiCollection.findMany({
                      where: { projectId },
                      orderBy: { order: 'asc' },
                      select: { id: true, name: true },
                  }),
            scope === 'collections' || scope === 'folders'
                ? []
                : prisma.apiDoc.findMany({
                      where: { projectId },
                      orderBy: { order: 'asc' },
                      select: { id: true, title: true, parentId: true },
                  }),
            getApiWorkspaceSettings(projectId),
        ]);

        const colIds = collections.map((c) => c.id);
        const folders =
            scope === 'all' || scope === 'folders'
                ? colIds.length
                    ? await prisma.apiFolder.findMany({
                          where: { collectionId: { in: colIds } },
                          orderBy: { order: 'asc' },
                          select: { id: true, collectionId: true, parentId: true, name: true },
                      })
                    : []
                : [];

        const folderIds = folders.map((f) => f.id);
        const docIds = docs.map((d) => d.id);

        // Fetch members (staff + teams + client members)
        type MatrixMember = {
            key: string;
            kind: 'staff' | 'team' | 'client';
            id: string;
            label: string;
            email?: string;
            role?: string;
            memberCount?: number;
        };
        const allMembers: MatrixMember[] = [];

        if (actor.kind === 'staff' && (type === 'all' || type === 'team')) {
            const teams = await prisma.employeeTeam.findMany({
                where: { companyId: actor.companyId, isActive: true },
                select: { id: true, name: true, _count: { select: { members: true } } },
                orderBy: { name: 'asc' },
            });
            for (const t of teams) {
                allMembers.push({
                    key: `team:${t.id}`,
                    kind: 'team',
                    id: t.id,
                    label: t.name,
                    memberCount: t._count?.members ?? 0,
                });
            }
        }
        if (actor.kind === 'staff' && (type === 'all' || type === 'staff')) {
            const pms = await prisma.projectMember.findMany({
                where: { projectId, employee: { companyId: actor.companyId, user: { isActive: true } } },
                include: {
                    employee: {
                        select: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
                    },
                },
            });
            for (const row of pms) {
                const u = row.employee?.user;
                if (!u) continue;
                allMembers.push({
                    key: `staff:${u.id}`,
                    kind: 'staff',
                    id: u.id,
                    label: `${u.firstName} ${u.lastName}`.trim() || u.email,
                    email: u.email,
                    role: row.role,
                });
            }
        }
        if (type === 'all' || type === 'client') {
            const pcms = await prisma.projectClientMember.findMany({
                where: {
                    projectId,
                    clientTeamMember: {
                        companyId: actor.companyId,
                        status: { not: 'disabled' },
                        ...(actor.kind === 'client' ? { clientId: actor.clientId } : {}),
                    },
                },
                include: { clientTeamMember: { select: { id: true, name: true, email: true } } },
            });
            for (const row of pcms) {
                const m = row.clientTeamMember;
                if (!m) continue;
                allMembers.push({
                    key: `client:${m.id}`,
                    kind: 'client',
                    id: m.id,
                    label: m.name || m.email,
                    email: m.email,
                    role: row.role,
                });
            }
        }

        const filteredMembers = q
            ? allMembers.filter(
                  (m) => m.label.toLowerCase().includes(q) || (m.email ?? '').toLowerCase().includes(q),
              )
            : allMembers;
        const total = filteredMembers.length;
        const start = (page - 1) * pageSize;
        const pageMembers = filteredMembers.slice(start, start + pageSize);

        const staffIds = pageMembers.filter((m) => m.kind === 'staff').map((m) => m.id);
        const teamIds = pageMembers.filter((m) => m.kind === 'team').map((m) => m.id);
        const clientIds = pageMembers.filter((m) => m.kind === 'client').map((m) => m.id);

        const subjectFilters: any[] = [];
        if (staffIds.length) subjectFilters.push({ userId: { in: staffIds } });
        if (teamIds.length) subjectFilters.push({ teamId: { in: teamIds } });
        if (clientIds.length) subjectFilters.push({ clientTeamMemberId: { in: clientIds } });

        const [colGrants, folderGrants, docGrants, workspacePerms] =
            subjectFilters.length > 0
                ? await Promise.all([
                      colIds.length
                          ? prisma.apiCollectionAccess.findMany({
                                where: { collectionId: { in: colIds }, OR: subjectFilters },
                                select: { id: true, collectionId: true, userId: true, teamId: true, clientTeamMemberId: true, level: true },
                            })
                          : [],
                      folderIds.length
                          ? prisma.apiFolderAccess.findMany({
                                where: { folderId: { in: folderIds }, OR: subjectFilters },
                                select: { id: true, folderId: true, userId: true, teamId: true, clientTeamMemberId: true, level: true },
                            })
                          : [],
                      docIds.length
                          ? prisma.apiDocAccess.findMany({
                                where: { docId: { in: docIds }, OR: subjectFilters },
                                select: { id: true, docId: true, userId: true, teamId: true, clientTeamMemberId: true, level: true },
                            })
                          : [],
                      prisma.apiWorkspacePermission.findMany({
                          where: { projectId, OR: subjectFilters },
                      }),
                  ])
                : [[], [], [], []];

        const memberKey = (row: { userId?: string | null; teamId?: string | null; clientTeamMemberId?: string | null }) =>
            row.teamId ? `team:${row.teamId}` : row.userId ? `staff:${row.userId}` : `client:${row.clientTeamMemberId}`;

        const grants: Record<string, Record<string, { id: string; level: string }>> = {};
        for (const g of colGrants) {
            const mk = memberKey(g);
            grants[mk] = grants[mk] ?? {};
            grants[mk][`collections:${g.collectionId}`] = { id: g.id, level: g.level };
        }
        for (const g of folderGrants) {
            const mk = memberKey(g);
            grants[mk] = grants[mk] ?? {};
            grants[mk][`folders:${g.folderId}`] = { id: g.id, level: g.level };
        }
        for (const g of docGrants) {
            const mk = memberKey(g);
            grants[mk] = grants[mk] ?? {};
            grants[mk][`docs:${g.docId}`] = { id: g.id, level: g.level };
        }

        const capabilities: Record<string, Record<string, boolean>> = {};
        for (const p of workspacePerms) {
            const mk = memberKey(p);
            const flags: Record<string, boolean> = {};
            for (const f of CAPABILITY_FIELDS) flags[f] = Boolean((p as any)[f]);
            capabilities[mk] = flags;
        }

        const targets = [
            ...collections.map((c) => ({ scope: 'collections' as const, id: c.id, label: c.name, collectionId: c.id })),
            ...folders.map((f) => ({
                scope: 'folders' as const,
                id: f.id,
                label: f.name,
                collectionId: f.collectionId,
                parentId: f.parentId,
            })),
            ...docs.map((d) => ({ scope: 'docs' as const, id: d.id, label: d.title, parentId: d.parentId })),
        ];

        res.json({
            settings,
            targets,
            members: pageMembers,
            grants,
            capabilities,
            total,
            page,
            pageSize,
        });
    } catch (error) {
        errorResponse(res, error);
    }
};

export const batchUpdateAccessMatrix = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await requireAccessManager(actor, projectId);
        assertGrantActorAllowed(actor);

        const changes = req.body?.changes;
        if (!Array.isArray(changes) || changes.length === 0 || changes.length > 500) {
            throw new WorkspaceValidationError('changes must be a non-empty array (max 500 items)');
        }

        const grantedById = actorSubjectId(actor);
        const grantedByType = actorTypeLabel(actor);

        const validated: Array<{
            scope: 'collections' | 'folders' | 'docs';
            targetId: string;
            grantee: ExtendedGrantTarget;
            level: ApiAccessLevel | null;
        }> = [];

        // Validate every target & grantee before writing
        const targetCache = new Map<string, boolean>();
        const granteeCache = new Map<string, boolean>();

        for (const entry of changes) {
            const scope = entry?.scope;
            if (!['collections', 'folders', 'docs'].includes(scope)) {
                throw new WorkspaceValidationError('scope must be collections, folders, or docs');
            }
            const targetId = optionalId(entry?.targetId, 'targetId');
            if (!targetId) throw new WorkspaceValidationError('targetId is required');
            const grantee = parseGrantTarget(entry);
            const rawLevel = entry?.level;
            const level: ApiAccessLevel | null =
                rawLevel === null || rawLevel === '' || rawLevel === 'none' || rawLevel === 'default'
                    ? null
                    : parseGrantLevel(rawLevel);

            if (level) {
                assertSelfGrantLevelAllowed(actor, grantee, level);
            }

            const gKey = JSON.stringify(grantee);
            if (!granteeCache.has(gKey)) {
                await assertGrantTargetAllowed(actor, grantee);
                granteeCache.set(gKey, true);
            }

            const tKey = `${scope}:${targetId}`;
            if (!targetCache.has(tKey)) {
                if (scope === 'collections') {
                    await requireCollectionLevel(actor, targetId, 'manage', projectId);
                } else if (scope === 'folders') {
                    await requireFolderLevel(actor, targetId, 'manage', projectId);
                } else {
                    await requireDocLevel(actor, targetId, 'manage', projectId);
                }
                targetCache.set(tKey, true);
            }

            validated.push({ scope, targetId, grantee, level });
        }

        await prisma.$transaction(async (tx) => {
            for (const c of validated) {
                const subjectWhere =
                    'userId' in c.grantee
                        ? { userId: c.grantee.userId }
                        : 'teamId' in c.grantee
                          ? { teamId: c.grantee.teamId }
                          : { clientTeamMemberId: c.grantee.clientTeamMemberId };

                if (c.scope === 'collections') {
                    if (c.level === null) {
                        await tx.apiCollectionAccess.deleteMany({ where: { collectionId: c.targetId, ...subjectWhere } });
                    } else if ('userId' in c.grantee) {
                        await tx.apiCollectionAccess.upsert({
                            where: { collectionId_userId: { collectionId: c.targetId, userId: c.grantee.userId } },
                            create: { collectionId: c.targetId, userId: c.grantee.userId, level: c.level, grantedById, grantedByType },
                            update: { level: c.level, grantedById, grantedByType },
                        });
                    } else if ('teamId' in c.grantee) {
                        await tx.apiCollectionAccess.upsert({
                            where: { collectionId_teamId: { collectionId: c.targetId, teamId: c.grantee.teamId } },
                            create: { collectionId: c.targetId, teamId: c.grantee.teamId, level: c.level, grantedById, grantedByType },
                            update: { level: c.level, grantedById, grantedByType },
                        });
                    } else {
                        await tx.apiCollectionAccess.upsert({
                            where: { collectionId_clientTeamMemberId: { collectionId: c.targetId, clientTeamMemberId: c.grantee.clientTeamMemberId } },
                            create: { collectionId: c.targetId, clientTeamMemberId: c.grantee.clientTeamMemberId, level: c.level, grantedById, grantedByType },
                            update: { level: c.level, grantedById, grantedByType },
                        });
                    }
                } else if (c.scope === 'folders') {
                    if (c.level === null) {
                        await tx.apiFolderAccess.deleteMany({ where: { folderId: c.targetId, ...subjectWhere } });
                    } else if ('userId' in c.grantee) {
                        await tx.apiFolderAccess.upsert({
                            where: { folderId_userId: { folderId: c.targetId, userId: c.grantee.userId } },
                            create: { folderId: c.targetId, userId: c.grantee.userId, level: c.level, grantedById, grantedByType },
                            update: { level: c.level, grantedById, grantedByType },
                        });
                    } else if ('teamId' in c.grantee) {
                        await tx.apiFolderAccess.upsert({
                            where: { folderId_teamId: { folderId: c.targetId, teamId: c.grantee.teamId } },
                            create: { folderId: c.targetId, teamId: c.grantee.teamId, level: c.level, grantedById, grantedByType },
                            update: { level: c.level, grantedById, grantedByType },
                        });
                    } else {
                        await tx.apiFolderAccess.upsert({
                            where: { folderId_clientTeamMemberId: { folderId: c.targetId, clientTeamMemberId: c.grantee.clientTeamMemberId } },
                            create: { folderId: c.targetId, clientTeamMemberId: c.grantee.clientTeamMemberId, level: c.level, grantedById, grantedByType },
                            update: { level: c.level, grantedById, grantedByType },
                        });
                    }
                } else {
                    if (c.level === null) {
                        await tx.apiDocAccess.deleteMany({ where: { docId: c.targetId, ...subjectWhere } });
                    } else if ('userId' in c.grantee) {
                        await tx.apiDocAccess.upsert({
                            where: { docId_userId: { docId: c.targetId, userId: c.grantee.userId } },
                            create: { docId: c.targetId, userId: c.grantee.userId, level: c.level, grantedById, grantedByType },
                            update: { level: c.level, grantedById, grantedByType },
                        });
                    } else if ('teamId' in c.grantee) {
                        await tx.apiDocAccess.upsert({
                            where: { docId_teamId: { docId: c.targetId, teamId: c.grantee.teamId } },
                            create: { docId: c.targetId, teamId: c.grantee.teamId, level: c.level, grantedById, grantedByType },
                            update: { level: c.level, grantedById, grantedByType },
                        });
                    } else {
                        await tx.apiDocAccess.upsert({
                            where: { docId_clientTeamMemberId: { docId: c.targetId, clientTeamMemberId: c.grantee.clientTeamMemberId } },
                            create: { docId: c.targetId, clientTeamMemberId: c.grantee.clientTeamMemberId, level: c.level, grantedById, grantedByType },
                            update: { level: c.level, grantedById, grantedByType },
                        });
                    }
                }
            }
        }, { timeout: 20_000 });

        emitWorkspaceChange(projectId, actor.companyId, 'access', 'batch_updated');
        res.json({ updated: validated.length });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Item-level Access grants (collection / folder / doc) — hardened!
// ---------------------------------------------------------------------------

const ACCESS_GRANT_INCLUDE = {
    user: { select: { id: true, firstName: true, lastName: true, email: true } },
    clientTeamMember: { select: { id: true, name: true, email: true, clientId: true } },
    team: { select: { id: true, name: true } },
};

function parseGrantLevel(value: unknown): ApiAccessLevel {
    if (typeof value !== 'string' || !(API_ACCESS_LEVELS as readonly string[]).includes(value)) {
        throw new WorkspaceValidationError(`level must be one of ${API_ACCESS_LEVELS.join(', ')}`);
    }
    return value as ApiAccessLevel;
}

function assertGrantActorAllowed(actor: ApiActor): void {
    if (actor.kind !== 'staff') {
        throw new ApiAccessError(403, 'Only project staff administrators can manage API access');
    }
}

function shapeAccessGrant(row: any, actor?: ApiActor) {
    const isPortal = actor && actor.kind !== 'staff';
    const shaped: Record<string, any> = { id: row.id, level: row.level, createdAt: row.createdAt };

    if (row.userId) shaped.userId = row.userId;
    if (row.user && !isPortal) {
        shaped.user = {
            id: row.user.id,
            firstName: row.user.firstName,
            lastName: row.user.lastName,
            email: row.user.email,
        };
    }

    if (row.teamId) shaped.teamId = row.teamId;
    if (row.team && !isPortal) {
        shaped.team = { id: row.team.id, name: row.team.name };
    }

    if (row.clientTeamMemberId) shaped.clientTeamMemberId = row.clientTeamMemberId;
    if (row.clientTeamMember) {
        shaped.clientTeamMember = {
            id: row.clientTeamMember.id,
            name: row.clientTeamMember.name,
            email: row.clientTeamMember.email,
        };
    }

    return shaped;
}

function isSelfGrant(
    actor: ApiActor,
    grant: { userId?: string | null; clientTeamMemberId?: string | null; teamId?: string | null },
): boolean {
    if (actor.kind === 'staff') return !!grant.userId && grant.userId === actor.userId;
    if (actor.kind === 'client_member') {
        return !!grant.clientTeamMemberId && grant.clientTeamMemberId === actor.memberId;
    }
    return false;
}

function assertSelfGrantLevelAllowed(actor: ApiActor, target: ExtendedGrantTarget, level: ApiAccessLevel): void {
    const identity =
        'userId' in target
            ? { userId: target.userId }
            : 'teamId' in target
              ? { teamId: target.teamId }
              : { clientTeamMemberId: target.clientTeamMemberId };
    if (isSelfGrant(actor, identity) && !hasLevel(level, 'manage')) {
        throw new WorkspaceValidationError(SELF_DOWNGRADE_MESSAGE);
    }
}

async function assertSelfRevokeKeepsManage(
    actor: ApiActor,
    grant: { id: string; userId?: string | null; clientTeamMemberId?: string | null; teamId?: string | null },
    levelAfterRemoval: () => Promise<ApiAccessLevel | null>,
): Promise<void> {
    if (!isSelfGrant(actor, grant)) return;
    if (!hasLevel(await levelAfterRemoval(), 'manage')) {
        throw new WorkspaceValidationError(SELF_DOWNGRADE_MESSAGE);
    }
}

export const listCollectionAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        assertGrantActorAllowed(actor);
        await requireCollectionLevel(actor, collectionId, 'manage', getParamProjectId(req));

        const grants = await prisma.apiCollectionAccess.findMany({
            where: { collectionId },
            include: ACCESS_GRANT_INCLUDE,
            orderBy: { createdAt: 'asc' },
        });
        const scoped =
            actor.kind === 'client'
                ? grants.filter((g: any) => !g.userId && !g.teamId && Boolean(g.clientTeamMember) && (g.clientTeamMember.clientId === undefined || g.clientTeamMember.clientId === actor.clientId))
                : grants;
        res.json(scoped.map((g) => shapeAccessGrant(g, actor)));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const grantCollectionAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        assertGrantActorAllowed(actor);
        const collection = await requireCollectionLevel(actor, collectionId, 'manage', getParamProjectId(req));

        const target = parseGrantTarget(req.body ?? {});
        const level = parseGrantLevel(req.body?.level);
        await assertGrantTargetAllowed(actor, target);
        assertSelfGrantLevelAllowed(actor, target, level);

        const grantedById = actorSubjectId(actor);
        const grantedByType = actorTypeLabel(actor);
        const grant =
            'userId' in target
                ? await prisma.apiCollectionAccess.upsert({
                      where: { collectionId_userId: { collectionId, userId: target.userId } },
                      create: { collectionId, userId: target.userId, level, grantedById, grantedByType },
                      update: { level, grantedById, grantedByType },
                      include: ACCESS_GRANT_INCLUDE,
                  })
                : 'teamId' in target
                  ? await prisma.apiCollectionAccess.upsert({
                        where: { collectionId_teamId: { collectionId, teamId: target.teamId } },
                        create: { collectionId, teamId: target.teamId, level, grantedById, grantedByType },
                        update: { level, grantedById, grantedByType },
                        include: ACCESS_GRANT_INCLUDE,
                    })
                  : await prisma.apiCollectionAccess.upsert({
                        where: {
                            collectionId_clientTeamMemberId: {
                                collectionId,
                                clientTeamMemberId: target.clientTeamMemberId,
                            },
                        },
                        create: { collectionId, clientTeamMemberId: target.clientTeamMemberId, level, grantedById, grantedByType },
                        update: { level, grantedById, grantedByType },
                        include: ACCESS_GRANT_INCLUDE,
                    });

        emitWorkspaceChange(collection.projectId, actor.companyId, 'access', 'updated', collectionId);
        res.json(shapeAccessGrant(grant, actor));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const revokeCollectionAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        const grantId = String(req.params.grantId || '');
        assertGrantActorAllowed(actor);
        const collection = await requireCollectionLevel(actor, collectionId, 'manage', getParamProjectId(req));

        const grant = await prisma.apiCollectionAccess.findFirst({
            where: { id: grantId, collectionId },
            include: { clientTeamMember: { select: { clientId: true } } },
        });
        if (!grant) throw new ApiAccessError(404, 'Access grant not found');
        if (actor.kind === 'client' && grant.clientTeamMember?.clientId !== actor.clientId) {
            throw new ApiAccessError(403, 'API access denied');
        }

        await assertSelfRevokeKeepsManage(actor, grant, () =>
            getApiAccessLevel(actor, { collectionId }, { ignoreGrantId: grant.id }),
        );

        await prisma.apiCollectionAccess.delete({ where: { id: grant.id } });
        emitWorkspaceChange(collection.projectId, actor.companyId, 'access', 'revoked', collectionId);
        res.json({ message: 'Access grant deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

export const listFolderAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const folderId = String(req.params.folderId || '');
        assertGrantActorAllowed(actor);
        const { folder } = await requireFolderLevel(actor, folderId, 'manage', getParamProjectId(req));

        const grants = await prisma.apiFolderAccess.findMany({
            where: { folderId: folder.id },
            include: ACCESS_GRANT_INCLUDE,
            orderBy: { createdAt: 'asc' },
        });
        const scoped =
            actor.kind === 'client'
                ? grants.filter((g: any) => !g.userId && !g.teamId && Boolean(g.clientTeamMember) && (g.clientTeamMember.clientId === undefined || g.clientTeamMember.clientId === actor.clientId))
                : grants;
        res.json(scoped.map((g) => shapeAccessGrant(g, actor)));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const grantFolderAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const folderId = String(req.params.folderId || '');
        assertGrantActorAllowed(actor);
        const { folder, collection } = await requireFolderLevel(actor, folderId, 'manage', getParamProjectId(req));

        const target = parseGrantTarget(req.body ?? {});
        const level = parseGrantLevel(req.body?.level);
        await assertGrantTargetAllowed(actor, target);
        assertSelfGrantLevelAllowed(actor, target, level);

        const grantedById = actorSubjectId(actor);
        const grantedByType = actorTypeLabel(actor);
        const grant =
            'userId' in target
                ? await prisma.apiFolderAccess.upsert({
                      where: { folderId_userId: { folderId: folder.id, userId: target.userId } },
                      create: { folderId: folder.id, userId: target.userId, level, grantedById, grantedByType },
                      update: { level, grantedById, grantedByType },
                      include: ACCESS_GRANT_INCLUDE,
                  })
                : 'teamId' in target
                  ? await prisma.apiFolderAccess.upsert({
                        where: { folderId_teamId: { folderId: folder.id, teamId: target.teamId } },
                        create: { folderId: folder.id, teamId: target.teamId, level, grantedById, grantedByType },
                        update: { level, grantedById, grantedByType },
                        include: ACCESS_GRANT_INCLUDE,
                    })
                  : await prisma.apiFolderAccess.upsert({
                        where: {
                            folderId_clientTeamMemberId: {
                                folderId: folder.id,
                                clientTeamMemberId: target.clientTeamMemberId,
                            },
                        },
                        create: { folderId: folder.id, clientTeamMemberId: target.clientTeamMemberId, level, grantedById, grantedByType },
                        update: { level, grantedById, grantedByType },
                        include: ACCESS_GRANT_INCLUDE,
                    });

        emitWorkspaceChange(collection.projectId, actor.companyId, 'access', 'updated', folder.id);
        res.json(shapeAccessGrant(grant, actor));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const revokeFolderAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const folderId = String(req.params.folderId || '');
        const grantId = String(req.params.grantId || '');
        assertGrantActorAllowed(actor);
        const { folder, collection } = await requireFolderLevel(actor, folderId, 'manage', getParamProjectId(req));

        const grant = await prisma.apiFolderAccess.findFirst({
            where: { id: grantId, folderId: folder.id },
            include: { clientTeamMember: { select: { clientId: true } } },
        });
        if (!grant) throw new ApiAccessError(404, 'Access grant not found');
        if (actor.kind === 'client' && grant.clientTeamMember?.clientId !== actor.clientId) {
            throw new ApiAccessError(403, 'API access denied');
        }

        await assertSelfRevokeKeepsManage(actor, grant, () =>
            getApiAccessLevel(
                actor,
                { collectionId: folder.collectionId, folderId: folder.id },
                { ignoreGrantId: grant.id },
            ),
        );

        await prisma.apiFolderAccess.delete({ where: { id: grant.id } });
        emitWorkspaceChange(collection.projectId, actor.companyId, 'access', 'revoked', folder.id);
        res.json({ message: 'Access grant deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

export const listDocAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const docId = String(req.params.docId || '');
        assertGrantActorAllowed(actor);
        await requireDocLevel(actor, docId, 'manage', getParamProjectId(req));

        const grants = await prisma.apiDocAccess.findMany({
            where: { docId },
            include: ACCESS_GRANT_INCLUDE,
            orderBy: { createdAt: 'asc' },
        });
        const scoped =
            actor.kind === 'client'
                ? grants.filter((g: any) => !g.userId && !g.teamId && Boolean(g.clientTeamMember) && (g.clientTeamMember.clientId === undefined || g.clientTeamMember.clientId === actor.clientId))
                : grants;
        res.json(scoped.map((g) => shapeAccessGrant(g, actor)));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const listDocAccessForActor = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const docId = String(req.params.docId || '');
        const doc = await loadDoc(docId);
        assertProjectMatch(getParamProjectId(req), doc.projectId, 'Doc');
        const level = await requireDocAccess(actor, docId, 'view');

        if (!hasLevel(level, 'manage') || actor.kind !== 'staff') {
            return res.json({ docId, level });
        }

        const grants = await prisma.apiDocAccess.findMany({
            where: { docId },
            include: ACCESS_GRANT_INCLUDE,
            orderBy: { createdAt: 'asc' },
        });
        return res.json(grants.map((g) => shapeAccessGrant(g, actor)));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const grantDocAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        assertGrantActorAllowed(actor);
        const docId = String(req.params.docId || '');
        const doc = await requireDocLevel(actor, docId, 'manage', getParamProjectId(req));

        const target = parseGrantTarget(req.body ?? {});
        const level = parseGrantLevel(req.body?.level);
        await assertGrantTargetAllowed(actor, target);
        assertSelfGrantLevelAllowed(actor, target, level);

        const grantedById = actorSubjectId(actor);
        const grantedByType = actorTypeLabel(actor);
        const grant =
            'userId' in target
                ? await prisma.apiDocAccess.upsert({
                      where: { docId_userId: { docId, userId: target.userId } },
                      create: { docId, userId: target.userId, level, grantedById, grantedByType },
                      update: { level, grantedById, grantedByType },
                      include: ACCESS_GRANT_INCLUDE,
                  })
                : 'teamId' in target
                  ? await prisma.apiDocAccess.upsert({
                        where: { docId_teamId: { docId, teamId: target.teamId } },
                        create: { docId, teamId: target.teamId, level, grantedById, grantedByType },
                        update: { level, grantedById, grantedByType },
                        include: ACCESS_GRANT_INCLUDE,
                    })
                  : await prisma.apiDocAccess.upsert({
                        where: {
                            docId_clientTeamMemberId: { docId, clientTeamMemberId: target.clientTeamMemberId },
                        },
                        create: { docId, clientTeamMemberId: target.clientTeamMemberId, level, grantedById, grantedByType },
                        update: { level, grantedById, grantedByType },
                        include: ACCESS_GRANT_INCLUDE,
                    });

        emitWorkspaceChange(doc.projectId, actor.companyId, 'access', 'updated', docId);
        res.json(shapeAccessGrant(grant, actor));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const revokeDocAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        assertGrantActorAllowed(actor);
        const docId = String(req.params.docId || '');
        const grantId = String(req.params.grantId || '');
        const doc = await requireDocLevel(actor, docId, 'manage', getParamProjectId(req));

        const grant = await prisma.apiDocAccess.findFirst({
            where: { id: grantId, docId },
            include: { clientTeamMember: { select: { clientId: true } } },
        });
        if (!grant) throw new ApiAccessError(404, 'Access grant not found');
        if (actor.kind === 'client' || actor.kind === 'client_member') {
            if (!grant.clientTeamMemberId || grant.clientTeamMember?.clientId !== actor.clientId) {
                throw new ApiAccessError(403, 'API access denied');
            }
        }

        await assertSelfRevokeKeepsManage(actor, grant, async () =>
            resolveDocAccessLevel(actor, doc, { ignoreGrantId: grant.id }),
        );

        await prisma.apiDocAccess.delete({ where: { id: grant.id } });
        emitWorkspaceChange(doc.projectId, actor.companyId, 'access', 'revoked', docId);
        res.json({ message: 'Access grant deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Per-User Workspace Tab Session Persistence (Workbench tabs, active item, env)
// ---------------------------------------------------------------------------

const SESSION_INNER_TABS = new Set([
    'params',
    'headers',
    'body',
    'auth',
    'scripts',
    'docs',
    'examples',
    'settings',
]);
const SESSION_SELECTION_KINDS = new Set(['collection', 'folder', 'request', 'doc']);

function sessionActorKey(actor: ApiActor): string {
    return `${actor.kind}:${actorSubjectId(actor)}`;
}

function isMissingSessionTableError(err: unknown): boolean {
    const code = (err as any)?.code;
    const msg = String((err as any)?.message ?? '');
    return code === 'P2021' || msg.includes('ApiWorkspaceUserSession');
}

function sanitizeWorkspaceSessionState(raw: unknown): Record<string, unknown> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new WorkspaceValidationError('session state must be an object');
    }
    const obj = raw as Record<string, unknown>;

    const openRequestTabs: Array<{ id: string; name: string; method: string }> = [];
    if (Array.isArray(obj.openRequestTabs)) {
        const seen = new Set<string>();
        for (const item of obj.openRequestTabs.slice(0, 25)) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
            const rec = item as Record<string, unknown>;
            const id = typeof rec.id === 'string' ? rec.id.trim() : '';
            if (!id || id.length > 128 || seen.has(id)) continue;
            seen.add(id);
            const rawName = typeof rec.name === 'string' ? rec.name.trim() : 'Request';
            const rawMethod = typeof rec.method === 'string' ? rec.method.toUpperCase().trim() : 'GET';
            openRequestTabs.push({
                id,
                name: rawName.slice(0, 200) || 'Request',
                method: rawMethod.slice(0, 16) || 'GET',
            });
        }
    }

    let selection: { kind: string; id: string } | null = null;
    if (obj.selection && typeof obj.selection === 'object' && !Array.isArray(obj.selection)) {
        const sel = obj.selection as Record<string, unknown>;
        const kind = typeof sel.kind === 'string' ? sel.kind : '';
        const id = typeof sel.id === 'string' ? sel.id.trim() : '';
        if (SESSION_SELECTION_KINDS.has(kind) && id && id.length <= 128) {
            selection = { kind, id };
        }
    }

    const selectedEnvId =
        typeof obj.selectedEnvId === 'string' && obj.selectedEnvId.trim()
            ? obj.selectedEnvId.trim().slice(0, 128)
            : '';

    const executionMode =
        obj.executionMode === 'browser' || obj.executionMode === 'server' ? obj.executionMode : undefined;

    const requestInnerTabs: Record<string, string> = {};
    if (obj.requestInnerTabs && typeof obj.requestInnerTabs === 'object' && !Array.isArray(obj.requestInnerTabs)) {
        for (const [k, v] of Object.entries(obj.requestInnerTabs as Record<string, unknown>).slice(0, 40)) {
            if (!k || k.length > 128 || isUnsafeKey(k)) continue;
            if (typeof v === 'string' && SESSION_INNER_TABS.has(v)) {
                requestInnerTabs[k] = v;
            }
        }
    }

    const updatedAt =
        typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt > 0
            ? obj.updatedAt
            : Date.now();

    return {
        openRequestTabs,
        selection,
        ...(selectedEnvId ? { selectedEnvId } : {}),
        ...(executionMode ? { executionMode } : {}),
        ...(Object.keys(requestInnerTabs).length > 0 ? { requestInnerTabs } : {}),
        updatedAt,
    };
}

export const getWorkspaceSession = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = getParamProjectId(req);
        if (!projectId) throw new WorkspaceValidationError('projectId is required');
        await assertProjectApiActor(actor, projectId);

        const actorKey = sessionActorKey(actor);
        try {
            const row = await prisma.apiWorkspaceUserSession.findUnique({
                where: { projectId_actorKey: { projectId, actorKey } },
                select: { state: true, updatedAt: true },
            });
            res.json({ state: row?.state ?? null, updatedAt: row?.updatedAt ?? null });
        } catch (err) {
            if (isMissingSessionTableError(err)) {
                res.json({ state: null, updatedAt: null });
                return;
            }
            throw err;
        }
    } catch (error) {
        errorResponse(res, error);
    }
};

export const putWorkspaceSession = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = getParamProjectId(req);
        if (!projectId) throw new WorkspaceValidationError('projectId is required');
        await assertProjectApiActor(actor, projectId);

        const state = sanitizeWorkspaceSessionState(req.body?.state ?? req.body);
        const actorKey = sessionActorKey(actor);

        try {
            const row = await prisma.apiWorkspaceUserSession.upsert({
                where: { projectId_actorKey: { projectId, actorKey } },
                create: { projectId, actorKey, state: state as any },
                update: { state: state as any },
                select: { state: true, updatedAt: true },
            });
            res.json({ state: row.state, updatedAt: row.updatedAt });
        } catch (err) {
            if (isMissingSessionTableError(err)) {
                res.json({ state, updatedAt: new Date().toISOString() });
                return;
            }
            throw err;
        }
    } catch (error) {
        errorResponse(res, error);
    }
};

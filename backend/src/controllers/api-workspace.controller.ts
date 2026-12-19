/**
 * API Workspace (Phase A2): collections / folders / requests CRUD + access-filtered tree.
 *
 * Access resolution har handler me api-access.service se hota hai:
 * collection -> project gate (cross-company/foreign project 404) -> required level
 * (low access 403). Folder/request endpoints pehle apni collection resolve karte
 * hain aur folder-level grant bhi consider hota hai.
 *
 * Project-scoped endpoints (list/create collection) dual actor hain: staff
 * (req.user) aur client portal (req.portalActor). Portal actor ke liye project
 * access getProjectAccess se aati hai (assertProjectApiActor ke andar).
 */

import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { ClientAuthRequest } from '../middleware/client.auth';
import { callerCanModifyProject } from './project.controller';
import {
    API_ACCESS_LEVELS,
    ApiAccessError,
    ApiAccessLevel,
    ApiActor,
    assertProjectApiActor,
    defaultDocApiAccessLevel,
    defaultStaffApiAccessLevel,
    getApiAccessLevel,
    getDocAccessLevels,
    hasLevel,
    levelRank,
    requireApiAccess,
    requireDocAccess,
    resolveApiActor,
    resolveDocAccessLevel,
} from '../services/api-access.service';
import { encryptPII } from '../utils/crypto.util';

export type ApiWorkspaceRequest = AuthRequest & ClientAuthRequest;

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;

/** Input validation failure -> 400 (access errors se alag). */
class WorkspaceValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'WorkspaceValidationError';
    }
}

type RequestNode = { id: string; name: string; method: string; myAccess: ApiAccessLevel };
type TreeNode = {
    id: string;
    name: string;
    description: string | null;
    myAccess: ApiAccessLevel;
    folders: TreeNode[];
    requests: RequestNode[];
};

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function getActor(req: ApiWorkspaceRequest): ApiActor {
    const actor = resolveApiActor(req);
    if (!actor) throw new ApiAccessError(401, 'Authentication required');
    return actor;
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
    // DB unique constraint (e.g. concurrent duplicate environment name): 409, 500 nahi.
    if (error && typeof error === 'object' && (error as any).code === 'P2002') {
        res.status(409).json({ error: 'Conflict: a record with the same unique value already exists' });
        return;
    }
    // Internals (stack/db errors) client ko kabhi nahi.
    console.error('API workspace error:', error);
    res.status(500).json({ error: 'Internal server error' });
}

function actorSubjectId(actor: ApiActor): string {
    if (actor.kind === 'staff') return actor.userId;
    if (actor.kind === 'client_member') return actor.memberId;
    return actor.clientId;
}

function requiredName(value: unknown): string {
    if (typeof value !== 'string') throw new WorkspaceValidationError('name is required');
    const name = value.trim();
    if (name.length < 1 || name.length > 200) {
        throw new WorkspaceValidationError('name must be 1-200 characters');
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
    return value;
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
    if (value.length > 2000) throw new WorkspaceValidationError('url must be at most 2000 characters');
    return value;
}

/** headers/queryParams -> array of objects; body/auth -> object. */
function optionalJson(value: unknown, field: string, kind: 'array' | 'object'): any {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (kind === 'array') {
        const valid =
            Array.isArray(value) &&
            value.every((item) => typeof item === 'object' && item !== null && !Array.isArray(item));
        if (!valid) throw new WorkspaceValidationError(`${field} must be an array of objects`);
        return value;
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
        throw new WorkspaceValidationError(`${field} must be an object`);
    }
    return value;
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

/**
 * Collection-level gate: project visibility (404 foreign/cross-company) phir
 * required level (403 kam access).
 */
async function requireCollectionLevel(actor: ApiActor, collectionId: string, level: ApiAccessLevel) {
    const collection = await loadCollection(collectionId);
    await assertProjectApiActor(actor, collection.projectId);
    return requireApiAccess(actor, collectionId, level);
}

/** Folder-level gate: folder -> collection -> project gate -> folder grant bhi. */
async function requireFolderLevel(actor: ApiActor, folderId: string, level: ApiAccessLevel) {
    const folder = await loadFolder(folderId);
    const collection = await loadCollection(folder.collectionId);
    await assertProjectApiActor(actor, collection.projectId);
    await requireApiAccess(actor, folder.collectionId, level, folder.id);
    return folder;
}

/** Request-level gate: request -> collection (folder grant inheritance ke saath). */
async function requireRequestLevel(actor: ApiActor, requestId: string, level: ApiAccessLevel) {
    const request = await loadRequest(requestId);
    const collection = await loadCollection(request.collectionId);
    await assertProjectApiActor(actor, collection.projectId);
    await requireApiAccess(actor, request.collectionId, level, request.folderId ?? undefined);
    return request;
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
    const folder = await prisma.apiFolder.findFirst({ where: { id: folderId, collectionId } });
    if (!folder) throw new WorkspaceValidationError('Folder must belong to the same collection');
}

/**
 * Project-level manage gate (environments): main client ka default manage hai;
 * staff ko project-level manage chahiye (role-based full control ya project
 * manager). Client team member ke paas project-level resource par apna access
 * nahi hota (doc grants sirf docs par lagte hain).
 */
async function requireProjectManager(actor: ApiActor, projectId: string): Promise<void> {
    await assertProjectApiActor(actor, projectId);
    if (actor.kind === 'client') return; // main client
    if (actor.kind === 'client_member') throw new ApiAccessError(403, 'API access denied');
    if (!hasLevel(await defaultStaffApiAccessLevel(actor, projectId), 'manage')) {
        throw new ApiAccessError(403, 'Access denied: You are not a manager of this project');
    }
}

// ---------------------------------------------------------------------------
// Environment helpers
// ---------------------------------------------------------------------------

const ENV_SECRET_MASK = '************';
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MAX_ENV_VARIABLES = 100;

type EnvVariable = { key: string; value: string; secret: boolean };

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
        if (seen.has(item.key)) throw new WorkspaceValidationError(`Duplicate variable key: ${item.key}`);
        seen.add(item.key);
        if (typeof item.value !== 'string') {
            throw new WorkspaceValidationError(`variables[${index}].value must be a string`);
        }
        if (typeof item.secret !== 'boolean') {
            throw new WorkspaceValidationError(`variables[${index}].secret must be a boolean`);
        }
        return { key: item.key, value: item.value, secret: item.secret };
    });
}

/**
 * Secret values encryptPII se encrypt hote hain. Incoming value empty ya
 * masked (`************`) ho to us key ki pehle wali stored value preserve
 * hoti hai (decrypt ki zaroorat nahi: ciphertext wapas store hota hai).
 */
function toStoredEnvVariables(incoming: EnvVariable[], existing: unknown): EnvVariable[] {
    const previous = Array.isArray(existing) ? (existing as any[]) : [];
    return incoming.map((variable) => {
        if (!variable.secret) return { key: variable.key, value: variable.value, secret: false };

        if (variable.value !== '' && variable.value !== ENV_SECRET_MASK) {
            return { key: variable.key, value: String(encryptPII(variable.value) ?? ''), secret: true };
        }

        const match = previous.find((item) => item && item.key === variable.key);
        const preserved =
            typeof match?.value === 'string' && match.value !== ''
                ? match.value
                : String(encryptPII(variable.value) ?? '');
        return { key: variable.key, value: preserved, secret: true };
    });
}

function maskEnvVariables(variables: unknown): EnvVariable[] {
    if (!Array.isArray(variables)) return [];
    return variables.map((item: any) => ({
        key: typeof item?.key === 'string' ? item.key : '',
        value: item?.secret ? ENV_SECRET_MASK : typeof item?.value === 'string' ? item.value : '',
        secret: Boolean(item?.secret),
    }));
}

function maskEnvironment(environment: { id: string; name: string; isActive: boolean; variables: unknown }) {
    return {
        id: environment.id,
        name: environment.name,
        isActive: environment.isActive,
        variables: maskEnvVariables(environment.variables),
    };
}

async function loadEnvironment(envId: string) {
    const environment = await prisma.apiEnvironment.findFirst({ where: { id: envId } });
    if (!environment) throw new ApiAccessError(404, 'Environment not found');
    return environment;
}

async function assertEnvironmentNameFree(projectId: string, name: string, excludeId?: string): Promise<void> {
    const existing = await prisma.apiEnvironment.findFirst({ where: { projectId, name }, select: { id: true } });
    if (existing && existing.id !== excludeId) {
        throw new ApiAccessError(409, 'Environment name already exists in this project');
    }
}

// ---------------------------------------------------------------------------
// Docs helpers
// ---------------------------------------------------------------------------

const MAX_DOC_CONTENT = 200000;
const MAX_DOC_CHAIN_DEPTH = 20;
const MAX_DOC_TREE_DEPTH = 50;

type DocNode = {
    id: string;
    title: string;
    parentId: string | null;
    order: number;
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

/**
 * Naya parent same project ka ho aur cycle na bane: parent se upar walk karke
 * agar docId mil jaye to 400. Depth cap corrupt data par bhi bounded rakhta hai.
 */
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
}

function buildDocTree(
    rows: Array<{ id: string; title: string; parentId: string | null; order: number }>,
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
                    myAccess: levels?.get(row.id) ?? null,
                    children: build(row.id, depth + 1),
                };
            });
    };

    return build(null, 0);
}

// ---------------------------------------------------------------------------
// Auth masking (request detail)
// ---------------------------------------------------------------------------

const AUTH_SECRET_MASK = '************';
const AUTH_SECRET_FIELDS = ['token', 'password', 'secret', 'clientSecret', 'accessToken', 'refreshToken'] as const;
const SENSITIVE_HEADER_PATTERN = /authorization|cookie|token|secret|key|password/i;

/** Auth object ke secret field names (type-specific + known names). */
function authSecretFields(auth: Record<string, any>): Set<string> {
    const fields = new Set<string>();
    const rawType = typeof auth.type === 'string' ? auth.type : typeof auth.authType === 'string' ? auth.authType : '';
    const type = rawType.toLowerCase().replace(/[-_]/g, '');

    if (type === 'bearer') fields.add('token');
    else if (type === 'basic') fields.add('password');
    else if (type === 'apikey') fields.add('value');
    else if (type === 'oauth2') {
        fields.add('accessToken');
        fields.add('refreshToken');
        fields.add('clientSecret');
    }

    for (const field of AUTH_SECRET_FIELDS) fields.add(field);
    return fields;
}

/**
 * Request auth object me secret values mask karta hai (bearer token, basic
 * password, api-key value, oauth tokens). Stored auth kabhi encrypted string
 * bhi ho sakta hai (legacy) - wo bhi mask hota hai, ciphertext echo nahi.
 */
function maskAuth(auth: unknown): any {
    if (typeof auth === 'string') return AUTH_SECRET_MASK;
    if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return auth ?? null;

    const copy: Record<string, any> = { ...(auth as Record<string, any>) };
    for (const field of authSecretFields(copy)) {
        if (typeof copy[field] === 'string' && copy[field]) copy[field] = AUTH_SECRET_MASK;
    }
    return copy;
}

/** Sensitive header values mask (array [{key,value}] ya object map). */
function maskHeaders(headers: unknown): unknown {
    if (Array.isArray(headers)) {
        return headers.map((item) => {
            if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
            const row = { ...(item as Record<string, any>) };
            if (
                typeof row.key === 'string' &&
                SENSITIVE_HEADER_PATTERN.test(row.key) &&
                typeof row.value === 'string' &&
                row.value
            ) {
                row.value = AUTH_SECRET_MASK;
            }
            return row;
        });
    }
    if (headers && typeof headers === 'object') {
        const out: Record<string, any> = {};
        for (const [key, value] of Object.entries(headers as Record<string, any>)) {
            out[key] = SENSITIVE_HEADER_PATTERN.test(key) && typeof value === 'string' && value ? AUTH_SECRET_MASK : value;
        }
        return out;
    }
    return headers;
}

/** Har request response isi shape se jata hai: auth + sensitive headers masked. */
function shapeRequestForResponse(row: any): any {
    if (!row || typeof row !== 'object') return row;
    return { ...row, auth: maskAuth(row.auth), headers: maskHeaders(row.headers) };
}

/** Secret field ko encryptPII se encrypt (already encrypted value dobara nahi). */
function encryptSecretValue(value: unknown): unknown {
    if (typeof value !== 'string' || !value || value.startsWith('enc:')) return value;
    return encryptPII(value) ?? value;
}

/** Auth ke secret fields encrypt; structure as-is rehta hai. */
function encryptAuthSecrets(auth: unknown): unknown {
    if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return auth;
    const copy: Record<string, any> = { ...(auth as Record<string, any>) };
    for (const field of authSecretFields(copy)) {
        copy[field] = encryptSecretValue(copy[field]);
    }
    return copy;
}

/** Headers array me sensitive header values encrypt; baaki as-is. */
function encryptRequestHeaders(headers: unknown): unknown {
    if (!Array.isArray(headers)) return headers;
    return headers.map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
        const row = { ...(item as Record<string, any>) };
        if (typeof row.key === 'string' && SENSITIVE_HEADER_PATTERN.test(row.key)) {
            row.value = encryptSecretValue(row.value);
        }
        return row;
    });
}

// ---------------------------------------------------------------------------
// Tree
// ---------------------------------------------------------------------------

function highestLevel(levels: Array<ApiAccessLevel | null>): ApiAccessLevel {
    let best: ApiAccessLevel = 'view';
    for (const level of levels) {
        if (level && levelRank(level) > levelRank(best)) best = level;
    }
    return best;
}

function buildRequestNodes(
    rows: Array<{ id: string; name: string; method: string }>,
    access: ApiAccessLevel | null,
): RequestNode[] {
    if (!access) return [];
    return rows.map((row) => ({ id: row.id, name: row.name, method: row.method, myAccess: access }));
}

/**
 * Nested folders recursively. Ek folder tab include hota hai jab uska apna access
 * ho YA uske andar koi visible descendant ho (container). Container ka myAccess
 * tab visible descendants ka highest level hota hai.
 */
async function buildFolderNodes(
    collectionId: string,
    parentId: string | null,
    allFolders: Array<{ id: string; parentId: string | null; name: string; description: string | null }>,
    allRequests: Array<{ id: string; folderId: string | null; name: string; method: string }>,
    levelFor: (collectionId: string, folderId?: string) => Promise<ApiAccessLevel | null>,
): Promise<TreeNode[]> {
    const nodes: TreeNode[] = [];

    for (const folder of allFolders.filter((candidate) => (candidate.parentId ?? null) === parentId)) {
        const folderLevel = await levelFor(collectionId, folder.id);
        const children = await buildFolderNodes(collectionId, folder.id, allFolders, allRequests, levelFor);
        const requestNodes = buildRequestNodes(
            allRequests.filter((request) => request.folderId === folder.id),
            folderLevel,
        );

        if (folderLevel === null && children.length === 0 && requestNodes.length === 0) continue;

        nodes.push({
            id: folder.id,
            name: folder.name,
            description: folder.description ?? null,
            myAccess:
                folderLevel ??
                highestLevel([...children.map((child) => child.myAccess), ...requestNodes.map((node) => node.myAccess)]),
            folders: children,
            requests: requestNodes,
        });
    }

    return nodes;
}

// ---------------------------------------------------------------------------
// Project-scoped: GET/POST /api/projects/:id/api/collections
// ---------------------------------------------------------------------------

export const listProjectCollections = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await assertProjectApiActor(actor, projectId);

        const collections = await prisma.apiCollection.findMany({
            where: { projectId },
            orderBy: { order: 'asc' },
        });
        const collectionIds = collections.map((collection) => collection.id);
        const folders = collectionIds.length
            ? await prisma.apiFolder.findMany({
                  where: { collectionId: { in: collectionIds } },
                  orderBy: { order: 'asc' },
              })
            : [];
        const requests = collectionIds.length
            ? await prisma.apiRequest.findMany({
                  where: { collectionId: { in: collectionIds } },
                  orderBy: { order: 'asc' },
              })
            : [];

        // Ek hi collection/folder ka level ek baar resolve hota hai (requests inherit karte hain).
        const levelCache = new Map<string, ApiAccessLevel | null>();
        const levelFor = async (collectionId: string, folderId?: string) => {
            const key = `${collectionId}:${folderId ?? ''}`;
            if (!levelCache.has(key)) {
                levelCache.set(key, await getApiAccessLevel(actor, { collectionId, folderId }));
            }
            return levelCache.get(key) ?? null;
        };

        const tree: TreeNode[] = [];
        for (const collection of collections) {
            const collectionLevel = await levelFor(collection.id);
            const collectionFolders = folders.filter((folder) => folder.collectionId === collection.id);
            const collectionRequests = requests.filter((request) => request.collectionId === collection.id);

            const folderNodes = await buildFolderNodes(
                collection.id,
                null,
                collectionFolders,
                collectionRequests,
                levelFor,
            );
            const requestNodes = buildRequestNodes(
                collectionRequests.filter((request) => !request.folderId),
                collectionLevel,
            );

            if (collectionLevel === null && folderNodes.length === 0 && requestNodes.length === 0) continue;

            tree.push({
                id: collection.id,
                name: collection.name,
                description: collection.description ?? null,
                myAccess:
                    collectionLevel ??
                    highestLevel([
                        ...folderNodes.map((folder) => folder.myAccess),
                        ...requestNodes.map((node) => node.myAccess),
                    ]),
                folders: folderNodes,
                requests: requestNodes,
            });
        }

        res.json(tree);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const createProjectCollection = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await assertProjectApiActor(actor, projectId);

        // Defaults: main client = manage, staff project manager = manage,
        // client team member = koi access nahi. Isliye extra grant row nahi banti.
        if (actor.kind === 'client_member') throw new ApiAccessError(403, 'API access denied');
        if (actor.kind === 'staff' && !(await callerCanModifyProject(req, projectId, 'update'))) {
            throw new ApiAccessError(403, 'Access denied: You are not a manager of this project');
        }

        const name = requiredName(req.body?.name);
        const description = optionalString(req.body?.description, 'description');
        const order = await nextCollectionOrder(projectId);

        const collection = await prisma.apiCollection.create({
            data: {
                projectId,
                name,
                description: description ?? null,
                order,
                createdById: actorSubjectId(actor),
            },
        });

        res.status(201).json(collection);
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Collections: PUT/DELETE /api/api-workspace/collections/:collectionId
// ---------------------------------------------------------------------------

export const updateCollection = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        // Spec: manage = collection/folder edit/delete (edit sirf requests ke liye).
        await requireCollectionLevel(actor, collectionId, 'manage');

        const data: Record<string, any> = {};
        if (req.body?.name !== undefined) data.name = requiredName(req.body.name);
        if (req.body?.description !== undefined) {
            data.description = optionalString(req.body.description, 'description');
        }
        if (req.body?.documentation !== undefined) {
            data.documentation = optionalString(req.body.documentation, 'documentation');
        }

        const updated = await prisma.apiCollection.update({ where: { id: collectionId }, data });
        res.json(updated);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const deleteCollection = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        await requireCollectionLevel(actor, collectionId, 'manage');

        // Cascading delete guard: only an empty collection may be removed without force.
        const [folders, requests] = await Promise.all([
            prisma.apiFolder.count({ where: { collectionId } }),
            prisma.apiRequest.count({ where: { collectionId } }),
        ]);
        const force = String(req.query?.force ?? '') === 'true';
        if (!force && (folders > 0 || requests > 0)) {
            throw new ApiAccessError(
                409,
                `Collection is not empty (${folders} folder(s), ${requests} request(s)). Delete its contents first, or retry with force=true.`
            );
        }

        await prisma.apiCollection.delete({ where: { id: collectionId } });
        res.json({ message: 'Collection deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------

export const createFolder = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        const collection = await loadCollection(collectionId);
        await assertProjectApiActor(actor, collection.projectId);

        const parentId = optionalId(req.body?.parentId, 'parentId');
        if (parentId) await assertFolderInCollection(parentId, collectionId);

        await requireApiAccess(actor, collectionId, 'edit', parentId ?? undefined);

        const name = requiredName(req.body?.name);
        const description = optionalString(req.body?.description, 'description');
        const documentation = optionalString(req.body?.documentation, 'documentation');
        const order = await nextFolderOrder(collectionId, parentId ?? null);

        const folder = await prisma.apiFolder.create({
            data: {
                collectionId,
                parentId: parentId ?? null,
                name,
                description: description ?? null,
                documentation: documentation ?? null,
                order,
            },
        });

        res.status(201).json(folder);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const updateFolder = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const folderId = String(req.params.folderId || '');
        // Sharing spec: folder create/update = edit, folder delete = manage.
        await requireFolderLevel(actor, folderId, 'edit');

        const data: Record<string, any> = {};
        if (req.body?.name !== undefined) data.name = requiredName(req.body.name);
        if (req.body?.description !== undefined) {
            data.description = optionalString(req.body.description, 'description');
        }
        if (req.body?.documentation !== undefined) {
            data.documentation = optionalString(req.body.documentation, 'documentation');
        }

        const updated = await prisma.apiFolder.update({ where: { id: folderId }, data });
        res.json(updated);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const deleteFolder = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const folderId = String(req.params.folderId || '');
        await requireFolderLevel(actor, folderId, 'manage');

        // Cascading delete guard: only an empty folder may be removed without force.
        const [subfolders, requests] = await Promise.all([
            prisma.apiFolder.count({ where: { parentId: folderId } }),
            prisma.apiRequest.count({ where: { folderId } }),
        ]);
        const force = String(req.query?.force ?? '') === 'true';
        if (!force && (subfolders > 0 || requests > 0)) {
            throw new ApiAccessError(
                409,
                `Folder is not empty (${subfolders} subfolder(s), ${requests} request(s)). Delete its contents first, or retry with force=true.`
            );
        }

        await prisma.apiFolder.delete({ where: { id: folderId } });
        res.json({ message: 'Folder deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

function buildRequestData(body: any, partial: boolean): Record<string, any> {
    const data: Record<string, any> = {};

    if (!partial || body?.name !== undefined) data.name = requiredName(body?.name);

    const method = validateMethod(body?.method);
    if (method !== undefined) data.method = method;
    else if (!partial) data.method = 'GET';

    const url = validateUrl(body?.url);
    if (url !== undefined) data.url = url;
    else if (!partial) data.url = '';

    // Sensitive values at rest encrypted (response me masked, execution me decrypted).
    const headers = optionalJson(body?.headers, 'headers', 'array');
    if (headers !== undefined) data.headers = encryptRequestHeaders(headers);

    const queryParams = optionalJson(body?.queryParams, 'queryParams', 'array');
    if (queryParams !== undefined) data.queryParams = queryParams;

    const requestBody = optionalJson(body?.body, 'body', 'object');
    if (requestBody !== undefined) data.body = requestBody;

    const auth = optionalJson(body?.auth, 'auth', 'object');
    if (auth !== undefined) data.auth = encryptAuthSecrets(auth);

    const documentation = optionalString(body?.documentation, 'documentation');
    if (documentation !== undefined) data.documentation = documentation;

    return data;
}

export const createRequest = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        const collection = await loadCollection(collectionId);
        await assertProjectApiActor(actor, collection.projectId);

        const folderId = optionalId(req.body?.folderId, 'folderId');
        if (folderId) await assertFolderInCollection(folderId, collectionId);

        await requireApiAccess(actor, collectionId, 'edit', folderId ?? undefined);

        const data = buildRequestData(req.body ?? {}, false);
        const order = await nextRequestOrder(collectionId, folderId ?? null);

        const request = await prisma.apiRequest.create({
            data: { ...data, collectionId, folderId: folderId ?? null, order } as any,
        });

        res.status(201).json(shapeRequestForResponse(request));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const updateRequest = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const requestId = String(req.params.requestId || '');
        const request = await requireRequestLevel(actor, requestId, 'edit');

        const data = buildRequestData(req.body ?? {}, true);

        const folderId = optionalId(req.body?.folderId, 'folderId');
        if (folderId !== undefined) {
            if (folderId) {
                await assertFolderInCollection(folderId, request.collectionId);
                await requireApiAccess(actor, request.collectionId, 'edit', folderId);
            }
            data.folderId = folderId ?? null;
        }

        const updated = await prisma.apiRequest.update({ where: { id: requestId }, data });
        res.json(shapeRequestForResponse(updated));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const deleteRequest = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const requestId = String(req.params.requestId || '');
        await requireRequestLevel(actor, requestId, 'manage');

        await prisma.apiRequest.delete({ where: { id: requestId } });
        res.json({ message: 'Request deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

export const duplicateRequest = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const requestId = String(req.params.requestId || '');
        const request = await requireRequestLevel(actor, requestId, 'edit');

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
                body: request.body ?? undefined,
                auth: request.auth ?? undefined,
                documentation: request.documentation ?? undefined,
                order,
            },
        });

        res.status(201).json(shapeRequestForResponse(copy));
    } catch (error) {
        errorResponse(res, error);
    }
};

/** Full request detail (view level) with auth/header secret values masked. */
export const getRequestDetail = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const requestId = String(req.params.requestId || '');
        const request = await requireRequestLevel(actor, requestId, 'view');

        res.json(shapeRequestForResponse(request));
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Environments
// ---------------------------------------------------------------------------

/** GET /api/projects/:id/api/environments - project access; secrets masked. */
export const listProjectEnvironments = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await assertProjectApiActor(actor, projectId);

        const environments = await prisma.apiEnvironment.findMany({
            where: { projectId },
            orderBy: { createdAt: 'asc' },
        });

        res.json(environments.map(maskEnvironment));
    } catch (error) {
        errorResponse(res, error);
    }
};

/**
 * POST /api/api-workspace/environments
 * Body me projectId (env collectionless hai). Editor: staff manager / main client.
 */
export const createEnvironment = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        // Portal route project id path me deta hai: body ka projectId scope ke liye kabhi trust nahi hota.
        const paramProjectId =
            typeof req.params?.id === 'string' && req.params.id ? req.params.id : undefined;
        const projectId = paramProjectId ?? optionalId(req.body?.projectId, 'projectId');
        if (!projectId) throw new WorkspaceValidationError('projectId is required');
        await requireProjectManager(actor, projectId);

        const name = requiredName(req.body?.name);
        const variables = req.body?.variables === undefined ? [] : validateEnvVariables(req.body.variables);
        await assertEnvironmentNameFree(projectId, name);

        const environment = await prisma.apiEnvironment.create({
            data: {
                projectId,
                name,
                variables: toStoredEnvVariables(variables, []) as any,
                isActive: false,
            },
        });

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
        await requireProjectManager(actor, environment.projectId);

        const data: Record<string, any> = {};

        if (req.body?.name !== undefined) {
            const name = requiredName(req.body.name);
            await assertEnvironmentNameFree(environment.projectId, name, envId);
            data.name = name;
        }

        if (req.body?.variables !== undefined) {
            const incoming = validateEnvVariables(req.body.variables);
            data.variables = toStoredEnvVariables(incoming, environment.variables);
        }

        const updated = await prisma.apiEnvironment.update({ where: { id: envId }, data });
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
        await requireProjectManager(actor, environment.projectId);

        await prisma.apiEnvironment.delete({ where: { id: envId } });
        res.json({ message: 'Environment deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

/** Ek environment activate: baaki sab isActive false, ye true. */
export const activateEnvironment = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const envId = String(req.params.envId || '');
        const environment = await loadEnvironment(envId);
        await requireProjectManager(actor, environment.projectId);

        // Deactivate + activate ek transaction me: kabhi do active env na rahein
        // aur failure par purana active environment bhi na khoye.
        const updated = await prisma.$transaction(async (tx) => {
            await tx.apiEnvironment.updateMany({
                where: { projectId: environment.projectId, isActive: true },
                data: { isActive: false },
            });
            return tx.apiEnvironment.update({ where: { id: envId }, data: { isActive: true } });
        });

        res.json(maskEnvironment(updated));
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Docs
// ---------------------------------------------------------------------------

/**
 * Doc-level gate: doc load (404 unknown) + project gate (404 cross-company) +
 * effective level (403 kam access). Doc grants collection/folder se inherit
 * nahi hote (docs project-level tree me hain).
 */
async function requireDocLevel(actor: ApiActor, docId: string, level: ApiAccessLevel) {
    const doc = await loadDoc(docId);
    await requireDocAccess(actor, docId, level);
    return doc;
}

/** GET /api/projects/:id/api/docs - docs tree (metadata only; content detail route se). */
export const listProjectDocs = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = String(req.params.id || '');
        await assertProjectApiActor(actor, projectId);

        const docs = await prisma.apiDoc.findMany({ where: { projectId }, orderBy: { order: 'asc' } });
        const levels = await getDocAccessLevels(
            actor,
            projectId,
            docs.map((doc) => doc.id),
        );

        // Inaccessible docs hidden. Ancestor sirf container ke roop me rehta hai
        // jab uske andar koi visible descendant ho, taaki visible doc tree se na gire.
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

        if (parentId) {
            const parent = await loadDoc(parentId);
            if (parent.projectId !== projectId) {
                throw new WorkspaceValidationError('Parent doc must belong to the same project');
            }
            await assertDocParentSafe(parentId, null, projectId);
            await requireDocAccess(actor, parentId, 'edit');
        } else {
            // Root doc ka koi parent nahi: project-level doc default chalta hai
            // (project member view = denied, main client/manager manage = allowed).
            const level = await defaultDocApiAccessLevel(actor, projectId);
            if (!hasLevel(level, 'edit')) throw new ApiAccessError(403, 'API access denied');
        }

        const order = optionalOrder(req.body?.order) ?? (await nextDocOrder(projectId, parentId));

        const doc = await prisma.apiDoc.create({ data: { projectId, parentId, title, content, order } });
        res.status(201).json(doc);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const getDoc = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const docId = String(req.params.docId || '');
        const doc = await requireDocLevel(actor, docId, 'view');

        res.json(doc);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const updateDoc = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const docId = String(req.params.docId || '');
        const doc = await requireDocLevel(actor, docId, 'edit');

        const data: Record<string, any> = {};

        if (req.body?.title !== undefined) data.title = requiredTitle(req.body.title);
        if (req.body?.content !== undefined) {
            data.content = optionalString(req.body.content, 'content', MAX_DOC_CONTENT) ?? '';
        }
        if (req.body?.order !== undefined) data.order = optionalOrder(req.body.order);
        if (req.body?.parentId !== undefined) {
            const parentId = optionalId(req.body.parentId, 'parentId') ?? null;
            if (parentId) {
                await assertDocParentSafe(parentId, docId, doc.projectId);
                // Naya parent bhi edit-level hona chahiye (invisible parent me move nahi).
                await requireDocAccess(actor, parentId, 'edit');
            }
            data.parentId = parentId;
        }

        const updated = await prisma.apiDoc.update({ where: { id: docId }, data });
        res.json(updated);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const deleteDoc = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const docId = String(req.params.docId || '');
        await requireDocLevel(actor, docId, 'manage');

        await prisma.apiDoc.delete({ where: { id: docId } });
        res.json({ message: 'Doc deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Access grants (collection + folder): sirf manage level actor
// ---------------------------------------------------------------------------

const ACCESS_GRANT_INCLUDE = {
    user: { select: { id: true, firstName: true, lastName: true, email: true } },
    clientTeamMember: { select: { id: true, name: true, email: true } },
};

type GrantTarget = { userId: string } | { clientTeamMemberId: string };

/** Body se exactly ek target (userId ya clientTeamMemberId); dono/koi nahi = 400. */
function parseGrantTarget(body: any): GrantTarget {
    const userId = optionalId(body?.userId, 'userId');
    const clientTeamMemberId = optionalId(body?.clientTeamMemberId, 'clientTeamMemberId');

    const hasUser = userId !== undefined && userId !== null;
    const hasMember = clientTeamMemberId !== undefined && clientTeamMemberId !== null;

    if (hasUser === hasMember) {
        throw new WorkspaceValidationError('Exactly one of userId or clientTeamMemberId is required');
    }
    return hasUser ? { userId: userId as string } : { clientTeamMemberId: clientTeamMemberId as string };
}

function parseGrantLevel(value: unknown): ApiAccessLevel {
    if (typeof value !== 'string' || !(API_ACCESS_LEVELS as readonly string[]).includes(value)) {
        throw new WorkspaceValidationError(`level must be one of ${API_ACCESS_LEVELS.join(', ')}`);
    }
    return value as ApiAccessLevel;
}

/** Client team member khud grants manage nahi kar sakta (main client/staff only). */
function assertGrantActorAllowed(actor: ApiActor): void {
    if (actor.kind === 'client_member') throw new ApiAccessError(403, 'API access denied');
}

/** Target same company ka ho (user.companyId / member.companyId), warna 400. */
async function assertGrantTargetAllowed(actor: ApiActor, target: GrantTarget): Promise<void> {
    // Portal actors (main client ya team member) sirf apni hi client team ko grant
    // kar sakte hain; staff users ke grants staff surfaces par hote hain.
    const clientActor = actor.kind === 'client' || actor.kind === 'client_member';

    if ('userId' in target) {
        if (clientActor) {
            throw new WorkspaceValidationError('Only client team members can be granted from the portal');
        }
        const user = await prisma.user.findFirst({
            where: { id: target.userId, companyId: actor.companyId },
            select: { id: true },
        });
        if (!user) throw new WorkspaceValidationError('Target user must belong to your company');
        return;
    }

    const member = await prisma.clientTeamMember.findFirst({
        where: { id: target.clientTeamMemberId },
        select: { id: true, companyId: true, clientId: true },
    });
    if (!member || member.companyId !== actor.companyId) {
        throw new WorkspaceValidationError('Target team member must belong to your company');
    }
    if (clientActor && member.clientId !== actor.clientId) {
        throw new WorkspaceValidationError('Target team member must belong to your client');
    }
}

/** Public grant shape: internal ids/relations chhod kar sirf spec ke fields. */
function shapeAccessGrant(row: any) {
    const shaped: Record<string, any> = { id: row.id, level: row.level, createdAt: row.createdAt };

    if (row.userId) shaped.userId = row.userId;
    if (row.user) {
        shaped.user = {
            id: row.user.id,
            firstName: row.user.firstName,
            lastName: row.user.lastName,
            email: row.user.email,
        };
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

const SELF_DOWNGRADE_MESSAGE = 'You cannot lower your own access below manage. Ask another manager to change it.';

/** Grant identity actor khud hai? Staff = userId; portal team member = clientTeamMemberId. */
function isSelfGrant(
    actor: ApiActor,
    grant: { userId?: string | null; clientTeamMemberId?: string | null },
): boolean {
    if (actor.kind === 'staff') return !!grant.userId && grant.userId === actor.userId;
    if (actor.kind === 'client_member') {
        return !!grant.clientTeamMemberId && grant.clientTeamMemberId === actor.memberId;
    }
    return false; // main client ka koi grant identity nahi hoti
}

/**
 * Footgun guard: khud ka access manage se neeche girana reject (warna actor khud
 * us target ko dobara manage nahi kar payega). Doosri identities par koi rok nahi.
 */
function assertSelfGrantLevelAllowed(actor: ApiActor, target: GrantTarget, level: ApiAccessLevel): void {
    const identity = 'userId' in target ? { userId: target.userId } : { clientTeamMemberId: target.clientTeamMemberId };
    if (isSelfGrant(actor, identity) && !hasLevel(level, 'manage')) {
        throw new WorkspaceValidationError(SELF_DOWNGRADE_MESSAGE);
    }
}

/** Revoke se pehle: grant hatne ke baad ka level manage se neeche girta ho to reject. */
async function assertSelfRevokeKeepsManage(
    actor: ApiActor,
    grant: { id: string; userId?: string | null; clientTeamMemberId?: string | null },
    levelAfterRemoval: () => Promise<ApiAccessLevel | null>,
): Promise<void> {
    if (!isSelfGrant(actor, grant)) return;
    if (!hasLevel(await levelAfterRemoval(), 'manage')) {
        throw new WorkspaceValidationError(SELF_DOWNGRADE_MESSAGE);
    }
}

// ---- Collection grants ----------------------------------------------------

export const listCollectionAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        await requireCollectionLevel(actor, collectionId, 'manage');

        const grants = await prisma.apiCollectionAccess.findMany({
            where: { collectionId },
            include: ACCESS_GRANT_INCLUDE,
            orderBy: { createdAt: 'asc' },
        });
        res.json(grants.map(shapeAccessGrant));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const grantCollectionAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        await requireCollectionLevel(actor, collectionId, 'manage');
        assertGrantActorAllowed(actor);

        const target = parseGrantTarget(req.body ?? {});
        const level = parseGrantLevel(req.body?.level);
        await assertGrantTargetAllowed(actor, target);
        assertSelfGrantLevelAllowed(actor, target, level);

        const grantedById = actorSubjectId(actor);
        const grant =
            'userId' in target
                ? await prisma.apiCollectionAccess.upsert({
                      where: { collectionId_userId: { collectionId, userId: target.userId } },
                      create: { collectionId, userId: target.userId, level, grantedById },
                      update: { level, grantedById },
                  })
                : await prisma.apiCollectionAccess.upsert({
                      where: {
                          collectionId_clientTeamMemberId: {
                              collectionId,
                              clientTeamMemberId: target.clientTeamMemberId,
                          },
                      },
                      create: { collectionId, clientTeamMemberId: target.clientTeamMemberId, level, grantedById },
                      update: { level, grantedById },
                  });

        res.json(grant);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const revokeCollectionAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = String(req.params.collectionId || '');
        const grantId = String(req.params.grantId || '');
        await requireCollectionLevel(actor, collectionId, 'manage');

        const grant = await prisma.apiCollectionAccess.findFirst({ where: { id: grantId, collectionId } });
        if (!grant) throw new ApiAccessError(404, 'Access grant not found');

        await assertSelfRevokeKeepsManage(actor, grant, () =>
            getApiAccessLevel(actor, { collectionId }, { ignoreGrantId: grant.id }),
        );

        await prisma.apiCollectionAccess.delete({ where: { id: grant.id } });
        res.json({ message: 'Access grant deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---- Folder grants --------------------------------------------------------

export const listFolderAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const folderId = String(req.params.folderId || '');
        const folder = await requireFolderLevel(actor, folderId, 'manage');

        const grants = await prisma.apiFolderAccess.findMany({
            where: { folderId: folder.id },
            include: ACCESS_GRANT_INCLUDE,
            orderBy: { createdAt: 'asc' },
        });
        res.json(grants.map(shapeAccessGrant));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const grantFolderAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const folderId = String(req.params.folderId || '');
        const folder = await requireFolderLevel(actor, folderId, 'manage');
        assertGrantActorAllowed(actor);

        const target = parseGrantTarget(req.body ?? {});
        const level = parseGrantLevel(req.body?.level);
        await assertGrantTargetAllowed(actor, target);
        assertSelfGrantLevelAllowed(actor, target, level);

        const grantedById = actorSubjectId(actor);
        const grant =
            'userId' in target
                ? await prisma.apiFolderAccess.upsert({
                      where: { folderId_userId: { folderId: folder.id, userId: target.userId } },
                      create: { folderId: folder.id, userId: target.userId, level, grantedById },
                      update: { level, grantedById },
                  })
                : await prisma.apiFolderAccess.upsert({
                      where: {
                          folderId_clientTeamMemberId: {
                              folderId: folder.id,
                              clientTeamMemberId: target.clientTeamMemberId,
                          },
                      },
                      create: { folderId: folder.id, clientTeamMemberId: target.clientTeamMemberId, level, grantedById },
                      update: { level, grantedById },
                  });

        res.json(grant);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const revokeFolderAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const folderId = String(req.params.folderId || '');
        const grantId = String(req.params.grantId || '');
        const folder = await requireFolderLevel(actor, folderId, 'manage');

        const grant = await prisma.apiFolderAccess.findFirst({ where: { id: grantId, folderId: folder.id } });
        if (!grant) throw new ApiAccessError(404, 'Access grant not found');

        await assertSelfRevokeKeepsManage(actor, grant, () =>
            getApiAccessLevel(
                actor,
                { collectionId: folder.collectionId, folderId: folder.id },
                { ignoreGrantId: grant.id },
            ),
        );

        await prisma.apiFolderAccess.delete({ where: { id: grant.id } });
        res.json({ message: 'Access grant deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---- Doc grants -----------------------------------------------------------

export const listDocAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const docId = String(req.params.docId || '');
        await requireDocLevel(actor, docId, 'manage');

        const grants = await prisma.apiDocAccess.findMany({
            where: { docId },
            include: ACCESS_GRANT_INCLUDE,
            orderBy: { createdAt: 'asc' },
        });
        res.json(grants.map(shapeAccessGrant));
    } catch (error) {
        errorResponse(res, error);
    }
};

/**
 * Portal GET: manage (main client / manage grant) ko full grant list, baaki
 * member ko sirf apna effective level (view-level self read).
 */
export const listDocAccessForActor = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const docId = String(req.params.docId || '');
        const level = await requireDocAccess(actor, docId, 'view');

        if (!hasLevel(level, 'manage')) {
            return res.json({ docId, level });
        }

        const grants = await prisma.apiDocAccess.findMany({
            where: { docId },
            include: ACCESS_GRANT_INCLUDE,
            orderBy: { createdAt: 'asc' },
        });
        return res.json(grants.map(shapeAccessGrant));
    } catch (error) {
        errorResponse(res, error);
    }
};

export const grantDocAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const docId = String(req.params.docId || '');
        await requireDocLevel(actor, docId, 'manage');

        const target = parseGrantTarget(req.body ?? {});
        const level = parseGrantLevel(req.body?.level);
        await assertGrantTargetAllowed(actor, target);
        assertSelfGrantLevelAllowed(actor, target, level);

        const grantedById = actorSubjectId(actor);
        const grant =
            'userId' in target
                ? await prisma.apiDocAccess.upsert({
                      where: { docId_userId: { docId, userId: target.userId } },
                      create: { docId, userId: target.userId, level, grantedById },
                      update: { level, grantedById },
                  })
                : await prisma.apiDocAccess.upsert({
                      where: {
                          docId_clientTeamMemberId: { docId, clientTeamMemberId: target.clientTeamMemberId },
                      },
                      create: { docId, clientTeamMemberId: target.clientTeamMemberId, level, grantedById },
                      update: { level, grantedById },
                  });

        res.json(grant);
    } catch (error) {
        errorResponse(res, error);
    }
};

export const revokeDocAccess = async (req: ApiWorkspaceRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const docId = String(req.params.docId || '');
        const grantId = String(req.params.grantId || '');
        await requireDocLevel(actor, docId, 'manage');

        const grant = await prisma.apiDocAccess.findFirst({ where: { id: grantId, docId } });
        if (!grant) throw new ApiAccessError(404, 'Access grant not found');

        const doc = await prisma.apiDoc.findFirst({ where: { id: docId }, select: { id: true, projectId: true } });
        await assertSelfRevokeKeepsManage(actor, grant, async () =>
            doc ? resolveDocAccessLevel(actor, doc, { ignoreGrantId: grant.id }) : null,
        );

        await prisma.apiDocAccess.delete({ where: { id: grant.id } });
        res.json({ message: 'Access grant deleted' });
    } catch (error) {
        errorResponse(res, error);
    }
};

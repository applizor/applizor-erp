/**
 * API Workspace (Phase A7): Postman Collection v2.1 import / export.
 *
 * Ye file naye routes (`/api/api-workspace/import-postman`,
 * `/export-postman`, `/import-postman-environment`) handle karti hai. Existing
 * api-workspace.controller se helpers duplicate hain (chhote hain) taaki A6 ka
 * concurrent kaam is file se touch na ho.
 *
 * Import rules:
 * - Input: multipart file (max 5MB) ya raw JSON body.
 * - `item[]` recursive: jisme `item` array hai -> folder, jisme `request` hai -> request.
 * - Limits: max 500 requests (zyada -> 400), folder nesting max 10 levels.
 * - Invalid entries skip hoti hain aur `warnings[]` me report hoti hain.
 * - Collection + folders + requests ek transaction me banti hain (per collection).
 *
 * Export: collection ka Postman v2.1 JSON (`info` + `item` tree). Environment
 * variables export me nahi jaate.
 */

import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { ClientAuthRequest } from '../middleware/client.auth';
import { callerCanModifyProject } from './project.controller';
import {
    ApiAccessError,
    ApiActor,
    assertProjectApiActor,
    requireApiAccess,
    resolveApiActor,
} from '../services/api-access.service';
import { encryptPII } from '../utils/crypto.util';

export type ApiCollectionIoRequest = AuthRequest & ClientAuthRequest;

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_REQUESTS = 500;
const MAX_IMPORT_DEPTH = 10;
const MAX_NAME_LENGTH = 200;
const MAX_URL_LENGTH = 2000;
const MAX_WARNINGS = 100;
const MAX_ENV_VARIABLES = 100;
const ENV_SECRET_MASK = '************';
const POSTMAN_SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

/** Input validation failure -> 400 (access errors se alag). */
class CollectionIoValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'CollectionIoValidationError';
    }
}

// ---------------------------------------------------------------------------
// Shared helpers (existing controller se consistent chhote helpers)
// ---------------------------------------------------------------------------

function getActor(req: ApiCollectionIoRequest): ApiActor {
    const actor = resolveApiActor(req);
    if (!actor) throw new ApiAccessError(401, 'Authentication required');
    return actor;
}

function errorResponse(res: Response, error: unknown): void {
    if (error instanceof ApiAccessError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
    }
    if (error instanceof CollectionIoValidationError) {
        res.status(400).json({ error: error.message });
        return;
    }
    // DB unique constraint: 409, 500 nahi.
    if (error && typeof error === 'object' && (error as any).code === 'P2002') {
        res.status(409).json({ error: 'Conflict: a record with the same unique value already exists' });
        return;
    }
    console.error('API collection IO error:', error);
    res.status(500).json({ error: 'Internal server error' });
}

function actorSubjectId(actor: ApiActor): string {
    if (actor.kind === 'staff') return actor.userId;
    if (actor.kind === 'client_member') return actor.memberId;
    return actor.clientId;
}

function projectIdFromRequest(req: ApiCollectionIoRequest): string {
    const param = (req.params as any)?.id;
    if (typeof param === 'string' && param) return param;
    const body = (req.body as any)?.projectId;
    if (typeof body === 'string' && body) return body;
    const query = (req.query as any)?.projectId;
    if (typeof query === 'string' && query) return query;
    return '';
}

/**
 * Import / environment editor gate: staff project manager ya main client.
 * (createProjectCollection / requireProjectEditor jaisa hi rule.)
 */
async function requireProjectEditor(
    req: ApiCollectionIoRequest,
    actor: ApiActor,
    projectId: string,
): Promise<void> {
    await assertProjectApiActor(actor, projectId);
    if (actor.kind === 'client') return; // main client
    if (actor.kind === 'client_member') throw new ApiAccessError(403, 'API access denied');
    if (!(await callerCanModifyProject(req, projectId, 'update'))) {
        throw new ApiAccessError(403, 'Access denied: You are not a manager of this project');
    }
}

function trimmedName(value: unknown): string {
    if (typeof value !== 'string') return '';
    return value.trim().slice(0, MAX_NAME_LENGTH);
}

function capWarnings(warnings: string[]): string[] {
    if (warnings.length <= MAX_WARNINGS) return warnings;
    const hidden = warnings.length - MAX_WARNINGS;
    return [...warnings.slice(0, MAX_WARNINGS), `...and ${hidden} more warning(s)`];
}

// ---------------------------------------------------------------------------
// Input reading
// ---------------------------------------------------------------------------

/** Multipart file ya raw JSON body se parsed JSON. Max 5MB (SPEC security req). */
function readJsonPayload(req: ApiCollectionIoRequest): unknown {
    const file = req.file;
    if (file) {
        const size = typeof file.size === 'number' ? file.size : file.buffer?.length ?? 0;
        if (size > MAX_IMPORT_BYTES) throw new CollectionIoValidationError('Import file must be at most 5MB');
        const text = file.buffer?.toString('utf8') ?? '';
        try {
            return JSON.parse(text);
        } catch {
            throw new CollectionIoValidationError('Invalid JSON in uploaded file');
        }
    }

    const body = req.body;
    if (body && typeof body === 'object') {
        if (Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_IMPORT_BYTES) {
            throw new CollectionIoValidationError('Import payload must be at most 5MB');
        }
        return body;
    }
    if (typeof body === 'string' && body.trim()) {
        if (Buffer.byteLength(body, 'utf8') > MAX_IMPORT_BYTES) {
            throw new CollectionIoValidationError('Import payload must be at most 5MB');
        }
        try {
            return JSON.parse(body);
        } catch {
            throw new CollectionIoValidationError('Invalid JSON body');
        }
    }

    throw new CollectionIoValidationError('Postman collection JSON is required (multipart file or raw body)');
}

// ---------------------------------------------------------------------------
// Postman -> internal mapping (import)
// ---------------------------------------------------------------------------

type ParsedPair = { key: string; value: string; enabled: boolean };

type ParsedRequestData = {
    name: string;
    method: string;
    url: string;
    headers: ParsedPair[] | null;
    queryParams: ParsedPair[] | null;
    body: any | null;
    auth: any | null;
    order: number;
};

type ParsedFolderData = {
    name: string;
    order: number;
    folders: ParsedFolderData[];
    requests: ParsedRequestData[];
};

type ParseContext = { warnings: string[]; requestCount: number };

/** Postman url: string ya object; object me `raw` preferred, warna parts se build. */
function extractRequestUrl(request: any): string {
    const url = request?.url;
    if (typeof url === 'string') return url.trim();
    if (!url || typeof url !== 'object' || Array.isArray(url)) return '';

    if (typeof url.raw === 'string' && url.raw.trim()) return url.raw.trim();

    const protocol = typeof url.protocol === 'string' && url.protocol ? `${url.protocol}://` : '';
    const host = Array.isArray(url.host) ? url.host.join('.') : typeof url.host === 'string' ? url.host : '';
    const path = Array.isArray(url.path) ? url.path.join('/') : typeof url.path === 'string' ? url.path : '';
    if (!host) return '';

    const query = Array.isArray(url.query)
        ? url.query
              .filter((entry: any) => entry && typeof entry.key === 'string' && entry.key && entry.disabled !== true)
              .map((entry: any) => `${entry.key}=${encodeURIComponent(String(entry.value ?? ''))}`)
              .join('&')
        : '';

    return `${protocol}${host}${path ? `/${path}` : ''}${query ? `?${query}` : ''}`;
}

/** Postman header entries -> `[{ key, value, enabled }]` (disabled -> enabled:false). */
function mapHeaders(request: any): ParsedPair[] | null {
    const raw = request?.header ?? request?.headers;
    if (!Array.isArray(raw)) return null;

    const headers = raw
        .filter((entry: any) => entry && typeof entry === 'object' && typeof entry.key === 'string' && entry.key.trim())
        .map((entry: any) => ({
            key: entry.key.trim(),
            value: entry.value === undefined || entry.value === null ? '' : String(entry.value),
            enabled: entry.disabled !== true,
        }));

    return headers.length ? headers : null;
}

/** `url.query` precedence, warna URL ke query string se parse. */
function mapQueryParams(request: any, rawUrl: string): ParsedPair[] | null {
    const url = request?.url;
    if (url && typeof url === 'object' && Array.isArray(url.query)) {
        const query = url.query
            .filter((entry: any) => entry && typeof entry === 'object' && typeof entry.key === 'string' && entry.key)
            .map((entry: any) => ({
                key: entry.key,
                value: entry.value === undefined || entry.value === null ? '' : String(entry.value),
                enabled: entry.disabled !== true,
            }));
        return query.length ? query : null;
    }

    const index = rawUrl.indexOf('?');
    if (index === -1) return null;
    const params: ParsedPair[] = [];
    new URLSearchParams(rawUrl.slice(index + 1)).forEach((value, key) => params.push({ key, value, enabled: true }));
    return params.length ? params : null;
}

/**
 * Body modes: raw (json/text) -> `{ mode, raw }` (execution-compatible shape),
 * urlencoded -> `{ mode:'urlencoded', raw:'a=1&b=2' }`, formdata -> text entries
 * (`{ mode:'formdata', formdata:[...] }`); file entries skip with warning.
 */
function mapBody(request: any, ctx: ParseContext): any | null {
    const body = request?.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const mode = String(body.mode ?? '').toLowerCase();

    if (mode === 'raw') {
        const raw = typeof body.raw === 'string' ? body.raw : body.raw === undefined ? '' : JSON.stringify(body.raw);
        const language = String(body?.options?.raw?.language ?? '').toLowerCase();
        return { mode: language === 'json' ? 'json' : 'text', raw };
    }

    if (mode === 'urlencoded') {
        const entries = Array.isArray(body.urlencoded) ? body.urlencoded : [];
        const params = new URLSearchParams();
        for (const entry of entries) {
            if (!entry || typeof entry !== 'object' || entry.disabled === true) continue;
            if (typeof entry.key !== 'string' || !entry.key) continue;
            params.append(entry.key, entry.value === undefined || entry.value === null ? '' : String(entry.value));
        }
        return { mode: 'urlencoded', raw: params.toString() };
    }

    if (mode === 'formdata') {
        const entries = Array.isArray(body.formdata) ? body.formdata : [];
        const formdata: Array<{ key: string; value: string }> = [];
        for (const entry of entries) {
            if (!entry || typeof entry !== 'object') continue;
            const key = typeof entry.key === 'string' ? entry.key : '';
            if (!key) continue;
            if (entry.type === 'file' || entry.src !== undefined) {
                ctx.warnings.push(`Skipped file field "${key}" in form-data body`);
                continue;
            }
            formdata.push({ key, value: entry.value === undefined || entry.value === null ? '' : String(entry.value) });
        }
        return formdata.length ? { mode: 'formdata', formdata } : null;
    }

    if (mode) ctx.warnings.push(`Unsupported body mode "${mode}" ignored`);
    return null;
}

function authParam(auth: any, section: string, key: string): string | undefined {
    const entries = auth?.[section];
    if (!Array.isArray(entries)) return undefined;
    const entry = entries.find((candidate: any) => candidate && candidate.key === key);
    return entry ? String(entry.value ?? '') : undefined;
}

/** bearer / basic / apikey / noauth; baaki auth types noauth ban jaate hain (warning). */
function mapAuth(request: any, ctx: ParseContext): any | null {
    const auth = request?.auth;
    if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return null;
    const type = String(auth.type ?? 'noauth').toLowerCase();

    if (type === 'bearer') return { type: 'bearer', token: authParam(auth, 'bearer', 'token') ?? '' };
    if (type === 'basic') {
        return {
            type: 'basic',
            username: authParam(auth, 'basic', 'username') ?? '',
            password: authParam(auth, 'basic', 'password') ?? '',
        };
    }
    if (type === 'apikey') {
        const addTo = String(authParam(auth, 'apikey', 'in') ?? 'header').toLowerCase() === 'query' ? 'query' : 'header';
        return {
            type: 'apiKey',
            key: authParam(auth, 'apikey', 'key') ?? '',
            value: authParam(auth, 'apikey', 'value') ?? '',
            addTo,
        };
    }
    if (type === 'noauth') return { type: 'noauth' };

    ctx.warnings.push(`Unsupported auth type "${type}" imported as noauth`);
    return { type: 'noauth' };
}

function parsePostmanRequest(item: any, ctx: ParseContext): Omit<ParsedRequestData, 'order'> | null {
    const name = trimmedName(item?.name);
    if (!name) {
        ctx.warnings.push('Skipped an item with an invalid/empty name');
        return null;
    }

    const request = item?.request;
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
        ctx.warnings.push(`Skipped "${name}": request is not an object`);
        return null;
    }

    const url = extractRequestUrl(request);
    if (!url) {
        ctx.warnings.push(`Skipped "${name}": missing URL`);
        return null;
    }
    if (url.length > MAX_URL_LENGTH) {
        ctx.warnings.push(`Skipped "${name}": URL longer than ${MAX_URL_LENGTH} characters`);
        return null;
    }

    const rawMethod = typeof request.method === 'string' ? request.method.toUpperCase() : '';
    let method = rawMethod;
    if (!(HTTP_METHODS as readonly string[]).includes(method)) {
        if (rawMethod) ctx.warnings.push(`"${name}": invalid method "${rawMethod}" imported as GET`);
        method = 'GET';
    }

    ctx.requestCount += 1;
    if (ctx.requestCount > MAX_IMPORT_REQUESTS) {
        throw new CollectionIoValidationError(`Too many requests: at most ${MAX_IMPORT_REQUESTS} per import`);
    }

    return {
        name,
        method,
        url,
        headers: mapHeaders(request),
        queryParams: mapQueryParams(request, url),
        body: mapBody(request, ctx),
        auth: mapAuth(request, ctx),
    };
}

/**
 * Recursive walk. `depth` = ancestor folder levels (root items = 0); folder
 * level 11 skip hota hai isliye nesting max 10. Requests ko depth count nahi
 * karta (wo folder ke andar valid hain).
 */
function parsePostmanItems(items: unknown, depth: number, parent: ParsedFolderData, ctx: ParseContext): void {
    if (!Array.isArray(items)) return;

    for (const item of items) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            ctx.warnings.push('Skipped an invalid item (not an object)');
            continue;
        }

        const name = trimmedName((item as any).name);

        if (Array.isArray((item as any).item)) {
            if (!name) {
                ctx.warnings.push('Skipped a folder with an invalid/empty name');
                continue;
            }
            if (depth >= MAX_IMPORT_DEPTH) {
                ctx.warnings.push(`Skipped folder "${name}": nesting deeper than ${MAX_IMPORT_DEPTH} levels`);
                continue;
            }
            const folder: ParsedFolderData = { name, order: parent.folders.length + 1, folders: [], requests: [] };
            parent.folders.push(folder);
            parsePostmanItems((item as any).item, depth + 1, folder, ctx);
            continue;
        }

        if ((item as any).request !== undefined) {
            const parsed = parsePostmanRequest(item, ctx);
            if (parsed) parent.requests.push({ ...parsed, order: parent.requests.length + 1 });
            continue;
        }

        ctx.warnings.push(`Skipped "${name || 'unnamed item'}": no request or item`);
    }
}

function parsePostmanCollection(payload: unknown): { name: string; root: ParsedFolderData; warnings: string[] } {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new CollectionIoValidationError('Invalid Postman collection: expected a JSON object');
    }
    const collection = payload as any;
    if (collection.item !== undefined && !Array.isArray(collection.item)) {
        throw new CollectionIoValidationError('Invalid Postman collection: item must be an array');
    }

    const info = collection.info && typeof collection.info === 'object' ? collection.info : {};
    const name = trimmedName(info.name) || 'Imported Postman Collection';

    const ctx: ParseContext = { warnings: [], requestCount: 0 };
    const root: ParsedFolderData = { name, order: 0, folders: [], requests: [] };
    parsePostmanItems(collection.item ?? [], 0, root, ctx);

    return { name, root, warnings: ctx.warnings };
}

// ---------------------------------------------------------------------------
// Import -> DB (transaction per collection)
// ---------------------------------------------------------------------------

async function nextCollectionOrder(projectId: string): Promise<number> {
    const last = await prisma.apiCollection.findFirst({
        where: { projectId },
        orderBy: { order: 'desc' },
        select: { order: true },
    });
    return (last?.order ?? 0) + 1;
}

async function createCollectionFromImport(
    projectId: string,
    createdById: string,
    name: string,
    root: ParsedFolderData,
    warnings: string[],
): Promise<{ collectionId: string; folders: number; requests: number }> {
    const order = await nextCollectionOrder(projectId);

    return prisma.$transaction(async (tx) => {
        const collection = await tx.apiCollection.create({
            data: { projectId, name, order, createdById },
        });

        let folderCount = 0;
        let requestCount = 0;

        const insertRequest = async (request: ParsedRequestData, folderId: string | null) => {
            try {
                await tx.apiRequest.create({
                    data: {
                        collectionId: collection.id,
                        folderId,
                        name: request.name,
                        method: request.method,
                        url: request.url,
                        headers: request.headers ?? undefined,
                        queryParams: request.queryParams ?? undefined,
                        body: request.body ?? undefined,
                        auth: request.auth ?? undefined,
                        order: request.order,
                    },
                });
                requestCount += 1;
            } catch {
                warnings.push(`Failed to import request "${request.name}": skipped`);
            }
        };

        const insertFolder = async (folder: ParsedFolderData, parentId: string | null) => {
            let folderRow: { id: string };
            try {
                folderRow = await tx.apiFolder.create({
                    data: { collectionId: collection.id, parentId, name: folder.name, order: folder.order },
                });
                folderCount += 1;
            } catch {
                warnings.push(`Failed to import folder "${folder.name}": skipped`);
                return;
            }

            for (const child of folder.folders) await insertFolder(child, folderRow.id);
            for (const request of folder.requests) await insertRequest(request, folderRow.id);
        };

        for (const folder of root.folders) await insertFolder(folder, null);
        for (const request of root.requests) await insertRequest(request, null);

        return { collectionId: collection.id, folders: folderCount, requests: requestCount };
    });
}

// ---------------------------------------------------------------------------
// POST /import-postman
// ---------------------------------------------------------------------------

export const importPostmanCollection = async (req: ApiCollectionIoRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = projectIdFromRequest(req);
        if (!projectId) throw new CollectionIoValidationError('projectId is required');
        await requireProjectEditor(req, actor, projectId);

        const raw = readJsonPayload(req);
        const payload =
            raw && typeof raw === 'object' && !Array.isArray(raw) && (raw as any).collection !== undefined
                ? (raw as any).collection
                : raw;

        const { name, root, warnings } = parsePostmanCollection(payload);
        const result = await createCollectionFromImport(projectId, actorSubjectId(actor), name, root, warnings);

        res.status(201).json({ ...result, warnings: capWarnings(warnings) });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// GET /export-postman?collectionId=
// ---------------------------------------------------------------------------

const MAX_EXPORT_DEPTH = 50;

/** Stored `[{key,value,enabled}]` -> Postman `[{key,value,disabled?}]`. */
function storedPairs(value: unknown): Array<{ key: string; value: string; disabled?: boolean }> {
    if (!Array.isArray(value)) return [];
    return value
        .filter((entry: any) => entry && typeof entry === 'object' && typeof entry.key === 'string')
        .map((entry: any) => ({
            key: entry.key,
            value: entry.value === undefined || entry.value === null ? '' : String(entry.value),
            ...(entry.enabled === false ? { disabled: true } : {}),
        }));
}

function urlencodedEntries(raw: unknown): Array<{ key: string; value: string; type: string }> {
    if (typeof raw === 'string') {
        const entries: Array<{ key: string; value: string; type: string }> = [];
        new URLSearchParams(raw).forEach((value, key) => entries.push({ key, value, type: 'text' }));
        return entries;
    }
    if (Array.isArray(raw)) {
        return raw
            .filter((entry: any) => entry && typeof entry === 'object' && typeof entry.key === 'string')
            .map((entry: any) => ({
                key: entry.key,
                value: entry.value === undefined || entry.value === null ? '' : String(entry.value),
                type: 'text',
            }));
    }
    if (raw && typeof raw === 'object') {
        return Object.entries(raw as Record<string, unknown>).map(([key, value]) => ({
            key,
            value: String(value ?? ''),
            type: 'text',
        }));
    }
    return [];
}

/** Internal body shape -> Postman body (raw / urlencoded / formdata). */
function storedBody(value: unknown): any | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const body = value as Record<string, any>;
    const mode = typeof body.mode === 'string' ? body.mode.toLowerCase() : '';

    if (mode === 'json' || mode === 'text' || mode === 'raw') {
        const raw = typeof body.raw === 'string' ? body.raw : JSON.stringify(body.raw ?? '');
        return { mode: 'raw', raw, options: { raw: { language: mode === 'json' ? 'json' : 'text' } } };
    }
    if (mode === 'urlencoded' || mode === 'form-urlencoded') {
        return { mode: 'urlencoded', urlencoded: urlencodedEntries(body.raw) };
    }
    if (mode === 'formdata' || mode === 'form-data') {
        const entries = Array.isArray(body.formdata) ? body.formdata : Array.isArray(body.raw) ? body.raw : [];
        return {
            mode: 'formdata',
            formdata: entries
                .filter((entry: any) => entry && typeof entry === 'object' && typeof entry.key === 'string')
                .map((entry: any) => ({ key: entry.key, value: String(entry.value ?? ''), type: 'text' })),
        };
    }

    // Plain JSON object (mode ke bina) -> raw JSON.
    return { mode: 'raw', raw: JSON.stringify(body), options: { raw: { language: 'json' } } };
}

/** Internal auth shape -> Postman auth. */
function storedAuth(value: unknown): any | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const auth = value as Record<string, any>;
    const type = String(auth.type ?? '').toLowerCase();

    if (type === 'bearer' || type === 'bearertoken') {
        return { type: 'bearer', bearer: [{ key: 'token', value: String(auth.token ?? ''), type: 'string' }] };
    }
    if (type === 'basic') {
        return {
            type: 'basic',
            basic: [
                { key: 'username', value: String(auth.username ?? ''), type: 'string' },
                { key: 'password', value: String(auth.password ?? ''), type: 'string' },
            ],
        };
    }
    if (type === 'apikey') {
        return {
            type: 'apikey',
            apikey: [
                { key: 'key', value: String(auth.key ?? ''), type: 'string' },
                { key: 'value', value: String(auth.value ?? ''), type: 'string' },
                { key: 'in', value: String(auth.addTo ?? 'header').toLowerCase() === 'query' ? 'query' : 'header', type: 'string' },
            ],
        };
    }
    if (type === 'noauth' || !type) return { type: 'noauth' };

    return { type: auth.type };
}

function requestToPostmanItem(row: any): any {
    const request: Record<string, any> = {
        method: row.method,
        header: storedPairs(row.headers),
    };

    const query = storedPairs(row.queryParams);
    request.url = query.length ? { raw: row.url, query } : row.url;

    const body = storedBody(row.body);
    if (body) request.body = body;

    const auth = storedAuth(row.auth);
    if (auth) request.auth = auth;

    return { name: row.name, request, response: [] };
}

/**
 * Flat folder/request rows -> Postman `item` tree. Parent folder dusri
 * collection ka ho / cycle ho to root par fallback (visited set + depth cap).
 */
function buildExportItems(folders: any[], requests: any[]): any[] {
    const folderIds = new Set(folders.map((folder) => folder.id));

    const foldersByParent = new Map<string | null, any[]>();
    for (const folder of folders) {
        const key = folder.parentId && folderIds.has(folder.parentId) ? folder.parentId : null;
        const bucket = foldersByParent.get(key) ?? [];
        bucket.push(folder);
        foldersByParent.set(key, bucket);
    }

    const requestsByFolder = new Map<string | null, any[]>();
    for (const request of requests) {
        const key = request.folderId && folderIds.has(request.folderId) ? request.folderId : null;
        const bucket = requestsByFolder.get(key) ?? [];
        bucket.push(request);
        requestsByFolder.set(key, bucket);
    }

    const visited = new Set<string>();
    const build = (parentId: string | null, depth: number): any[] => {
        if (depth > MAX_EXPORT_DEPTH) return [];
        const items: any[] = [];
        for (const folder of foldersByParent.get(parentId) ?? []) {
            if (visited.has(folder.id)) continue;
            visited.add(folder.id);
            items.push({
                name: folder.name,
                item: [...build(folder.id, depth + 1), ...(requestsByFolder.get(folder.id) ?? []).map(requestToPostmanItem)],
            });
        }
        return items;
    };

    return [...build(null, 0), ...(requestsByFolder.get(null) ?? []).map(requestToPostmanItem)];
}

function exportFilename(name: string): string {
    const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 100);
    return `${slug || 'collection'}.postman_collection.json`;
}

export const exportPostmanCollection = async (req: ApiCollectionIoRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const rawId = (req.query as any)?.collectionId;
        const collectionId = typeof rawId === 'string' ? rawId : '';
        if (!collectionId) throw new CollectionIoValidationError('collectionId is required');

        const collection = await prisma.apiCollection.findFirst({ where: { id: collectionId } });
        if (!collection) throw new ApiAccessError(404, 'Collection not found');
        await assertProjectApiActor(actor, collection.projectId);
        await requireApiAccess(actor, collectionId, 'view');

        const [folders, requests] = await Promise.all([
            prisma.apiFolder.findMany({ where: { collectionId }, orderBy: { order: 'asc' } }),
            prisma.apiRequest.findMany({ where: { collectionId }, orderBy: { order: 'asc' } }),
        ]);

        const payload = {
            info: {
                name: collection.name,
                ...(collection.description ? { description: collection.description } : {}),
                schema: POSTMAN_SCHEMA,
            },
            item: buildExportItems(folders, requests),
        };

        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="${exportFilename(collection.name)}"`);
        res.send(JSON.stringify(payload, null, 2));
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// POST /import-postman-environment (optional migration helper)
// ---------------------------------------------------------------------------

function maskEnvVariables(variables: unknown): Array<{ key: string; value: string; secret: boolean }> {
    if (!Array.isArray(variables)) return [];
    return variables.map((item: any) => ({
        key: typeof item?.key === 'string' ? item.key : '',
        value: item?.secret ? ENV_SECRET_MASK : typeof item?.value === 'string' ? item.value : '',
        secret: Boolean(item?.secret),
    }));
}

export const importPostmanEnvironment = async (req: ApiCollectionIoRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = projectIdFromRequest(req);
        if (!projectId) throw new CollectionIoValidationError('projectId is required');
        await requireProjectEditor(req, actor, projectId);

        const raw = (req.body as any)?.environment ?? req.body;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            throw new CollectionIoValidationError('Invalid Postman environment: expected a JSON object');
        }

        const name = trimmedName(raw.name) || 'Imported Environment';
        const values = Array.isArray(raw.values) ? raw.values : [];
        const warnings: string[] = [];
        const variables: Array<{ key: string; value: string; secret: boolean }> = [];
        const seen = new Set<string>();

        for (const entry of values) {
            if (!entry || typeof entry !== 'object') {
                warnings.push('Skipped an invalid environment variable');
                continue;
            }
            const key = typeof entry.key === 'string' ? entry.key.trim().slice(0, MAX_NAME_LENGTH) : '';
            if (!key) {
                warnings.push('Skipped an environment variable with an empty key');
                continue;
            }
            if (seen.has(key)) {
                warnings.push(`Skipped duplicate environment variable "${key}"`);
                continue;
            }
            if (variables.length >= MAX_ENV_VARIABLES) {
                warnings.push(`Skipped "${key}": at most ${MAX_ENV_VARIABLES} variables per environment`);
                continue;
            }
            seen.add(key);

            const secret = String((entry as any).type ?? '').toLowerCase() === 'secret';
            const value = (entry as any).value === undefined || (entry as any).value === null ? '' : String((entry as any).value);
            variables.push({ key, value: secret ? String(encryptPII(value) ?? '') : value, secret });
        }

        const existing = await prisma.apiEnvironment.findFirst({ where: { projectId, name }, select: { id: true } });
        if (existing) throw new ApiAccessError(409, 'Environment name already exists in this project');

        const environment = await prisma.apiEnvironment.create({
            data: { projectId, name, variables: variables as any, isActive: false },
        });

        res.status(201).json({
            id: environment.id,
            name: environment.name,
            isActive: environment.isActive,
            variables: maskEnvVariables(environment.variables),
            warnings: capWarnings(warnings),
        });
    } catch (error) {
        errorResponse(res, error);
    }
};

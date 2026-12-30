/**
 * API Workspace IO controller: Postman Collection v2.1 import/export,
 * Postman Environment import/export, and cURL import/export.
 *
 * Security & reliability guarantees:
 * - Secrets encrypted at rest via `api-secrets.ts` on all imports (request headers,
 *   request/folder/collection auth, collection & environment secret variables).
 * - Exports mask all secrets by default. `?includeSecrets=true` requires explicit
 *   `manage` access (or personal env ownership) and writes a secret-free audit log.
 * - Cross-project export bypass blocked (`req.params.id` must match `collection.projectId`).
 * - Import pre-validates/sanitizes and encrypts outside `$transaction`, then writes
 *   cleanly with `{ timeout: 30_000 }` and batched `createMany` for requests (no
 *   swallowed errors -> no PostgreSQL `25P02` aborted transaction state).
 * - Prototype-pollution-safe JSON parsing/sanitization via `isUnsafeKey`.
 * - Safe pure-TS cURL tokenizer (never executes a shell).
 */

import { randomUUID } from 'crypto';
import { Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { ClientAuthRequest } from '../middleware/client.auth';
import {
    ApiAccessError,
    ApiActor,
    assertProjectApiActor,
    getApiAccessLevel,
    hasLevel,
    requireApiAccess,
    resolveApiActor,
    resolveWorkspaceCapabilities,
} from '../services/api-access.service';
import {
    AUTH_SECRET_MASK,
    SecretDecryptionError,
    decryptAuthSecrets,
    decryptHeadersForExport,
    decryptSecretValue,
    encryptAuthSecrets,
    encryptRequestHeaders,
    encryptSecretValue,
    isSensitiveHeader,
    isUnsafeKey,
    maskAuthSecrets,
    maskHeaders,
} from '../utils/api-secrets';

export type ApiCollectionIoRequest = AuthRequest & ClientAuthRequest;

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const MAX_IMPORT_REQUESTS = 5000;
const MAX_IMPORT_DEPTH = 25;
const MAX_EXPORT_DEPTH = 50;
const MAX_NAME_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_DOC_LENGTH = 50_000;
const MAX_SCRIPT_LENGTH = 50_000;
const MAX_URL_LENGTH = 4000;
const MAX_RAW_URL_LENGTH = 16_000;
const MAX_CURL_LENGTH = 100_000;
const MAX_WARNINGS = 100;
const MAX_ENV_VARIABLES = 500;
const MAX_COLLECTION_VARIABLES = 500;
const REQUEST_BATCH_SIZE = 500;
const CURL_REDACT_PLACEHOLDER = '<REDACTED>';
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TEMPLATE_VAR_ONLY_PATTERN = /^\{\{[A-Za-z_][A-Za-z0-9_]*\}\}$/;
const BEARER_TEMPLATE_PATTERN = /^Bearer\s+\{\{[A-Za-z_][A-Za-z0-9_]*\}\}$/i;
const ALLOWED_CURL_URL_PATTERN = /^(?:https?:\/\/|\/|\{\{)/i;
const POSTMAN_SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

const JSON_OBJECT_BODY_TYPES = new Set(['json', 'text', 'raw']);
const URLENCODED_BODY_TYPES = new Set(['urlencoded', 'form-urlencoded']);
const FORMDATA_BODY_TYPES = new Set(['formdata', 'form-data']);

/** Input validation failure -> 400 (access errors se alag). */
class CollectionIoValidationError extends Error {
    readonly warnings?: string[];

    constructor(message: string, warnings?: string[]) {
        super(message);
        this.name = 'CollectionIoValidationError';
        this.warnings = warnings;
    }
}

// ---------------------------------------------------------------------------
// Shared helpers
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
        const body: Record<string, unknown> = { error: error.message };
        if (error.warnings) body.warnings = error.warnings;
        res.status(400).json(body);
        return;
    }
    if (error instanceof SecretDecryptionError) {
        res.status(500).json({ error: error.message });
        return;
    }
    if (error && typeof error === 'object' && (error as any).code === 'P2002') {
        res.status(409).json({ error: 'Conflict: a record with the same unique value already exists' });
        return;
    }
    console.error('API collection IO error:', error instanceof Error ? error.name : 'unknown');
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

function trimmedName(value: unknown): string {
    if (typeof value !== 'string') return '';
    return value.trim().slice(0, MAX_NAME_LENGTH);
}

function capWarnings(warnings: string[]): string[] {
    if (warnings.length <= MAX_WARNINGS) return warnings;
    const hidden = warnings.length - MAX_WARNINGS;
    return [...warnings.slice(0, MAX_WARNINGS), `...and ${hidden} more warning(s)`];
}

function wantsIncludeSecrets(req: ApiCollectionIoRequest): boolean {
    return String((req.query as any)?.includeSecrets ?? '').toLowerCase() === 'true';
}

function extractDescription(value: unknown, maxLen: number): string | undefined {
    let raw: string | undefined;
    if (typeof value === 'string') {
        raw = value;
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
        const content = (value as Record<string, unknown>).content;
        if (typeof content === 'string') raw = content;
    }
    if (!raw) return undefined;
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    return trimmed.slice(0, maxLen);
}

function stripQueryString(rawUrl: string): string {
    const qIndex = rawUrl.indexOf('?');
    if (qIndex === -1) return rawUrl;
    const hashIndex = rawUrl.indexOf('#', qIndex);
    return hashIndex === -1 ? rawUrl.slice(0, qIndex) : `${rawUrl.slice(0, qIndex)}${rawUrl.slice(hashIndex)}`;
}

function extractQueryString(rawUrl: string): string {
    const qIndex = rawUrl.indexOf('?');
    if (qIndex === -1) return '';
    const hashIndex = rawUrl.indexOf('#', qIndex);
    return hashIndex === -1 ? rawUrl.slice(qIndex + 1) : rawUrl.slice(qIndex + 1, hashIndex);
}

function appendQueryString(baseUrl: string, queryPairs: Array<{ key: string; value: string; disabled?: boolean }>): string {
    const enabled = queryPairs.filter((entry) => !entry.disabled);
    if (!enabled.length) return baseUrl;
    const hashIndex = baseUrl.indexOf('#');
    const withoutHash = hashIndex === -1 ? baseUrl : baseUrl.slice(0, hashIndex);
    const hash = hashIndex === -1 ? '' : baseUrl.slice(hashIndex);
    const sep = withoutHash.includes('?') ? '&' : '?';
    const query = enabled
        .map((entry) => {
            const k = encodeURIComponent(entry.key);
            const v = encodeURIComponent(entry.value).replace(/%7B%7B/gi, '{{').replace(/%7D%7D/gi, '}}');
            return `${k}=${v}`;
        })
        .join('&');
    return `${withoutHash}${sep}${query}${hash}`;
}

async function recordExportAudit(
    actor: ApiActor,
    projectId: string,
    action: 'EXPORT_COLLECTION_SECRETS' | 'EXPORT_ENV_SECRETS' | 'EXPORT_CURL_SECRETS',
    entityType: 'ApiCollection' | 'ApiEnvironment' | 'ApiRequest',
    entityId: string,
    details: string,
): Promise<void> {
    try {
        await prisma.auditLog?.create?.({
            data: {
                companyId: actor.companyId,
                userId: actor.kind === 'staff' ? actor.userId : null,
                action,
                module: 'API_WORKSPACE',
                entityType,
                entityId,
                details,
            },
        });
        console.info(
            `[API_WORKSPACE] ${action} entity=${entityType}:${entityId} project=${projectId} actor=${actor.kind}:${actorSubjectId(actor)}`,
        );
    } catch (error) {
        console.error('API workspace export audit failed:', error instanceof Error ? error.name : 'unknown');
    }
}

// ---------------------------------------------------------------------------
// Safe JSON reading & prototype-pollution stripping
// ---------------------------------------------------------------------------

function safeJsonParse(text: string): unknown {
    return JSON.parse(text, (key, value) => (key && isUnsafeKey(key) ? undefined : value));
}

function stripUnsafeKeys(value: unknown, depth = 0): unknown {
    if (depth > 64 || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((item) => stripUnsafeKeys(item, depth + 1));
    const clean: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        if (isUnsafeKey(key)) continue;
        clean[key] = stripUnsafeKeys(entry, depth + 1);
    }
    return clean;
}

/** Multipart file ya raw JSON body se parsed JSON. Max 25MB. */
function readJsonPayload(req: ApiCollectionIoRequest, missingMessage: string): unknown {
    const file = req.file;
    if (file) {
        const size = typeof file.size === 'number' ? file.size : file.buffer?.length ?? 0;
        if (size > MAX_IMPORT_BYTES) throw new CollectionIoValidationError('Import file must be at most 25MB');
        const text = file.buffer?.toString('utf8') ?? '';
        try {
            return safeJsonParse(text);
        } catch {
            throw new CollectionIoValidationError('Invalid JSON in uploaded file');
        }
    }

    const body = req.body;
    if (body && typeof body === 'object') {
        if (Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_IMPORT_BYTES) {
            throw new CollectionIoValidationError('Import payload must be at most 25MB');
        }
        return stripUnsafeKeys(body);
    }
    if (typeof body === 'string' && body.trim()) {
        if (Buffer.byteLength(body, 'utf8') > MAX_IMPORT_BYTES) {
            throw new CollectionIoValidationError('Import payload must be at most 25MB');
        }
        try {
            return safeJsonParse(body);
        } catch {
            throw new CollectionIoValidationError('Invalid JSON body');
        }
    }

    throw new CollectionIoValidationError(missingMessage);
}

// ---------------------------------------------------------------------------
// Variable helpers (collection & environment)
// ---------------------------------------------------------------------------

type StoredVariable = {
    key: string;
    value: string;
    secret: boolean;
    enabled: boolean;
    description?: string;
};

function maskVariables(variables: unknown): StoredVariable[] {
    if (!Array.isArray(variables)) return [];
    return variables
        .filter((item: any) => item && typeof item === 'object' && typeof item.key === 'string')
        .map((item: any) => {
            const secret = Boolean(item.secret);
            const rawValue = item.value === undefined || item.value === null ? '' : String(item.value);
            const description = extractDescription(item.description, MAX_DESCRIPTION_LENGTH);
            return {
                key: item.key,
                value: secret && rawValue ? AUTH_SECRET_MASK : rawValue,
                secret,
                enabled: item.enabled !== false,
                ...(description ? { description } : {}),
            };
        });
}

function decryptVariablesForExport(variables: unknown): StoredVariable[] {
    if (!Array.isArray(variables)) return [];
    return variables
        .filter((item: any) => item && typeof item === 'object' && typeof item.key === 'string')
        .map((item: any) => {
            const secret = Boolean(item.secret);
            const rawValue = item.value === undefined || item.value === null ? '' : String(item.value);
            const description = extractDescription(item.description, MAX_DESCRIPTION_LENGTH);
            return {
                key: item.key,
                value: secret && rawValue ? decryptSecretValue(rawValue, `variable.${item.key}`) : rawValue,
                secret,
                enabled: item.enabled !== false,
                ...(description ? { description } : {}),
            };
        });
}

function parseCollectionVariables(raw: unknown, warnings: string[]): StoredVariable[] | null {
    if (!Array.isArray(raw)) return null;
    const variables: StoredVariable[] = [];
    const seen = new Set<string>();

    for (const entry of raw) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            warnings.push('Skipped an invalid collection variable');
            continue;
        }
        const key = typeof (entry as any).key === 'string' ? (entry as any).key.trim().slice(0, MAX_NAME_LENGTH) : '';
        if (!key) {
            warnings.push('Skipped a collection variable with an empty key');
            continue;
        }
        if (isUnsafeKey(key)) {
            warnings.push(`Skipped unsafe collection variable key "${key}"`);
            continue;
        }
        if (seen.has(key)) {
            warnings.push(`Skipped duplicate collection variable "${key}"`);
            continue;
        }
        if (variables.length >= MAX_COLLECTION_VARIABLES) {
            warnings.push(`Skipped collection variable "${key}": at most ${MAX_COLLECTION_VARIABLES} allowed`);
            continue;
        }
        seen.add(key);

        const secret = String((entry as any).type ?? '').toLowerCase() === 'secret' || (entry as any).secret === true;
        const rawValue =
            (entry as any).value === undefined || (entry as any).value === null ? '' : String((entry as any).value);
        const enabled = (entry as any).disabled !== true && (entry as any).enabled !== false;
        const description = extractDescription((entry as any).description, MAX_DESCRIPTION_LENGTH);

        variables.push({
            key,
            value: secret && rawValue ? encryptSecretValue(rawValue) : rawValue,
            secret,
            enabled,
            ...(description ? { description } : {}),
        });
    }

    return variables.length ? variables : null;
}

function exportCollectionVariables(variables: unknown, includeSecrets: boolean): any[] {
    const resolved = includeSecrets ? decryptVariablesForExport(variables) : maskVariables(variables);
    return resolved.map((entry) => ({
        key: entry.key,
        value: entry.value,
        type: entry.secret ? 'secret' : 'default',
        ...(entry.enabled === false ? { disabled: true } : {}),
        ...(entry.description ? { description: entry.description } : {}),
    }));
}

// ---------------------------------------------------------------------------
// Postman -> internal mapping (import)
// ---------------------------------------------------------------------------

type ParsedPair = { key: string; value: string; enabled: boolean; description?: string };

type ParsedScripts = { preRequest?: string; postResponse?: string };

type ParsedRequestData = {
    name: string;
    method: string;
    url: string;
    headers: ParsedPair[] | null;
    queryParams: ParsedPair[] | null;
    pathParams: ParsedPair[] | null;
    body: any | null;
    auth: any | null;
    scripts: ParsedScripts | null;
    documentation: string | null;
    order: number;
};

type ParsedFolderData = {
    name: string;
    description: string | null;
    documentation: string | null;
    folderAuth: any | null;
    scripts: ParsedScripts | null;
    order: number;
    folders: ParsedFolderData[];
    requests: ParsedRequestData[];
};

type ParsedCollectionData = {
    name: string;
    description: string | null;
    documentation: string | null;
    collectionAuth: any | null;
    variables: StoredVariable[] | null;
    scripts: ParsedScripts | null;
    root: ParsedFolderData;
    warnings: string[];
};

type ParseContext = { warnings: string[]; requestCount: number };

/** Postman url: string ya object; returns raw URL string (query may still be attached). */
function extractRequestRawUrl(request: any): string {
    const url = request?.url;
    if (typeof url === 'string') return url.trim();
    if (!url || typeof url !== 'object' || Array.isArray(url)) return '';

    if (typeof url.raw === 'string' && url.raw.trim()) return url.raw.trim();

    const protocol = typeof url.protocol === 'string' && url.protocol ? `${url.protocol}://` : '';
    const host = Array.isArray(url.host) ? url.host.join('.') : typeof url.host === 'string' ? url.host : '';
    const port =
        typeof url.port === 'string' || typeof url.port === 'number'
            ? String(url.port).trim()
            : '';
    const rawPath = Array.isArray(url.path)
        ? url.path.join('/')
        : typeof url.path === 'string'
          ? url.path
          : '';
    const cleanPath = rawPath.replace(/^\/+/, '');
    if (!host) {
        return cleanPath ? `/${cleanPath}` : '';
    }
    const hostWithPort = port ? `${host}:${port}` : host;
    return `${protocol}${hostWithPort}${cleanPath ? `/${cleanPath}` : ''}`;
}

/** Postman header entries -> `[{ key, value, enabled, description? }]` (encrypted before DB write). */
function mapHeaders(request: any, ctx: ParseContext): ParsedPair[] | null {
    const raw = request?.header ?? request?.headers;
    if (!Array.isArray(raw)) return null;

    const headers: ParsedPair[] = [];
    for (const entry of raw) {
        if (!entry || typeof entry !== 'object' || typeof entry.key !== 'string') continue;
        const key = entry.key.trim();
        if (!key) continue;
        if (isUnsafeKey(key)) {
            ctx.warnings.push(`Skipped unsafe header key "${key}"`);
            continue;
        }
        const description = extractDescription(entry.description, MAX_DESCRIPTION_LENGTH);
        headers.push({
            key,
            value: entry.value === undefined || entry.value === null ? '' : String(entry.value),
            enabled: entry.disabled !== true,
            ...(description ? { description } : {}),
        });
    }

    return headers.length ? headers : null;
}

/**
 * `url.query` takes precedence; falls back to parsing query string from `rawUrl`.
 * Caller strips the query string from stored `url` so execution never duplicates params.
 */
function mapQueryParams(request: any, rawUrl: string, ctx: ParseContext): ParsedPair[] | null {
    const url = request?.url;
    if (url && typeof url === 'object' && Array.isArray(url.query) && url.query.length > 0) {
        const query: ParsedPair[] = [];
        for (const entry of url.query) {
            if (!entry || typeof entry !== 'object' || typeof entry.key !== 'string' || !entry.key) continue;
            if (isUnsafeKey(entry.key)) {
                ctx.warnings.push(`Skipped unsafe query param key "${entry.key}"`);
                continue;
            }
            const description = extractDescription(entry.description, MAX_DESCRIPTION_LENGTH);
            query.push({
                key: entry.key,
                value: entry.value === undefined || entry.value === null ? '' : String(entry.value),
                enabled: entry.disabled !== true,
                ...(description ? { description } : {}),
            });
        }
        if (query.length) return query;
    }

    const qs = extractQueryString(rawUrl);
    if (!qs) return null;
    const params: ParsedPair[] = [];
    new URLSearchParams(qs).forEach((value, key) => {
        if (isUnsafeKey(key)) {
            ctx.warnings.push(`Skipped unsafe query param key "${key}"`);
            return;
        }
        params.push({ key, value, enabled: true });
    });
    return params.length ? params : null;
}

function mapPathParams(request: any, ctx: ParseContext): ParsedPair[] | null {
    const vars = request?.url?.variable;
    if (!Array.isArray(vars) || vars.length === 0) return null;
    const out: ParsedPair[] = [];
    for (const entry of vars) {
        if (!entry || typeof entry !== 'object') continue;
        const key = typeof entry.key === 'string' ? entry.key.trim() : '';
        if (!key) continue;
        if (isUnsafeKey(key)) {
            ctx.warnings.push(`Skipped unsafe path variable "${key}"`);
            continue;
        }
        const description = extractDescription(entry.description, MAX_DESCRIPTION_LENGTH);
        out.push({
            key,
            value: entry.value === undefined || entry.value === null ? '' : String(entry.value),
            enabled: entry.disabled !== true,
            ...(description ? { description } : {}),
        });
    }
    return out.length ? out : null;
}

/**
 * Body modes:
 * - raw (json/text) -> `{ mode, raw }`
 * - urlencoded -> `{ mode: 'urlencoded', urlencoded: [{ key, value, enabled, description? }] }`
 * - formdata -> `{ mode: 'formdata', formdata: [{ key, value, enabled, description? }] }` (file entries skipped)
 * - graphql -> `{ mode: 'graphql', graphql: { query, variables } }`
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
        const urlencoded: ParsedPair[] = [];
        for (const entry of entries) {
            if (!entry || typeof entry !== 'object') continue;
            const key = typeof entry.key === 'string' ? entry.key.trim() : '';
            if (!key) continue;
            if (isUnsafeKey(key)) {
                ctx.warnings.push(`Skipped unsafe urlencoded field "${key}"`);
                continue;
            }
            const description = extractDescription(entry.description, MAX_DESCRIPTION_LENGTH);
            urlencoded.push({
                key,
                value: entry.value === undefined || entry.value === null ? '' : String(entry.value),
                enabled: entry.disabled !== true,
                ...(description ? { description } : {}),
            });
        }
        return urlencoded.length ? { mode: 'urlencoded', urlencoded } : null;
    }

    if (mode === 'formdata') {
        const entries = Array.isArray(body.formdata) ? body.formdata : [];
        const formdata: ParsedPair[] = [];
        for (const entry of entries) {
            if (!entry || typeof entry !== 'object') continue;
            const key = typeof entry.key === 'string' ? entry.key.trim() : '';
            if (!key) continue;
            if (entry.type === 'file' || entry.src !== undefined) {
                ctx.warnings.push(`Skipped file field "${key}" in form-data body`);
                continue;
            }
            if (isUnsafeKey(key)) {
                ctx.warnings.push(`Skipped unsafe form-data field "${key}"`);
                continue;
            }
            const description = extractDescription(entry.description, MAX_DESCRIPTION_LENGTH);
            formdata.push({
                key,
                value: entry.value === undefined || entry.value === null ? '' : String(entry.value),
                enabled: entry.disabled !== true,
                ...(description ? { description } : {}),
            });
        }
        return formdata.length ? { mode: 'formdata', formdata } : null;
    }

    if (mode === 'graphql') {
        const gql = body.graphql && typeof body.graphql === 'object' && !Array.isArray(body.graphql) ? body.graphql : {};
        const query = typeof gql.query === 'string' ? gql.query : '';
        const variables =
            typeof gql.variables === 'string'
                ? gql.variables
                : gql.variables !== undefined && gql.variables !== null
                  ? JSON.stringify(gql.variables)
                  : '';
        return { mode: 'graphql', graphql: { query, variables } };
    }

    if (mode) ctx.warnings.push(`Unsupported body mode "${mode}" ignored`);
    return null;
}

function authParam(auth: any, section: string, key: string): string | undefined {
    const entries = auth?.[section];
    if (Array.isArray(entries)) {
        const entry = entries.find((candidate: any) => candidate && candidate.key === key);
        return entry && entry.value !== undefined && entry.value !== null ? String(entry.value) : undefined;
    }
    if (entries && typeof entries === 'object' && Object.prototype.hasOwnProperty.call(entries, key)) {
        const value = entries[key];
        return value !== undefined && value !== null ? String(value) : undefined;
    }
    return undefined;
}

/** bearer / basic / apikey / oauth2 / noauth; unsupported types fall back to noauth with warning. */
function mapAuth(owner: any, ctx: ParseContext): any | null {
    const auth = owner?.auth;
    if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return null;
    const type = String(auth.type ?? 'noauth').toLowerCase();

    if (type === 'bearer') {
        return { type: 'bearer', token: authParam(auth, 'bearer', 'token') ?? '' };
    }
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
    if (type === 'oauth2') {
        const accessToken = authParam(auth, 'oauth2', 'accessToken') ?? authParam(auth, 'oauth2', 'token') ?? '';
        if (!accessToken) {
            ctx.warnings.push('oauth2 auth missing accessToken/token; imported as noauth');
            return { type: 'noauth' };
        }
        const refreshToken = authParam(auth, 'oauth2', 'refreshToken');
        const clientSecret = authParam(auth, 'oauth2', 'clientSecret');
        const clientId = authParam(auth, 'oauth2', 'clientId');
        const tokenUrl = authParam(auth, 'oauth2', 'tokenUrl') ?? authParam(auth, 'oauth2', 'accessTokenUrl');
        const authUrl = authParam(auth, 'oauth2', 'authUrl');
        const scope = authParam(auth, 'oauth2', 'scope');
        const grantType = authParam(auth, 'oauth2', 'grantType') ?? authParam(auth, 'oauth2', 'grant_type');
        const headerPrefix = authParam(auth, 'oauth2', 'headerPrefix');
        const addTokenTo = authParam(auth, 'oauth2', 'addTokenTo');
        return {
            type: 'oauth2',
            accessToken,
            ...(refreshToken ? { refreshToken } : {}),
            ...(clientSecret ? { clientSecret } : {}),
            ...(clientId ? { clientId } : {}),
            ...(tokenUrl ? { tokenUrl } : {}),
            ...(authUrl ? { authUrl } : {}),
            ...(scope ? { scope } : {}),
            ...(grantType ? { grantType } : {}),
            ...(headerPrefix ? { headerPrefix } : {}),
            ...(addTokenTo ? { addTokenTo } : {}),
        };
    }
    if (type === 'noauth') return { type: 'noauth' };

    ctx.warnings.push(`Unsupported auth type "${type}" imported as noauth`);
    return { type: 'noauth' };
}

function parseDescriptionAndDocs(source: any): { description: string | null; documentation: string | null } {
    const fullDesc = extractDescription(source?.description, MAX_DOC_LENGTH);
    const explicitDoc = extractDescription(source?.documentation, MAX_DOC_LENGTH);
    const description = fullDesc ? fullDesc.slice(0, MAX_DESCRIPTION_LENGTH) : null;
    const documentation = explicitDoc ?? (fullDesc && fullDesc.length > MAX_DESCRIPTION_LENGTH ? fullDesc : null);
    return { description, documentation };
}

function mapPostmanEvents(owner: any, ctx: ParseContext, label: string): ParsedScripts | null {
    const events = owner?.event;
    if (!Array.isArray(events) || events.length === 0) return null;

    const preParts: string[] = [];
    const postParts: string[] = [];

    for (const ev of events) {
        if (!ev || typeof ev !== 'object') continue;
        const listen = typeof ev.listen === 'string' ? ev.listen.trim().toLowerCase() : '';
        if (listen !== 'prerequest' && listen !== 'test') continue;
        const rawExec = ev.script?.exec;
        let code = '';
        if (Array.isArray(rawExec)) {
            code = rawExec.filter((line: unknown) => typeof line === 'string').join('\n');
        } else if (typeof rawExec === 'string') {
            code = rawExec;
        }
        if (!code.trim()) continue;
        if (listen === 'prerequest') preParts.push(code);
        else postParts.push(code);
    }

    const out: ParsedScripts = {};
    if (preParts.length > 0) {
        const joined = preParts.join('\n');
        if (joined.length > MAX_SCRIPT_LENGTH) {
            ctx.warnings.push(`Truncated pre-request script on "${label}" to ${MAX_SCRIPT_LENGTH} chars`);
            out.preRequest = joined.slice(0, MAX_SCRIPT_LENGTH);
        } else {
            out.preRequest = joined;
        }
    }
    if (postParts.length > 0) {
        const joined = postParts.join('\n');
        if (joined.length > MAX_SCRIPT_LENGTH) {
            ctx.warnings.push(`Truncated post-response script on "${label}" to ${MAX_SCRIPT_LENGTH} chars`);
            out.postResponse = joined.slice(0, MAX_SCRIPT_LENGTH);
        } else {
            out.postResponse = joined;
        }
    }
    return Object.keys(out).length > 0 ? out : null;
}

function exportScriptsEvents(scripts: unknown): any[] | null {
    if (!scripts || typeof scripts !== 'object' || Array.isArray(scripts)) return null;
    const raw = scripts as Record<string, unknown>;
    const events: any[] = [];
    if (typeof raw.preRequest === 'string' && raw.preRequest.trim()) {
        events.push({
            listen: 'prerequest',
            script: { type: 'text/javascript', exec: raw.preRequest.split('\n') },
        });
    }
    if (typeof raw.postResponse === 'string' && raw.postResponse.trim()) {
        events.push({
            listen: 'test',
            script: { type: 'text/javascript', exec: raw.postResponse.split('\n') },
        });
    }
    return events.length > 0 ? events : null;
}

function parsePostmanRequest(item: any, ctx: ParseContext): Omit<ParsedRequestData, 'order'> | null {
    const name = trimmedName(item?.name);
    if (!name) {
        ctx.warnings.push('Skipped an item with an invalid/empty name');
        return null;
    }

    const rawRequest = item?.request;
    const request =
        typeof rawRequest === 'string' && rawRequest.trim()
            ? { method: 'GET', url: rawRequest.trim() }
            : rawRequest;
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
        ctx.warnings.push(`Skipped "${name}": request is not an object`);
        return null;
    }

    const rawUrl = extractRequestRawUrl(request);
    if (!rawUrl) {
        ctx.warnings.push(`Skipped "${name}": missing URL`);
        return null;
    }
    if (rawUrl.length > MAX_RAW_URL_LENGTH) {
        ctx.warnings.push(`Skipped "${name}": URL longer than ${MAX_RAW_URL_LENGTH} characters`);
        return null;
    }

    const queryParams = mapQueryParams(request, rawUrl, ctx);
    const pathParams = mapPathParams(request, ctx);
    // Strip query string already captured in queryParams so execution does not duplicate `?k=v&k=v`.
    const baseUrl = queryParams ? stripQueryString(rawUrl) : rawUrl;
    if (baseUrl.length > MAX_URL_LENGTH) {
        ctx.warnings.push(`Skipped "${name}": base URL longer than ${MAX_URL_LENGTH} characters`);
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
    const rawHeaders = mapHeaders(request, ctx);
    const rawAuth = mapAuth(request, ctx);
    const documentation = extractDescription(request.description ?? item.description, MAX_DOC_LENGTH) ?? null;
    const scripts = mapPostmanEvents(item, ctx, name);

    return {
        name,
        method,
        url: baseUrl,
        // Pre-encrypt secrets outside the transaction (never throws mid-tx).
        headers: rawHeaders ? encryptRequestHeaders(rawHeaders) : null,
        queryParams,
        pathParams,
        body: mapBody(request, ctx),
        auth: rawAuth ? encryptAuthSecrets(rawAuth) : null,
        scripts,
        documentation,
    };
}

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
            const { description, documentation } = parseDescriptionAndDocs(item);
            const rawFolderAuth = mapAuth(item, ctx);
            const folder: ParsedFolderData = {
                name,
                description,
                documentation,
                folderAuth: rawFolderAuth ? encryptAuthSecrets(rawFolderAuth) : null,
                scripts: mapPostmanEvents(item, ctx, name),
                order: parent.folders.length + 1,
                folders: [],
                requests: [],
            };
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

function parsePostmanCollection(payload: unknown, sharedCtx?: ParseContext): ParsedCollectionData {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new CollectionIoValidationError('Invalid Postman collection: expected a JSON object');
    }
    const collection = payload as any;
    if (collection.item !== undefined && !Array.isArray(collection.item)) {
        throw new CollectionIoValidationError('Invalid Postman collection: item must be an array');
    }

    const info = collection.info && typeof collection.info === 'object' ? collection.info : {};
    const name = trimmedName(info.name ?? collection.name) || 'Imported Postman Collection';
    const { description, documentation } = parseDescriptionAndDocs(info);

    const ctx: ParseContext = sharedCtx ?? { warnings: [], requestCount: 0 };
    const rawCollectionAuth = mapAuth(collection, ctx);
    const collectionAuth = rawCollectionAuth ? encryptAuthSecrets(rawCollectionAuth) : null;
    const variables = parseCollectionVariables(collection.variable, ctx.warnings);
    const collectionScripts = mapPostmanEvents(collection, ctx, name);

    const root: ParsedFolderData = {
        name,
        description,
        documentation,
        folderAuth: collectionAuth,
        scripts: collectionScripts,
        order: 0,
        folders: [],
        requests: [],
    };
    parsePostmanItems(collection.item ?? [], 0, root, ctx);

    return {
        name,
        description,
        documentation,
        collectionAuth,
        variables,
        scripts: collectionScripts,
        root,
        warnings: ctx.warnings,
    };
}

function extractPostmanCollectionPayloads(raw: unknown): unknown[] {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const obj = raw as Record<string, unknown>;
        if (obj.collection !== undefined) {
            return [obj.collection];
        }
        if (Array.isArray(obj.collections) && obj.item === undefined && obj.info === undefined) {
            if (obj.collections.length === 0) {
                throw new CollectionIoValidationError('Postman backup contains no collections');
            }
            return obj.collections;
        }
    }
    return [raw];
}

// ---------------------------------------------------------------------------
// Import -> DB (clean transaction, batched BFS folders + createMany requests)
// ---------------------------------------------------------------------------

async function nextCollectionOrder(projectId: string): Promise<number> {
    const last = await prisma.apiCollection.findFirst({
        where: { projectId },
        orderBy: { order: 'desc' },
        select: { order: true },
    });
    return (last?.order ?? 0) + 1;
}

async function createCollectionsFromImport(
    projectId: string,
    actor: ApiActor,
    caps: { isFullAdmin: boolean; canManageCollections: boolean },
    collectionsToCreate: ParsedCollectionData[],
): Promise<{ collectionIds: string[]; folders: number; requests: number }> {
    const baseOrder = await nextCollectionOrder(projectId);
    const createdById = actorSubjectId(actor);

    return prisma.$transaction(
        async (tx) => {
            const collectionIds: string[] = [];
            let totalFolders = 0;
            let totalRequests = 0;
            const supportsBatchFolders = typeof (tx.apiFolder as any).createMany === 'function';

            for (let idx = 0; idx < collectionsToCreate.length; idx += 1) {
                const parsed = collectionsToCreate[idx];
                const collection = await tx.apiCollection.create({
                    data: {
                        projectId,
                        name: parsed.name,
                        description: parsed.description,
                        documentation: parsed.documentation,
                        collectionAuth: parsed.collectionAuth ?? undefined,
                        variables: (parsed.variables as Prisma.InputJsonValue) ?? undefined,
                        ...(parsed.scripts ? { scripts: parsed.scripts as Prisma.InputJsonValue } : {}),
                        order: baseOrder + idx,
                        createdById,
                    },
                });
                collectionIds.push(collection.id);

                // Auto-grant creator `manage` access when created via pre-creation grant (matches createProjectCollection).
                if (!caps.isFullAdmin && !caps.canManageCollections) {
                    if (actor.kind === 'staff') {
                        await tx.apiCollectionAccess.create({
                            data: {
                                collectionId: collection.id,
                                userId: actor.userId,
                                level: 'manage',
                                grantedById: actor.userId,
                                grantedByType: 'staff',
                            },
                        });
                    } else if (actor.kind === 'client_member') {
                        await tx.apiCollectionAccess.create({
                            data: {
                                collectionId: collection.id,
                                clientTeamMemberId: actor.memberId,
                                level: 'manage',
                                grantedById: actor.memberId,
                                grantedByType: 'client_member',
                            },
                        });
                    }
                }

                const requestRows: Prisma.ApiRequestCreateManyInput[] = [];
                const queueRequests = (requests: ParsedRequestData[], folderId: string | null) => {
                    for (const request of requests) {
                        requestRows.push({
                            collectionId: collection.id,
                            folderId,
                            name: request.name,
                            method: request.method,
                            url: request.url,
                            headers: (request.headers as Prisma.InputJsonValue) ?? undefined,
                            queryParams: (request.queryParams as Prisma.InputJsonValue) ?? undefined,
                            pathParams: (request.pathParams as Prisma.InputJsonValue) ?? undefined,
                            body: (request.body as Prisma.InputJsonValue) ?? undefined,
                            auth: (request.auth as Prisma.InputJsonValue) ?? undefined,
                            ...(request.scripts ? { scripts: request.scripts as Prisma.InputJsonValue } : {}),
                            documentation: request.documentation,
                            order: request.order,
                        });
                    }
                };

                queueRequests(parsed.root.requests, null);

                // Insert folders depth-by-depth in batches so nested hierarchies complete in a few SQL calls.
                let level: Array<{ folder: ParsedFolderData; parentId: string | null }> = parsed.root.folders.map((folder) => ({
                    folder,
                    parentId: null,
                }));

                while (level.length > 0) {
                    const nextLevel: Array<{ folder: ParsedFolderData; parentId: string | null }> = [];
                    if (supportsBatchFolders) {
                        const assigned = level.map(({ folder, parentId }) => ({
                            id: randomUUID(),
                            folder,
                            parentId,
                        }));
                        const folderRows: Prisma.ApiFolderCreateManyInput[] = assigned.map(({ id, folder, parentId }) => ({
                            id,
                            collectionId: collection.id,
                            parentId,
                            name: folder.name,
                            description: folder.description,
                            documentation: folder.documentation,
                            folderAuth: (folder.folderAuth as Prisma.InputJsonValue) ?? undefined,
                            ...(folder.scripts ? { scripts: folder.scripts as Prisma.InputJsonValue } : {}),
                            order: folder.order,
                        }));
                        for (let i = 0; i < folderRows.length; i += REQUEST_BATCH_SIZE) {
                            await (tx.apiFolder as any).createMany({ data: folderRows.slice(i, i + REQUEST_BATCH_SIZE) });
                        }
                        for (const { id, folder } of assigned) {
                            totalFolders += 1;
                            queueRequests(folder.requests, id);
                            for (const child of folder.folders) {
                                nextLevel.push({ folder: child, parentId: id });
                            }
                        }
                    } else {
                        const createdPairs = await Promise.all(
                            level.map(async ({ folder, parentId }) => {
                                const folderRow = await tx.apiFolder.create({
                                    data: {
                                        collectionId: collection.id,
                                        parentId,
                                        name: folder.name,
                                        description: folder.description,
                                        documentation: folder.documentation,
                                        folderAuth: (folder.folderAuth as Prisma.InputJsonValue) ?? undefined,
                                        ...(folder.scripts ? { scripts: folder.scripts as Prisma.InputJsonValue } : {}),
                                        order: folder.order,
                                    },
                                });
                                return { folder, id: folderRow.id };
                            }),
                        );
                        for (const { folder, id } of createdPairs) {
                            totalFolders += 1;
                            queueRequests(folder.requests, id);
                            for (const child of folder.folders) {
                                nextLevel.push({ folder: child, parentId: id });
                            }
                        }
                    }
                    level = nextLevel;
                }

                for (let i = 0; i < requestRows.length; i += REQUEST_BATCH_SIZE) {
                    const batch = requestRows.slice(i, i + REQUEST_BATCH_SIZE);
                    const result = await tx.apiRequest.createMany({ data: batch });
                    totalRequests += typeof result?.count === 'number' ? result.count : batch.length;
                }
            }

            return { collectionIds, folders: totalFolders, requests: totalRequests };
        },
        { timeout: 120_000 },
    );
}

// ---------------------------------------------------------------------------
// POST /import-postman
// ---------------------------------------------------------------------------

export const importPostmanCollection = async (req: ApiCollectionIoRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = projectIdFromRequest(req);
        if (!projectId) throw new CollectionIoValidationError('projectId is required');

        await assertProjectApiActor(actor, projectId);
        const caps = await resolveWorkspaceCapabilities(actor, projectId);
        if (!(caps.isFullAdmin || caps.canCreateCollections || caps.canManageCollections)) {
            throw new ApiAccessError(403, 'API access denied: collection import permission required');
        }

        const raw = readJsonPayload(req, 'Postman collection JSON is required (multipart file or raw body)');
        const payloads = extractPostmanCollectionPayloads(raw);
        const sharedCtx: ParseContext = { warnings: [], requestCount: 0 };
        const parsedList = payloads.map((entry) => parsePostmanCollection(entry, sharedCtx));
        const result = await createCollectionsFromImport(projectId, actor, caps, parsedList);

        res.status(201).json({
            collectionId: result.collectionIds[0],
            ...(result.collectionIds.length > 1
                ? { collectionIds: result.collectionIds, collections: result.collectionIds.length }
                : {}),
            folders: result.folders,
            requests: result.requests,
            warnings: capWarnings(sharedCtx.warnings),
        });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// GET /export-postman?collectionId=[&includeSecrets=true]
// ---------------------------------------------------------------------------

function storedPairs(
    value: unknown,
): Array<{ key: string; value: string; disabled?: boolean; description?: string }> {
    if (!Array.isArray(value)) return [];
    return value
        .filter((entry: any) => entry && typeof entry === 'object' && typeof entry.key === 'string')
        .map((entry: any) => {
            const description = extractDescription(entry.description, MAX_DESCRIPTION_LENGTH);
            return {
                key: entry.key,
                value: entry.value === undefined || entry.value === null ? '' : String(entry.value),
                ...(entry.enabled === false ? { disabled: true } : {}),
                ...(description ? { description } : {}),
            };
        });
}

function urlencodedEntries(
    raw: unknown,
): Array<{ key: string; value: string; type: string; disabled?: boolean; description?: string }> {
    if (typeof raw === 'string') {
        const entries: Array<{ key: string; value: string; type: string }> = [];
        new URLSearchParams(raw).forEach((value, key) => entries.push({ key, value, type: 'text' }));
        return entries;
    }
    if (Array.isArray(raw)) {
        return raw
            .filter((entry: any) => entry && typeof entry === 'object' && typeof entry.key === 'string')
            .map((entry: any) => {
                const description = extractDescription(entry.description, MAX_DESCRIPTION_LENGTH);
                return {
                    key: entry.key,
                    value: entry.value === undefined || entry.value === null ? '' : String(entry.value),
                    type: 'text',
                    ...(entry.enabled === false ? { disabled: true } : {}),
                    ...(description ? { description } : {}),
                };
            });
    }
    if (raw && typeof raw === 'object') {
        return Object.entries(raw as Record<string, unknown>)
            .filter(([key]) => !isUnsafeKey(key))
            .map(([key, value]) => ({
                key,
                value: String(value ?? ''),
                type: 'text',
            }));
    }
    return [];
}

/** Internal body shape -> Postman body (raw / urlencoded / formdata / graphql). */
function storedBody(value: unknown): any | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const body = value as Record<string, any>;
    const mode = typeof body.mode === 'string' ? body.mode.toLowerCase() : '';

    if (JSON_OBJECT_BODY_TYPES.has(mode)) {
        const raw = typeof body.raw === 'string' ? body.raw : JSON.stringify(body.raw ?? '');
        return { mode: 'raw', raw, options: { raw: { language: mode === 'json' ? 'json' : 'text' } } };
    }
    if (URLENCODED_BODY_TYPES.has(mode)) {
        const source = Array.isArray(body.urlencoded) ? body.urlencoded : body.raw;
        return { mode: 'urlencoded', urlencoded: urlencodedEntries(source) };
    }
    if (FORMDATA_BODY_TYPES.has(mode)) {
        const entries = Array.isArray(body.formdata) ? body.formdata : Array.isArray(body.raw) ? body.raw : [];
        return {
            mode: 'formdata',
            formdata: entries
                .filter((entry: any) => entry && typeof entry === 'object' && typeof entry.key === 'string')
                .map((entry: any) => {
                    const description = extractDescription(entry.description, MAX_DESCRIPTION_LENGTH);
                    return {
                        key: entry.key,
                        value: String(entry.value ?? ''),
                        type: 'text',
                        ...(entry.enabled === false ? { disabled: true } : {}),
                        ...(description ? { description } : {}),
                    };
                }),
        };
    }
    if (mode === 'graphql') {
        const gql = body.graphql && typeof body.graphql === 'object' && !Array.isArray(body.graphql) ? body.graphql : {};
        return {
            mode: 'graphql',
            graphql: {
                query: typeof gql.query === 'string' ? gql.query : '',
                variables:
                    typeof gql.variables === 'string'
                        ? gql.variables
                        : gql.variables !== undefined && gql.variables !== null
                          ? JSON.stringify(gql.variables)
                          : '',
            },
        };
    }

    return { mode: 'raw', raw: JSON.stringify(body), options: { raw: { language: 'json' } } };
}

/** Internal auth shape -> Postman auth (always pass masked OR explicitly decrypted auth). */
function storedAuth(value: unknown, includeSecrets: boolean): any | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const processed = (includeSecrets ? decryptAuthSecrets(value) : maskAuthSecrets(value)) as Record<string, any>;
    const type = String(processed.type ?? '').toLowerCase();

    if (type === 'bearer' || type === 'bearertoken') {
        return { type: 'bearer', bearer: [{ key: 'token', value: String(processed.token ?? ''), type: 'string' }] };
    }
    if (type === 'basic') {
        return {
            type: 'basic',
            basic: [
                { key: 'username', value: String(processed.username ?? ''), type: 'string' },
                { key: 'password', value: String(processed.password ?? ''), type: 'string' },
            ],
        };
    }
    if (type === 'apikey') {
        return {
            type: 'apikey',
            apikey: [
                { key: 'key', value: String(processed.key ?? ''), type: 'string' },
                { key: 'value', value: String(processed.value ?? ''), type: 'string' },
                {
                    key: 'in',
                    value: String(processed.addTo ?? 'header').toLowerCase() === 'query' ? 'query' : 'header',
                    type: 'string',
                },
            ],
        };
    }
    if (type === 'oauth2') {
        const oauth2Entries: Array<{ key: string; value: string; type: string }> = [];
        const keys = [
            'accessToken',
            'token',
            'refreshToken',
            'clientSecret',
            'clientId',
            'tokenUrl',
            'authUrl',
            'scope',
            'grantType',
            'headerPrefix',
            'addTokenTo',
        ];
        for (const key of keys) {
            if (typeof processed[key] === 'string' && processed[key]) {
                oauth2Entries.push({ key, value: processed[key], type: 'string' });
            }
        }
        return { type: 'oauth2', oauth2: oauth2Entries };
    }
    if (type === 'noauth' || !type) return { type: 'noauth' };

    return { type: processed.type };
}

function requestToPostmanItem(row: any, includeSecrets: boolean): any {
    const processedHeaders = includeSecrets ? decryptHeadersForExport(row.headers) : maskHeaders(row.headers);
    const request: Record<string, any> = {
        method: row.method,
        header: storedPairs(processedHeaders),
    };

    const query = storedPairs(row.queryParams);
    const pathVars = storedPairs(row.pathParams);
    if (query.length || pathVars.length) {
        request.url = {
            raw: appendQueryString(stripQueryString(String(row.url ?? '')), query),
            ...(query.length ? { query } : {}),
            ...(pathVars.length ? { variable: pathVars } : {}),
        };
    } else {
        request.url = row.url;
    }

    const body = storedBody(row.body);
    if (body) request.body = body;

    const auth = storedAuth(row.auth, includeSecrets);
    if (auth) request.auth = auth;

    if (typeof row.documentation === 'string' && row.documentation.trim()) {
        request.description = row.documentation;
    }

    const events = exportScriptsEvents(row.scripts);
    return { name: row.name, ...(events ? { event: events } : {}), request, response: [] };
}

function buildExportItems(folders: any[], requests: any[], includeSecrets: boolean): any[] {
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
            const folderAuth = storedAuth(folder.folderAuth, includeSecrets);
            const folderEvents = exportScriptsEvents(folder.scripts);
            items.push({
                name: folder.name,
                ...(folder.description ? { description: folder.description } : {}),
                ...(folder.documentation && folder.documentation !== folder.description
                    ? { documentation: folder.documentation }
                    : {}),
                ...(folderAuth ? { auth: folderAuth } : {}),
                ...(folderEvents ? { event: folderEvents } : {}),
                item: [
                    ...build(folder.id, depth + 1),
                    ...(requestsByFolder.get(folder.id) ?? []).map((reqRow) =>
                        requestToPostmanItem(reqRow, includeSecrets),
                    ),
                ],
            });
        }
        return items;
    };

    return [
        ...build(null, 0),
        ...(requestsByFolder.get(null) ?? []).map((reqRow) => requestToPostmanItem(reqRow, includeSecrets)),
    ];
}

function exportFilename(name: string, suffix: string): string {
    const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 100);
    return `${slug || 'export'}.${suffix}`;
}

export const exportPostmanCollection = async (req: ApiCollectionIoRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const rawId = (req.query as any)?.collectionId;
        const collectionId = typeof rawId === 'string' ? rawId : '';
        if (!collectionId) throw new CollectionIoValidationError('collectionId is required');

        const collection = await prisma.apiCollection.findFirst({ where: { id: collectionId } });
        if (!collection) throw new ApiAccessError(404, 'Collection not found');

        // Block cross-project bypass when invoked via /api/projects/:id/api/export-postman.
        const paramProjectId = typeof (req.params as any)?.id === 'string' ? (req.params as any).id : '';
        if (paramProjectId && collection.projectId !== paramProjectId) {
            throw new ApiAccessError(404, 'Collection not found');
        }

        await assertProjectApiActor(actor, collection.projectId);
        const accessLevel = await requireApiAccess(actor, collectionId, 'view');

        const wantsSecrets = wantsIncludeSecrets(req);
        if (wantsSecrets && actor.kind !== 'staff') {
            throw new ApiAccessError(403, 'Secret export is restricted to project administrators');
        }
        if (wantsSecrets && !hasLevel(accessLevel, 'manage')) {
            throw new ApiAccessError(403, 'Manage access is required to export secrets');
        }
        const includeSecrets = wantsSecrets && hasLevel(accessLevel, 'manage');

        const [folders, requests] = await Promise.all([
            prisma.apiFolder.findMany({ where: { collectionId }, orderBy: { order: 'asc' } }),
            prisma.apiRequest.findMany({ where: { collectionId }, orderBy: { order: 'asc' } }),
        ]);

        const collectionAuth = storedAuth(collection.collectionAuth, includeSecrets);
        const exportedVariables = exportCollectionVariables(collection.variables, includeSecrets);
        const collectionEvents = exportScriptsEvents(collection.scripts);

        const payload: Record<string, any> = {
            info: {
                name: collection.name,
                ...(collection.description ? { description: collection.description } : {}),
                ...(collection.documentation && collection.documentation !== collection.description
                    ? { documentation: collection.documentation }
                    : {}),
                schema: POSTMAN_SCHEMA,
            },
            item: buildExportItems(folders, requests, includeSecrets),
            ...(collectionAuth ? { auth: collectionAuth } : {}),
            ...(exportedVariables.length ? { variable: exportedVariables } : {}),
            ...(collectionEvents ? { event: collectionEvents } : {}),
        };

        if (includeSecrets) {
            await recordExportAudit(
                actor,
                collection.projectId,
                'EXPORT_COLLECTION_SECRETS',
                'ApiCollection',
                collection.id,
                'Exported Postman collection with decrypted secrets',
            );
        }

        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="${exportFilename(collection.name, 'postman_collection.json')}"`);
        res.send(JSON.stringify(payload, null, 2));
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// POST /import-postman-environment
// ---------------------------------------------------------------------------

export const importPostmanEnvironment = async (req: ApiCollectionIoRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const projectId = projectIdFromRequest(req);
        if (!projectId) throw new CollectionIoValidationError('projectId is required');

        const requestedScope = String((req.body as any)?.scope ?? (req.query as any)?.scope ?? 'project')
            .trim()
            .toLowerCase();
        if (requestedScope !== 'project' && requestedScope !== 'personal') {
            throw new CollectionIoValidationError('scope must be "project" or "personal"');
        }
        if (requestedScope === 'personal' && actor.kind === 'client') {
            throw new CollectionIoValidationError(
                'Personal environments are not supported for main client accounts; use scope="project"',
            );
        }

        await assertProjectApiActor(actor, projectId);
        const caps = await resolveWorkspaceCapabilities(actor, projectId);
        if (
            requestedScope === 'project' &&
            !(caps.isFullAdmin || caps.canCreateEnvironments || caps.canManageEnvironments)
        ) {
            throw new ApiAccessError(403, 'API access denied: environment creation permission required');
        }

        const payload = readJsonPayload(req, 'Postman environment JSON is required (multipart file or raw body)');
        const raw =
            payload && typeof payload === 'object' && !Array.isArray(payload) && (payload as any).environment !== undefined
                ? (payload as any).environment
                : payload;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            throw new CollectionIoValidationError('Invalid Postman environment: expected a JSON object');
        }

        const name = trimmedName((raw as any).name) || 'Imported Environment';
        const description = extractDescription((raw as any).description, MAX_DESCRIPTION_LENGTH) ?? null;
        const values = Array.isArray((raw as any).values) ? (raw as any).values : [];
        const warnings: string[] = [];
        const variables: StoredVariable[] = [];
        const seen = new Set<string>();

        for (const entry of values) {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                warnings.push('Skipped an invalid environment variable');
                continue;
            }
            const key = typeof entry.key === 'string' ? entry.key.trim().slice(0, MAX_NAME_LENGTH) : '';
            if (!key) {
                warnings.push('Skipped an environment variable with an empty key');
                continue;
            }
            if (isUnsafeKey(key) || !ENV_KEY_PATTERN.test(key)) {
                warnings.push(`Skipped "${key}": key must match /^[A-Za-z_][A-Za-z0-9_]*$/`);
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

            const secret = String(entry.type ?? '').toLowerCase() === 'secret' || entry.secret === true;
            const enabled = entry.enabled !== false;
            const value = entry.value === undefined || entry.value === null ? '' : String(entry.value);
            const entryDesc = extractDescription(entry.description, MAX_DESCRIPTION_LENGTH);
            variables.push({
                key,
                value: secret && value ? encryptSecretValue(value) : value,
                secret,
                enabled,
                ...(entryDesc ? { description: entryDesc } : {}),
            });
        }

        if (variables.length === 0) {
            throw new CollectionIoValidationError('No valid environment variables found', capWarnings(warnings));
        }

        const ownerUserId = requestedScope === 'personal' && actor.kind === 'staff' ? actor.userId : null;
        const ownerClientMemberId =
            requestedScope === 'personal' && actor.kind === 'client_member' ? actor.memberId : null;

        const existingWhere: Prisma.ApiEnvironmentWhereInput =
            requestedScope === 'personal'
                ? { projectId, name, scope: 'personal', ownerUserId, ownerClientMemberId }
                : { projectId, name, scope: 'project' };
        const existing = await prisma.apiEnvironment.findFirst({ where: existingWhere, select: { id: true } });
        if (existing) throw new ApiAccessError(409, 'Environment name already exists in this scope');

        const environment = await prisma.apiEnvironment.create({
            data: {
                projectId,
                name,
                description,
                scope: requestedScope,
                ownerUserId,
                ownerClientMemberId,
                variables: variables as Prisma.InputJsonValue,
                isActive: false,
            },
        });

        res.status(201).json({
            id: environment.id,
            name: environment.name,
            description: environment.description ?? null,
            scope: environment.scope,
            isActive: environment.isActive,
            variables: maskVariables(environment.variables),
            warnings: capWarnings(warnings),
        });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// GET /environments/:envId/export-postman[?includeSecrets=true]
// ---------------------------------------------------------------------------

export const exportPostmanEnvironment = async (req: ApiCollectionIoRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const envId = typeof req.params?.envId === 'string' ? req.params.envId : '';
        if (!envId) throw new CollectionIoValidationError('envId is required');

        const environment = await prisma.apiEnvironment.findFirst({ where: { id: envId } });
        if (!environment) throw new ApiAccessError(404, 'Environment not found');

        await assertProjectApiActor(actor, environment.projectId);
        const caps = await resolveWorkspaceCapabilities(actor, environment.projectId);

        let canExportSecrets = false;
        if (environment.scope === 'personal') {
            const isOwner =
                (actor.kind === 'staff' && environment.ownerUserId === actor.userId) ||
                (actor.kind === 'client_member' && environment.ownerClientMemberId === actor.memberId);
            if (!isOwner) throw new ApiAccessError(404, 'Environment not found');
            canExportSecrets = true;
        } else {
            const canView =
                caps.isFullAdmin ||
                caps.canViewEnvironments ||
                caps.canCreateEnvironments ||
                caps.canManageEnvironments ||
                caps.canManageVariables;
            if (!canView) throw new ApiAccessError(403, 'API access denied');
            canExportSecrets = caps.isFullAdmin || caps.canManageEnvironments;
        }

        const wantsSecrets = wantsIncludeSecrets(req);
        if (wantsSecrets && actor.kind !== 'staff') {
            throw new ApiAccessError(403, 'Secret export is restricted to project administrators');
        }
        if (wantsSecrets && !canExportSecrets) {
            throw new ApiAccessError(403, 'Manage access is required to export environment secrets');
        }
        const includeSecrets = wantsSecrets && canExportSecrets;

        const resolvedVars = includeSecrets
            ? decryptVariablesForExport(environment.variables)
            : maskVariables(environment.variables);

        const payload = {
            id: environment.id,
            name: environment.name,
            ...(environment.description ? { description: environment.description } : {}),
            values: resolvedVars.map((entry) => ({
                key: entry.key,
                value: entry.value,
                type: entry.secret ? 'secret' : 'default',
                enabled: entry.enabled !== false,
                ...(entry.description ? { description: entry.description } : {}),
            })),
            _postman_variable_scope: 'environment',
            _postman_exported_at: new Date().toISOString(),
            _postman_exported_using: 'Applizor ERP API Workspace',
        };

        if (includeSecrets) {
            await recordExportAudit(
                actor,
                environment.projectId,
                'EXPORT_ENV_SECRETS',
                'ApiEnvironment',
                environment.id,
                'Exported Postman environment with decrypted secrets',
            );
        }

        res.setHeader('Content-Type', 'application/json');
        res.setHeader(
            'Content-Disposition',
            `attachment; filename="${exportFilename(environment.name, 'postman_environment.json')}"`,
        );
        res.send(JSON.stringify(payload, null, 2));
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// cURL tokenizer & parser (pure JS, zero shell execution)
// ---------------------------------------------------------------------------

const CURL_SKIP_VALUE_FLAGS = new Set([
    '--connect-timeout',
    '--max-time',
    '-m',
    '--output',
    '-o',
    '--proxy',
    '-x',
    '--proxy-user',
    '--cacert',
    '--capath',
    '--cert',
    '--key',
    '--resolve',
    '--retry',
    '--retry-delay',
    '--retry-max-time',
    '--write-out',
    '-w',
    '--interface',
    '--ciphers',
    '--max-redirs',
    '--dump-header',
    '-D',
]);

function tokenizeCurl(input: string): string[] {
    const normalized = input.replace(/\\\r?\n/g, ' ').trim();
    const tokens: string[] = [];
    let current = '';
    let tokenStarted = false;
    let i = 0;

    while (i < normalized.length) {
        const ch = normalized[i];

        if (/\s/.test(ch)) {
            if (tokenStarted) {
                tokens.push(current);
                current = '';
                tokenStarted = false;
            }
            i += 1;
            continue;
        }

        // ANSI-C quoting: $'...'
        if (ch === '$' && normalized[i + 1] === "'") {
            tokenStarted = true;
            i += 2;
            let closed = false;
            while (i < normalized.length) {
                const c = normalized[i];
                if (c === "'") {
                    i += 1;
                    closed = true;
                    break;
                }
                if (c === '\\' && i + 1 < normalized.length) {
                    const next = normalized[i + 1];
                    const mapped: Record<string, string> = { n: '\n', r: '\r', t: '\t', '\\': '\\', "'": "'", '"': '"' };
                    current += mapped[next] ?? next;
                    i += 2;
                    continue;
                }
                current += c;
                i += 1;
            }
            if (!closed) throw new CollectionIoValidationError('Invalid cURL command: unclosed ANSI-C quote');
            continue;
        }

        if (ch === "'") {
            tokenStarted = true;
            i += 1;
            const end = normalized.indexOf("'", i);
            if (end === -1) throw new CollectionIoValidationError('Invalid cURL command: unclosed single quote');
            current += normalized.slice(i, end);
            i = end + 1;
            continue;
        }

        if (ch === '"') {
            tokenStarted = true;
            i += 1;
            let closed = false;
            while (i < normalized.length) {
                const c = normalized[i];
                if (c === '"') {
                    i += 1;
                    closed = true;
                    break;
                }
                if (c === '\\' && i + 1 < normalized.length) {
                    const next = normalized[i + 1];
                    if (next === '"' || next === '\\' || next === '$' || next === '`') {
                        current += next;
                    } else if (next === 'n') {
                        current += '\n';
                    } else if (next === 'r') {
                        current += '\r';
                    } else if (next === 't') {
                        current += '\t';
                    } else {
                        current += c + next;
                    }
                    i += 2;
                    continue;
                }
                current += c;
                i += 1;
            }
            if (!closed) throw new CollectionIoValidationError('Invalid cURL command: unclosed double quote');
            continue;
        }

        if (ch === '\\' && i + 1 < normalized.length) {
            tokenStarted = true;
            current += normalized[i + 1];
            i += 2;
            continue;
        }

        tokenStarted = true;
        current += ch;
        i += 1;
    }

    if (tokenStarted) tokens.push(current);
    return tokens;
}

type ParsedCurlData = {
    method: string;
    url: string;
    headers: ParsedPair[] | null;
    queryParams: ParsedPair[] | null;
    body: any | null;
    auth: any | null;
    warnings: string[];
};

function parseCurlCommand(command: string): ParsedCurlData {
    if (command.length > MAX_CURL_LENGTH) {
        throw new CollectionIoValidationError(`cURL command must be at most ${MAX_CURL_LENGTH} characters`);
    }
    const tokens = tokenizeCurl(command);
    if (tokens.length === 0) throw new CollectionIoValidationError('cURL command is empty');

    let startIndex = 0;
    const firstBase = tokens[0].split('/').pop()?.toLowerCase();
    if (firstBase === 'curl') startIndex = 1;

    let explicitMethod: string | null = null;
    let rawUrl = '';
    let forceGet = false;
    let isHead = false;
    let auth: any | null = null;
    const headers: ParsedPair[] = [];
    const dataParts: string[] = [];
    let sawUrlencodedData = false;
    const formFields: ParsedPair[] = [];
    const warnings: string[] = [];

    const takeValue = (flag: string, idx: number, inlineValue?: string): { value: string; nextIdx: number } => {
        if (inlineValue !== undefined) return { value: inlineValue, nextIdx: idx };
        if (idx + 1 >= tokens.length) {
            throw new CollectionIoValidationError(`Invalid cURL command: missing value for ${flag}`);
        }
        return { value: tokens[idx + 1], nextIdx: idx + 1 };
    };

    const addHeader = (line: string) => {
        const sep = line.indexOf(':');
        if (sep === -1) {
            warnings.push(`Ignored malformed header "${line.slice(0, 60)}"`);
            return;
        }
        const key = line.slice(0, sep).trim();
        const value = line.slice(sep + 1).trim();
        if (!key || isUnsafeKey(key)) {
            warnings.push(`Ignored unsafe or empty header "${key}"`);
            return;
        }
        // Lift Bearer token into structured auth so it is cleanly encrypted & round-tripped.
        if (key.toLowerCase() === 'authorization' && !auth) {
            const bearerMatch = /^Bearer\s+(.+)$/i.exec(value);
            if (bearerMatch) {
                auth = { type: 'bearer', token: bearerMatch[1].trim() };
                return;
            }
        }
        headers.push({ key, value, enabled: true });
    };

    for (let i = startIndex; i < tokens.length; i += 1) {
        const token = tokens[i];

        if (token === '-X' || token === '--request' || (token.startsWith('--request=') && token.length > 10)) {
            const inline = token.startsWith('--request=') ? token.slice(10) : undefined;
            const { value, nextIdx } = takeValue(token, i, inline);
            explicitMethod = value.toUpperCase();
            i = nextIdx;
            continue;
        }
        if (token.startsWith('-X') && token.length > 2) {
            explicitMethod = token.slice(2).toUpperCase();
            continue;
        }

        if (token === '--url' || token.startsWith('--url=')) {
            const inline = token.startsWith('--url=') ? token.slice(6) : undefined;
            const { value, nextIdx } = takeValue(token, i, inline);
            rawUrl = value.trim();
            i = nextIdx;
            continue;
        }

        if (token === '-H' || token === '--header' || token.startsWith('--header=')) {
            const inline = token.startsWith('--header=') ? token.slice(9) : undefined;
            const { value, nextIdx } = takeValue(token, i, inline);
            addHeader(value);
            i = nextIdx;
            continue;
        }
        if (token.startsWith('-H') && token.length > 2) {
            addHeader(token.slice(2));
            continue;
        }

        if (token === '-u' || token === '--user' || token.startsWith('--user=')) {
            const inline = token.startsWith('--user=') ? token.slice(7) : undefined;
            const { value, nextIdx } = takeValue(token, i, inline);
            const sep = value.indexOf(':');
            auth = {
                type: 'basic',
                username: sep === -1 ? value : value.slice(0, sep),
                password: sep === -1 ? '' : value.slice(sep + 1),
            };
            i = nextIdx;
            continue;
        }

        if (token === '-b' || token === '--cookie' || token.startsWith('--cookie=')) {
            const inline = token.startsWith('--cookie=') ? token.slice(9) : undefined;
            const { value, nextIdx } = takeValue(token, i, inline);
            headers.push({ key: 'Cookie', value, enabled: true });
            i = nextIdx;
            continue;
        }

        if (token === '-A' || token === '--user-agent' || token.startsWith('--user-agent=')) {
            const inline = token.startsWith('--user-agent=') ? token.slice(13) : undefined;
            const { value, nextIdx } = takeValue(token, i, inline);
            headers.push({ key: 'User-Agent', value, enabled: true });
            i = nextIdx;
            continue;
        }

        if (token === '-e' || token === '--referer' || token.startsWith('--referer=')) {
            const inline = token.startsWith('--referer=') ? token.slice(10) : undefined;
            const { value, nextIdx } = takeValue(token, i, inline);
            headers.push({ key: 'Referer', value, enabled: true });
            i = nextIdx;
            continue;
        }

        if (
            token === '-d' ||
            token === '--data' ||
            token === '--data-raw' ||
            token === '--data-binary' ||
            token === '--data-ascii' ||
            token === '--data-urlencode' ||
            token.startsWith('--data=') ||
            token.startsWith('--data-raw=') ||
            token.startsWith('--data-binary=') ||
            token.startsWith('--data-ascii=') ||
            token.startsWith('--data-urlencode=')
        ) {
            const eq = token.indexOf('=');
            const inline = eq !== -1 ? token.slice(eq + 1) : undefined;
            const flag = eq !== -1 ? token.slice(0, eq) : token;
            const { value, nextIdx } = takeValue(flag, i, inline);
            if (flag === '--data-urlencode') sawUrlencodedData = true;
            dataParts.push(value);
            i = nextIdx;
            continue;
        }
        if (token.startsWith('-d') && token.length > 2) {
            dataParts.push(token.slice(2));
            continue;
        }

        if (
            token === '-F' ||
            token === '--form' ||
            token === '--form-string' ||
            token.startsWith('--form=') ||
            token.startsWith('--form-string=')
        ) {
            const eq = token.indexOf('=');
            const inline = eq !== -1 ? token.slice(eq + 1) : undefined;
            const flag = eq !== -1 ? token.slice(0, eq) : token;
            const { value, nextIdx } = takeValue(flag, i, inline);
            const sep = value.indexOf('=');
            if (sep !== -1) {
                const key = value.slice(0, sep).trim();
                const fieldVal = value.slice(sep + 1);
                if (flag !== '--form-string' && fieldVal.startsWith('@')) {
                    warnings.push(`Skipped file field "${key}" in form data`);
                } else if (key && !isUnsafeKey(key)) {
                    formFields.push({ key, value: fieldVal, enabled: true });
                }
            }
            i = nextIdx;
            continue;
        }

        if (token === '-G' || token === '--get') {
            forceGet = true;
            continue;
        }
        if (token === '-I' || token === '--head') {
            isHead = true;
            continue;
        }
        if (token === '--') {
            if (i + 1 < tokens.length && !rawUrl) rawUrl = tokens[i + 1].trim();
            break;
        }

        if (CURL_SKIP_VALUE_FLAGS.has(token)) {
            i += 1;
            continue;
        }
        if (token.startsWith('-')) {
            continue;
        }

        if (!rawUrl) rawUrl = token.trim();
    }

    if (!rawUrl) throw new CollectionIoValidationError('Invalid cURL command: URL is required');
    if (rawUrl.length > MAX_URL_LENGTH) {
        throw new CollectionIoValidationError(`URL must be at most ${MAX_URL_LENGTH} characters`);
    }
    if (!ALLOWED_CURL_URL_PATTERN.test(rawUrl)) {
        throw new CollectionIoValidationError('Only http://, https://, relative (/...), or {{variable}} URLs are supported');
    }

    let method = explicitMethod ?? (isHead ? 'HEAD' : dataParts.length > 0 || formFields.length > 0 ? 'POST' : 'GET');
    if (forceGet && !explicitMethod) method = 'GET';
    if (!(HTTP_METHODS as readonly string[]).includes(method)) {
        warnings.push(`Unsupported method "${method}" imported as GET`);
        method = 'GET';
    }

    // Parse query params from URL, and fold `-G` data parts into queryParams.
    const queryParams: ParsedPair[] = [];
    const qs = extractQueryString(rawUrl);
    if (qs) {
        new URLSearchParams(qs).forEach((value, key) => {
            if (!isUnsafeKey(key)) queryParams.push({ key, value, enabled: true });
        });
    }

    let body: any | null = null;
    if (forceGet && dataParts.length > 0) {
        for (const part of dataParts) {
            new URLSearchParams(part).forEach((value, key) => {
                if (!isUnsafeKey(key)) queryParams.push({ key, value, enabled: true });
            });
        }
    } else if (formFields.length > 0) {
        body = { mode: 'formdata', formdata: formFields };
    } else if (dataParts.length > 0) {
        const contentType = headers.find((h) => h.key.toLowerCase() === 'content-type')?.value.toLowerCase() ?? '';
        const combined = dataParts.join('&');
        if (sawUrlencodedData) {
            const urlencoded: ParsedPair[] = [];
            for (const part of dataParts) {
                const sep = part.indexOf('=');
                if (sep === -1) {
                    if (part && !isUnsafeKey(part)) urlencoded.push({ key: part, value: '', enabled: true });
                } else {
                    const key = part.slice(0, sep);
                    const value = part.slice(sep + 1);
                    if (key && !isUnsafeKey(key)) urlencoded.push({ key, value, enabled: true });
                }
            }
            body = urlencoded.length ? { mode: 'urlencoded', urlencoded } : { mode: 'text', raw: combined };
        } else if (contentType.includes('application/x-www-form-urlencoded')) {
            const urlencoded: ParsedPair[] = [];
            new URLSearchParams(combined).forEach((value, key) => {
                if (!isUnsafeKey(key)) urlencoded.push({ key, value, enabled: true });
            });
            body = urlencoded.length ? { mode: 'urlencoded', urlencoded } : { mode: 'text', raw: combined };
        } else if (contentType.includes('application/json')) {
            body = { mode: 'json', raw: combined };
        } else {
            const trimmed = combined.trim();
            let looksJson = false;
            if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
                try {
                    safeJsonParse(trimmed);
                    looksJson = true;
                } catch {
                    looksJson = false;
                }
            }
            body = { mode: looksJson ? 'json' : 'text', raw: combined };
        }
    }

    const baseUrl = queryParams.length > 0 ? stripQueryString(rawUrl) : rawUrl;
    return {
        method,
        url: baseUrl,
        headers: headers.length ? headers : null,
        queryParams: queryParams.length ? queryParams : null,
        body,
        auth,
        warnings,
    };
}

function defaultCurlRequestName(method: string, rawUrl: string): string {
    const clean = stripQueryString(rawUrl);
    const pathMatch = clean.replace(/^https?:\/\/[^/]+/i, '').replace(/^\/+/, '');
    const suffix = pathMatch ? `/${pathMatch.slice(0, 120)}` : '/';
    return `${method} ${suffix}`.slice(0, MAX_NAME_LENGTH);
}

// ---------------------------------------------------------------------------
// POST /collections/:collectionId/import-curl
// ---------------------------------------------------------------------------

export const importCurl = async (req: ApiCollectionIoRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const collectionId = typeof req.params?.collectionId === 'string' ? req.params.collectionId : '';
        if (!collectionId) throw new CollectionIoValidationError('collectionId is required');

        const collection = await prisma.apiCollection.findFirst({
            where: { id: collectionId },
            select: { id: true, projectId: true },
        });
        if (!collection) throw new ApiAccessError(404, 'Collection not found');

        await assertProjectApiActor(actor, collection.projectId);

        const rawFolderId = (req.body as any)?.folderId;
        const folderId = typeof rawFolderId === 'string' && rawFolderId.trim() ? rawFolderId.trim() : null;
        if (folderId) {
            const folder = await prisma.apiFolder.findFirst({
                where: { id: folderId, collectionId },
                select: { id: true },
            });
            if (!folder) throw new ApiAccessError(404, 'Folder not found');
        }

        await requireApiAccess(actor, collectionId, 'edit', folderId ?? undefined);

        const rawCurl =
            typeof (req.body as any)?.curl === 'string'
                ? (req.body as any).curl
                : typeof (req.body as any)?.command === 'string'
                  ? (req.body as any).command
                  : '';
        if (!rawCurl.trim()) throw new CollectionIoValidationError('curl command string is required');

        const parsed = parseCurlCommand(rawCurl);
        const name = trimmedName((req.body as any)?.name) || defaultCurlRequestName(parsed.method, parsed.url);

        const last = await prisma.apiRequest.findFirst({
            where: { collectionId, folderId },
            orderBy: { order: 'desc' },
            select: { order: true },
        });
        const order = (last?.order ?? 0) + 1;

        const created = await prisma.apiRequest.create({
            data: {
                collectionId,
                folderId,
                name,
                method: parsed.method,
                url: parsed.url,
                headers: parsed.headers ? (encryptRequestHeaders(parsed.headers) as Prisma.InputJsonValue) : undefined,
                queryParams: (parsed.queryParams as Prisma.InputJsonValue) ?? undefined,
                body: (parsed.body as Prisma.InputJsonValue) ?? undefined,
                auth: parsed.auth ? (encryptAuthSecrets(parsed.auth) as Prisma.InputJsonValue) : undefined,
                order,
            },
        });

        res.status(201).json({
            ...created,
            headers: maskHeaders(created.headers),
            auth: maskAuthSecrets(created.auth),
            warnings: capWarnings(parsed.warnings),
        });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// GET /requests/:requestId/curl[?includeSecrets=true][&format=text]
// ---------------------------------------------------------------------------

function shellQuote(value: string): string {
    return `'${value.replace(/'/g, `'\\''`)}'`;
}

function maskCurlSecretValue(value: string, isAuthHeader = false): string {
    const trimmed = value.trim();
    if (!trimmed) return '';
    if (isAuthHeader) {
        if (BEARER_TEMPLATE_PATTERN.test(trimmed)) return trimmed;
        if (/^Bearer\s+/i.test(trimmed)) return `Bearer ${CURL_REDACT_PLACEHOLDER}`;
        return CURL_REDACT_PLACEHOLDER;
    }
    return TEMPLATE_VAR_ONLY_PATTERN.test(trimmed) ? trimmed : CURL_REDACT_PLACEHOLDER;
}

function buildCurlCommand(requestRow: any, includeSecrets: boolean): string {
    const method = String(requestRow.method ?? 'GET').toUpperCase();
    const rawQuery = storedPairs(requestRow.queryParams);
    let url = rawQuery.length
        ? appendQueryString(stripQueryString(String(requestRow.url ?? '')), rawQuery)
        : String(requestRow.url ?? '');

    const rawAuth = requestRow.auth && typeof requestRow.auth === 'object' ? (requestRow.auth as Record<string, any>) : null;
    const processedAuth = rawAuth
        ? ((includeSecrets ? decryptAuthSecrets(rawAuth) : rawAuth) as Record<string, any>)
        : null;
    const authType = String(processedAuth?.type ?? '').toLowerCase();

    // Append API key query param cleanly before quoting URL (preserving any existing inline query params).
    if (authType === 'apikey' && String(processedAuth?.addTo ?? 'header').toLowerCase() === 'query' && processedAuth?.key) {
        const rawKeyVal = String(processedAuth.value ?? '');
        const keyVal = includeSecrets ? rawKeyVal : maskCurlSecretValue(rawKeyVal);
        url = appendQueryString(url, [{ key: String(processedAuth.key), value: keyVal }]);
    }

    const parts: string[] = [`curl -X ${method} ${shellQuote(url)}`];

    const headerRows = includeSecrets ? decryptHeadersForExport(requestRow.headers) : requestRow.headers;
    const headers = storedPairs(headerRows).filter((h) => !h.disabled);
    const hasHeader = (target: string) => headers.some((h) => h.key.toLowerCase() === target.toLowerCase());
    const authOverridesAuthHeader = authType === 'bearer' || authType === 'bearertoken' || authType === 'oauth2';

    for (const h of headers) {
        if (authOverridesAuthHeader && h.key.toLowerCase() === 'authorization') continue;
        const val =
            !includeSecrets && isSensitiveHeader(h.key)
                ? maskCurlSecretValue(h.value, h.key.toLowerCase() === 'authorization')
                : h.value;
        parts.push(`-H ${shellQuote(`${h.key}: ${val}`)}`);
    }

    if (authType === 'bearer' || authType === 'bearertoken') {
        const rawToken = String(processedAuth?.token ?? '');
        const token = includeSecrets ? rawToken : maskCurlSecretValue(rawToken);
        parts.push(`-H ${shellQuote(`Authorization: Bearer ${token}`)}`);
    } else if (authType === 'oauth2') {
        const rawToken = String(processedAuth?.accessToken ?? processedAuth?.token ?? '');
        const prefix = String(processedAuth?.headerPrefix ?? 'Bearer').trim() || 'Bearer';
        const token = includeSecrets ? rawToken : maskCurlSecretValue(rawToken);
        parts.push(`-H ${shellQuote(`Authorization: ${prefix} ${token}`)}`);
    } else if (authType === 'basic') {
        const username = String(processedAuth?.username ?? '');
        const rawPass = String(processedAuth?.password ?? '');
        const password = includeSecrets ? rawPass : maskCurlSecretValue(rawPass);
        parts.push(`-u ${shellQuote(`${username}:${password}`)}`);
    } else if (authType === 'apikey' && String(processedAuth?.addTo ?? 'header').toLowerCase() !== 'query' && processedAuth?.key) {
        const key = String(processedAuth.key);
        if (!hasHeader(key)) {
            const rawVal = String(processedAuth.value ?? '');
            const val = includeSecrets ? rawVal : maskCurlSecretValue(rawVal);
            parts.push(`-H ${shellQuote(`${key}: ${val}`)}`);
        }
    }

    const body = requestRow.body && typeof requestRow.body === 'object' ? (requestRow.body as Record<string, any>) : null;
    const mode = String(body?.mode ?? '').toLowerCase();

    if (JSON_OBJECT_BODY_TYPES.has(mode)) {
        const raw = typeof body?.raw === 'string' ? body.raw : JSON.stringify(body?.raw ?? '');
        if (mode === 'json' && !hasHeader('content-type')) {
            parts.push(`-H ${shellQuote('Content-Type: application/json')}`);
        }
        if (raw) parts.push(`-d ${shellQuote(raw)}`);
    } else if (URLENCODED_BODY_TYPES.has(mode)) {
        if (Array.isArray(body?.urlencoded)) {
            for (const entry of body.urlencoded) {
                if (!entry || typeof entry !== 'object' || entry.enabled === false || typeof entry.key !== 'string') continue;
                parts.push(`--data-urlencode ${shellQuote(`${entry.key}=${String(entry.value ?? '')}`)}`);
            }
        } else if (typeof body?.raw === 'string' && body.raw) {
            parts.push(`-d ${shellQuote(body.raw)}`);
        }
    } else if (FORMDATA_BODY_TYPES.has(mode)) {
        const entries = Array.isArray(body?.formdata) ? body.formdata : Array.isArray(body?.raw) ? body.raw : [];
        for (const entry of entries) {
            if (!entry || typeof entry !== 'object' || entry.enabled === false || typeof entry.key !== 'string') continue;
            parts.push(`-F ${shellQuote(`${entry.key}=${String(entry.value ?? '')}`)}`);
        }
    } else if (mode === 'graphql') {
        const gql = body?.graphql && typeof body.graphql === 'object' ? body.graphql : {};
        const query = typeof gql.query === 'string' ? gql.query : '';
        let variables: unknown = undefined;
        if (typeof gql.variables === 'string' && gql.variables.trim()) {
            try {
                variables = safeJsonParse(gql.variables);
            } catch {
                variables = gql.variables;
            }
        } else if (gql.variables && typeof gql.variables === 'object') {
            variables = gql.variables;
        }
        if (!hasHeader('content-type')) {
            parts.push(`-H ${shellQuote('Content-Type: application/json')}`);
        }
        parts.push(`-d ${shellQuote(JSON.stringify({ query, ...(variables !== undefined ? { variables } : {}) }))}`);
    }

    return parts.join(' \\\n  ');
}

export const exportCurl = async (req: ApiCollectionIoRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const requestId = typeof req.params?.requestId === 'string' ? req.params.requestId : '';
        if (!requestId) throw new CollectionIoValidationError('requestId is required');

        const requestRow = await prisma.apiRequest.findFirst({ where: { id: requestId } });
        if (!requestRow) throw new ApiAccessError(404, 'Request not found');

        const collection = await prisma.apiCollection.findFirst({
            where: { id: requestRow.collectionId },
            select: { id: true, projectId: true },
        });
        if (!collection) throw new ApiAccessError(404, 'Collection not found');

        await assertProjectApiActor(actor, collection.projectId);
        const accessLevel = await getApiAccessLevel(actor, {
            collectionId: requestRow.collectionId,
            folderId: requestRow.folderId ?? undefined,
        });
        if (!accessLevel || !hasLevel(accessLevel, 'view')) {
            throw new ApiAccessError(403, 'API access denied');
        }

        const wantsSecrets = wantsIncludeSecrets(req);
        if (wantsSecrets && actor.kind !== 'staff') {
            throw new ApiAccessError(403, 'Secret export is restricted to project administrators');
        }
        if (wantsSecrets && !hasLevel(accessLevel, 'manage')) {
            throw new ApiAccessError(403, 'Manage access is required to export secrets');
        }
        const includeSecrets = wantsSecrets && hasLevel(accessLevel, 'manage');

        const curl = buildCurlCommand(requestRow, includeSecrets);

        if (includeSecrets) {
            await recordExportAudit(
                actor,
                collection.projectId,
                'EXPORT_CURL_SECRETS',
                'ApiRequest',
                requestRow.id,
                'Exported cURL command with decrypted secrets',
            );
        }

        if (String((req.query as any)?.format ?? '').toLowerCase() === 'text') {
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.send(curl);
            return;
        }

        res.status(200).json({
            requestId: requestRow.id,
            name: requestRow.name,
            method: requestRow.method,
            secretsMasked: !includeSecrets,
            curl,
        });
    } catch (error) {
        errorResponse(res, error);
    }
};

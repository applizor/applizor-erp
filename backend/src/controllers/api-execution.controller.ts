/**
 * API Workspace server-side request execution engine.
 *
 * Shared across staff (`authenticate`) and client portal (`authenticateClient`)
 * routes via `resolveApiActor`.
 *
 * Security & policy guarantees:
 * 1. Cross-project and cross-tenant isolation (`projectId` path/request/env match,
 *    personal environment ownership enforcement, 404 on mismatch).
 * 2. SSRF protection via `validateExecutionTarget` with DNS-pinned http/https
 *    agents (prevents DNS rebinding TOCTOU) and structured `ExecutionPolicyError`.
 * 3. Secret exfiltration prevention:
 *    - Changing a saved request's target origin requires `edit` permission and
 *      never injects stored/inherited auth or masked headers into the new origin.
 *    - `execute`-only actors cannot inject `secret: true` environment/collection
 *      variables into ad-hoc requests or overridden request fields.
 * 4. Real >2MB stream truncation (never blows up with 502 ERR_BAD_RESPONSE),
 *    binary base64 response detection, expanded safe response headers, live-only
 *    cookie parsing (never persisted), and sanitized history/audit records.
 */

import axios, { AxiosRequestConfig } from 'axios';
import crypto from 'crypto';
import FormData from 'form-data';
import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { ClientAuthRequest } from '../middleware/client.auth';
import {
    ExecutionPolicyError,
    ValidatedExecutionTarget,
    validateExecutionTarget,
} from '../utils/api-execution-policy';
import {
    SecretDecryptionError,
    decryptSecretValue,
    getAuthSecretFields,
    isMaskedSecret,
    isSensitiveHeader,
    isUnsafeKey,
} from '../utils/api-secrets';
import {
    ApiAccessError,
    ApiAccessLevel,
    ApiActor,
    ApiWorkspaceCapabilities,
    assertProjectApiActor,
    getApiAccessLevel,
    getApiWorkspaceSettings,
    hasLevel,
    requireApiAccess,
    resolveApiActor,
    resolveWorkspaceCapabilities,
} from '../services/api-access.service';

export type ApiExecutionRequest = AuthRequest & ClientAuthRequest;

/** Default outbound call timeout (30s). */
export const EXECUTION_TIMEOUT_MS = 30_000;
/** Response/request body cap (2MB). */
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 60_000;
const MAX_REDIRECTS = 5;
const MAX_FOLDER_CHAIN_DEPTH = 20;

const MAX_URL_LENGTH = 2_000;
const MAX_FINAL_URL_LENGTH = 8_000;
const MAX_HEADERS = 100;
const MAX_HEADER_VALUE_LENGTH = 8_192;
const MAX_JSON_DEPTH = 50;
const MAX_FORM_DATA_FIELDS = 100;
const MAX_SEARCH_LENGTH = 200;

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;

const SECRET_EXFIL_ERROR = 'Secret environment variables cannot be injected into an unapproved target host';
const ORIGIN_CHANGE_ERROR = 'Changing the target host requires edit permission';

/** Hop-by-hop / transport headers stripped from outbound requests. */
const BLOCKED_REQUEST_HEADERS = new Set([
    'host',
    'content-length',
    'connection',
    'transfer-encoding',
    'proxy-connection',
    'upgrade',
    'keep-alive',
    'te',
    'trailer',
]);

/** Safe response headers returned to the executing user. */
const ALLOWED_RESPONSE_HEADERS = [
    'content-type',
    'content-length',
    'content-disposition',
    'date',
    'server',
    'cache-control',
    'etag',
    'last-modified',
    'location',
    'x-request-id',
    'x-correlation-id',
    'x-ratelimit-limit',
    'x-ratelimit-remaining',
    'x-ratelimit-reset',
    'retry-after',
    'www-authenticate',
    'vary',
    'content-encoding',
    'allow',
    'access-control-allow-origin',
    'access-control-allow-methods',
    'access-control-allow-headers',
];

const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

const BINARY_MIME_EXACT = new Set([
    'application/pdf',
    'application/octet-stream',
    'application/zip',
    'application/gzip',
    'application/x-gzip',
    'application/x-tar',
    'application/x-7z-compressed',
    'application/wasm',
]);

const BINARY_MIME_PREFIXES = ['image/', 'audio/', 'video/', 'font/'];

// ---------------------------------------------------------------------------
// Errors (HTTP-mapped)
// ---------------------------------------------------------------------------

class ExecutionValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ExecutionValidationError';
    }
}

class UpstreamError extends Error {
    readonly statusCode: number;
    readonly responseStatus: number | null;

    constructor(statusCode: number, message: string, responseStatus: number | null = null) {
        super(message);
        this.name = 'UpstreamError';
        this.statusCode = statusCode;
        this.responseStatus = responseStatus;
    }
}

function errorResponse(res: Response, error: unknown): void {
    if (error instanceof ApiAccessError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
    }
    if (error instanceof ExecutionPolicyError) {
        res.status(400).json({
            error: error.message,
            code: error.code,
            ...(error.suggestion ? { suggestion: error.suggestion } : {}),
        });
        return;
    }
    if (error instanceof SecretDecryptionError) {
        res.status(400).json({ error: error.message, code: 'SECRET_DECRYPTION_FAILED' });
        return;
    }
    if (error instanceof ExecutionValidationError) {
        res.status(400).json({ error: error.message });
        return;
    }
    if (error instanceof UpstreamError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
    }
    console.error('API execution error:', error instanceof Error ? error.name : 'unknown');
    res.status(500).json({ error: 'Internal server error' });
}

function getActor(req: ApiExecutionRequest): ApiActor {
    const actor = resolveApiActor(req);
    if (!actor) throw new ApiAccessError(401, 'Authentication required');
    return actor;
}

// ---------------------------------------------------------------------------
// Input parsing
// ---------------------------------------------------------------------------

type ExecutionInput = {
    requestId?: string;
    projectId?: string;
    method?: string;
    url?: string;
    headers?: unknown;
    queryParams?: unknown;
    pathParams?: unknown;
    body?: unknown;
    auth?: unknown;
    environmentId?: string;
    runtimeVariables?: Record<string, string | null>;
    timeoutMs?: number;
    followRedirects?: boolean;
};

function optionalNonEmptyString(value: unknown, field: string): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string' || !value.trim()) {
        throw new ExecutionValidationError(`${field} must be a non-empty string`);
    }
    return value;
}

function optionalEnvironmentId(value: unknown): string | undefined {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string' || !value.trim()) {
        throw new ExecutionValidationError('environmentId must be a non-empty string');
    }
    return value.trim();
}

function parseTimeoutMs(value: unknown): number {
    if (value === undefined || value === null) return EXECUTION_TIMEOUT_MS;
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) {
        throw new ExecutionValidationError('timeoutMs must be a finite number');
    }
    return Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Math.round(n)));
}

function optionalRuntimeVariables(value: unknown): Record<string, string | null> | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'object' || Array.isArray(value)) {
        throw new ExecutionValidationError('runtimeVariables must be a flat key-value object');
    }
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length > 200) {
        throw new ExecutionValidationError('runtimeVariables must have at most 200 entries');
    }
    const out: Record<string, string | null> = {};
    for (const [rawKey, rawVal] of entries) {
        const key = typeof rawKey === 'string' ? rawKey.trim() : '';
        if (!key || isUnsafeKey(key)) continue;
        if (rawVal === undefined) continue;
        out[key] = rawVal === null ? null : typeof rawVal === 'string' ? rawVal : String(rawVal);
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

function parseExecutionInput(body: unknown): ExecutionInput {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ExecutionValidationError('Invalid request body');
    }
    const raw = body as Record<string, unknown>;
    if (raw.followRedirects !== undefined && typeof raw.followRedirects !== 'boolean') {
        throw new ExecutionValidationError('followRedirects must be a boolean');
    }
    return {
        requestId: optionalNonEmptyString(raw.requestId, 'requestId'),
        projectId: optionalNonEmptyString(raw.projectId, 'projectId'),
        method: optionalNonEmptyString(raw.method, 'method'),
        url: optionalNonEmptyString(raw.url, 'url'),
        headers: raw.headers,
        queryParams: raw.queryParams,
        pathParams: raw.pathParams,
        body: raw.body,
        auth: raw.auth,
        environmentId: optionalEnvironmentId(raw.environmentId),
        runtimeVariables: optionalRuntimeVariables(raw.runtimeVariables),
        timeoutMs: parseTimeoutMs(raw.timeoutMs),
        followRedirects: raw.followRedirects === true,
    };
}

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

async function assertAdHocExecuteAccess(actor: ApiActor, projectId: string): Promise<void> {
    const caps = await resolveWorkspaceCapabilities(actor, projectId);
    if (actor.kind !== 'staff' && !caps.settings.clientApiEnabled) {
        throw new ApiAccessError(403, 'API access denied');
    }
    if (caps.canExecute || hasLevel(caps.defaultCollectionLevel, 'execute')) return;

    const collections = await prisma.apiCollection.findMany({
        where: { projectId },
        select: { id: true },
    });
    for (const collection of collections) {
        const level = await getApiAccessLevel(actor, { collectionId: collection.id });
        if (hasLevel(level, 'execute')) return;
    }

    throw new ApiAccessError(403, 'API access denied');
}

// ---------------------------------------------------------------------------
// Variables (collection + environment) + dynamic variables + substitution
// ---------------------------------------------------------------------------

type LoadedVariables = {
    variables: Map<string, string>;
    secretVarKeys: Set<string>;
    secretValues: string[];
};

function appendVariableRows(
    rows: unknown,
    target: LoadedVariables,
    label: string,
    overrideSecretFlag: boolean,
): void {
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const item = row as Record<string, unknown>;
        if (item.enabled === false) continue;

        const key = typeof item.key === 'string' ? item.key.trim() : '';
        if (!key || isUnsafeKey(key)) continue;

        const rawValue = item.value === undefined || item.value === null ? '' : String(item.value);
        if (item.secret === true) {
            const plain = decryptSecretValue(rawValue, `${label} ${key}`);
            target.variables.set(key, plain);
            target.secretVarKeys.add(key);
            if (plain) target.secretValues.push(plain);
        } else {
            target.variables.set(key, rawValue);
            if (overrideSecretFlag) target.secretVarKeys.delete(key);
        }
    }
}

function isPersonalEnvOwnedByActor(environment: any, actor: ApiActor): boolean {
    if (environment.scope !== 'personal') return true;
    if (actor.kind === 'staff') return environment.ownerUserId === actor.userId;
    if (actor.kind === 'client_member') return environment.ownerClientMemberId === actor.memberId;
    // Main client does not own staff or client_member personal environments.
    return !environment.ownerUserId && !environment.ownerClientMemberId;
}

async function loadVariables(
    actor: ApiActor,
    projectId: string,
    environmentId: string | undefined,
    collectionVariables: unknown,
): Promise<LoadedVariables> {
    const loaded: LoadedVariables = {
        variables: new Map<string, string>(),
        secretVarKeys: new Set<string>(),
        secretValues: [],
    };

    // Collection-level variables first; environment variables override them.
    appendVariableRows(collectionVariables, loaded, 'collection variable', false);

    if (!environmentId) return loaded;

    const environment = await prisma.apiEnvironment.findFirst({ where: { id: environmentId, projectId } });
    if (!environment || !isPersonalEnvOwnedByActor(environment, actor)) {
        throw new ApiAccessError(404, 'Environment not found');
    }

    appendVariableRows(environment.variables, loaded, 'environment variable', true);
    return loaded;
}

function applyRuntimeVariables(loaded: LoadedVariables, runtimeVars: Record<string, string | null> | undefined): void {
    if (!runtimeVars) return;
    for (const [key, val] of Object.entries(runtimeVars)) {
        if (!key || isUnsafeKey(key)) continue;
        if (val === null) {
            loaded.variables.delete(key);
            loaded.secretVarKeys.delete(key);
            continue;
        }
        // Caller-supplied runtime values are user-local overrides / pre-request script values.
        loaded.variables.set(key, val);
        loaded.secretVarKeys.delete(key);
    }
}

function resolveDynamicVariable(key: string): string | undefined {
    switch (key) {
        case '$guid':
        case '$uuid':
            return crypto.randomUUID();
        case '$timestamp':
            return String(Math.floor(Date.now() / 1000));
        case '$isoTimestamp':
            return new Date().toISOString();
        case '$randomInt':
            return String(crypto.randomInt(0, 1001));
        default:
            return undefined;
    }
}

type SubstituteOptions = { disallowSecrets?: boolean };

function substituteVariables(input: string, loaded: LoadedVariables, opts: SubstituteOptions = {}): string {
    return input.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_match, rawKey: string) => {
        const key = rawKey.trim();
        const dynamicValue = resolveDynamicVariable(key);
        if (dynamicValue !== undefined) return dynamicValue;

        const value = loaded.variables.get(key);
        if (value === undefined) throw new ExecutionValidationError(`Unknown environment variable: ${key}`);
        if (opts.disallowSecrets && loaded.secretVarKeys.has(key)) {
            throw new ApiAccessError(403, SECRET_EXFIL_ERROR);
        }
        return value;
    });
}

function substituteJsonStrings(
    value: unknown,
    loaded: LoadedVariables,
    opts: SubstituteOptions = {},
    depth = 0,
): unknown {
    if (depth > MAX_JSON_DEPTH) throw new ExecutionValidationError('body is nested too deeply');
    if (typeof value === 'string') return substituteVariables(value, loaded, opts);
    if (Array.isArray(value)) return value.map((item) => substituteJsonStrings(item, loaded, opts, depth + 1));
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = Object.create(null);
        for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
            if (isUnsafeKey(key)) continue;
            out[key] = substituteJsonStrings(item, loaded, opts, depth + 1);
        }
        return { ...out };
    }
    return value;
}

/** Non-throwing origin preview (does not emit secrets or consume random UUIDs). */
function tryExtractOrigin(rawUrl: string | undefined, variables: Map<string, string>): string | null {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const expanded = rawUrl.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_m, rawKey: string) => {
        const key = rawKey.trim();
        if (key === '$guid' || key === '$uuid' || key === '$timestamp' || key === '$isoTimestamp' || key === '$randomInt') {
            return '0';
        }
        return variables.get(key) ?? `__missing_${key}__`;
    });
    if (expanded.includes('__missing_')) return null;
    try {
        const parsed = new URL(expanded.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return parsed.origin.toLowerCase();
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------------------
// Canonical comparison (for detecting overrides by execute-only actors)
// ---------------------------------------------------------------------------

function stableSerialize(value: unknown): string {
    if (value === undefined) return 'undefined';
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map((item) => stableSerialize(item)).join(',')}]`;
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
        .filter((key) => !isUnsafeKey(key) && record[key] !== undefined)
        .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`).join(',')}}`;
}

function isUsableAuth(auth: unknown): auth is Record<string, unknown> {
    if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return false;
    const type = String((auth as Record<string, unknown>).type ?? (auth as Record<string, unknown>).authType ?? '').toLowerCase();
    return Boolean(type) && type !== 'inherit';
}

function normalizeAuthForCompare(
    incomingAuth: unknown,
    baselineAuth: unknown,
): string {
    if (!isUsableAuth(incomingAuth)) return 'none';
    const type = String(incomingAuth.type ?? incomingAuth.authType ?? 'noauth').toLowerCase();
    if (type === 'noauth') return 'none';
    const baseObj = isUsableAuth(baselineAuth) ? baselineAuth : undefined;
    const baseType = baseObj ? String(baseObj.type ?? baseObj.authType ?? '').toLowerCase() : '';
    const secretFields = new Set(getAuthSecretFields(incomingAuth as Record<string, any>));

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(incomingAuth)) {
        if (isUnsafeKey(k) || v === undefined) continue;
        if (secretFields.has(k) && isMaskedSecret(v) && baseObj && baseType === type) {
            out[k] = '__STORED_MATCH__';
        } else if (secretFields.has(k) && baseObj && baseType === type && v === baseObj[k]) {
            out[k] = '__STORED_MATCH__';
        } else {
            out[k] = v;
        }
    }
    if (baseObj && baseType === type) {
        for (const field of secretFields) {
            if (out[field] === '__STORED_MATCH__') continue;
            if (baseObj[field] !== undefined && out[field] === undefined) {
                out[field] = baseObj[field];
            }
        }
    }
    return stableSerialize(out);
}

function headersEqualIgnoringMasked(
    incoming: Record<string, string>,
    baseline: Record<string, string>,
): boolean {
    const inEntries = Object.entries(incoming).map(([k, v]) => [k.toLowerCase(), v] as const).sort((a, b) => a[0].localeCompare(b[0]));
    const baseMap = new Map<string, string>();
    for (const [k, v] of Object.entries(baseline)) baseMap.set(k.toLowerCase(), v);
    if (inEntries.length !== baseMap.size) return false;
    for (const [k, v] of inEntries) {
        if (!baseMap.has(k)) return false;
        const baseVal = baseMap.get(k)!;
        if (v === baseVal) continue;
        if (isSensitiveHeader(k) && isMaskedSecret(v) && Boolean(baseVal)) continue;
        return false;
    }
    return true;
}

// ---------------------------------------------------------------------------
// Header / query / path param normalization
// ---------------------------------------------------------------------------

function deleteHeader(headers: Record<string, string>, name: string): void {
    const target = name.toLowerCase();
    for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === target) delete headers[key];
    }
}

function setHeader(headers: Record<string, string>, name: string, value: string): void {
    if (isUnsafeKey(name)) return;
    deleteHeader(headers, name);
    headers[name] = value;
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
    const target = name.toLowerCase();
    return Object.keys(headers).some((key) => key.toLowerCase() === target);
}

function findHeaderValueCaseInsensitive(headers: Record<string, string>, name: string): string | undefined {
    const target = name.toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() === target) return value;
    }
    return undefined;
}

/** Validates header name format, unsafe keys, and header count (value CRLF/length checked post-substitution). */
function normalizeHeaders(value: unknown): Record<string, string> {
    if (value === undefined || value === null) return {};

    const entries: Array<[unknown, unknown]> = [];
    if (Array.isArray(value)) {
        for (const item of value) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
                throw new ExecutionValidationError('headers must be an array of {key,value} objects');
            }
            const row = item as Record<string, unknown>;
            if (row.enabled === false) continue;
            entries.push([row.key, row.value]);
        }
    } else if (typeof value === 'object') {
        entries.push(...Object.entries(value as Record<string, unknown>));
    } else {
        throw new ExecutionValidationError('headers must be an array of {key,value} objects or an object');
    }

    const headers: Record<string, string> = {};
    for (const [rawKey, rawValue] of entries) {
        if (typeof rawKey !== 'string' || !rawKey.trim()) continue;
        if (rawValue === undefined || rawValue === null) continue;

        const key = rawKey.trim();
        if (isUnsafeKey(key)) continue;
        if (!HEADER_NAME_PATTERN.test(key)) throw new ExecutionValidationError('Invalid header name');

        setHeader(headers, key, String(rawValue));
        if (Object.keys(headers).length > MAX_HEADERS) throw new ExecutionValidationError('Too many headers');
    }
    return headers;
}

function validateFinalHeaders(headers: Record<string, string>): void {
    const entries = Object.entries(headers);
    if (entries.length > MAX_HEADERS) throw new ExecutionValidationError('Too many headers');
    for (const [key, value] of entries) {
        if (isUnsafeKey(key) || !HEADER_NAME_PATTERN.test(key)) {
            throw new ExecutionValidationError('Invalid header name');
        }
        if (/[\r\n\0]/.test(value)) {
            throw new ExecutionValidationError(`Invalid header value for ${key}`);
        }
        if (value.length > MAX_HEADER_VALUE_LENGTH) {
            throw new ExecutionValidationError(`Header ${key} is too long`);
        }
    }
}

function normalizePairs(value: unknown, fieldName: string): Array<[string, string]> {
    if (value === undefined || value === null) return [];

    const entries: Array<[unknown, unknown]> = [];
    if (Array.isArray(value)) {
        for (const item of value) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
                throw new ExecutionValidationError(`${fieldName} must be an array of {key,value} objects`);
            }
            const row = item as Record<string, unknown>;
            if (row.enabled === false) continue;
            entries.push([row.key, row.value]);
        }
    } else if (typeof value === 'object') {
        entries.push(...Object.entries(value as Record<string, unknown>));
    } else {
        throw new ExecutionValidationError(`${fieldName} must be an array of {key,value} objects or an object`);
    }

    const pairs: Array<[string, string]> = [];
    for (const [rawKey, rawValue] of entries) {
        if (rawKey === undefined || rawKey === null || rawValue === undefined || rawValue === null) continue;
        const key = String(rawKey);
        if (!key || isUnsafeKey(key)) continue;
        pairs.push([key, String(rawValue)]);
    }
    return pairs;
}

function applyPathParamsToUrl(urlStr: string, pathParams: Map<string, string>): string {
    if (pathParams.size === 0) return urlStr;
    const schemeIdx = urlStr.indexOf('://');
    if (schemeIdx === -1) return urlStr;
    const afterAuthority = urlStr.slice(schemeIdx + 3);
    const slashIdx = afterAuthority.indexOf('/');
    if (slashIdx === -1) return urlStr;

    const pathStart = schemeIdx + 3 + slashIdx;
    const originPart = urlStr.slice(0, pathStart);
    const remainder = urlStr.slice(pathStart);
    const queryIdx = remainder.search(/[?#]/);
    const pathPart = queryIdx === -1 ? remainder : remainder.slice(0, queryIdx);
    const tailPart = queryIdx === -1 ? '' : remainder.slice(queryIdx);

    // Replace both `:param` and single-brace `{param}` segments (ignoring `{{envVar}}`).
    let replacedPath = pathPart.replace(/\/:([A-Za-z_][A-Za-z0-9_-]*)/g, (full, paramName: string) => {
        if (!pathParams.has(paramName)) return full;
        return `/${encodeURIComponent(pathParams.get(paramName)!)}`;
    });
    replacedPath = replacedPath.replace(/(?<!\{)\{([A-Za-z_][A-Za-z0-9_-]*)\}(?!\})/g, (full, paramName: string) => {
        if (!pathParams.has(paramName)) return full;
        return encodeURIComponent(pathParams.get(paramName)!);
    });

    return originPart + replacedPath + tailPart;
}

function appendQueryParamsDeduplicated(
    parsed: URL,
    extraPairs: Array<[string, string]>,
    disabledKeys: Set<string> = new Set(),
): void {
    const activeKeys = new Set(extraPairs.map(([k]) => k));
    const existingPairs: Array<[string, string]> = Array.from(parsed.searchParams.entries()).filter(
        ([k]) => activeKeys.has(k) || !disabledKeys.has(k),
    );
    const initialCount = existingPairs.length;
    const replacedKeys = new Set<string>();

    for (const [key, value] of extraPairs) {
        // Skip exact key=value duplicates already present in the raw URL.
        const exactMatchIdx = existingPairs.findIndex(
            (pair, idx) => idx < initialCount && pair[0] === key && pair[1] === value,
        );
        if (exactMatchIdx !== -1) continue;

        // If the raw URL already had this key with a different value, replace it once
        // so user overrides win gracefully while still allowing repeated keys in queryParams.
        const existingKeyIdx = existingPairs.findIndex((pair, idx) => idx < initialCount && pair[0] === key);
        if (existingKeyIdx !== -1 && !replacedKeys.has(key)) {
            existingPairs[existingKeyIdx] = [key, value];
            replacedKeys.add(key);
            continue;
        }

        existingPairs.push([key, value]);
    }

    if (existingPairs.length === 0) {
        parsed.search = '';
        return;
    }

    parsed.search = `?${existingPairs
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
        .join('&')}`;
}

// ---------------------------------------------------------------------------
// Auth inheritance & application
// ---------------------------------------------------------------------------

async function resolveInheritedAuth(
    storedRequest: any | null,
    collection: any | null,
): Promise<unknown> {
    if (!storedRequest) return undefined;
    if (isUsableAuth(storedRequest.auth)) return storedRequest.auth;

    let currentFolderId: string | null = storedRequest.folderId ?? null;
    const visited = new Set<string>();
    let depth = 0;

    while (currentFolderId && depth < MAX_FOLDER_CHAIN_DEPTH && !visited.has(currentFolderId)) {
        visited.add(currentFolderId);
        depth += 1;
        const folder = await prisma.apiFolder?.findFirst?.({
            where: { id: currentFolderId, collectionId: storedRequest.collectionId },
            select: { id: true, parentId: true, folderAuth: true },
        });
        if (!folder) break;
        if (isUsableAuth(folder.folderAuth)) return folder.folderAuth;
        currentFolderId = folder.parentId ?? null;
    }

    if (collection && isUsableAuth(collection.collectionAuth)) {
        return collection.collectionAuth;
    }
    return undefined;
}

function readAuthSecret(
    authObj: Record<string, unknown>,
    field: string,
    storedAuthForUnmask: Record<string, unknown> | null,
): string {
    const raw = authObj[field];
    if (raw === undefined || raw === null) return '';
    if (isMaskedSecret(raw)) {
        if (!storedAuthForUnmask) return '';
        const storedVal = storedAuthForUnmask[field];
        if (typeof storedVal !== 'string' || !storedVal) return '';
        return decryptSecretValue(storedVal, `auth.${field}`);
    }
    return decryptSecretValue(String(raw), `auth.${field}`);
}

function applyAuth(
    auth: unknown,
    storedAuthForUnmask: unknown,
    headers: Record<string, string>,
    query: Array<[string, string]>,
    loaded: LoadedVariables,
    opts: SubstituteOptions,
): { hasAuth: boolean; authType: string | null } {
    if (!isUsableAuth(auth)) return { hasAuth: false, authType: null };

    const type = String(auth.type ?? auth.authType ?? 'noauth').toLowerCase();
    if (type === 'noauth') return { hasAuth: false, authType: 'noauth' };

    const unmaskObj =
        isUsableAuth(storedAuthForUnmask) &&
        String(storedAuthForUnmask.type ?? storedAuthForUnmask.authType ?? '').toLowerCase() === type
            ? storedAuthForUnmask
            : null;

    if (type === 'bearer' || type === 'bearertoken') {
        const token = substituteVariables(readAuthSecret(auth, 'token', unmaskObj), loaded, opts);
        if (token) {
            deleteHeader(headers, 'authorization');
            setHeader(headers, 'Authorization', `Bearer ${token}`);
        }
        return { hasAuth: Boolean(token), authType: 'bearer' };
    }

    if (type === 'oauth2') {
        const field = auth.accessToken ? 'accessToken' : auth.token !== undefined ? 'token' : 'accessToken';
        const token = substituteVariables(readAuthSecret(auth, field, unmaskObj), loaded, opts);
        if (token) {
            deleteHeader(headers, 'authorization');
            setHeader(headers, 'Authorization', `Bearer ${token}`);
        }
        return { hasAuth: Boolean(token), authType: 'oauth2' };
    }

    if (type === 'basic') {
        const username = substituteVariables(String(auth.username ?? ''), loaded, opts);
        const password = substituteVariables(readAuthSecret(auth, 'password', unmaskObj), loaded, opts);
        const encoded = Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
        deleteHeader(headers, 'authorization');
        setHeader(headers, 'Authorization', `Basic ${encoded}`);
        return { hasAuth: true, authType: 'basic' };
    }

    if (type === 'apikey' || type === 'api-key') {
        const key = substituteVariables(String(auth.key ?? ''), loaded, opts).trim();
        const value = substituteVariables(readAuthSecret(auth, 'value', unmaskObj), loaded, opts);
        if (!key || isUnsafeKey(key)) return { hasAuth: false, authType: 'apikey' };
        if (String(auth.addTo ?? 'header').toLowerCase() === 'query') {
            query.push([key, value]);
        } else {
            if (!HEADER_NAME_PATTERN.test(key)) throw new ExecutionValidationError('Invalid auth header name');
            setHeader(headers, key, value);
        }
        return { hasAuth: Boolean(value), authType: 'apikey' };
    }

    return { hasAuth: false, authType: type };
}

// ---------------------------------------------------------------------------
// Body
// ---------------------------------------------------------------------------

type OutboundData = string | FormData;

function detectBodyMode(rawBody: unknown): string {
    if (rawBody === undefined || rawBody === null) return 'none';
    if (typeof rawBody === 'string') return 'raw';
    if (typeof rawBody === 'object' && !Array.isArray(rawBody)) {
        const mode = (rawBody as Record<string, unknown>).mode;
        if (typeof mode === 'string' && mode.trim()) return mode.trim().toLowerCase();
        return 'json';
    }
    return 'json';
}

function formDataEntries(container: Record<string, unknown>): unknown[] {
    for (const candidate of [container.formdata, container.raw, container.fields]) {
        if (Array.isArray(candidate)) return candidate;
        if (candidate && typeof candidate === 'object') {
            return Object.entries(candidate as Record<string, unknown>)
                .filter(([key]) => !isUnsafeKey(key))
                .map(([key, value]) => ({ key, value }));
        }
    }
    return [];
}

function buildFormData(
    container: Record<string, unknown>,
    loaded: LoadedVariables,
    opts: SubstituteOptions,
): FormData {
    const entries = formDataEntries(container);
    if (entries.length > MAX_FORM_DATA_FIELDS) {
        throw new ExecutionValidationError(`form-data must have at most ${MAX_FORM_DATA_FIELDS} fields`);
    }

    const form = new FormData();
    for (const entry of entries) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            throw new ExecutionValidationError('form-data entries must be {key,value} objects');
        }
        const row = entry as Record<string, unknown>;
        if (row.enabled === false) continue;

        const key = typeof row.key === 'string' ? row.key.trim() : '';
        if (!key || isUnsafeKey(key)) continue;

        const type = typeof row.type === 'string' ? row.type.toLowerCase() : '';
        if (type === 'file' || row.src !== undefined || row.file !== undefined) {
            throw new ExecutionValidationError(`File fields are not supported in form-data execution: ${key}`);
        }
        if (row.value !== undefined && row.value !== null && typeof row.value === 'object') {
            throw new ExecutionValidationError(`form-data field ${key} must be a text value`);
        }

        form.append(
            substituteVariables(key, loaded, opts),
            substituteVariables(String(row.value ?? ''), loaded, opts),
        );
    }
    return form;
}

function buildUrlEncodedPayload(
    container: Record<string, unknown>,
    loaded: LoadedVariables,
    opts: SubstituteOptions,
): string {
    const source = container.urlencoded !== undefined ? container.urlencoded : container.raw;
    if (typeof source === 'string') {
        return substituteVariables(source, loaded, opts);
    }
    if (Array.isArray(source)) {
        const params = new URLSearchParams();
        for (const item of source) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
                throw new ExecutionValidationError('urlencoded entries must be {key,value} objects');
            }
            const row = item as Record<string, unknown>;
            if (row.enabled === false) continue;
            const key = typeof row.key === 'string' ? row.key : '';
            if (!key || isUnsafeKey(key)) continue;
            params.append(
                substituteVariables(key, loaded, opts),
                substituteVariables(String(row.value ?? ''), loaded, opts),
            );
        }
        return params.toString();
    }
    if (source && typeof source === 'object') {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
            if (isUnsafeKey(key)) continue;
            params.append(
                substituteVariables(key, loaded, opts),
                substituteVariables(String(value ?? ''), loaded, opts),
            );
        }
        return params.toString();
    }
    throw new ExecutionValidationError('form-urlencoded body must be an array, object, or string');
}

function buildGraphqlPayload(
    container: Record<string, unknown>,
    loaded: LoadedVariables,
    opts: SubstituteOptions,
): string {
    const nested =
        container.graphql && typeof container.graphql === 'object' && !Array.isArray(container.graphql)
            ? (container.graphql as Record<string, unknown>)
            : undefined;
    const rawQuery = nested?.query ?? container.query ?? '';
    const query = substituteVariables(typeof rawQuery === 'string' ? rawQuery : String(rawQuery), loaded, opts);

    const rawVars = nested?.variables !== undefined ? nested.variables : container.variables;
    let variablesObj: unknown;
    if (rawVars === undefined || rawVars === null || rawVars === '') {
        variablesObj = undefined;
    } else if (typeof rawVars === 'string') {
        const substitutedVars = substituteVariables(rawVars, loaded, opts).trim();
        if (substitutedVars) {
            try {
                variablesObj = JSON.parse(substitutedVars);
            } catch {
                throw new ExecutionValidationError('GraphQL variables must be valid JSON');
            }
        }
    } else if (typeof rawVars === 'object') {
        variablesObj = substituteJsonStrings(rawVars, loaded, opts);
    } else {
        throw new ExecutionValidationError('GraphQL variables must be a JSON object or string');
    }

    return JSON.stringify(variablesObj !== undefined ? { query, variables: variablesObj } : { query });
}

function buildRequestBody(
    rawBody: unknown,
    loaded: LoadedVariables,
    headers: Record<string, string>,
    opts: SubstituteOptions,
): OutboundData | undefined {
    if (rawBody === undefined || rawBody === null) return undefined;

    let payload: string;
    let contentType: string | undefined;

    if (typeof rawBody === 'string') {
        payload = substituteVariables(rawBody, loaded, opts);
    } else if (typeof rawBody === 'object' && !Array.isArray(rawBody)) {
        const object = rawBody as Record<string, unknown>;
        const mode = typeof object.mode === 'string' ? object.mode.toLowerCase() : undefined;
        const raw = object.raw;

        if (mode === 'form-data' || mode === 'formdata') {
            const form = buildFormData(object, loaded, opts);
            if (form.getLengthSync() > MAX_RESPONSE_BYTES) {
                throw new ExecutionValidationError('body must be at most 2MB');
            }
            const formHeaders = form.getHeaders();
            setHeader(headers, 'Content-Type', String(formHeaders['content-type'] ?? 'multipart/form-data'));
            return form;
        }

        if (mode === 'none') {
            return undefined;
        }

        if (mode === 'form-urlencoded' || mode === 'urlencoded') {
            payload = buildUrlEncodedPayload(object, loaded, opts);
            contentType = 'application/x-www-form-urlencoded';
        } else if (mode === 'graphql') {
            payload = buildGraphqlPayload(object, loaded, opts);
            contentType = 'application/json';
        } else if (mode && raw !== undefined) {
            payload =
                typeof raw === 'string'
                    ? substituteVariables(raw, loaded, opts)
                    : JSON.stringify(substituteJsonStrings(raw, loaded, opts));
            const lang = typeof object.language === 'string' ? object.language.toLowerCase() : '';
            contentType =
                mode === 'json' || lang === 'json'
                    ? 'application/json'
                    : lang === 'xml'
                      ? 'application/xml'
                      : lang === 'html'
                        ? 'text/html'
                        : 'text/plain';
        } else {
            payload = JSON.stringify(substituteJsonStrings(rawBody, loaded, opts));
            contentType = 'application/json';
        }
    } else if (Array.isArray(rawBody)) {
        payload = JSON.stringify(substituteJsonStrings(rawBody, loaded, opts));
        contentType = 'application/json';
    } else {
        throw new ExecutionValidationError('body must be a string or JSON value');
    }

    if (Buffer.byteLength(payload, 'utf8') > MAX_RESPONSE_BYTES) {
        throw new ExecutionValidationError('body must be at most 2MB');
    }
    if (contentType && !hasHeader(headers, 'content-type')) {
        setHeader(headers, 'Content-Type', contentType);
    }
    return payload;
}

// ---------------------------------------------------------------------------
// Compose outbound request
// ---------------------------------------------------------------------------

type RequestSnapshot = {
    hasAuth: boolean;
    authType: string | null;
    headerKeys: string[];
    environmentId: string | null;
    bodyMode: string;
    truncated: boolean;
};

type OutboundRequest = {
    method: string;
    url: string;
    headers: Record<string, string>;
    data?: OutboundData;
    snapshot: Omit<RequestSnapshot, 'truncated'>;
};

function validateMethod(value: unknown): string {
    const method = typeof value === 'string' ? value.toUpperCase().trim() : '';
    if (!(HTTP_METHODS as readonly string[]).includes(method)) {
        throw new ExecutionValidationError(`method must be one of ${HTTP_METHODS.join(', ')}`);
    }
    return method;
}

function composeOutboundRequest(
    storedRequest: any | null,
    inheritedAuth: unknown,
    input: ExecutionInput,
    loaded: LoadedVariables,
    requestAccessLevel: ApiAccessLevel | null,
    caps: ApiWorkspaceCapabilities,
): OutboundRequest {
    const source = storedRequest ?? {};
    const method = validateMethod(input.method ?? source.method ?? 'GET');

    const rawUrl = input.url ?? source.url;
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) throw new ExecutionValidationError('url is required');
    if (rawUrl.length > MAX_URL_LENGTH) {
        throw new ExecutionValidationError(`url must be at most ${MAX_URL_LENGTH} characters`);
    }

    // Detect target origin change on saved request execution.
    let originChanged = false;
    if (storedRequest && input.url !== undefined) {
        const sourceOrigin = tryExtractOrigin(storedRequest.url, loaded.variables);
        const targetOrigin = tryExtractOrigin(input.url, loaded.variables);
        if (sourceOrigin === null || targetOrigin === null || sourceOrigin !== targetOrigin) {
            originChanged = true;
            if (!hasLevel(requestAccessLevel, 'edit')) {
                throw new ApiAccessError(403, ORIGIN_CHANGE_ERROR);
            }
        }
    }

    // Determine whether this actor may reference secret variables inside ad-hoc / overridden inputs.
    const canUseSecretsInOverrides = storedRequest
        ? hasLevel(requestAccessLevel, 'edit') || caps.canManageVariables || caps.isFullAdmin
        : caps.canManageVariables || caps.isFullAdmin;

    const sourceHeaders = storedRequest ? normalizeHeaders(source.headers) : {};
    const rawHeaders = input.headers !== undefined ? normalizeHeaders(input.headers) : { ...sourceHeaders };
    const headersOverridden =
        !storedRequest ||
        (input.headers !== undefined && !headersEqualIgnoringMasked(rawHeaders, sourceHeaders));

    const headerOpts: SubstituteOptions = {
        disallowSecrets: headersOverridden && !canUseSecretsInOverrides,
    };

    const substitutedHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawHeaders)) {
        if (originChanged && isSensitiveHeader(key)) {
            // Never inject stored or masked sensitive headers into a changed target origin.
            if (input.headers === undefined || isMaskedSecret(value)) continue;
        }
        let resolvedValue = value;
        if (isSensitiveHeader(key)) {
            if (isMaskedSecret(value)) {
                if (!storedRequest || originChanged) continue;
                const storedVal = findHeaderValueCaseInsensitive(sourceHeaders, key);
                if (!storedVal) continue;
                resolvedValue = decryptSecretValue(storedVal, `header.${key}`);
            } else {
                resolvedValue = decryptSecretValue(value, `header.${key}`);
            }
        }
        substitutedHeaders[key] = substituteVariables(resolvedValue, loaded, headerOpts);
    }

    // Normalize queryParams and extract any `:param` entries as path param defaults.
    const rawQueryInput = input.queryParams !== undefined ? input.queryParams : storedRequest ? source.queryParams : undefined;
    const disabledQueryKeys = new Set<string>();
    if (Array.isArray(rawQueryInput)) {
        for (const item of rawQueryInput) {
            if (item && typeof item === 'object' && !Array.isArray(item) && (item as any).enabled === false) {
                const k = typeof (item as any).key === 'string' ? (item as any).key.trim() : '';
                if (k) disabledQueryKeys.add(k);
            }
        }
    }

    const sourceQueryPairs = storedRequest ? normalizePairs(source.queryParams, 'queryParams') : [];
    const rawQueryPairs =
        input.queryParams !== undefined
            ? normalizePairs(input.queryParams, 'queryParams')
            : sourceQueryPairs;
    const queryOverridden =
        !storedRequest ||
        (input.queryParams !== undefined && stableSerialize(rawQueryPairs) !== stableSerialize(sourceQueryPairs));
    const queryOpts: SubstituteOptions = {
        disallowSecrets: queryOverridden && !canUseSecretsInOverrides,
    };

    const pathParamsMap = new Map<string, string>();
    const filteredQueryPairs: Array<[string, string]> = [];
    for (const [key, value] of rawQueryPairs) {
        if (key.startsWith(':') && key.length > 1) {
            const paramName = key.slice(1);
            if (!isUnsafeKey(paramName)) {
                pathParamsMap.set(paramName, substituteVariables(value, loaded, queryOpts));
            }
            continue;
        }
        filteredQueryPairs.push([key, value]);
    }

    const sourcePathPairs = storedRequest ? normalizePairs(source.pathParams, 'pathParams') : [];
    const effectivePathPairs =
        input.pathParams !== undefined ? normalizePairs(input.pathParams, 'pathParams') : sourcePathPairs;
    if (effectivePathPairs.length > 0) {
        const pathOverridden =
            !storedRequest ||
            (input.pathParams !== undefined && stableSerialize(effectivePathPairs) !== stableSerialize(sourcePathPairs));
        const pathParamOpts: SubstituteOptions = { disallowSecrets: pathOverridden && !canUseSecretsInOverrides };
        for (const [rawKey, value] of effectivePathPairs) {
            const cleanKey = rawKey.startsWith(':') ? rawKey.slice(1) : rawKey;
            if (!cleanKey || isUnsafeKey(cleanKey)) continue;
            pathParamsMap.set(cleanKey, substituteVariables(value, loaded, pathParamOpts));
        }
    }

    const substitutedQuery = filteredQueryPairs.map(
        ([key, value]): [string, string] => [
            substituteVariables(key, loaded, queryOpts),
            substituteVariables(value, loaded, queryOpts),
        ],
    );

    // Resolve auth: if origin changed and input.auth wasn't explicitly passed, do NOT inject stored/inherited auth.
    const effectiveStoredAuth = storedRequest ? inheritedAuth : undefined;
    const isIncomingInherit =
        input.auth !== undefined &&
        input.auth !== null &&
        typeof input.auth === 'object' &&
        !Array.isArray(input.auth) &&
        String((input.auth as Record<string, unknown>).type ?? (input.auth as Record<string, unknown>).authType ?? '').toLowerCase() === 'inherit';

    const authToApply =
        input.auth !== undefined && !(isIncomingInherit && !isUsableAuth(storedRequest?.auth))
            ? input.auth
            : originChanged
              ? undefined
              : effectiveStoredAuth;

    const authOverridden =
        !storedRequest ||
        (input.auth !== undefined &&
            !(isIncomingInherit && !isUsableAuth(storedRequest?.auth)) &&
            normalizeAuthForCompare(input.auth, effectiveStoredAuth) !==
                normalizeAuthForCompare(effectiveStoredAuth, effectiveStoredAuth));

    const authResult = applyAuth(
        authToApply,
        originChanged ? undefined : effectiveStoredAuth,
        substitutedHeaders,
        substitutedQuery,
        loaded,
        { disallowSecrets: authOverridden && !canUseSecretsInOverrides },
    );

    // Request body
    const rawBody = input.body !== undefined ? input.body : source.body;
    const bodyOverridden =
        !storedRequest ||
        (input.body !== undefined && stableSerialize(input.body) !== stableSerialize(source.body));
    const data = buildRequestBody(rawBody, loaded, substitutedHeaders, {
        disallowSecrets: bodyOverridden && !canUseSecretsInOverrides,
    });

    // URL substitution + path param interpolation + query deduplication
    const urlOverridden =
        !storedRequest ||
        (input.url !== undefined && input.url.trim() !== String(storedRequest.url ?? '').trim());
    const substitutedUrl = substituteVariables(rawUrl, loaded, {
        disallowSecrets: urlOverridden && !canUseSecretsInOverrides,
    });
    const urlWithPathParams = applyPathParamsToUrl(substitutedUrl, pathParamsMap);

    let url: string;
    try {
        const parsed = new URL(urlWithPathParams);
        appendQueryParamsDeduplicated(parsed, substitutedQuery, disabledQueryKeys);
        url = parsed.toString();
    } catch {
        throw new ExecutionValidationError('url must be a valid absolute URL');
    }
    if (url.length > MAX_FINAL_URL_LENGTH) throw new ExecutionValidationError('url is too long');

    // Strip hop-by-hop / transport headers last (even auth cannot set Host).
    for (const key of Object.keys(substitutedHeaders)) {
        if (BLOCKED_REQUEST_HEADERS.has(key.toLowerCase())) delete substitutedHeaders[key];
    }

    // Validate CRLF / null bytes / max length AFTER decryption & variable substitution.
    validateFinalHeaders(substitutedHeaders);

    const hasAuthHeader = hasHeader(substitutedHeaders, 'authorization');
    const snapshot: Omit<RequestSnapshot, 'truncated'> = {
        hasAuth: authResult.hasAuth || hasAuthHeader,
        authType: authResult.authType ?? (hasAuthHeader ? 'header' : null),
        headerKeys: Object.keys(substitutedHeaders),
        environmentId: input.environmentId ?? null,
        bodyMode: detectBodyMode(rawBody),
    };

    return { method, url, headers: substitutedHeaders, data, snapshot };
}

// ---------------------------------------------------------------------------
// Outbound call + response shaping + streaming truncation + cookies
// ---------------------------------------------------------------------------

type ParsedCookie = {
    name: string;
    value: string;
    flags: string[];
};

type ExecutionResult = {
    status: number;
    statusText: string;
    headers: Record<string, string>;
    cookies: ParsedCookie[];
    body: string;
    isBinary: boolean;
    bodyEncoding: 'utf8' | 'base64';
    contentType: string;
    truncated: boolean;
    durationMs: number;
    timing: { totalMs: number };
    size: number;
};

function normalizeRawHeaders(raw: unknown): Record<string, unknown> {
    if (raw && typeof (raw as any).toJSON === 'function') {
        return (raw as any).toJSON() as Record<string, unknown>;
    }
    if (raw && typeof raw === 'object') return raw as Record<string, unknown>;
    return {};
}

function getHeaderCaseInsensitive(source: Record<string, unknown>, name: string): unknown {
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(source)) {
        if (k.toLowerCase() === lower) return v;
    }
    return undefined;
}

function pickResponseHeaders(raw: unknown): Record<string, string> {
    const source = normalizeRawHeaders(raw);
    const headers: Record<string, string> = {};
    for (const name of ALLOWED_RESPONSE_HEADERS) {
        const value = getHeaderCaseInsensitive(source, name);
        if (value === undefined || value === null) continue;
        headers[name] = Array.isArray(value) ? value.join(', ') : String(value);
    }
    return headers;
}

function extractCookies(raw: unknown): ParsedCookie[] {
    const source = normalizeRawHeaders(raw);
    const setCookie = getHeaderCaseInsensitive(source, 'set-cookie');
    if (!setCookie) return [];

    const lines = Array.isArray(setCookie) ? setCookie : [setCookie];
    const cookies: ParsedCookie[] = [];
    for (const line of lines) {
        if (typeof line !== 'string') continue;
        const parts = line.split(';').map((p) => p.trim()).filter(Boolean);
        if (parts.length === 0) continue;
        const eqIdx = parts[0].indexOf('=');
        if (eqIdx <= 0) continue;
        const name = parts[0].slice(0, eqIdx).trim();
        const value = parts[0].slice(eqIdx + 1).trim();
        if (!name) continue;
        cookies.push({ name, value, flags: parts.slice(1) });
    }
    return cookies;
}

function isBinaryResponse(contentType: string, sample: Buffer): boolean {
    const mime = contentType.split(';')[0].trim().toLowerCase();
    if (mime === 'image/svg+xml') return false;
    if (BINARY_MIME_EXACT.has(mime)) return true;
    if (BINARY_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))) return true;

    const checkLen = Math.min(sample.length, 8_192);
    for (let i = 0; i < checkLen; i += 1) {
        if (sample[i] === 0) return true;
    }
    return false;
}

function toBuffer(data: unknown): Buffer {
    if (Buffer.isBuffer(data)) return data;
    if (data instanceof ArrayBuffer) return Buffer.from(data);
    if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    if (typeof data === 'string') return Buffer.from(data, 'utf8');
    if (data === undefined || data === null) return Buffer.alloc(0);
    return Buffer.from(JSON.stringify(data), 'utf8');
}

function isReadableStream(data: unknown): data is NodeJS.ReadableStream & { destroy?: () => void } {
    return Boolean(
        data &&
            typeof data === 'object' &&
            typeof (data as any).on === 'function' &&
            typeof (data as any).pipe === 'function',
    );
}

function destroyStream(data: unknown): void {
    if (data && typeof (data as any).destroy === 'function') {
        try {
            (data as any).destroy();
        } catch {
            // Best-effort cleanup
        }
    }
}

async function readStreamWithLimit(
    stream: NodeJS.ReadableStream & { destroy?: () => void },
    declaredLength: number,
    remainingMs: number,
): Promise<{ buffer: Buffer; truncated: boolean; size: number }> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let truncated = Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES;
        let settled = false;

        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            destroyStream(stream);
            reject(new UpstreamError(502, 'Request timed out'));
        }, Math.max(100, remainingMs));
        if (typeof timer.unref === 'function') timer.unref();

        const finish = (finalBuf: Buffer, isTruncated: boolean, finalSize: number) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ buffer: finalBuf, truncated: isTruncated, size: finalSize });
        };

        stream.on('data', (chunk: unknown) => {
            if (settled) return;
            const buf = toBuffer(chunk);
            const remainingCap = MAX_RESPONSE_BYTES - totalBytes;
            totalBytes += buf.length;

            if (totalBytes > MAX_RESPONSE_BYTES) {
                if (remainingCap > 0) chunks.push(buf.subarray(0, remainingCap));
                truncated = true;
                const combined = Buffer.concat(chunks, MAX_RESPONSE_BYTES);
                const size = Number.isFinite(declaredLength) && declaredLength > totalBytes ? declaredLength : totalBytes;
                destroyStream(stream);
                finish(combined, true, size);
                return;
            }
            chunks.push(buf);
        });

        stream.on('end', () => {
            const combined = Buffer.concat(chunks, Math.min(totalBytes, MAX_RESPONSE_BYTES));
            const size = truncated && Number.isFinite(declaredLength) && declaredLength > totalBytes ? declaredLength : totalBytes;
            finish(combined, truncated, size);
        });

        stream.on('error', () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(new UpstreamError(502, 'Upstream request failed'));
        });

        stream.on('close', () => {
            if (settled) return;
            const combined = Buffer.concat(chunks, Math.min(totalBytes, MAX_RESPONSE_BYTES));
            finish(combined, truncated, totalBytes);
        });
    });
}

function isAxiosLikeError(error: unknown): boolean {
    const candidate = error as any;
    return Boolean(axios.isAxiosError?.(candidate) || candidate?.isAxiosError);
}

function formatAxiosUpstreamError(error: unknown): UpstreamError {
    const code = typeof (error as any)?.code === 'string' ? String((error as any).code) : '';
    const message = String((error as any)?.message ?? '');
    if (code === 'ECONNABORTED' || code === 'ETIMEDOUT' || /timeout/i.test(message)) {
        return new UpstreamError(502, 'Request timed out');
    }
    if (code === 'ECONNREFUSED') {
        return new UpstreamError(502, 'Upstream connection refused');
    }
    if (code === 'ECONNRESET') {
        return new UpstreamError(502, 'Upstream connection was reset');
    }
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
        return new UpstreamError(502, 'Upstream host could not be reached');
    }
    if (
        code === 'CERT_HAS_EXPIRED' ||
        code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
        code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
        code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
        code === 'ERR_TLS_CERT_ALTNAME_INVALID'
    ) {
        return new UpstreamError(502, `Upstream SSL/TLS error (${code})`);
    }
    return new UpstreamError(502, code ? `Upstream request failed (${code})` : 'Upstream request failed');
}

async function executeOutbound(
    outbound: OutboundRequest,
    initialTarget: ValidatedExecutionTarget,
    options: { timeoutMs: number; followRedirects: boolean; projectAllowLocal: boolean },
): Promise<ExecutionResult> {
    const started = Date.now();
    const deadline = started + options.timeoutMs;

    let currentUrl = initialTarget.url;
    let currentTarget = initialTarget;
    let currentMethod = outbound.method;
    let currentHeaders = { ...outbound.headers };
    let currentData = outbound.data;
    let redirectCount = 0;

    while (true) {
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
            throw new UpstreamError(502, 'Request timed out');
        }

        const config: AxiosRequestConfig = {
            method: currentMethod as any,
            url: currentUrl,
            headers: currentHeaders,
            data: currentData,
            timeout: remainingMs,
            maxRedirects: 0,
            responseType: 'stream',
            maxContentLength: Infinity,
            maxBodyLength: Infinity,
            httpAgent: currentTarget.httpAgent,
            httpsAgent: currentTarget.httpsAgent,
            validateStatus: () => true,
        };

        let response: any;
        try {
            response = await axios.request(config);
        } catch (error) {
            if (!isAxiosLikeError(error)) throw error;
            throw formatAxiosUpstreamError(error);
        }

        const status = Number(response?.status) || 0;
        const rawHeaders = normalizeRawHeaders(response?.headers);

        if (status >= 300 && status < 400) {
            destroyStream(response?.data);
            if (!options.followRedirects) {
                throw new UpstreamError(502, 'Redirects are not allowed', status);
            }
            if (redirectCount >= MAX_REDIRECTS) {
                throw new UpstreamError(502, 'Too many redirects', status);
            }
            const locationRaw = getHeaderCaseInsensitive(rawHeaders, 'location');
            const locationStr = Array.isArray(locationRaw) ? String(locationRaw[0] ?? '') : String(locationRaw ?? '').trim();
            if (!locationStr) {
                throw new UpstreamError(502, 'Redirect response missing Location header', status);
            }

            let nextUrl: string;
            try {
                nextUrl = new URL(locationStr, currentUrl).toString();
            } catch {
                throw new UpstreamError(502, 'Invalid redirect URL', status);
            }

            // Re-validate every redirect target through execution SSRF policy & DNS pinning.
            const nextTarget = await validateExecutionTarget(nextUrl, {
                projectAllowLocal: options.projectAllowLocal,
            });

            // Strip sensitive headers on cross-origin redirects.
            if (nextTarget.parsed.origin !== currentTarget.parsed.origin) {
                for (const key of Object.keys(currentHeaders)) {
                    if (isSensitiveHeader(key)) delete currentHeaders[key];
                }
            }

            if (status === 303 && currentMethod !== 'HEAD') {
                currentMethod = 'GET';
                currentData = undefined;
                deleteHeader(currentHeaders, 'content-type');
            } else if ((status === 301 || status === 302) && currentMethod === 'POST') {
                currentMethod = 'GET';
                currentData = undefined;
                deleteHeader(currentHeaders, 'content-type');
            } else if ((status === 307 || status === 308) && currentData instanceof FormData) {
                throw new UpstreamError(502, 'Cannot replay form-data on redirect', status);
            }

            currentUrl = nextTarget.url;
            currentTarget = nextTarget;
            redirectCount += 1;
            continue;
        }

        const declaredLength = Number(getHeaderCaseInsensitive(rawHeaders, 'content-length'));
        let returned: Buffer;
        let truncated: boolean;
        let size: number;

        if (isReadableStream(response?.data)) {
            const read = await readStreamWithLimit(response.data, declaredLength, deadline - Date.now());
            returned = read.buffer;
            truncated = read.truncated;
            size = read.size;
        } else {
            const buffer = toBuffer(response?.data);
            size = buffer.length;
            truncated =
                size > MAX_RESPONSE_BYTES ||
                (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES);
            returned = size > MAX_RESPONSE_BYTES ? buffer.subarray(0, MAX_RESPONSE_BYTES) : buffer;
        }

        const durationMs = Date.now() - started;
        const safeHeaders = pickResponseHeaders(response?.headers);
        const contentType = safeHeaders['content-type'] ?? '';
        const isBinary = isBinaryResponse(contentType, returned);

        return {
            status,
            statusText: String(response?.statusText ?? ''),
            headers: safeHeaders,
            cookies: extractCookies(response?.headers),
            body: isBinary ? returned.toString('base64') : returned.toString('utf8'),
            isBinary,
            bodyEncoding: isBinary ? 'base64' : 'utf8',
            contentType: contentType || (isBinary ? 'application/octet-stream' : ''),
            truncated,
            durationMs,
            timing: { totalMs: durationMs },
            size,
        };
    }
}

// ---------------------------------------------------------------------------
// History & Audit (fire-and-forget, sanitized)
// ---------------------------------------------------------------------------

/**
 * Redacts raw, URL-encoded, and form-encoded occurrences of resolved secret
 * values, strips userinfo, and masks EVERY query parameter value.
 */
function sanitizeUrlForHistory(rawUrl: string, secretValues: string[] = []): string {
    let sanitized = rawUrl;
    for (const secret of secretValues) {
        if (!secret) continue;
        const encoded = encodeURIComponent(secret);
        const plusEncoded = encoded.replace(/%20/g, '+');
        sanitized = sanitized.split(secret).join('***');
        if (encoded !== secret) sanitized = sanitized.split(encoded).join('***');
        if (plusEncoded !== encoded && plusEncoded !== secret) {
            sanitized = sanitized.split(plusEncoded).join('***');
        }
    }

    try {
        const parsed = new URL(sanitized);
        parsed.username = '';
        parsed.password = '';
        for (const key of Array.from(parsed.searchParams.keys())) {
            parsed.searchParams.set(key, '***');
        }
        return parsed.toString();
    } catch {
        return sanitized.split('?')[0].slice(0, 500);
    }
}

type HistoryEntry = {
    actor: ApiActor;
    projectId: string;
    requestId?: string | null;
    method: string;
    url: string;
    secretValues?: string[];
    requestSnapshot?: RequestSnapshot;
    responseStatus?: number | null;
    durationMs?: number | null;
    responseSize?: number | null;
    error?: string | null;
};

function recordHistory(entry: HistoryEntry): void {
    const data = {
        requestId: entry.requestId ?? null,
        projectId: entry.projectId,
        actorUserId: entry.actor.kind === 'staff' ? entry.actor.userId : null,
        actorClientId: entry.actor.kind === 'client' ? entry.actor.clientId : null,
        actorClientMemberId: entry.actor.kind === 'client_member' ? entry.actor.memberId : null,
        method: entry.method,
        url: sanitizeUrlForHistory(entry.url, entry.secretValues),
        responseStatus: entry.responseStatus ?? null,
        durationMs: entry.durationMs ?? null,
        responseSize: entry.responseSize ?? null,
        error: entry.error ?? null,
        ...(entry.requestSnapshot ? { requestSnapshot: entry.requestSnapshot } : {}),
    };
    void prisma.apiRequestHistory.create({ data }).catch(() => undefined);
}

async function recordExecutionAudit(
    actor: ApiActor,
    projectId: string,
    requestId: string | undefined,
    method: string,
    action: 'EXECUTE' | 'EXECUTE_BLOCKED' = 'EXECUTE',
    details?: string,
): Promise<void> {
    try {
        await prisma.auditLog.create({
            data: {
                companyId: actor.companyId,
                userId: actor.kind === 'staff' ? actor.userId : null,
                action,
                module: 'API_WORKSPACE',
                entityType: requestId ? 'ApiRequest' : 'ApiProject',
                entityId: requestId ?? projectId,
                details: details ?? `API workspace execution (${method})`,
            },
        });
    } catch (error) {
        console.error('API execution audit failed:', error instanceof Error ? error.name : 'unknown');
    }
}

// ---------------------------------------------------------------------------
// History read & clear
// ---------------------------------------------------------------------------

const HISTORY_PAGE_SIZE = 20;
const HISTORY_MAX_PAGE_SIZE = 100;

function parsePageParam(value: unknown, fallback: number, field: string): number {
    if (value === undefined || value === null || value === '') return fallback;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) {
        throw new ExecutionValidationError(`${field} must be a positive integer`);
    }
    return parsed;
}

function historyActorWhere(actor: ApiActor): Record<string, string | null> {
    if (actor.kind === 'staff') return { actorUserId: actor.userId };
    if (actor.kind === 'client') return { actorClientId: actor.clientId };
    return { actorClientMemberId: actor.memberId };
}

function parseStatusFilter(raw: unknown): Record<string, unknown> | null {
    if (raw === undefined || raw === null || raw === '') return null;
    const token = String(raw).trim().toLowerCase();
    if (token === '2xx') return { responseStatus: { gte: 200, lt: 300 } };
    if (token === '3xx') return { responseStatus: { gte: 300, lt: 400 } };
    if (token === '4xx') return { responseStatus: { gte: 400, lt: 500 } };
    if (token === '5xx') return { responseStatus: { gte: 500, lt: 600 } };
    if (token === 'error') return { error: { not: null } };

    const code = Number(token);
    if (Number.isInteger(code) && code >= 100 && code <= 599) {
        return { responseStatus: code };
    }
    throw new ExecutionValidationError('Invalid status filter');
}

/** Project-gated, filtered, paginated history (scope=all requires canViewAllHistory/isFullAdmin). */
export const listRequestHistory = async (req: ApiExecutionRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const params = (req.params ?? {}) as Record<string, string | undefined>;
        const query = (req.query ?? {}) as Record<string, unknown>;
        const projectId = String(params.projectId ?? params.id ?? query.projectId ?? '');
        if (!projectId) throw new ExecutionValidationError('projectId is required');
        await assertProjectApiActor(actor, projectId);
        const settings = await getApiWorkspaceSettings(projectId);
        if (actor.kind !== 'staff' && !settings.clientApiEnabled) {
            throw new ApiAccessError(403, 'API access is disabled for the client portal');
        }

        const scopeRaw = query.scope === undefined || query.scope === null || query.scope === ''
            ? 'mine'
            : String(query.scope).trim().toLowerCase();
        if (scopeRaw !== 'mine' && scopeRaw !== 'all') {
            throw new ExecutionValidationError('scope must be mine or all');
        }

        const where: Record<string, unknown> = { projectId };
        if (scopeRaw === 'all') {
            if (actor.kind !== 'staff') {
                throw new ApiAccessError(403, 'Viewing all execution history is restricted to project staff');
            }
            const caps = await resolveWorkspaceCapabilities(actor, projectId, settings);
            if (!caps.isFullAdmin && !caps.canViewAllHistory) {
                throw new ApiAccessError(403, 'Viewing all execution history requires permission');
            }
        } else {
            Object.assign(where, historyActorWhere(actor));
        }

        if (query.method !== undefined && query.method !== null && String(query.method).trim() !== '') {
            where.method = validateMethod(String(query.method));
        }

        const statusFilter = parseStatusFilter(query.status);
        if (statusFilter) Object.assign(where, statusFilter);

        if (query.requestId !== undefined && query.requestId !== null && String(query.requestId).trim() !== '') {
            where.requestId = String(query.requestId).trim();
        }

        if (query.search !== undefined && query.search !== null && String(query.search).trim() !== '') {
            const search = String(query.search).trim().slice(0, MAX_SEARCH_LENGTH);
            where.url = { contains: search, mode: 'insensitive' };
        }

        const page = parsePageParam(query.page, 1, 'page');
        const pageSize = Math.min(
            parsePageParam(query.pageSize, HISTORY_PAGE_SIZE, 'pageSize'),
            HISTORY_MAX_PAGE_SIZE,
        );

        const [items, total] = await Promise.all([
            prisma.apiRequestHistory.findMany({
                where,
                orderBy: { createdAt: 'desc' },
                skip: (page - 1) * pageSize,
                take: pageSize,
            }),
            prisma.apiRequestHistory.count({ where }),
        ]);

        res.json({ items, total, page, pageSize });
    } catch (error) {
        errorResponse(res, error);
    }
};

/** Clears own execution history, or all project history with `?scope=all` (isFullAdmin/canManageAccess). */
export const clearRequestHistory = async (req: ApiExecutionRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const params = (req.params ?? {}) as Record<string, string | undefined>;
        const query = (req.query ?? {}) as Record<string, unknown>;
        const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
        const projectId = String(params.projectId ?? params.id ?? query.projectId ?? body.projectId ?? '');
        if (!projectId) throw new ExecutionValidationError('projectId is required');
        await assertProjectApiActor(actor, projectId);
        const settings = await getApiWorkspaceSettings(projectId);
        if (actor.kind !== 'staff' && !settings.clientApiEnabled) {
            throw new ApiAccessError(403, 'API access is disabled for the client portal');
        }

        const scopeRaw = query.scope === undefined || query.scope === null || query.scope === ''
            ? 'mine'
            : String(query.scope).trim().toLowerCase();
        if (scopeRaw !== 'mine' && scopeRaw !== 'all') {
            throw new ExecutionValidationError('scope must be mine or all');
        }

        const where: Record<string, unknown> = { projectId };
        if (scopeRaw === 'all') {
            if (actor.kind !== 'staff') {
                throw new ApiAccessError(403, 'Clearing all execution history is restricted to project staff');
            }
            const caps = await resolveWorkspaceCapabilities(actor, projectId, settings);
            if (!caps.isFullAdmin && !caps.canManageAccess) {
                throw new ApiAccessError(403, 'Clearing all execution history requires admin permission');
            }
        } else {
            Object.assign(where, historyActorWhere(actor));
        }

        const result = await prisma.apiRequestHistory.deleteMany({ where });

        void prisma.auditLog
            .create({
                data: {
                    companyId: actor.companyId,
                    userId: actor.kind === 'staff' ? actor.userId : null,
                    action: 'DELETE',
                    module: 'API_WORKSPACE',
                    entityType: 'ApiRequestHistory',
                    entityId: projectId,
                    details: `Cleared API execution history (${scopeRaw}, ${result.count} rows)`,
                },
            })
            .catch(() => undefined);

        res.json({ deleted: result.count, scope: scopeRaw });
    } catch (error) {
        errorResponse(res, error);
    }
};

// ---------------------------------------------------------------------------
// Handler: POST /execute (staff & portal)
// ---------------------------------------------------------------------------

export const executeRequest = async (req: ApiExecutionRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const input = parseExecutionInput(req.body ?? {});

        const params = (req.params ?? {}) as Record<string, string | undefined>;
        const projectIdFromPath = params.projectId ?? params.id;

        // 1. Resolve target + enforce cross-project isolation + ACL.
        let projectId: string;
        let storedRequest: any = null;
        let collection: any = null;
        let requestAccessLevel: ApiAccessLevel | null = null;

        if (input.requestId) {
            storedRequest = await prisma.apiRequest.findFirst({ where: { id: input.requestId } });
            if (!storedRequest) throw new ApiAccessError(404, 'Request not found');

            collection = await prisma.apiCollection.findFirst({ where: { id: storedRequest.collectionId } });
            if (!collection) throw new ApiAccessError(404, 'Collection not found');

            if (projectIdFromPath && collection.projectId !== projectIdFromPath) {
                throw new ApiAccessError(404, 'Request not found');
            }
            if (input.projectId && collection.projectId !== input.projectId) {
                throw new ApiAccessError(404, 'Request not found');
            }

            projectId = collection.projectId;
            await assertProjectApiActor(actor, projectId);
            requestAccessLevel = await requireApiAccess(
                actor,
                collection.id,
                'execute',
                storedRequest.folderId ?? undefined,
            );
        } else {
            if (projectIdFromPath && input.projectId && input.projectId !== projectIdFromPath) {
                throw new ApiAccessError(404, 'Project not found');
            }
            const projectIdInput = projectIdFromPath ?? input.projectId;
            if (!projectIdInput) throw new ExecutionValidationError('projectId is required');
            projectId = projectIdInput;
            await assertProjectApiActor(actor, projectId);
            await assertAdHocExecuteAccess(actor, projectId);
        }

        // 2. Load workspace settings, actor capabilities, inherited auth, and variables.
        const [settings, caps, inheritedAuth] = await Promise.all([
            getApiWorkspaceSettings(projectId),
            resolveWorkspaceCapabilities(actor, projectId),
            resolveInheritedAuth(storedRequest, collection),
        ]);

        const loadedVars = await loadVariables(
            actor,
            projectId,
            input.environmentId,
            collection?.variables,
        );
        applyRuntimeVariables(loadedVars, input.runtimeVariables);

        // 3. Compose & validate outbound request (secret exfiltration, auth inheritance, headers).
        const outbound = composeOutboundRequest(
            storedRequest,
            inheritedAuth,
            input,
            loadedVars,
            requestAccessLevel,
            caps,
        );

        const historyBase = {
            actor,
            projectId,
            requestId: input.requestId ?? null,
            method: outbound.method,
            url: outbound.url,
            secretValues: loadedVars.secretValues,
            requestSnapshot: { ...outbound.snapshot, truncated: false },
        };

        // 4. SSRF policy validation + DNS pinning BEFORE recording EXECUTE audit.
        let target: ValidatedExecutionTarget;
        try {
            target = await validateExecutionTarget(outbound.url, {
                projectAllowLocal: settings.allowLocalExecution,
            });
        } catch (error) {
            const msg = error instanceof Error ? error.message : 'URL is not allowed';
            const code = error instanceof ExecutionPolicyError ? error.code : 'BLOCKED';
            recordHistory({
                ...historyBase,
                error: msg,
            });
            await recordExecutionAudit(
                actor,
                projectId,
                input.requestId,
                outbound.method,
                'EXECUTE_BLOCKED',
                `API workspace execution blocked (${code})`,
            );
            throw error;
        }
        outbound.url = target.url;

        // Compliance: explicit execution audit ONLY after URL passes security policy.
        await recordExecutionAudit(actor, projectId, input.requestId, outbound.method, 'EXECUTE');

        // 5. Execute outbound call with DNS-pinned agents + streaming truncation.
        const startedExec = Date.now();
        try {
            const result = await executeOutbound(outbound, target, {
                timeoutMs: input.timeoutMs ?? EXECUTION_TIMEOUT_MS,
                followRedirects: input.followRedirects === true,
                projectAllowLocal: settings.allowLocalExecution,
            });
            recordHistory({
                ...historyBase,
                url: outbound.url,
                requestSnapshot: { ...outbound.snapshot, truncated: result.truncated },
                responseStatus: result.status,
                durationMs: result.durationMs,
                responseSize: result.size,
            });
            res.json(result);
        } catch (error) {
            if (error instanceof UpstreamError) {
                recordHistory({
                    ...historyBase,
                    url: outbound.url,
                    responseStatus: error.responseStatus,
                    durationMs: Date.now() - startedExec,
                    error: error.message,
                });
            } else if (error instanceof ExecutionPolicyError) {
                recordHistory({
                    ...historyBase,
                    url: outbound.url,
                    durationMs: Date.now() - startedExec,
                    error: error.message,
                });
            }
            throw error;
        }
    } catch (error) {
        errorResponse(res, error);
    }
};

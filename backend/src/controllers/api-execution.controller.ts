/**
 * API Workspace (Phase A4): server-side request execution engine.
 *
 * Ek hi controller staff (`authenticate`) aur client portal (`authenticateClient`)
 * dono routes ke liye: actor api-access.service ke `resolveApiActor` se normalize
 * hota hai. Flow:
 *
 * 1. Target resolve: `requestId` (request -> collection -> project) ya ad-hoc
 *    `{ projectId, method, url, ... }`. Project gate pehle (cross-company 404),
 *    phir execute-level ACL (kam access 403).
 * 2. Stored request / ad-hoc input merge + environment variables (`{{key}}`)
 *    substitution URL, header values, query params, body aur auth me. Secret
 *    variables decrypt hote hain; unknown variable = 400 (sirf key name).
 * 3. Auth apply: bearer/basic/apiKey/noauth. Stored auth user-supplied
 *    Authorization header ko override karta hai.
 * 4. SSRF guard: http/https only, `assertSafeWebhookUrl` reuse (private /
 *    link-local / metadata hosts block), redirects `maxRedirects: 0`.
 * 5. Outbound call: timeout 30s, response cap 2MB (truncate flag ke saath).
 * 6. Response sanitized shape `{ status, statusText, headers, body, truncated,
 *    durationMs, size }`; response headers sirf whitelist.
 * 7. `ApiRequestHistory` row fire-and-forget (sanitized URL: sensitive query
 *    values masked, secrets/headers/body kabhi store nahi).
 *
 * Secrets kabhi response me echo nahi hote; upstream errors generic
 * `{ error }` me map hote hain (internal URL/host details leak nahi).
 */

import axios, { AxiosRequestConfig } from 'axios';
import FormData from 'form-data';
import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { ClientAuthRequest } from '../middleware/client.auth';
import { decryptPII } from '../utils/crypto.util';
import { assertSafeWebhookUrl } from '../services/automation.service';
import {
    ApiAccessError,
    ApiActor,
    assertProjectApiActor,
    getApiAccessLevel,
    hasLevel,
    requireApiAccess,
    resolveApiActor,
} from '../services/api-access.service';

export type ApiExecutionRequest = AuthRequest & ClientAuthRequest;

/** Outbound call timeout (spec: 30s). */
export const EXECUTION_TIMEOUT_MS = 30_000;
/** Response/request body cap (spec: 2MB). */
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

const MAX_URL_LENGTH = 2000;
const MAX_FINAL_URL_LENGTH = 8000;
const MAX_HEADERS = 100;
const MAX_HEADER_VALUE_LENGTH = 8192;
const MAX_JSON_DEPTH = 50;

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;

/** Hop-by-hop / transport headers jo outbound request me kabhi nahi jate. */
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

/** Response me sirf ye headers wapas jate hain (baaki internal ho sakte hain). */
const ALLOWED_RESPONSE_HEADERS = ['content-type', 'content-length', 'date', 'server', 'cache-control'];

/** Sensitive header values at rest encrypted hote hain; outbound se pehle decrypt. */
const SENSITIVE_HEADER_PATTERN = /authorization|cookie|token|secret|key|password/i;

const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

// ---------------------------------------------------------------------------
// Errors (HTTP-mapped)
// ---------------------------------------------------------------------------

/** Input/variable/method/URL validation failure -> 400. */
class ExecutionValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ExecutionValidationError';
    }
}

/** Outbound call failure -> 502 (ya spec ka status). */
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
    if (error instanceof ExecutionValidationError) {
        res.status(400).json({ error: error.message });
        return;
    }
    if (error instanceof UpstreamError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
    }
    // Internals (stack/db/url details) client ko kabhi nahi.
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
    body?: unknown;
    auth?: unknown;
    environmentId?: string;
};

function optionalNonEmptyString(value: unknown, field: string): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string' || !value.trim()) {
        throw new ExecutionValidationError(`${field} must be a non-empty string`);
    }
    return value;
}

function parseExecutionInput(body: unknown): ExecutionInput {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ExecutionValidationError('Invalid request body');
    }
    const raw = body as Record<string, unknown>;
    return {
        requestId: optionalNonEmptyString(raw.requestId, 'requestId'),
        projectId: optionalNonEmptyString(raw.projectId, 'projectId'),
        method: optionalNonEmptyString(raw.method, 'method'),
        url: optionalNonEmptyString(raw.url, 'url'),
        headers: raw.headers,
        queryParams: raw.queryParams,
        body: raw.body,
        auth: raw.auth,
        environmentId: optionalNonEmptyString(raw.environmentId, 'environmentId'),
    };
}

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

/**
 * Ad-hoc execution: project gate already passed. Allow jab ya to kisi bhi
 * collection par execute level ho (ACL/defaults), ya actor staff project
 * member ho (project me koi collection na ho tab bhi apni URL chala sake).
 */
async function assertAdHocExecuteAccess(actor: ApiActor, projectId: string): Promise<void> {
    const collections = await prisma.apiCollection.findMany({
        where: { projectId },
        select: { id: true },
    });
    for (const collection of collections) {
        const level = await getApiAccessLevel(actor, { collectionId: collection.id });
        if (hasLevel(level, 'execute')) return;
    }

    if (actor.kind === 'staff') {
        const employee = await prisma.employee.findFirst({
            where: { userId: actor.userId, companyId: actor.companyId },
            select: { id: true },
        });
        if (employee) {
            const membership = await prisma.projectMember.findFirst({
                where: { projectId, employeeId: employee.id },
                select: { id: true },
            });
            if (membership) return;
        }
    }

    throw new ApiAccessError(403, 'API access denied');
}

// ---------------------------------------------------------------------------
// Environment variables + substitution
// ---------------------------------------------------------------------------

/**
 * Environment variables (key -> plain value) + resolved secret values
 * (history URL redaction ke liye). Secrets server par hi decrypt hote hain.
 */
type LoadedEnvironment = { variables: Map<string, string>; secretValues: string[] };

async function loadEnvironmentVariables(projectId: string, environmentId?: string): Promise<LoadedEnvironment> {
    const variables = new Map<string, string>();
    const secretValues: string[] = [];
    if (!environmentId) return { variables, secretValues };

    const environment = await prisma.apiEnvironment.findFirst({ where: { id: environmentId, projectId } });
    if (!environment) throw new ApiAccessError(404, 'Environment not found');

    const rows = Array.isArray(environment.variables) ? environment.variables : [];
    for (const row of rows) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const item = row as Record<string, unknown>;
        const key = typeof item.key === 'string' ? item.key.trim() : '';
        if (!key) continue;

        const rawValue = item.value === undefined || item.value === null ? '' : String(item.value);
        if (item.secret === true) {
            let decrypted: string | null | undefined;
            try {
                decrypted = decryptPII(rawValue);
            } catch {
                throw new ExecutionValidationError(`Environment variable could not be decrypted: ${key}`);
            }
            if (decrypted === '[ENCRYPTED]') {
                throw new ExecutionValidationError(`Environment variable could not be decrypted: ${key}`);
            }
            const plain = decrypted ?? '';
            variables.set(key, plain);
            if (plain) secretValues.push(plain);
        } else {
            variables.set(key, rawValue);
        }
    }
    return { variables, secretValues };
}

/** Stored secret (`enc:` prefix) ko decrypt; plain value as-is. */
function decryptStoredSecret(value: string): string {
    if (!value.startsWith('enc:')) return value;
    const decrypted = decryptPII(value);
    if (decrypted === '[ENCRYPTED]') {
        throw new ExecutionValidationError('Stored secret could not be decrypted');
    }
    return decrypted ?? '';
}

/** `{{key}}` replace; unknown key -> 400 with the key name (value kabhi nahi). */
function substituteVariables(input: string, variables: Map<string, string>): string {
    return input.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_match, rawKey: string) => {
        const key = rawKey.trim();
        const value = variables.get(key);
        if (value === undefined) throw new ExecutionValidationError(`Unknown environment variable: ${key}`);
        return value;
    });
}

/** JSON body ke string values recursively substitute (depth-bounded). */
function substituteJsonStrings(value: unknown, variables: Map<string, string>, depth = 0): unknown {
    if (depth > MAX_JSON_DEPTH) throw new ExecutionValidationError('body is nested too deeply');
    if (typeof value === 'string') return substituteVariables(value, variables);
    if (Array.isArray(value)) return value.map((item) => substituteJsonStrings(item, variables, depth + 1));
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
            out[key] = substituteJsonStrings(item, variables, depth + 1);
        }
        return out;
    }
    return value;
}

// ---------------------------------------------------------------------------
// Header / query normalization
// ---------------------------------------------------------------------------

/** Case-insensitive delete (axios duplicate casing par confuse na ho). */
function deleteHeader(headers: Record<string, string>, name: string): void {
    const target = name.toLowerCase();
    for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === target) delete headers[key];
    }
}

function setHeader(headers: Record<string, string>, name: string, value: string): void {
    deleteHeader(headers, name);
    headers[name] = value;
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
    const target = name.toLowerCase();
    return Object.keys(headers).some((key) => key.toLowerCase() === target);
}

/** [{key,value,enabled?}] ya object map -> normalized header record. */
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
        const headerValue = String(rawValue);
        if (!HEADER_NAME_PATTERN.test(key)) throw new ExecutionValidationError('Invalid header name');
        if (/[\r\n]/.test(headerValue)) throw new ExecutionValidationError(`Invalid header value for ${key}`);
        if (headerValue.length > MAX_HEADER_VALUE_LENGTH) {
            throw new ExecutionValidationError(`Header ${key} is too long`);
        }

        setHeader(headers, key, headerValue);
        if (Object.keys(headers).length > MAX_HEADERS) throw new ExecutionValidationError('Too many headers');
    }
    return headers;
}

/** [{key,value,enabled?}] ya object map -> ordered query pairs. */
function normalizeQueryParams(value: unknown): Array<[string, string]> {
    if (value === undefined || value === null) return [];

    const entries: Array<[unknown, unknown]> = [];
    if (Array.isArray(value)) {
        for (const item of value) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
                throw new ExecutionValidationError('queryParams must be an array of {key,value} objects');
            }
            const row = item as Record<string, unknown>;
            if (row.enabled === false) continue;
            entries.push([row.key, row.value]);
        }
    } else if (typeof value === 'object') {
        entries.push(...Object.entries(value as Record<string, unknown>));
    } else {
        throw new ExecutionValidationError('queryParams must be an array of {key,value} objects or an object');
    }

    const pairs: Array<[string, string]> = [];
    for (const [rawKey, rawValue] of entries) {
        if (rawKey === undefined || rawKey === null || rawValue === undefined || rawValue === null) continue;
        const key = String(rawKey);
        if (!key) continue;
        pairs.push([key, String(rawValue)]);
    }
    return pairs;
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

/**
 * Auth apply (stored auth always wins over a user-supplied Authorization header):
 * bearer -> `Authorization: Bearer <token>`, basic -> base64, apiKey -> header ya
 * query, noauth -> kuch nahi. Values bhi `{{var}}` substitute karte hain.
 */
/** Auth secret stored encrypted ho sakta hai - sirf yahan (outbound ke liye) decrypt. */
function readAuthSecret(value: unknown): string {
    if (value === undefined || value === null) return '';
    return decryptStoredSecret(String(value));
}

function applyAuth(
    auth: unknown,
    headers: Record<string, string>,
    query: Array<[string, string]>,
    variables: Map<string, string>,
): void {
    if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return;
    const input = auth as Record<string, unknown>;
    const type = String(input.type ?? input.authType ?? 'noauth').toLowerCase();

    if (type === 'bearer' || type === 'bearertoken') {
        const token = substituteVariables(readAuthSecret(input.token), variables);
        deleteHeader(headers, 'authorization');
        if (token) setHeader(headers, 'Authorization', `Bearer ${token}`);
        return;
    }

    if (type === 'basic') {
        const username = substituteVariables(String(input.username ?? ''), variables);
        const password = substituteVariables(readAuthSecret(input.password), variables);
        const encoded = Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
        deleteHeader(headers, 'authorization');
        setHeader(headers, 'Authorization', `Basic ${encoded}`);
        return;
    }

    if (type === 'apikey') {
        const key = substituteVariables(String(input.key ?? ''), variables).trim();
        const value = substituteVariables(readAuthSecret(input.value), variables);
        if (!key) return;
        if (String(input.addTo ?? 'header').toLowerCase() === 'query') {
            query.push([key, value]);
        } else {
            setHeader(headers, key, value);
        }
    }
    // noauth: user-supplied headers jaisa hai waisa.
}

// ---------------------------------------------------------------------------
// Body
// ---------------------------------------------------------------------------

/** Outbound payload: text body ya multipart form-data. */
type OutboundData = string | FormData;

const MAX_FORM_DATA_FIELDS = 100;

/**
 * form-data entries: editor array (`raw`/`formdata`/`fields`) ya object map.
 * Imported Postman shape `{ mode:'formdata', formdata:[{key,value}] }` bhi.
 */
function formDataEntries(container: Record<string, unknown>): unknown[] {
    for (const candidate of [container.formdata, container.raw, container.fields]) {
        if (Array.isArray(candidate)) return candidate;
        if (candidate && typeof candidate === 'object') {
            return Object.entries(candidate as Record<string, unknown>).map(([key, value]) => ({ key, value }));
        }
    }
    return [];
}

/**
 * Multipart form-data: sirf text fields. File entries (type 'file' / src /
 * file) clean 400 hain - file path ya content kabhi error me echo nahi hota.
 */
function buildFormData(container: Record<string, unknown>, variables: Map<string, string>): FormData {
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
        if (!key) continue;

        const type = typeof row.type === 'string' ? row.type.toLowerCase() : '';
        if (type === 'file' || row.src !== undefined || row.file !== undefined) {
            throw new ExecutionValidationError(`File fields are not supported in form-data execution: ${key}`);
        }
        if (row.value !== undefined && row.value !== null && typeof row.value === 'object') {
            throw new ExecutionValidationError(`form-data field ${key} must be a text value`);
        }

        form.append(substituteVariables(key, variables), substituteVariables(String(row.value ?? ''), variables));
    }
    return form;
}

/**
 * Body builder: string as-is, `{ mode, raw }` editor shape (json/text/
 * form-urlencoded/form-data), ya plain JSON object. Content-Type sirf tab set
 * hota hai jab user ne khud na diya ho (form-data ka boundary header hamesha
 * generated value se override hota hai).
 */
function buildRequestBody(
    rawBody: unknown,
    variables: Map<string, string>,
    headers: Record<string, string>,
): OutboundData | undefined {
    if (rawBody === undefined || rawBody === null) return undefined;

    let payload: string;
    let contentType: string | undefined;

    if (typeof rawBody === 'string') {
        payload = substituteVariables(rawBody, variables);
    } else if (typeof rawBody === 'object') {
        const object = rawBody as Record<string, unknown>;
        const mode = typeof object.mode === 'string' ? object.mode.toLowerCase() : undefined;
        const raw = object.raw;

        // form-data entries `raw` ke bajaye `formdata`/`fields` me bhi ho sakti hain.
        if (mode === 'form-data' || mode === 'formdata') {
            const form = buildFormData(object, variables);
            if (form.getLengthSync() > MAX_RESPONSE_BYTES) {
                throw new ExecutionValidationError('body must be at most 2MB');
            }
            // Boundary ke saath content-type; user-supplied multipart header override.
            const formHeaders = form.getHeaders();
            setHeader(headers, 'Content-Type', String(formHeaders['content-type'] ?? 'multipart/form-data'));
            return form;
        }

        if (mode && raw !== undefined) {
            if (mode === 'form-urlencoded' || mode === 'urlencoded') {
                if (typeof raw === 'string') {
                    payload = substituteVariables(raw, variables);
                } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
                    const substituted = substituteJsonStrings(raw, variables) as Record<string, unknown>;
                    payload = new URLSearchParams(
                        Object.fromEntries(Object.entries(substituted).map(([key, value]) => [key, String(value)])),
                    ).toString();
                } else {
                    throw new ExecutionValidationError('form-urlencoded body must be an object or string');
                }
                contentType = 'application/x-www-form-urlencoded';
            } else {
                payload =
                    typeof raw === 'string'
                        ? substituteVariables(raw, variables)
                        : JSON.stringify(substituteJsonStrings(raw, variables));
                contentType = mode === 'json' ? 'application/json' : 'text/plain';
            }
        } else {
            payload = JSON.stringify(substituteJsonStrings(rawBody, variables));
            contentType = 'application/json';
        }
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

type OutboundRequest = { method: string; url: string; headers: Record<string, string>; data?: OutboundData };

function validateMethod(value: unknown): string {
    const method = typeof value === 'string' ? value.toUpperCase().trim() : '';
    if (!(HTTP_METHODS as readonly string[]).includes(method)) {
        throw new ExecutionValidationError(`method must be one of ${HTTP_METHODS.join(', ')}`);
    }
    return method;
}

function composeOutboundRequest(
    storedRequest: any | null,
    input: ExecutionInput,
    variables: Map<string, string>,
): OutboundRequest {
    const source = storedRequest ?? {};

    const method = validateMethod(input.method ?? source.method ?? 'GET');

    const rawUrl = input.url ?? source.url;
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) throw new ExecutionValidationError('url is required');
    if (rawUrl.length > MAX_URL_LENGTH) throw new ExecutionValidationError(`url must be at most ${MAX_URL_LENGTH} characters`);

    const headers = normalizeHeaders(input.headers ?? source.headers);
    const query = normalizeQueryParams(input.queryParams ?? source.queryParams);

    const substitutedHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
        // Sensitive stored headers encrypted hain; non-sensitive as-is.
        const plainValue = SENSITIVE_HEADER_PATTERN.test(key) ? decryptStoredSecret(value) : value;
        substitutedHeaders[key] = substituteVariables(plainValue, variables);
    }
    const substitutedQuery = query.map(
        ([key, value]): [string, string] => [substituteVariables(key, variables), substituteVariables(value, variables)],
    );

    applyAuth(input.auth ?? source.auth, substitutedHeaders, substitutedQuery, variables);

    const data = buildRequestBody(input.body !== undefined ? input.body : source.body, variables, substitutedHeaders);

    // Substitution error (unknown variable) URL parse error se alag rehna chahiye.
    const substitutedUrl = substituteVariables(rawUrl, variables);
    let url: string;
    try {
        const parsed = new URL(substitutedUrl);
        for (const [key, value] of substitutedQuery) parsed.searchParams.append(key, value);
        url = parsed.toString();
    } catch {
        throw new ExecutionValidationError('url must be a valid absolute URL');
    }
    if (url.length > MAX_FINAL_URL_LENGTH) throw new ExecutionValidationError('url is too long');

    // Transport headers last (auth bhi Host set nahi kar sakta).
    for (const key of Object.keys(substitutedHeaders)) {
        if (BLOCKED_REQUEST_HEADERS.has(key.toLowerCase())) delete substitutedHeaders[key];
    }

    return { method, url, headers: substitutedHeaders, data };
}

/**
 * SSRF guard reuse: `assertSafeWebhookUrl` https-only hai, isliye http URL ka
 * host/scheme-check https form par hota hai (DNS rebinding check samet) aur
 * actual request original http URL par jati hai.
 */
async function assertSafeExecutionUrl(rawUrl: string): Promise<string> {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new ExecutionValidationError('url must be a valid absolute URL');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new ExecutionValidationError('Only http and https URLs are allowed');
    }
    if (parsed.username || parsed.password) {
        throw new ExecutionValidationError('URL must not include credentials');
    }

    const guardUrl =
        parsed.protocol === 'https:'
            ? parsed.toString()
            : `https://${parsed.host}${parsed.pathname}${parsed.search}`;

    try {
        await assertSafeWebhookUrl(guardUrl);
    } catch {
        // Private/link-local/metadata/DNS errors: generic, koi internal detail nahi.
        throw new ExecutionValidationError('URL is not allowed');
    }
    return parsed.toString();
}

// ---------------------------------------------------------------------------
// Outbound call + response shaping
// ---------------------------------------------------------------------------

type ExecutionResult = {
    status: number;
    statusText: string;
    headers: Record<string, string>;
    body: string;
    truncated: boolean;
    durationMs: number;
    size: number;
};

function pickResponseHeaders(raw: unknown): Record<string, string> {
    const source: Record<string, unknown> =
        raw && typeof (raw as any).toJSON === 'function'
            ? (raw as any).toJSON()
            : raw && typeof raw === 'object'
              ? (raw as Record<string, unknown>)
              : {};

    const headers: Record<string, string> = {};
    for (const name of ALLOWED_RESPONSE_HEADERS) {
        const value = source[name] ?? source[name.toLowerCase()] ?? source[name.toUpperCase()];
        if (value === undefined || value === null) continue;
        headers[name] = Array.isArray(value) ? value.join(', ') : String(value);
    }
    return headers;
}

function toBuffer(data: unknown): Buffer {
    if (Buffer.isBuffer(data)) return data;
    if (data instanceof ArrayBuffer) return Buffer.from(data);
    if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    if (typeof data === 'string') return Buffer.from(data, 'utf8');
    if (data === undefined || data === null) return Buffer.alloc(0);
    return Buffer.from(JSON.stringify(data), 'utf8');
}

function isAxiosLikeError(error: unknown): boolean {
    const candidate = error as any;
    return Boolean(axios.isAxiosError?.(candidate) || candidate?.isAxiosError);
}

async function executeOutbound(outbound: OutboundRequest): Promise<ExecutionResult> {
    const started = Date.now();
    const config: AxiosRequestConfig = {
        method: outbound.method as any,
        url: outbound.url,
        headers: outbound.headers,
        data: outbound.data,
        timeout: EXECUTION_TIMEOUT_MS,
        maxRedirects: 0,
        responseType: 'arraybuffer',
        maxContentLength: MAX_RESPONSE_BYTES,
        maxBodyLength: MAX_RESPONSE_BYTES,
        validateStatus: () => true, // 4xx/5xx upstream response bhi user ko dikhna chahiye
    };

    let response: any;
    try {
        response = await axios.request(config);
    } catch (error) {
        if (!isAxiosLikeError(error)) throw error;
        const code = (error as any)?.code;
        const message = String((error as any)?.message ?? '');
        const timedOut = code === 'ECONNABORTED' || code === 'ETIMEDOUT' || /timeout/i.test(message);
        throw new UpstreamError(502, timedOut ? 'Request timed out' : 'Upstream request failed');
    }

    const durationMs = Date.now() - started;
    const status = Number(response?.status) || 0;

    // Redirects kabhi follow nahi (aur unka body user ko kabhi nahi).
    if (status >= 300 && status < 400) {
        throw new UpstreamError(502, 'Redirects are not allowed', status);
    }

    const buffer = toBuffer(response?.data);
    const receivedSize = buffer.length;

    const declaredLength = Number(
        (response?.headers?.['content-length'] ?? response?.headers?.['Content-Length']) as any,
    );
    let truncated = Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES;

    let returned = buffer;
    if (receivedSize > MAX_RESPONSE_BYTES) {
        truncated = true;
        returned = buffer.subarray(0, MAX_RESPONSE_BYTES);
    }

    return {
        status,
        statusText: String(response?.statusText ?? ''),
        headers: pickResponseHeaders(response?.headers),
        body: returned.toString('utf8'),
        truncated,
        durationMs,
        size: receivedSize,
    };
}

// ---------------------------------------------------------------------------
// History (fire-and-forget, sanitized)
// ---------------------------------------------------------------------------

/**
 * History URL sanitize: resolved secret values ke exact occurrences `***`,
 * userinfo strip, aur HAR query value `***` (key pattern par bharosa nahi).
 * URL kabhi raw store nahi hoti.
 */
function sanitizeUrlForHistory(rawUrl: string, secretValues: string[] = []): string {
    let sanitized = rawUrl;
    for (const secret of secretValues) {
        if (!secret) continue;
        sanitized = sanitized.split(secret).join('***');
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
    /** Environment se resolve hue secret plaintexts (URL redaction ke liye, store nahi hote). */
    secretValues?: string[];
    responseStatus?: number | null;
    durationMs?: number | null;
    responseSize?: number | null;
    error?: string | null;
};

/**
 * History write best-effort hai: execution ko kabhi fail nahi karta.
 * Secrets/headers/body store nahi hote; sirf metadata + sanitized URL.
 */
function recordHistory(entry: HistoryEntry): void {
    const data = {
        requestId: entry.requestId ?? null,
        projectId: entry.projectId,
        actorUserId: entry.actor.kind === 'staff' ? entry.actor.userId : null,
        actorClientMemberId: entry.actor.kind === 'client_member' ? entry.actor.memberId : null,
        method: entry.method,
        url: sanitizeUrlForHistory(entry.url, entry.secretValues),
        responseStatus: entry.responseStatus ?? null,
        durationMs: entry.durationMs ?? null,
        responseSize: entry.responseSize ?? null,
        error: entry.error ?? null,
    };
    void prisma.apiRequestHistory.create({ data }).catch(() => undefined);
}

/**
 * Explicit execution audit (compliance): module API_WORKSPACE, action EXECUTE.
 * Portal actors ke liye companyId actor se aata hai (unke paas req.user nahi
 * hota), isliye audit.service ka logAction yahan kaafi nahi. Best-effort:
 * audit failure execution ko fail nahi karta, aur URL/body/secrets kabhi
 * audit details me nahi jate.
 */
async function recordExecutionAudit(
    actor: ApiActor,
    projectId: string,
    requestId: string | undefined,
    method: string,
): Promise<void> {
    try {
        await prisma.auditLog.create({
            data: {
                companyId: actor.companyId,
                userId: actor.kind === 'staff' ? actor.userId : null,
                action: 'EXECUTE',
                module: 'API_WORKSPACE',
                entityType: requestId ? 'ApiRequest' : 'ApiProject',
                entityId: requestId ?? projectId,
                details: `API workspace execution (${method})`,
            },
        });
    } catch (error) {
        console.error('API execution audit failed:', error instanceof Error ? error.name : 'unknown');
    }
}

// ---------------------------------------------------------------------------
// History read: GET /api/portal/projects/:id/api/history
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

/**
 * Self-actor scope: staff -> apni rows, team member -> apni rows, main client
 * -> apni (schema me unattributed) rows. Doosre actors ki history kabhi nahi.
 */
function historyActorWhere(actor: ApiActor): Record<string, string | null> {
    if (actor.kind === 'staff') return { actorUserId: actor.userId };
    if (actor.kind === 'client_member') return { actorClientMemberId: actor.memberId };
    return { actorUserId: null, actorClientMemberId: null };
}

/** Project-gated, self-scoped, newest-first paginated history. */
export const listRequestHistory = async (req: ApiExecutionRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const params = (req.params ?? {}) as Record<string, string | undefined>;
        const query = (req.query ?? {}) as Record<string, unknown>;
        const projectId = String(params.projectId ?? params.id ?? query.projectId ?? '');
        if (!projectId) throw new ExecutionValidationError('projectId is required');
        await assertProjectApiActor(actor, projectId);

        const page = parsePageParam(query.page, 1, 'page');
        const pageSize = Math.min(
            parsePageParam(query.pageSize, HISTORY_PAGE_SIZE, 'pageSize'),
            HISTORY_MAX_PAGE_SIZE,
        );

        const where = { projectId, ...historyActorWhere(actor) };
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

// ---------------------------------------------------------------------------
// Handler: POST /execute (staff aur portal dono)
// ---------------------------------------------------------------------------

export const executeRequest = async (req: ApiExecutionRequest, res: Response) => {
    try {
        const actor = getActor(req);
        const input = parseExecutionInput(req.body ?? {});

        // Portal path-mounted routes (/projects/:id/api/execute) ke liye.
        const params = (req.params ?? {}) as Record<string, string | undefined>;
        const projectIdFromPath = params.projectId ?? params.id;

        // 1. Target resolve + project/collection access.
        let projectId: string;
        let storedRequest: any = null;

        if (input.requestId) {
            storedRequest = await prisma.apiRequest.findFirst({ where: { id: input.requestId } });
            if (!storedRequest) throw new ApiAccessError(404, 'Request not found');

            const collection = await prisma.apiCollection.findFirst({ where: { id: storedRequest.collectionId } });
            if (!collection) throw new ApiAccessError(404, 'Collection not found');

            projectId = collection.projectId;
            await assertProjectApiActor(actor, projectId);
            await requireApiAccess(actor, collection.id, 'execute', storedRequest.folderId ?? undefined);
        } else {
            const projectIdInput = input.projectId ?? projectIdFromPath;
            if (!projectIdInput) throw new ExecutionValidationError('projectId is required');
            projectId = projectIdInput;
            await assertProjectApiActor(actor, projectId);
            await assertAdHocExecuteAccess(actor, projectId);
        }

        // 2. Environment variables (project-scoped, secrets decrypted server par).
        const { variables, secretValues } = await loadEnvironmentVariables(projectId, input.environmentId);

        // 3. Compose + validate outbound request.
        const outbound = composeOutboundRequest(storedRequest, input, variables);

        // Compliance: explicit execution audit (best-effort, never blocks).
        await recordExecutionAudit(actor, projectId, input.requestId, outbound.method);

        const historyBase = {
            actor,
            projectId,
            requestId: input.requestId ?? null,
            method: outbound.method,
            url: outbound.url,
            secretValues,
        };

        let safeUrl: string;
        try {
            safeUrl = await assertSafeExecutionUrl(outbound.url);
        } catch (error) {
            recordHistory({
                ...historyBase,
                error: error instanceof Error ? error.message : 'URL is not allowed',
            });
            throw error;
        }
        outbound.url = safeUrl;

        // 4. Execute + history (success aur upstream failure dono par).
        const startedExec = Date.now();
        try {
            const result = await executeOutbound(outbound);
            recordHistory({
                ...historyBase,
                url: outbound.url,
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
            }
            throw error;
        }
    } catch (error) {
        errorResponse(res, error);
    }
};

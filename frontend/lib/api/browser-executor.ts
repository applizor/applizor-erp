/**
 * Browser-Direct API Executor (Solves localhost / private LAN / VPN testing safely!).
 *
 * When the ERP frontend runs on a user's browser (localhost OR cloud HTTPS) and the
 * target API is on `http://localhost:...`, `http://127.0.0.1:...`, or a private LAN IP,
 * routing through the cloud backend proxy is blocked for SSRF safety.
 *
 * Running `fetch()` directly from the user's own browser hits the *user's* localhost,
 * NOT the server's — zero cloud SSRF risk!
 *
 * Supports:
 * - Dynamic variables: `{{$guid}}`, `{{$uuid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`, `{{$randomInt}}`
 * - Environment variable substitution `{{var}}`
 * - Path params (`:id` & `{id}`) substitution + deduplicated query param overrides
 * - Headers, query params, auth (bearer/basic/api-key/oauth2), raw/JSON/urlencoded/formdata/graphql bodies
 * - Chrome Local Network Access (`targetAddressSpace: 'loopback' | 'local'`) when supported
 * - Actionable error messages for CORS, Chrome LNA prompts, Mixed Content, and Connection Refused
 */

import type { ApiAuth, ApiKeyValue, ApiRequestBody, ApiExecutionResult } from './api-workspace';

export interface BrowserExecuteInput {
    method: string;
    url: string;
    headers?: ApiKeyValue[];
    queryParams?: ApiKeyValue[];
    pathParams?: ApiKeyValue[];
    body?: ApiRequestBody | null;
    auth?: ApiAuth | null;
    variables?: Record<string, string>;
    timeoutMs?: number;
}

function generateUuid(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
        const r = (Math.random() * 16) | 0;
        const v = ch === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}

function resolveDynamicVar(name: string): string | undefined {
    switch (name) {
        case '$guid':
        case '$uuid':
            return generateUuid();
        case '$timestamp':
            return String(Math.floor(Date.now() / 1000));
        case '$isoTimestamp':
            return new Date().toISOString();
        case '$randomInt':
            return String(Math.floor(Math.random() * 1001));
        default:
            return undefined;
    }
}

function substituteVars(input: string, variables: Record<string, string>): string {
    return input.replace(/\{\{\s*([A-Za-z0-9_$-]+)\s*\}\}/g, (_match, key: string) => {
        if (key.startsWith('$')) {
            const dyn = resolveDynamicVar(key);
            if (dyn !== undefined) return dyn;
        }
        return Object.prototype.hasOwnProperty.call(variables, key) ? variables[key] : _match;
    });
}

export function isLocalOrPrivateUrl(rawUrl: string): boolean {
    if (!rawUrl) return false;
    try {
        const parsed = new URL(rawUrl);
        const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
        if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
            return true;
        }
        if (host === '::1' || host === '127.0.0.1') return true;
        if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
        if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
        if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
        const m172 = host.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
        if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
        return false;
    } catch {
        return false;
    }
}

function detectTargetAddressSpace(rawUrl: string): 'loopback' | 'local' | undefined {
    try {
        const host = new URL(rawUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
        if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127\./.test(host)) {
            return 'loopback';
        }
        if (isLocalOrPrivateUrl(rawUrl)) return 'local';
    } catch {
        // ignore
    }
    return undefined;
}

const MAX_BROWSER_RESPONSE_BYTES = 2 * 1024 * 1024;

function applyPathParamsToUrl(
    urlStr: string,
    pathParams: Map<string, string>,
    fallbackVars: Record<string, string>,
): string {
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

    const lookup = (name: string): string | undefined => {
        if (pathParams.has(name)) return pathParams.get(name);
        if (Object.prototype.hasOwnProperty.call(fallbackVars, name)) return fallbackVars[name];
        return undefined;
    };

    let replacedPath = pathPart.replace(/\/:([A-Za-z_][A-Za-z0-9_-]*)/g, (full, paramName: string) => {
        const val = lookup(paramName);
        return val !== undefined ? `/${encodeURIComponent(val)}` : full;
    });
    replacedPath = replacedPath.replace(/(?<!\{)\{([A-Za-z_][A-Za-z0-9_-]*)\}(?!\})/g, (full, paramName: string) => {
        const val = lookup(paramName);
        return val !== undefined ? encodeURIComponent(val) : full;
    });

    return originPart + replacedPath + tailPart;
}

export async function executeInBrowser(input: BrowserExecuteInput, signal?: AbortSignal): Promise<ApiExecutionResult> {
    const vars = input.variables ?? {};
    const method = (input.method || 'GET').toUpperCase();
    const substitutedRawUrl = substituteVars((input.url || '').trim(), vars);

    if (!substitutedRawUrl) {
        return { status: null, durationMs: 0, size: 0, headers: {}, body: '', error: 'URL is required' };
    }

    // Collect explicit pathParams first, falling back to any legacy `:param` query rows.
    const pathParamsMap = new Map<string, string>();
    const disabledQueryKeys = new Set<string>();
    const extraQueryPairs: Array<[string, string]> = [];

    for (const row of input.pathParams ?? []) {
        if (row.enabled === false || !row.key?.trim()) continue;
        const cleanKey = row.key.trim().replace(/^:+/, '');
        if (!cleanKey) continue;
        pathParamsMap.set(cleanKey, substituteVars(row.value ?? '', vars));
    }

    for (const row of input.queryParams ?? []) {
        const trimmedKey = row.key?.trim() ?? '';
        if (!trimmedKey) continue;
        if (row.enabled === false) {
            if (!trimmedKey.startsWith(':')) {
                disabledQueryKeys.add(substituteVars(trimmedKey, vars));
            }
            continue;
        }
        if (trimmedKey.startsWith(':') && trimmedKey.length > 1) {
            const pKey = trimmedKey.slice(1);
            if (!pathParamsMap.has(pKey)) {
                pathParamsMap.set(pKey, substituteVars(row.value ?? '', vars));
            }
            continue;
        }
        extraQueryPairs.push([substituteVars(trimmedKey, vars), substituteVars(row.value ?? '', vars)]);
    }

    const rawUrl = applyPathParamsToUrl(substitutedRawUrl, pathParamsMap, vars);

    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return {
            status: null,
            durationMs: 0,
            size: 0,
            headers: {},
            body: '',
            error: `Invalid URL: "${rawUrl}". Make sure it starts with http:// or https:// (or select an environment defining baseUrl).`,
        };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return {
            status: null,
            durationMs: 0,
            size: 0,
            headers: {},
            body: '',
            error: 'Only http:// and https:// URLs are supported.',
        };
    }

    // Merge query params: strip disabled keys, replace overridden keys cleanly, preserve repeats.
    const activeExtraKeys = new Set(extraQueryPairs.map(([k]) => k));
    const mergedPairs: Array<[string, string]> = Array.from(parsed.searchParams.entries()).filter(
        ([k]) => activeExtraKeys.has(k) || !disabledQueryKeys.has(k),
    );
    const initialCount = mergedPairs.length;
    const replacedKeys = new Set<string>();
    for (const [k, v] of extraQueryPairs) {
        const exactIdx = mergedPairs.findIndex(
            (pair, idx) => idx < initialCount && pair[0] === k && pair[1] === v,
        );
        if (exactIdx !== -1) continue;
        const existingIdx = mergedPairs.findIndex((pair, idx) => idx < initialCount && pair[0] === k);
        if (existingIdx !== -1 && !replacedKeys.has(k)) {
            mergedPairs[existingIdx] = [k, v];
            replacedKeys.add(k);
            continue;
        }
        mergedPairs.push([k, v]);
    }
    parsed.search = mergedPairs.length > 0
        ? `?${mergedPairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`
        : '';

    const headers: Record<string, string> = {};
    for (const row of input.headers ?? []) {
        if (row.enabled === false || !row.key?.trim()) continue;
        const k = row.key.trim();
        const lower = k.toLowerCase();
        // Browser forbidden request headers
        if (lower === 'host' || lower === 'content-length' || lower === 'connection' || lower === 'origin' || lower === 'referer') {
            continue;
        }
        const v = substituteVars(row.value ?? '', vars);
        if (v === '************') {
            return {
                status: null,
                durationMs: 0,
                size: 0,
                headers: {},
                body: '',
                error: `Header "${k}" contains a masked server-stored secret (************). Browser Direct mode cannot read encrypted server secrets — re-enter the value here or switch to Server Proxy mode.`,
            };
        }
        headers[k] = v;
    }

    // Apply auth
    const auth = input.auth;
    if (auth && auth.type && auth.type !== 'none' && auth.type !== 'inherit') {
        const checkMasked = (val: string | undefined, label: string) => {
            if (val === '************') {
                throw new Error(
                    `Auth field "${label}" is a masked server-stored secret. Browser Direct cannot read encrypted server secrets — paste a local test token or run via Server Proxy.`,
                );
            }
        };
        try {
            if (auth.type === 'bearer' && auth.token) {
                checkMasked(auth.token, 'token');
                headers.Authorization = `Bearer ${substituteVars(auth.token, vars)}`;
            } else if (auth.type === 'oauth2' && (auth.accessToken || auth.token)) {
                const tok = auth.accessToken || auth.token;
                checkMasked(tok, 'accessToken');
                headers.Authorization = `Bearer ${substituteVars(tok!, vars)}`;
            } else if (auth.type === 'basic') {
                checkMasked(auth.password, 'password');
                const u = substituteVars(auth.username ?? '', vars);
                const p = substituteVars(auth.password ?? '', vars);
                headers.Authorization = `Basic ${btoa(`${u}:${p}`)}`;
            } else if ((auth.type === 'api-key' || auth.type === 'apikey') && auth.key) {
                checkMasked(auth.value, 'value');
                const k = substituteVars(auth.key, vars);
                const v = substituteVars(auth.value ?? '', vars);
                if (auth.in === 'query') parsed.searchParams.set(k, v);
                else headers[k] = v;
            }
        } catch (err: any) {
            return { status: null, durationMs: 0, size: 0, headers: {}, body: '', error: err?.message || 'Auth error' };
        }
    }

    // Build body
    let bodyPayload: BodyInit | undefined;
    const reqBody = input.body;
    const hasHeader = (name: string) => Object.keys(headers).some((k) => k.toLowerCase() === name.toLowerCase());
    if (reqBody && !['GET', 'HEAD'].includes(method)) {
        const mode = reqBody.mode ?? 'raw';
        if (mode === 'none') {
            bodyPayload = undefined;
        } else if (mode === 'graphql') {
            const query = substituteVars(String((reqBody as any).query ?? (reqBody as any).graphql?.query ?? ''), vars);
            let gqlVars: any = (reqBody as any).variables ?? (reqBody as any).graphql?.variables;
            if (typeof gqlVars === 'string' && gqlVars.trim()) {
                try {
                    gqlVars = JSON.parse(substituteVars(gqlVars, vars));
                } catch {
                    // send raw string
                }
            }
            bodyPayload = JSON.stringify({ query, variables: gqlVars ?? undefined });
            if (!hasHeader('content-type')) headers['Content-Type'] = 'application/json';
        } else if (mode === 'urlencoded') {
            const params = new URLSearchParams();
            const entries = (reqBody as any).urlencoded;
            if (Array.isArray(entries)) {
                for (const row of entries) {
                    if (row?.enabled === false || !row?.key) continue;
                    params.append(substituteVars(row.key, vars), substituteVars(row.value ?? '', vars));
                }
            } else if (typeof reqBody.raw === 'string') {
                bodyPayload = substituteVars(reqBody.raw, vars);
            }
            if (bodyPayload === undefined) bodyPayload = params.toString();
            if (!hasHeader('content-type')) headers['Content-Type'] = 'application/x-www-form-urlencoded';
        } else if (mode === 'formdata') {
            const fd = new FormData();
            const entries = (reqBody as any).formdata ?? [];
            if (Array.isArray(entries)) {
                for (const row of entries) {
                    if (row?.enabled === false || !row?.key) continue;
                    fd.append(substituteVars(row.key, vars), substituteVars(String(row.value ?? ''), vars));
                }
            }
            bodyPayload = fd;
        } else if (reqBody.raw !== undefined) {
            bodyPayload = substituteVars(String(reqBody.raw), vars);
            if (!hasHeader('content-type')) {
                const lang = (reqBody as any).language;
                headers['Content-Type'] =
                    lang === 'json' || mode === 'json'
                        ? 'application/json'
                        : lang === 'xml'
                          ? 'application/xml'
                          : lang === 'html'
                            ? 'text/html'
                            : 'text/plain';
            }
        } else if (typeof reqBody === 'object' && Object.keys(reqBody).length > 0) {
            bodyPayload = substituteVars(JSON.stringify(reqBody), vars);
            if (!hasHeader('content-type')) headers['Content-Type'] = 'application/json';
        }
    }

    const controller = new AbortController();
    const timeoutMs = Math.min(60_000, Math.max(1000, input.timeoutMs ?? 30_000));
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });

    const startedAt = performance.now();
    try {
        const fetchOpts: RequestInit & { targetAddressSpace?: 'loopback' | 'local' | 'public' } = {
            method,
            headers,
            body: bodyPayload,
            signal: controller.signal,
            mode: 'cors',
        };
        const targetSpace = detectTargetAddressSpace(parsed.toString());
        if (targetSpace) fetchOpts.targetAddressSpace = targetSpace;

        const response = await fetch(parsed.toString(), fetchOpts);
        const durationMs = Math.round(performance.now() - startedAt);
        const responseHeaders: Record<string, string> = {};
        response.headers.forEach((value, key) => {
            responseHeaders[key] = value;
        });

        const contentType = (responseHeaders['content-type'] || '').toLowerCase();
        const isBinary =
            contentType.startsWith('image/') ||
            contentType === 'application/pdf' ||
            contentType === 'application/octet-stream' ||
            contentType === 'application/zip' ||
            contentType.startsWith('audio/') ||
            contentType.startsWith('video/');

        const buffer = await response.arrayBuffer();
        const truncated = buffer.byteLength > MAX_BROWSER_RESPONSE_BYTES;
        const slice = truncated ? buffer.slice(0, MAX_BROWSER_RESPONSE_BYTES) : buffer;

        let bodyText: string;
        if (isBinary) {
            const bytes = new Uint8Array(slice);
            let binary = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
                binary += String.fromCharCode(...Array.from(bytes.subarray(i, i + chunk)));
            }
            bodyText = btoa(binary);
        } else {
            bodyText = new TextDecoder('utf-8', { fatal: false }).decode(slice);
        }

        return {
            status: response.status,
            durationMs,
            size: buffer.byteLength,
            headers: responseHeaders,
            body: bodyText,
            truncated,
            isBinary,
            bodyEncoding: isBinary ? 'base64' : 'utf8',
            contentType: responseHeaders['content-type'] || undefined,
            executionMode: 'browser',
        };
    } catch (error: any) {
        const durationMs = Math.round(performance.now() - startedAt);
        if (error?.name === 'AbortError') {
            return {
                status: null,
                durationMs,
                size: 0,
                headers: {},
                body: '',
                error: signal?.aborted ? 'Request cancelled.' : `Request timed out after ${timeoutMs}ms.`,
                executionMode: 'browser',
            };
        }

        const isHttpsPage = typeof window !== 'undefined' && window.location.protocol === 'https:';
        const isHttpTarget = parsed.protocol === 'http:';
        const isLocal = isLocalOrPrivateUrl(parsed.toString());
        const hints: string[] = [];

        if (isLocal) {
            hints.push('Verify your local backend is running and listening on that port.');
            hints.push('Enable CORS on your local server for this origin (Access-Control-Allow-Origin: ' + (typeof window !== 'undefined' ? window.location.origin : '*') + ').');
            if (isHttpsPage) {
                hints.push('In Chrome/Edge, allow the "Local Network Access" prompt ("apps and services on this device").');
            }
        } else if (isHttpsPage && isHttpTarget) {
            hints.push('Browser blocks http:// requests from https:// pages (Mixed Content). Switch to Server Proxy mode or use https://.');
        } else {
            hints.push('This target may not send CORS headers for your browser origin. Switch to "Server Proxy" mode for public APIs.');
        }

        return {
            status: null,
            durationMs,
            size: 0,
            headers: {},
            body: '',
            error: `Browser Direct request failed (${error?.message || 'Network/CORS error'}). ${hints.join(' ')}`,
            errorCode: 'BROWSER_NETWORK_OR_CORS',
            suggestion: hints.join(' '),
            executionMode: 'browser',
        };
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onExternalAbort);
    }
}

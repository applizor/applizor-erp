/**
 * Device-Local, User-Isolated Overrides & Working Drafts for API Workspace.
 *
 * Solves multi-user concurrent usage of shared APIs (e.g. 10 team members running
 * the same shared `POST /auth/login` against a Project Shared Environment):
 *
 * 1. Device-Local Variable Overrides (`api_local_vars:v1:<projectId>:<actorKey>`):
 *    - Scripts (`pm.environment.set/unset`, `pm.collectionVariables.set/unset`) and
 *      `Save to Env (Local)` write ONLY to this user's browser storage by default.
 *    - Shared DB project environments never get overwritten with one member's JWT/creds.
 *    - Resolution order: Device Local Override > Personal/Shared Env > Collection Shared Vars.
 *
 * 2. Device-Local Request Working Drafts (`api_req_draft:v1:<projectId>:<actorKey>:<requestId>`):
 *    - Unsaved local edits (e.g. custom body/query/headers for testing) persist across
 *      browser reloads strictly for that user without modifying the shared team template.
 */

import type { ApiAuth, ApiKeyValue, ApiRequestBody, ApiScripts } from './api-workspace';

export interface LocalEnvVarOverride {
    value: string;
    unset?: boolean;
    secret?: boolean;
    updatedAt: number;
}

export interface LocalProjectVariableStore {
    environments: Record<string, Record<string, LocalEnvVarOverride>>;
    collections: Record<string, Record<string, LocalEnvVarOverride>>;
}

export interface LocalRequestDraft {
    name: string;
    method: string;
    url: string;
    headers: ApiKeyValue[];
    queryParams: ApiKeyValue[];
    pathParams: ApiKeyValue[];
    body: ApiRequestBody | null;
    auth: ApiAuth;
    scripts: ApiScripts;
    timeoutMs?: number;
    followRedirects?: boolean;
    baseVersion?: number;
    updatedAt: number;
}

const VARS_PREFIX = 'api_local_vars:v1:';
const DRAFT_PREFIX = 'api_req_draft:v1:';
export const API_LOCAL_OVERRIDES_EVENT = 'api-local-overrides-updated';

function emitLocalOverridesUpdated(): void {
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event(API_LOCAL_OVERRIDES_EVENT));
    }
}

function varsStorageKey(projectId: string, actorKey: string): string {
    return `${VARS_PREFIX}${projectId}:${actorKey}`;
}

function draftStorageKey(projectId: string, actorKey: string, requestId: string): string {
    return `${DRAFT_PREFIX}${projectId}:${actorKey}:${requestId}`;
}

function emptyStore(): LocalProjectVariableStore {
    return { environments: {}, collections: {} };
}

function normalizeOverrideMap(raw: unknown): Record<string, LocalEnvVarOverride> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, LocalEnvVarOverride> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!k || !v || typeof v !== 'object' || Array.isArray(v)) continue;
        const rec = v as Record<string, unknown>;
        out[k] = {
            value: typeof rec.value === 'string' ? rec.value : String(rec.value ?? ''),
            ...(rec.unset === true ? { unset: true } : {}),
            ...(rec.secret === true ? { secret: true } : {}),
            updatedAt: typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : Date.now(),
        };
    }
    return out;
}

export function readLocalVarStore(projectId: string, actorKey: string): LocalProjectVariableStore {
    if (typeof window === 'undefined' || !projectId) return emptyStore();
    try {
        const raw = localStorage.getItem(varsStorageKey(projectId, actorKey));
        if (!raw) return emptyStore();
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const environments: Record<string, Record<string, LocalEnvVarOverride>> = {};
        const collections: Record<string, Record<string, LocalEnvVarOverride>> = {};
        if (parsed.environments && typeof parsed.environments === 'object' && !Array.isArray(parsed.environments)) {
            for (const [id, map] of Object.entries(parsed.environments as Record<string, unknown>)) {
                const norm = normalizeOverrideMap(map);
                if (Object.keys(norm).length > 0) environments[id] = norm;
            }
        }
        if (parsed.collections && typeof parsed.collections === 'object' && !Array.isArray(parsed.collections)) {
            for (const [id, map] of Object.entries(parsed.collections as Record<string, unknown>)) {
                const norm = normalizeOverrideMap(map);
                if (Object.keys(norm).length > 0) collections[id] = norm;
            }
        }
        return { environments, collections };
    } catch {
        return emptyStore();
    }
}

function writeLocalVarStore(projectId: string, actorKey: string, store: LocalProjectVariableStore): void {
    if (typeof window === 'undefined' || !projectId) return;
    try {
        localStorage.setItem(varsStorageKey(projectId, actorKey), JSON.stringify(store));
        emitLocalOverridesUpdated();
    } catch {
        // ignore storage quota errors
    }
}

export function getLocalEnvOverrides(
    projectId: string,
    actorKey: string,
    envId: string | undefined | null,
): Record<string, LocalEnvVarOverride> {
    if (!envId) return {};
    const store = readLocalVarStore(projectId, actorKey);
    return store.environments[envId] ?? {};
}

export function getLocalColOverrides(
    projectId: string,
    actorKey: string,
    collectionId: string | undefined | null,
): Record<string, LocalEnvVarOverride> {
    if (!collectionId) return {};
    const store = readLocalVarStore(projectId, actorKey);
    return store.collections[collectionId] ?? {};
}

export function applyLocalOverridesMap(
    prev: Record<string, LocalEnvVarOverride>,
    entries: Array<{ key: string; value: string; secret?: boolean }>,
    unsetKeys: string[] = [],
): Record<string, LocalEnvVarOverride> {
    const next = { ...prev };
    const now = Date.now();
    for (const entry of entries) {
        const key = entry.key.trim();
        if (!key) continue;
        const existingSecret = next[key]?.secret;
        next[key] = {
            value: entry.value,
            secret: entry.secret !== undefined ? entry.secret : existingSecret,
            updatedAt: now,
        };
    }
    for (const rawKey of unsetKeys) {
        const key = rawKey.trim();
        if (!key) continue;
        next[key] = { value: '', unset: true, updatedAt: now };
    }
    return next;
}

export function setLocalEnvOverridesBatch(
    projectId: string,
    actorKey: string,
    envId: string,
    entries: Array<{ key: string; value: string; secret?: boolean }>,
    unsetKeys: string[] = [],
): Record<string, LocalEnvVarOverride> {
    if (!envId || (entries.length === 0 && unsetKeys.length === 0)) {
        return getLocalEnvOverrides(projectId, actorKey, envId);
    }
    const store = readLocalVarStore(projectId, actorKey);
    const updatedMap = applyLocalOverridesMap(store.environments[envId] ?? {}, entries, unsetKeys);
    store.environments[envId] = updatedMap;
    writeLocalVarStore(projectId, actorKey, store);
    return updatedMap;
}

export function setLocalColOverridesBatch(
    projectId: string,
    actorKey: string,
    collectionId: string,
    entries: Array<{ key: string; value: string; secret?: boolean }>,
    unsetKeys: string[] = [],
): Record<string, LocalEnvVarOverride> {
    if (!collectionId || (entries.length === 0 && unsetKeys.length === 0)) {
        return getLocalColOverrides(projectId, actorKey, collectionId);
    }
    const store = readLocalVarStore(projectId, actorKey);
    const updatedMap = applyLocalOverridesMap(store.collections[collectionId] ?? {}, entries, unsetKeys);
    store.collections[collectionId] = updatedMap;
    writeLocalVarStore(projectId, actorKey, store);
    return updatedMap;
}

export function clearLocalEnvOverride(
    projectId: string,
    actorKey: string,
    envId: string,
    key: string,
): void {
    const store = readLocalVarStore(projectId, actorKey);
    const current = store.environments[envId];
    if (!current || !Object.prototype.hasOwnProperty.call(current, key)) return;
    const next = { ...current };
    delete next[key];
    if (Object.keys(next).length === 0) delete store.environments[envId];
    else store.environments[envId] = next;
    writeLocalVarStore(projectId, actorKey, store);
}

export function clearAllLocalEnvOverrides(
    projectId: string,
    actorKey: string,
    envId: string,
): void {
    const store = readLocalVarStore(projectId, actorKey);
    if (!store.environments[envId]) return;
    delete store.environments[envId];
    writeLocalVarStore(projectId, actorKey, store);
}

export function resolveEffectiveVariables(
    baseSharedEnvVars: Record<string, string>,
    localEnvOverrides: Record<string, LocalEnvVarOverride>,
    baseColVars: Record<string, string> = {},
    localColOverrides: Record<string, LocalEnvVarOverride> = {},
    sessionVars: Record<string, string> = {},
): Record<string, string> {
    const out: Record<string, string> = { ...baseColVars };
    for (const [k, entry] of Object.entries(localColOverrides)) {
        if (entry.unset) delete out[k];
        else out[k] = entry.value;
    }
    for (const [k, v] of Object.entries(baseSharedEnvVars)) {
        out[k] = v;
    }
    for (const [k, entry] of Object.entries(localEnvOverrides)) {
        if (entry.unset) delete out[k];
        else out[k] = entry.value;
    }
    for (const [k, v] of Object.entries(sessionVars)) {
        out[k] = v;
    }
    return out;
}

export function buildServerRuntimeOverrides(
    localEnvOverrides: Record<string, LocalEnvVarOverride>,
    localColOverrides: Record<string, LocalEnvVarOverride>,
    sessionVars: Record<string, string>,
    sharedEnvKeys?: Set<string>,
): Record<string, string | null> | undefined {
    const merged: Record<string, string | null> = {};
    for (const [k, entry] of Object.entries(localColOverrides)) {
        // Shared environment keys outrank collection variables unless also overridden locally on env.
        if (sharedEnvKeys?.has(k) && !Object.prototype.hasOwnProperty.call(localEnvOverrides, k)) {
            continue;
        }
        merged[k] = entry.unset ? null : entry.value;
    }
    for (const [k, entry] of Object.entries(localEnvOverrides)) {
        merged[k] = entry.unset ? null : entry.value;
    }
    for (const [k, val] of Object.entries(sessionVars)) {
        merged[k] = val;
    }
    return Object.keys(merged).length > 0 ? merged : undefined;
}

// ---------------------------------------------------------------------------
// Per-User Device-Local Request Working Drafts
// ---------------------------------------------------------------------------

export function readLocalRequestDraft(
    projectId: string | undefined,
    actorKey: string | undefined,
    requestId: string | undefined,
): LocalRequestDraft | null {
    if (typeof window === 'undefined' || !projectId || !actorKey || !requestId) return null;
    try {
        const raw = localStorage.getItem(draftStorageKey(projectId, actorKey, requestId));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        return {
            name: typeof parsed.name === 'string' ? parsed.name : '',
            method: typeof parsed.method === 'string' ? parsed.method : 'GET',
            url: typeof parsed.url === 'string' ? parsed.url : '',
            headers: Array.isArray(parsed.headers) ? (parsed.headers as ApiKeyValue[]) : [],
            queryParams: Array.isArray(parsed.queryParams) ? (parsed.queryParams as ApiKeyValue[]) : [],
            pathParams: Array.isArray(parsed.pathParams) ? (parsed.pathParams as ApiKeyValue[]) : [],
            body: (parsed.body as ApiRequestBody | null) ?? null,
            auth: (parsed.auth && typeof parsed.auth === 'object' ? parsed.auth : { type: 'inherit' }) as ApiAuth,
            scripts:
                parsed.scripts && typeof parsed.scripts === 'object'
                    ? (parsed.scripts as ApiScripts)
                    : { preRequest: '', postResponse: '' },
            timeoutMs: typeof parsed.timeoutMs === 'number' ? parsed.timeoutMs : undefined,
            followRedirects: typeof parsed.followRedirects === 'boolean' ? parsed.followRedirects : undefined,
            baseVersion: typeof parsed.baseVersion === 'number' ? parsed.baseVersion : undefined,
            updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
        };
    } catch {
        return null;
    }
}

export function writeLocalRequestDraft(
    projectId: string | undefined,
    actorKey: string | undefined,
    requestId: string | undefined,
    draft: LocalRequestDraft,
): void {
    if (typeof window === 'undefined' || !projectId || !actorKey || !requestId) return;
    try {
        localStorage.setItem(draftStorageKey(projectId, actorKey, requestId), JSON.stringify(draft));
    } catch {
        // ignore storage quota errors
    }
}

export function clearLocalRequestDraft(
    projectId: string | undefined,
    actorKey: string | undefined,
    requestId: string | undefined,
): void {
    if (typeof window === 'undefined' || !projectId || !actorKey || !requestId) return;
    try {
        localStorage.removeItem(draftStorageKey(projectId, actorKey, requestId));
    } catch {
        // ignore
    }
}

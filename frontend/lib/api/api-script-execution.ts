/**
 * Shared Postman-style Script & Request Execution Orchestrator (Staff & Portal).
 *
 * Multi-user isolation design:
 * 1. Before sending, merges Shared DB variables with this user's Device-Local Overrides
 *    (`api-local-overrides.ts`) + session runtime variables:
 *    Session Vars > Device Local Env Override > Personal/Shared Env > Device Local Collection Override > Collection Shared Vars.
 * 2. Runs inherited Before-request scripts (Collection -> Folder(s) -> Request).
 * 3. Persists `pm.environment.set/unset` & `pm.collectionVariables.set/unset`:
 *    - Personal environments (`scope === 'personal'`): persisted to user's private DB env.
 *    - Project Shared environments & Collections: ALWAYS written to Device-Local Overrides
 *      by default so concurrent team members never overwrite each other's tokens/creds!
 * 4. Sends outbound request (`Server Proxy` with `runtimeVariables` or `Browser Direct`).
 * 5. Runs inherited After-response scripts and saves extracted vars (e.g. JWT `token`)
 *    into Device-Local Overrides (or Personal DB env) for immediate use in subsequent APIs.
 */

import type {
    ApiCollectionDetail,
    ApiEnvironmentRecord,
    ApiExecutionResult,
    ApiExecuteInput,
    ApiKeyValue,
    ApiRequestDetail,
    ApiScripts,
    ApiVariablePatchInput,
} from './api-workspace';
import {
    applyLocalOverridesMap,
    buildServerRuntimeOverrides,
    getLocalColOverrides,
    getLocalEnvOverrides,
    resolveEffectiveVariables,
    setLocalColOverridesBatch,
    setLocalEnvOverridesBatch,
    type LocalEnvVarOverride,
} from './api-local-overrides';
import { getCurrentApiActorKey } from './api-workspace-session';
import { executeInBrowser } from './browser-executor';
import { runPostmanScripts, type ScriptChainEntry, type ScriptExecutionReport } from './postman-script-runner';

export interface OrchestrateExecutionParams {
    projectId?: string;
    actorKey?: string;
    mode: 'server' | 'browser';
    requestId?: string;
    requestName: string;
    method: string;
    url: string;
    headers: ApiKeyValue[];
    queryParams: ApiKeyValue[];
    pathParams?: ApiKeyValue[];
    body: unknown;
    auth: Record<string, unknown> | null | undefined;
    scripts?: ApiScripts;
    timeoutMs?: number;
    followRedirects?: boolean;
    isDirty?: boolean;
    requestDetail: ApiRequestDetail | null;
    selectedEnv: ApiEnvironmentRecord | null;
    baseEnvVars: Record<string, string>;
    sessionVars: Record<string, string>;
    canModifySelectedEnv: boolean;
    canEditCollectionVars: boolean;
    signal?: AbortSignal;
    executeServer: (input: ApiExecuteInput, signal?: AbortSignal) => Promise<ApiExecutionResult>;
    patchEnvVariables?: (envId: string, patch: ApiVariablePatchInput) => Promise<ApiEnvironmentRecord>;
    patchColVariables?: (collectionId: string, patch: ApiVariablePatchInput) => Promise<ApiCollectionDetail>;
    onEnvUpdated?: (updated: ApiEnvironmentRecord) => void;
    onSessionVarsUpdated?: (nextSession: Record<string, string>) => void;
    onLocalOverridesChanged?: () => void;
}

function normalizeHeaderRecord(rawHeaders: unknown): Record<string, string> {
    if (!rawHeaders || typeof rawHeaders !== 'object' || Array.isArray(rawHeaders)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawHeaders as Record<string, unknown>)) {
        if (v !== undefined && v !== null) out[k] = String(v);
    }
    return out;
}

function buildChain(
    phase: 'prerequest' | 'test',
    requestDetail: ApiRequestDetail | null,
    draftScripts: ApiScripts | undefined,
    requestName: string
): ScriptChainEntry[] {
    const chain: ScriptChainEntry[] = [];
    for (const node of requestDetail?.inheritedScripts ?? []) {
        const code = phase === 'prerequest' ? node.scripts?.preRequest : node.scripts?.postResponse;
        if (code && code.trim()) {
            chain.push({
                scope: node.scope,
                label: `${node.scope === 'collection' ? 'Collection' : 'Folder'}: ${node.name}`,
                code,
            });
        }
    }
    const reqCode =
        phase === 'prerequest'
            ? (draftScripts?.preRequest ?? requestDetail?.scripts?.preRequest)
            : (draftScripts?.postResponse ?? requestDetail?.scripts?.postResponse);
    if (reqCode && reqCode.trim()) {
        chain.push({ scope: 'request', label: requestName || 'Request', code: reqCode });
    }
    return chain;
}

function buildCollectionVarsMap(requestDetail: ApiRequestDetail | null): Record<string, string> {
    const map: Record<string, string> = {};
    for (const v of requestDetail?.collectionVariables ?? []) {
        if (v && v.enabled !== false && v.key && !v.secret) {
            map[v.key] = v.value ?? '';
        }
    }
    return map;
}

function applyOverrideLayer(
    base: Record<string, string>,
    overrides: Record<string, LocalEnvVarOverride>,
): Record<string, string> {
    const out = { ...base };
    for (const [k, entry] of Object.entries(overrides)) {
        if (entry.unset) delete out[k];
        else out[k] = entry.value;
    }
    return out;
}

async function persistScriptVariableChanges(
    report: ScriptExecutionReport,
    projectId: string | undefined,
    actorKey: string,
    selectedEnv: ApiEnvironmentRecord | null,
    canModifyEnv: boolean,
    collectionId: string | undefined,
    localEnvMap: Record<string, LocalEnvVarOverride>,
    localColMap: Record<string, LocalEnvVarOverride>,
    sessionVars: Record<string, string>,
    patchEnvVariables?: (envId: string, patch: ApiVariablePatchInput) => Promise<ApiEnvironmentRecord>,
    onEnvUpdated?: (updated: ApiEnvironmentRecord) => void,
    onLocalOverridesChanged?: () => void,
): Promise<{
    nextLocalEnv: Record<string, LocalEnvVarOverride>;
    nextLocalCol: Record<string, LocalEnvVarOverride>;
    nextSessionVars: Record<string, string>;
    updates: Array<{ key: string; target: 'local' | 'environment' | 'collection' | 'session'; persisted: boolean }>;
}> {
    let nextLocalEnv = { ...localEnvMap };
    let nextLocalCol = { ...localColMap };
    const nextSessionVars = { ...sessionVars, ...report.localVars };
    const updates: Array<{ key: string; target: 'local' | 'environment' | 'collection' | 'session'; persisted: boolean }> = [];
    let touchedLocal = false;

    const envEntries = Object.entries(report.envSet);
    const hasEnvChanges = envEntries.length > 0 || report.envUnset.length > 0;

    if (hasEnvChanges) {
        const isPrivatePersonalEnv = selectedEnv?.scope === 'personal';
        let persistedPersonal = false;

        // Only write to Postgres directly when the environment is the user's OWN personal env.
        // Shared project environments NEVER overwrite Postgres from scripts so teammates don't collide!
        if (selectedEnv && isPrivatePersonalEnv && canModifyEnv && patchEnvVariables) {
            try {
                const updated = await patchEnvVariables(selectedEnv.id, {
                    set: envEntries.map(([key, value]) => ({ key, value })),
                    unset: report.envUnset,
                });
                onEnvUpdated?.(updated);
                persistedPersonal = true;
            } catch {
                persistedPersonal = false;
            }
        }

        if (persistedPersonal) {
            for (const [key] of envEntries) {
                updates.push({ key, target: 'environment', persisted: true });
            }
            for (const key of report.envUnset) {
                updates.push({ key, target: 'environment', persisted: true });
            }
        } else if (projectId && selectedEnv?.id) {
            const setList = envEntries.map(([key, value]) => ({ key, value }));
            nextLocalEnv = setLocalEnvOverridesBatch(projectId, actorKey, selectedEnv.id, setList, report.envUnset);
            touchedLocal = true;
            for (const [key] of envEntries) {
                updates.push({ key, target: 'local', persisted: true });
            }
            for (const key of report.envUnset) {
                updates.push({ key, target: 'local', persisted: true });
            }
        } else {
            // No environment selected: still persist in session & in-memory local map
            const setList = envEntries.map(([key, value]) => ({ key, value }));
            nextLocalEnv = applyLocalOverridesMap(nextLocalEnv, setList, report.envUnset);
            for (const [key, value] of envEntries) {
                nextSessionVars[key] = value;
                updates.push({ key, target: 'session', persisted: false });
            }
            for (const key of report.envUnset) {
                delete nextSessionVars[key];
                updates.push({ key, target: 'session', persisted: false });
            }
        }
    }

    const colEntries = Object.entries(report.colSet);
    const hasColChanges = colEntries.length > 0 || report.colUnset.length > 0;
    if (hasColChanges) {
        // Collections are always shared; keep script-set collection variables isolated per user/device!
        if (projectId && collectionId) {
            const setList = colEntries.map(([key, value]) => ({ key, value }));
            nextLocalCol = setLocalColOverridesBatch(projectId, actorKey, collectionId, setList, report.colUnset);
            touchedLocal = true;
            for (const [key] of colEntries) {
                updates.push({ key, target: 'local', persisted: true });
            }
            for (const key of report.colUnset) {
                updates.push({ key, target: 'local', persisted: true });
            }
        } else {
            for (const [key, value] of colEntries) {
                nextSessionVars[key] = value;
                updates.push({ key, target: 'session', persisted: false });
            }
            for (const key of report.colUnset) {
                delete nextSessionVars[key];
                updates.push({ key, target: 'session', persisted: false });
            }
        }
    }

    if (touchedLocal) {
        onLocalOverridesChanged?.();
    }

    return { nextLocalEnv, nextLocalCol, nextSessionVars, updates };
}

export async function orchestrateApiExecution(params: OrchestrateExecutionParams): Promise<ApiExecutionResult> {
    const resolvedActorKey = params.actorKey || getCurrentApiActorKey();
    const collectionId = params.requestDetail?.collectionId;
    const baseColVars = buildCollectionVarsMap(params.requestDetail);

    let workingLocalEnv = params.projectId
        ? getLocalEnvOverrides(params.projectId, resolvedActorKey, params.selectedEnv?.id)
        : {};
    let workingLocalCol = params.projectId
        ? getLocalColOverrides(params.projectId, resolvedActorKey, collectionId)
        : {};

    let workingSharedEnvVars = { ...params.baseEnvVars };
    let workingEnvVars = applyOverrideLayer(workingSharedEnvVars, workingLocalEnv);
    let workingColVars = applyOverrideLayer(baseColVars, workingLocalCol);
    let workingSessionVars = { ...params.sessionVars };

    const allLogs: NonNullable<ApiExecutionResult['scriptLogs']> = [];
    const allTests: NonNullable<ApiExecutionResult['testResults']> = [];
    const allUpdates: NonNullable<ApiExecutionResult['envUpdates']> = [];
    let scriptError: string | undefined;

    // 1. Pre-request script chain
    const preChain = buildChain('prerequest', params.requestDetail, params.scripts, params.requestName);
    let effectiveMethod = params.method;
    let effectiveUrl = params.url;
    let effectiveHeaders = params.headers;
    let effectiveBody = params.body;
    let requestMutated = false;

    if (preChain.length > 0) {
        const preReport = await runPostmanScripts({
            phase: 'prerequest',
            scripts: preChain,
            environmentVars: workingEnvVars,
            collectionVars: workingColVars,
            runtimeVars: workingSessionVars,
            request: {
                name: params.requestName,
                method: params.method,
                url: params.url,
                headers: params.headers,
                body: params.body,
            },
        });
        allLogs.push(...preReport.logs);
        allTests.push(...preReport.tests);
        if (preReport.scriptError) scriptError = preReport.scriptError;
        if (preReport.requestMutated) {
            requestMutated = true;
            effectiveMethod = preReport.mutatedRequest.method;
            effectiveUrl = preReport.mutatedRequest.url;
            effectiveHeaders = preReport.mutatedRequest.headers;
            effectiveBody = preReport.mutatedRequest.body;
        }
        if (params.selectedEnv?.scope === 'personal') {
            Object.assign(workingSharedEnvVars, preReport.envSet);
            for (const k of preReport.envUnset) delete workingSharedEnvVars[k];
        }

        const savedPre = await persistScriptVariableChanges(
            preReport,
            params.projectId,
            resolvedActorKey,
            params.selectedEnv,
            params.canModifySelectedEnv,
            collectionId,
            workingLocalEnv,
            workingLocalCol,
            workingSessionVars,
            params.patchEnvVariables,
            params.onEnvUpdated,
            params.onLocalOverridesChanged,
        );
        workingLocalEnv = savedPre.nextLocalEnv;
        workingLocalCol = savedPre.nextLocalCol;
        workingSessionVars = savedPre.nextSessionVars;
        workingEnvVars = applyOverrideLayer(workingSharedEnvVars, workingLocalEnv);
        workingColVars = applyOverrideLayer(baseColVars, workingLocalCol);
        allUpdates.push(...savedPre.updates);
        params.onSessionVarsUpdated?.(workingSessionVars);
    }

    // 2. Outbound HTTP execution (Browser Direct or Server Proxy)
    const mergedRuntimeVars = resolveEffectiveVariables(
        workingSharedEnvVars,
        workingLocalEnv,
        baseColVars,
        workingLocalCol,
        workingSessionVars,
    );

    let res: ApiExecutionResult;
    if (params.mode === 'browser') {
        res = await executeInBrowser(
            {
                method: effectiveMethod,
                url: effectiveUrl,
                headers: effectiveHeaders,
                queryParams: params.queryParams,
                pathParams: params.pathParams,
                body: effectiveBody as any,
                auth: params.auth as any,
                variables: mergedRuntimeVars,
                timeoutMs: params.timeoutMs,
            },
            params.signal
        );
        res.executionMode = 'browser';
    } else {
        const isInheritAuth =
            params.auth &&
            typeof params.auth === 'object' &&
            String(params.auth.type ?? '').toLowerCase() === 'inherit';
        const sendOverrides = Boolean(params.isDirty || requestMutated);
        const sharedEnvKeys = new Set<string>();
        if (Array.isArray(params.selectedEnv?.variables)) {
            for (const row of params.selectedEnv.variables) {
                if (row && typeof row === 'object' && !Array.isArray(row)) {
                    const item = row as Record<string, unknown>;
                    if (item.enabled !== false && typeof item.key === 'string' && item.key.trim()) {
                        sharedEnvKeys.add(item.key.trim());
                    }
                }
            }
        }
        const runtimeOverrides = buildServerRuntimeOverrides(
            workingLocalEnv,
            workingLocalCol,
            workingSessionVars,
            sharedEnvKeys,
        );

        res = await params.executeServer(
            {
                requestId: params.requestId,
                environmentId: params.selectedEnv?.id || null,
                ...(runtimeOverrides ? { runtimeVariables: runtimeOverrides } : {}),
                timeoutMs: params.timeoutMs,
                followRedirects: params.followRedirects,
                ...(sendOverrides
                    ? {
                          method: effectiveMethod,
                          url: effectiveUrl,
                          headers: effectiveHeaders,
                          queryParams: params.queryParams,
                          pathParams: params.pathParams,
                          body: effectiveBody,
                          ...(!isInheritAuth ? { auth: params.auth } : {}),
                      }
                    : {}),
            },
            params.signal
        );
        res.executionMode = 'server';
    }

    // 3. Post-response script chain (only if transport produced an HTTP response)
    const postChain = buildChain('test', params.requestDetail, params.scripts, params.requestName);
    if (postChain.length > 0 && res.status !== null && !res.error) {
        const postReport = await runPostmanScripts({
            phase: 'test',
            scripts: postChain,
            environmentVars: workingEnvVars,
            collectionVars: workingColVars,
            runtimeVars: workingSessionVars,
            request: {
                name: params.requestName,
                method: effectiveMethod,
                url: effectiveUrl,
                headers: effectiveHeaders,
                body: effectiveBody,
            },
            response: {
                code: res.status,
                status: res.statusText || String(res.status),
                durationMs: res.durationMs,
                size: res.size,
                headers: normalizeHeaderRecord(res.headers),
                cookies: res.cookies ?? [],
                body: res.body,
                isBinary: res.isBinary,
            },
        });
        allLogs.push(...postReport.logs);
        allTests.push(...postReport.tests);
        if (postReport.scriptError && !scriptError) scriptError = postReport.scriptError;

        const savedPost = await persistScriptVariableChanges(
            postReport,
            params.projectId,
            resolvedActorKey,
            params.selectedEnv,
            params.canModifySelectedEnv,
            collectionId,
            workingLocalEnv,
            workingLocalCol,
            workingSessionVars,
            params.patchEnvVariables,
            params.onEnvUpdated,
            params.onLocalOverridesChanged,
        );
        workingSessionVars = savedPost.nextSessionVars;
        allUpdates.push(...savedPost.updates);
        params.onSessionVarsUpdated?.(workingSessionVars);
    }

    if (allTests.length > 0) res.testResults = allTests;
    if (allLogs.length > 0) res.scriptLogs = allLogs;
    if (scriptError) res.scriptError = scriptError;
    if (allUpdates.length > 0) res.envUpdates = allUpdates;

    return res;
}

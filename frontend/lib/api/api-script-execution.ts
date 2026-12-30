/**
 * Shared Postman-style Script & Request Execution Orchestrator (Staff & Portal).
 *
 * Lifecycle:
 * 1. Runs inherited Before-request scripts (Collection -> Folder(s) -> Request).
 * 2. Persists pre-request `pm.environment.set/unset` & `pm.collectionVariables.set/unset`
 *    if user holds write permissions, and merges any session/runtime overrides.
 * 3. Sends outbound request (`Server Proxy` or `Browser Direct`).
 * 4. Runs inherited After-response scripts (Collection -> Folder(s) -> Request).
 * 5. Atomically batch-persists post-response `pm.environment.set/unset` & collection vars
 *    via PATCH `/variables` so subsequent API calls immediately read updated tokens/vars!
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
import { executeInBrowser } from './browser-executor';
import { runPostmanScripts, type ScriptChainEntry, type ScriptExecutionReport } from './postman-script-runner';

export interface OrchestrateExecutionParams {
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

async function persistScriptVariableChanges(
    report: ScriptExecutionReport,
    selectedEnv: ApiEnvironmentRecord | null,
    canModifyEnv: boolean,
    canEditCollectionVars: boolean,
    collectionId: string | undefined,
    sessionVars: Record<string, string>,
    patchEnvVariables?: (envId: string, patch: ApiVariablePatchInput) => Promise<ApiEnvironmentRecord>,
    patchColVariables?: (collectionId: string, patch: ApiVariablePatchInput) => Promise<ApiCollectionDetail>,
    onEnvUpdated?: (updated: ApiEnvironmentRecord) => void,
): Promise<{
    nextSessionVars: Record<string, string>;
    updates: Array<{ key: string; target: 'environment' | 'collection' | 'session'; persisted: boolean }>;
}> {
    const nextSessionVars = { ...sessionVars, ...report.localVars };
    const updates: Array<{ key: string; target: 'environment' | 'collection' | 'session'; persisted: boolean }> = [];

    const envEntries = Object.entries(report.envSet);
    const hasEnvChanges = envEntries.length > 0 || report.envUnset.length > 0;

    if (hasEnvChanges) {
        let persisted = false;
        if (selectedEnv && canModifyEnv && patchEnvVariables) {
            try {
                const updated = await patchEnvVariables(selectedEnv.id, {
                    set: envEntries.map(([key, value]) => ({ key, value })),
                    unset: report.envUnset,
                });
                onEnvUpdated?.(updated);
                persisted = true;
            } catch {
                persisted = false;
            }
        }
        for (const [key, value] of envEntries) {
            if (!persisted) {
                nextSessionVars[key] = value;
            }
            updates.push({
                key,
                target: persisted ? 'environment' : 'session',
                persisted,
            });
        }
        for (const key of report.envUnset) {
            if (!persisted) delete nextSessionVars[key];
            updates.push({
                key,
                target: persisted ? 'environment' : 'session',
                persisted,
            });
        }
    }

    const colEntries = Object.entries(report.colSet);
    const hasColChanges = colEntries.length > 0 || report.colUnset.length > 0;
    if (hasColChanges) {
        let colPersisted = false;
        if (collectionId && canEditCollectionVars && patchColVariables) {
            try {
                await patchColVariables(collectionId, {
                    set: colEntries.map(([key, value]) => ({ key, value })),
                    unset: report.colUnset,
                });
                colPersisted = true;
            } catch {
                colPersisted = false;
            }
        }
        for (const [key, value] of colEntries) {
            if (!colPersisted) nextSessionVars[key] = value;
            updates.push({
                key,
                target: colPersisted ? 'collection' : 'session',
                persisted: colPersisted,
            });
        }
    }

    return { nextSessionVars, updates };
}

export async function orchestrateApiExecution(params: OrchestrateExecutionParams): Promise<ApiExecutionResult> {
    const colVars = buildCollectionVarsMap(params.requestDetail);
    let workingEnvVars = { ...params.baseEnvVars };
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
            collectionVars: colVars,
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
        Object.assign(workingEnvVars, preReport.envSet);
        for (const k of preReport.envUnset) delete workingEnvVars[k];

        const savedPre = await persistScriptVariableChanges(
            preReport,
            params.selectedEnv,
            params.canModifySelectedEnv,
            params.canEditCollectionVars,
            params.requestDetail?.collectionId,
            workingSessionVars,
            params.patchEnvVariables,
            params.patchColVariables,
            params.onEnvUpdated,
        );
        workingSessionVars = savedPre.nextSessionVars;
        allUpdates.push(...savedPre.updates);
        params.onSessionVarsUpdated?.(workingSessionVars);
    }

    // 2. Outbound HTTP execution (Browser Direct or Server Proxy)
    const mergedRuntimeVars = {
        ...colVars,
        ...workingEnvVars,
        ...workingSessionVars,
    };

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
        const runtimeOnlyOverrides = Object.keys(workingSessionVars).length > 0 ? workingSessionVars : undefined;

        res = await params.executeServer(
            {
                requestId: params.requestId,
                environmentId: params.selectedEnv?.id || null,
                ...(runtimeOnlyOverrides ? { runtimeVariables: runtimeOnlyOverrides } : {}),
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
            collectionVars: colVars,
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
            params.selectedEnv,
            params.canModifySelectedEnv,
            params.canEditCollectionVars,
            params.requestDetail?.collectionId,
            workingSessionVars,
            params.patchEnvVariables,
            params.patchColVariables,
            params.onEnvUpdated,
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

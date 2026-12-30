'use client';

/**
 * Client Portal API Workspace (`/portal/projects/[id]/api`).
 * Full parity with backend portalApiWorkspaceRouter:
 * - Server-resolved pre-creation permissions (`/permissions/me`) replace `maxApiAccess` over-grant!
 * - Selected environment (`selectedEnvId`) ALWAYS passed to `execute`!
 * - Dual Execution Mode (`Server Proxy` | `Browser Direct (Localhost)`) + 1-click localhost retry!
 * - Collection CRUD, folder sharing, docs, environments (Project + Personal), history & Access Matrix!
 */

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, Code2, FileText, History, Plus, RefreshCw, ShieldCheck, Trash2, Variable, X } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { useTheme } from '@/context/ThemeContext';
import { getPortalActor } from '@/lib/portal-access';
import { useApiWorkspaceSession } from '@/hooks/useApiWorkspaceSession';
import {
    API_LOCAL_OVERRIDES_EVENT,
    clearLocalRequestDraft,
    getLocalColOverrides,
    getLocalEnvOverrides,
    resolveEffectiveVariables,
    setLocalEnvOverridesBatch,
} from '@/lib/api/api-local-overrides';
import {
    apiErrorDetails,
    apiErrorMessage,
    environmentVariables,
    hasApiAccess,
    httpStatusOf,
    type ApiCollectionDetail,
    type ApiCollectionNode,
    type ApiDocRecord,
    type ApiEnvironmentRecord,
    type ApiExecutionResult,
    type ApiFolderDetail,
    type ApiHistoryEntry,
    type ApiHistoryFilter,
    type ApiRequestDetail,
    type ApiRequestInput,
    type ApiScripts,
    type ApiWorkspaceCapabilities,
} from '@/lib/api/api-workspace';
import {
    collectAllRequestIds,
    readSeenRequests,
    writeSeenRequests,
    type SeenRequestsMap,
} from '@/lib/api/api-workspace-badges';
import { portalApiWorkspace } from '@/lib/api/api-workspace-portal';
import { orchestrateApiExecution } from '@/lib/api/api-script-execution';
import { ApiTreePanel, findRequestNode, findTreeNode } from '@/components/api-workspace/ApiTreePanel';
import { ApiRequestTabsBar } from '@/components/api-workspace/ApiRequestTabsBar';
import { RequestEditor, type ExecutionMode } from '@/components/api-workspace/RequestEditor';
import { ResponsePanel } from '@/components/api-workspace/ResponsePanel';
import { EnvironmentPanel } from '@/components/api-workspace/EnvironmentPanel';
import { HistoryPanel } from '@/components/api-workspace/HistoryPanel';
import { MarkdownDocPanel } from '@/components/api-workspace/MarkdownView';
import { CollectionFolderScriptsCard } from '@/components/api-workspace/CollectionFolderScriptsCard';

type PageTab = 'workbench' | 'environments' | 'history';
const PORTAL_API_TABS: readonly PageTab[] = ['workbench', 'environments', 'history'];
const resolvePortalApiTab = (raw: string | null): PageTab =>
    raw && (PORTAL_API_TABS as readonly string[]).includes(raw) ? (raw as PageTab) : 'workbench';

type Selection =
    | { kind: 'collection'; id: string }
    | { kind: 'folder'; id: string }
    | { kind: 'request'; id: string }
    | { kind: 'doc'; id: string }
    | null;

function PortalProjectApiWorkspaceContent() {
    const params = useParams();
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const projectId = String(params?.id || '');
    const toast = useToast();
    const { confirm } = useConfirm();

    const [activeTab, setActiveTab] = useState<PageTab>(() => resolvePortalApiTab(searchParams.get('tab')));

    useEffect(() => {
        setActiveTab(resolvePortalApiTab(searchParams.get('tab')));
    }, [searchParams]);

    const handleTabChange = useCallback(
        (nextTab: PageTab) => {
            setActiveTab(nextTab);
            const next = new URLSearchParams(searchParams.toString());
            if (nextTab === 'workbench') {
                next.delete('tab');
            } else {
                next.set('tab', nextTab);
            }
            const qs = next.toString();
            router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
        },
        [searchParams, router, pathname],
    );
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);

    const [caps, setCaps] = useState<ApiWorkspaceCapabilities | null>(null);
    const [collections, setCollections] = useState<ApiCollectionNode[]>([]);
    const [docs, setDocs] = useState<ApiDocRecord[]>([]);
    const [environments, setEnvironments] = useState<ApiEnvironmentRecord[]>([]);

    const portalActorKey = useMemo(() => {
        const actor = getPortalActor();
        if (!actor) return null;
        if (actor.actorType === 'client_member' && actor.memberId) return `client_member:${actor.memberId}`;
        if (actor.clientId) return `client:${actor.clientId}`;
        return null;
    }, []);
    const loadRemoteSession = useCallback(
        (pid: string) => portalApiWorkspace.getSession(pid),
        [],
    );
    const saveRemoteSession = useCallback(
        (pid: string, state: any) => portalApiWorkspace.putSession(pid, state),
        [],
    );
    const deepLinkRequestId = searchParams.get('requestId');
    const [dismissedDeepLinkWarning, setDismissedDeepLinkWarning] = useState<string | null>(null);
    const {
        actorKey,
        selection,
        openRequestTabs,
        selectedEnvId,
        executionMode,
        requestInnerTabs,
        hydrateAfterTreeLoad,
        setSelection,
        upsertTabMeta,
        closeTab,
        closeAllTabs,
        removeSelectionAndTabIfDeleted,
        setSelectedEnvId,
        setExecutionMode,
        setRequestInnerTab,
    } = useApiWorkspaceSession({
        projectId,
        actorKeyHint: portalActorKey,
        deepLinkRequestId,
        loadRemoteSession,
        saveRemoteSession,
    });

    // NEW/Updated badges: per-user seen map (localStorage). Opening a request
    // marks it seen; edits after that re-surface the Updated dot.
    const [seenRequests, setSeenRequests] = useState<SeenRequestsMap>({});

    useEffect(() => {
        if (projectId && actorKey) setSeenRequests(readSeenRequests(projectId, actorKey));
    }, [projectId, actorKey]);

    useEffect(() => {
        if (selection?.kind !== 'request' || seenRequests[selection.id]) return;
        const next = { ...seenRequests, [selection.id]: Date.now() };
        setSeenRequests(next);
        writeSeenRequests(projectId, actorKey, next);
    }, [selection, seenRequests, projectId, actorKey]);

    const handleMarkAllSeen = useCallback(() => {
        const now = Date.now();
        const next = { ...seenRequests };
        for (const id of collectAllRequestIds(collections)) {
            if (!next[id]) next[id] = now;
        }
        setSeenRequests(next);
        writeSeenRequests(projectId, actorKey, next);
    }, [seenRequests, collections, projectId, actorKey]);
    const [editorDirty, setEditorDirty] = useState(false);

    // Deep link only carries the request id — no env/secret values. Opening it
    // lands on this exact request, still gated by the recipient's own API access.
    const handleCopyShareLinkById = async (requestId: string) => {
        try {
            await navigator.clipboard.writeText(`${window.location.origin}${pathname}?requestId=${requestId}`);
            toast.success('Shareable link copied');
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to copy shareable link'));
        }
    };

    const handleCopyShareLink = async () => {
        if (selection?.kind !== 'request') return;
        await handleCopyShareLinkById(selection.id);
    };

    const [requestDetail, setRequestDetail] = useState<ApiRequestDetail | null>(null);
    const [requestLoading, setRequestLoading] = useState(false);
    const [requestError, setRequestError] = useState<string | null>(null);
    const [collectionDetail, setCollectionDetail] = useState<ApiCollectionDetail | null>(null);
    const [folderDetail, setFolderDetail] = useState<ApiFolderDetail | null>(null);
    const [docDetail, setDocDetail] = useState<ApiDocRecord | null>(null);

    const [executing, setExecuting] = useState(false);
    const [execResult, setExecResult] = useState<ApiExecutionResult | null>(null);
    const [execError, setExecError] = useState<string | null>(null);
    const [execErrorCode, setExecErrorCode] = useState<string | null>(null);
    const [execErrorSuggestion, setExecErrorSuggestion] = useState<string | null>(null);
    const lastExecuteArgsRef = useRef<any>(null);
    const abortRef = useRef<AbortController | null>(null);
    const execSeqRef = useRef(0);
    const responseCacheRef = useRef<
        Record<
            string,
            {
                result: ApiExecutionResult | null;
                error: string | null;
                errorCode: string | null;
                errorSuggestion: string | null;
            }
        >
    >({});
    const [sessionVars, setSessionVars] = useState<Record<string, string>>({});
    const [localVarTick, setLocalVarTick] = useState(0);
    const [postScriptAppend, setPostScriptAppend] = useState<{ seq: number; code: string } | null>(null);

    useEffect(() => {
        const bump = () => setLocalVarTick((t) => t + 1);
        window.addEventListener(API_LOCAL_OVERRIDES_EVENT, bump);
        return () => window.removeEventListener(API_LOCAL_OVERRIDES_EVENT, bump);
    }, []);

    const [historyEntries, setHistoryEntries] = useState<ApiHistoryEntry[]>([]);
    const [historyTotal, setHistoryTotal] = useState(0);
    const [historyPage, setHistoryPage] = useState(1);
    const [historyPageSize, setHistoryPageSize] = useState(20);
    const [historyLoading, setHistoryLoading] = useState(false);
    const [historyError, setHistoryError] = useState<string | null>(null);
    const [historyFilter, setHistoryFilter] = useState<ApiHistoryFilter>({ page: 1, pageSize: 20, scope: 'mine' });

    const [newColOpen, setNewColOpen] = useState(false);
    const [newColName, setNewColName] = useState('');
    const [newFolderTarget, setNewFolderTarget] = useState<{ collectionId: string; parentId: string | null } | null>(null);
    const [newFolderName, setNewFolderName] = useState('');
    const [newReqTarget, setNewReqTarget] = useState<{ collectionId: string; folderId: string | null } | null>(null);
    const [newReqName, setNewReqName] = useState('');
    const [newReqMethod, setNewReqMethod] = useState('GET');
    const [newReqUrl, setNewReqUrl] = useState('{{baseUrl}}/');
    const [newDocOpen, setNewDocOpen] = useState(false);
    const [newDocTitle, setNewDocTitle] = useState('');

    const loadAll = useCallback(async (silent = false) => {
        if (!projectId) return;
        if (!silent) {
            setLoading(true);
            setLoadError(null);
        }
        try {
            const [permRes, colRes, docRes, envRes, sessionRes] = await Promise.all([
                portalApiWorkspace.getMyPermissions(projectId),
                portalApiWorkspace.listCollections(projectId),
                portalApiWorkspace.listDocs(projectId),
                portalApiWorkspace.listEnvironments(projectId),
                silent
                    ? Promise.resolve(null)
                    : portalApiWorkspace.getSession(projectId).catch(() => ({ state: null, updatedAt: null })),
            ]);
            setCaps(permRes);
            setCollections(colRes);
            setDocs(docRes);
            setEnvironments(envRes);
            hydrateAfterTreeLoad(colRes, docRes, envRes, sessionRes?.state);
        } catch (err) {
            if (!silent) setLoadError(apiErrorMessage(err, 'Failed to load API workspace'));
        } finally {
            if (!silent) setLoading(false);
        }
    }, [projectId, hydrateAfterTreeLoad]);

    useEffect(() => {
        loadAll();
    }, [loadAll]);

    const loadHistory = useCallback(async (filter: ApiHistoryFilter = historyFilter) => {
        if (!projectId) return;
        setHistoryLoading(true);
        setHistoryError(null);
        try {
            const res = await portalApiWorkspace.listHistoryPage(projectId, filter);
            setHistoryEntries(res.items);
            setHistoryTotal(res.total);
            setHistoryPage(res.page);
            setHistoryPageSize(res.pageSize);
        } catch (err) {
            setHistoryError(apiErrorMessage(err, 'Failed to load history'));
        } finally {
            setHistoryLoading(false);
        }
    }, [projectId, historyFilter]);

    useEffect(() => {
        if (activeTab === 'history') loadHistory(historyFilter);
    }, [activeTab, historyFilter, loadHistory]);

    useEffect(() => {
        let cancelled = false;
        if (!selection) return;
        (async () => {
            if (selection.kind === 'request') {
                setRequestLoading(true);
                setRequestError(null);
                try {
                    const detail = await portalApiWorkspace.getRequest(projectId, selection.id);
                    if (!cancelled) {
                        setRequestDetail(detail);
                        upsertTabMeta({ id: detail.id, name: detail.name, method: detail.method });
                    }
                } catch (err) {
                    if (!cancelled) {
                        const status = httpStatusOf(err);
                        if (status === 403 || status === 404) {
                            removeSelectionAndTabIfDeleted('request', selection.id);
                        } else {
                            setRequestError(apiErrorMessage(err, 'Failed to load request'));
                        }
                    }
                } finally {
                    if (!cancelled) setRequestLoading(false);
                }
            } else if (selection.kind === 'collection') {
                try {
                    const detail = await portalApiWorkspace.getCollection(projectId, selection.id);
                    if (!cancelled) setCollectionDetail(detail);
                } catch {
                    if (!cancelled) setCollectionDetail(null);
                }
            } else if (selection.kind === 'folder') {
                try {
                    const detail = await portalApiWorkspace.getFolder(projectId, selection.id);
                    if (!cancelled) setFolderDetail(detail);
                } catch {
                    if (!cancelled) setFolderDetail(null);
                }
            } else if (selection.kind === 'doc') {
                try {
                    const detail = await portalApiWorkspace.getDoc(projectId, selection.id);
                    if (!cancelled) setDocDetail(detail);
                } catch {
                    if (!cancelled) setDocDetail(null);
                }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [projectId, selection, upsertTabMeta, removeSelectionAndTabIfDeleted]);

    useEffect(() => {
        if (selection?.kind === 'request') {
            const cached = responseCacheRef.current[selection.id];
            setExecResult(cached?.result ?? null);
            setExecError(cached?.error ?? null);
            setExecErrorCode(cached?.errorCode ?? null);
            setExecErrorSuggestion(cached?.errorSuggestion ?? null);
        } else {
            setExecResult(null);
            setExecError(null);
            setExecErrorCode(null);
            setExecErrorSuggestion(null);
        }
        setPostScriptAppend(null);
    }, [selection]);

    useEffect(() => {
        if (selection?.kind !== 'request') return;
        responseCacheRef.current[selection.id] = {
            result: execResult,
            error: execError,
            errorCode: execErrorCode,
            errorSuggestion: execErrorSuggestion,
        };
    }, [selection, execResult, execError, execErrorCode, execErrorSuggestion]);

    const guardUnsavedAndSelect = useCallback(
        (next: Selection, meta?: { name?: string; method?: string }) => {
            if (next?.kind === selection?.kind && next?.id === selection?.id) {
                if (activeTab !== 'workbench') handleTabChange('workbench');
                return;
            }
            // Device-local drafts auto-persist per user & requestId on switch.
            const resolvedMeta =
                meta ??
                (next?.kind === 'request'
                    ? findRequestNode(collections, next.id)?.request
                    : undefined);
            setSelection(
                next,
                resolvedMeta ? { name: resolvedMeta.name, method: resolvedMeta.method } : undefined,
            );
            if (activeTab !== 'workbench') handleTabChange('workbench');
        },
        [selection, activeTab, handleTabChange, collections, setSelection],
    );

    const handleSelectCollection = useCallback(
        (id: string) => guardUnsavedAndSelect({ kind: 'collection', id }),
        [guardUnsavedAndSelect],
    );
    const handleSelectFolder = useCallback(
        (id: string) => guardUnsavedAndSelect({ kind: 'folder', id }),
        [guardUnsavedAndSelect],
    );
    const handleSelectRequest = useCallback(
        (id: string) => guardUnsavedAndSelect({ kind: 'request', id }),
        [guardUnsavedAndSelect],
    );
    const handleSelectDoc = useCallback(
        (id: string) => guardUnsavedAndSelect({ kind: 'doc', id }),
        [guardUnsavedAndSelect],
    );
    const handleOpenNewCollectionModal = useCallback(() => setNewColOpen(true), []);
    const handleOpenNewFolderModal = useCallback(
        (collectionId: string, parentId: string | null) => setNewFolderTarget({ collectionId, parentId }),
        [],
    );
    const handleOpenNewRequestModal = useCallback(
        (collectionId: string, folderId: string | null) => setNewReqTarget({ collectionId, folderId }),
        [],
    );
    const handleOpenNewDocModal = useCallback(() => setNewDocOpen(true), []);

    const handleCloseRequestTab = useCallback(
        async (tabId: string) => {
            const isClosingActive = selection?.kind === 'request' && selection.id === tabId;
            const hasSavedDraft = Boolean(
                (isClosingActive && editorDirty) ||
                    (typeof window !== 'undefined' &&
                        (() => {
                            try {
                                return localStorage.getItem(`api_req_draft:v1:${projectId}:${actorKey}:${tabId}`);
                            } catch {
                                return null;
                            }
                        })()),
            );
            if (hasSavedDraft) {
                const ok = await confirm({
                    title: 'Discard local draft?',
                    message: 'This request has unsaved local edits on your device. Discard them and close this tab?',
                    confirmText: 'Discard & Close',
                    type: 'danger',
                });
                if (!ok) return;
                clearLocalRequestDraft(projectId, actorKey, tabId);
                if (isClosingActive) setEditorDirty(false);
            }
            closeTab(tabId);
        },
        [selection, editorDirty, projectId, actorKey, confirm, closeTab],
    );

    const handleCloseAllRequestTabs = useCallback(async () => {
        if (editorDirty && selection?.kind === 'request') {
            const ok = await confirm({
                title: 'Close all open tabs?',
                message: 'Close all open tabs? Unsaved local drafts stay saved on this device until reset.',
                confirmText: 'Close All',
                type: 'warning',
            });
            if (!ok) return;
        }
        closeAllTabs();
    }, [editorDirty, selection, confirm, closeAllTabs]);

    const selectedEnv = useMemo(
        () => environments.find((e) => e.id === selectedEnvId) ?? null,
        [environments, selectedEnvId]
    );

    const canModifyEnv = useCallback(
        (env: ApiEnvironmentRecord) => {
            if (env.scope === 'personal') return Boolean(caps?.actorKind !== 'client');
            return Boolean(caps?.canManageEnvironments || caps?.canManageVariables);
        },
        [caps]
    );

    const localEnvOverrides = useMemo(() => {
        void localVarTick;
        return getLocalEnvOverrides(projectId, actorKey, selectedEnv?.id);
    }, [projectId, actorKey, selectedEnv?.id, localVarTick]);

    const envVarMap = useMemo(() => {
        void localVarTick;
        const baseEnv: Record<string, string> = {};
        if (selectedEnv) {
            for (const v of environmentVariables(selectedEnv)) {
                if (v.enabled !== false && v.key && !v.secret) baseEnv[v.key] = v.value;
            }
        }
        const nonSecretLocalEnv: typeof localEnvOverrides = {};
        for (const [k, ov] of Object.entries(localEnvOverrides)) {
            if (!ov.secret) nonSecretLocalEnv[k] = ov;
        }
        const baseCol: Record<string, string> = {};
        for (const v of requestDetail?.collectionVariables ?? []) {
            if (v && v.enabled !== false && v.key && !v.secret) {
                baseCol[v.key] = v.value ?? '';
            }
        }
        const rawLocalCol = getLocalColOverrides(projectId, actorKey, requestDetail?.collectionId);
        const nonSecretLocalCol: typeof rawLocalCol = {};
        for (const [k, ov] of Object.entries(rawLocalCol)) {
            if (!ov.secret) nonSecretLocalCol[k] = ov;
        }
        return resolveEffectiveVariables(baseEnv, nonSecretLocalEnv, baseCol, nonSecretLocalCol, sessionVars);
    }, [projectId, actorKey, selectedEnv, localEnvOverrides, requestDetail?.collectionId, requestDetail?.collectionVariables, sessionVars, localVarTick]);

    const runExecute = useCallback(
        async (args: any) => {
            abortRef.current?.abort();
            const controller = new AbortController();
            abortRef.current = controller;
            const seq = ++execSeqRef.current;
            lastExecuteArgsRef.current = args;

            setExecuting(true);
            setExecResult(null);
            setExecError(null);
            setExecErrorCode(null);
            setExecErrorSuggestion(null);
            try {
                const baseVars: Record<string, string> = {};
                if (selectedEnv) {
                    for (const v of environmentVariables(selectedEnv)) {
                        if (v.enabled !== false && v.key && !v.secret) baseVars[v.key] = v.value;
                    }
                }
                const activeReq =
                    args.requestId && requestDetail?.id === args.requestId ? requestDetail : null;
                const foundInTree = args.requestId ? findRequestNode(collections, args.requestId) : null;
                const collectionNode = foundInTree
                    ? findTreeNode(collections, foundInTree.collectionId, 'collection')
                    : null;
                const canModifySelectedEnv = selectedEnv ? canModifyEnv(selectedEnv) : false;
                const canEditCollection = Boolean(
                    collectionNode && hasApiAccess(collectionNode.node.myAccess, 'edit')
                );

                const res = await orchestrateApiExecution({
                    projectId,
                    actorKey,
                    mode: args.mode,
                    requestId: args.requestId,
                    requestName: activeReq?.name ?? foundInTree?.request.name ?? 'Request',
                    method: args.method,
                    url: args.url,
                    headers: args.headers,
                    queryParams: args.queryParams,
                    pathParams: args.pathParams,
                    body: args.body,
                    auth: args.auth,
                    scripts: args.scripts as ApiScripts | undefined,
                    timeoutMs: args.timeoutMs,
                    followRedirects: args.followRedirects,
                    isDirty: args.isDirty,
                    requestDetail: activeReq,
                    selectedEnv,
                    baseEnvVars: baseVars,
                    sessionVars,
                    canModifySelectedEnv,
                    canEditCollectionVars: canEditCollection,
                    signal: controller.signal,
                    executeServer: (input, sig) =>
                        portalApiWorkspace.execute(projectId, input, selectedEnvId || null, sig),
                    patchEnvVariables: (envId, patch) =>
                        portalApiWorkspace.patchEnvironmentVariables(projectId, envId, patch),
                    patchColVariables: (colId, patch) =>
                        portalApiWorkspace.patchCollectionVariables(projectId, colId, patch),
                    onEnvUpdated: (updated) => {
                        setEnvironments((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
                    },
                    onSessionVarsUpdated: (nextSess) => setSessionVars(nextSess),
                    onLocalOverridesChanged: () => setLocalVarTick((t) => t + 1),
                });

                if (execSeqRef.current !== seq) return;
                setExecResult(res);
                if (res.error) {
                    setExecError(res.error);
                    setExecErrorCode(res.errorCode ?? null);
                    setExecErrorSuggestion(res.suggestion ?? null);
                    toast.error(res.error);
                } else if (res.scriptError) {
                    toast.warning(`Script error: ${res.scriptError}`);
                }
            } catch (err) {
                if (controller.signal.aborted || execSeqRef.current !== seq) return;
                const d = apiErrorDetails(err, 'Execution failed');
                setExecError(d.message);
                setExecErrorCode(d.code ?? null);
                setExecErrorSuggestion(d.suggestion ?? null);
                toast.error(d.message);
            } finally {
                if (execSeqRef.current === seq) setExecuting(false);
            }
        },
        [projectId, actorKey, selectedEnv, selectedEnvId, canModifyEnv, requestDetail, collections, sessionVars, toast]
    );

    const handleRetryBrowserDirect = useCallback(() => {
        if (!lastExecuteArgsRef.current) return;
        setExecutionMode('browser');
        runExecute({ ...lastExecuteArgsRef.current, mode: 'browser' });
    }, [setExecutionMode, runExecute]);

    const handleSaveEnvVars = useCallback(
        async (envId: string, entries: Array<{ key: string; value: string; secret?: boolean }>) => {
            const updated = await portalApiWorkspace.patchEnvironmentVariables(projectId, envId, { set: entries });
            setEnvironments((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
        },
        [projectId],
    );

    const handleSaveLocalVars = useCallback(
        (envId: string, entries: Array<{ key: string; value: string; secret?: boolean }>) => {
            setLocalEnvOverridesBatch(projectId, actorKey, envId, entries);
            setLocalVarTick((t) => t + 1);
        },
        [projectId, actorKey],
    );

    const handleAppendPostScript = useCallback((code: string) => {
        setPostScriptAppend({ seq: Date.now(), code });
    }, []);

    // Stable handlers for the memoized RequestEditor (same pattern as the
    // staff API workspace) — inline closures here defeated memoization and
    // re-rendered the whole editor on every portal page render.
    const handleSavePortalRequest = useCallback(
        async (input: ApiRequestInput) => {
            if (selection?.kind !== 'request') return;
            const updated = await portalApiWorkspace.updateRequest(projectId, selection.id, input);
            setRequestDetail(updated);
            upsertTabMeta({ id: updated.id, name: updated.name, method: updated.method });
            toast.success('Request saved');
            loadAll(true);
        },
        [selection, projectId, upsertTabMeta, loadAll, toast],
    );

    const deletePortalRequestById = useCallback(
        async (requestId: string) => {
            await portalApiWorkspace.deleteRequest(projectId, requestId);
            clearLocalRequestDraft(projectId, actorKey, requestId);
            removeSelectionAndTabIfDeleted('request', requestId);
            setRequestDetail((prev) => (prev?.id === requestId ? null : prev));
            toast.success('Request deleted');
            loadAll(true);
        },
        [projectId, actorKey, removeSelectionAndTabIfDeleted, loadAll, toast],
    );

    // Editor header delete: the editor already asked for confirmation.
    const handleDeletePortalRequest = useCallback(async () => {
        if (selection?.kind !== 'request') return;
        await deletePortalRequestById(selection.id);
    }, [selection, deletePortalRequestById]);

    // Tree-row delete: no editor involved, so confirm here.
    const handleDeletePortalRequestFromRow = async (requestId: string, name: string) => {
        const ok = await confirm({
            title: 'Delete request',
            message: `Delete "${name}"? This cannot be undone.`,
            confirmText: 'Delete',
            type: 'danger',
        });
        if (!ok) return;
        await deletePortalRequestById(requestId);
    };

    const handleDuplicatePortalRequestById = async (requestId: string) => {
        const copy = await portalApiWorkspace.duplicateRequest(projectId, requestId);
        toast.success(`Duplicated as "${copy.name}"`);
        await loadAll(true);
        setSelection({ kind: 'request', id: copy.id }, { name: copy.name, method: copy.method });
    };

    const { theme } = useTheme();
    const isGlass = theme !== 'default';

    // Strictly staff-controlled: portal actors (both main client and team members) NEVER manage API access or share items.
    const canCreateCollections = Boolean(caps?.canCreateCollections || caps?.canManageCollections);
    const canCreateDocs = Boolean(caps?.canCreateDocs || caps?.canManageDocs);
    const canCreateProjectEnv = Boolean(caps?.canCreateEnvironments || caps?.canManageEnvironments);
    const canManageProjectEnv = Boolean(caps?.canManageEnvironments);
    const canManageVariables = Boolean(caps?.canManageVariables || caps?.canManageEnvironments);
    const hasAnyApiAccess = Boolean(
        caps?.canViewCollections ||
        caps?.canExecute ||
        canCreateCollections ||
        canCreateDocs ||
        canCreateProjectEnv ||
        collections.length > 0 ||
        docs.length > 0
    );

    const foundReq = selection?.kind === 'request' ? findRequestNode(collections, selection.id) : null;
    const foundNode =
        selection?.kind === 'collection' || selection?.kind === 'folder'
            ? findTreeNode(collections, selection.id, selection.kind)
            : null;
    const isMissingDeepLinkRequest = Boolean(
        !loading &&
        !loadError &&
        hasAnyApiAccess &&
        deepLinkRequestId &&
        dismissedDeepLinkWarning !== deepLinkRequestId &&
        !findRequestNode(collections, deepLinkRequestId)
    );

    if (loading) {
        return <div className="h-[60vh] flex items-center justify-center"><LoadingSpinner size="lg" /></div>;
    }
    if (loadError) {
        return <ErrorState title="Could not load API Workspace" message={loadError} onRetry={() => loadAll()} />;
    }

    if (!hasAnyApiAccess) {
        return (
            <div className={`space-y-5 max-w-2xl${isGlass ? ' portal-page' : ''}`}>
                <Link href={`/portal/projects/${projectId}`} className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-primary-600">
                    <ArrowLeft className="h-3.5 w-3.5" /> Back to Project
                </Link>
                <div className="ent-card p-8 text-center space-y-3">
                    <ShieldCheck className="mx-auto h-9 w-9 text-slate-400" />
                    <h2 className="text-base font-semibold text-slate-900">API Workspace Access Not Enabled</h2>
                    <p className="text-sm text-slate-600 leading-relaxed">
                        API workspace access is managed by your delivery team. Contact your project manager to request access to collections, environments, or API docs.
                    </p>
                </div>
            </div>
        );
    }

    return (
        <div className={`space-y-5 api-workspace-shell${isGlass ? ' portal-page' : ''}`}>
            <Link href={`/portal/projects/${projectId}`} className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-primary-600">
                <ArrowLeft className="h-3.5 w-3.5" /> Back to Project
            </Link>

            <PageHeader
                title="API Workspace"
                subtitle="Explore shared collections, run endpoints, and view API docs"
                icon={Code2}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <CustomSelect
                            searchable={false}
                            value={selectedEnvId}
                            onChange={setSelectedEnvId}
                            ariaLabel="Active environment"
                            className="w-[195px]"
                            options={[
                                { label: 'No environment', value: '' },
                                ...environments.map((env) => ({
                                    label: env.scope === 'personal' ? `Personal: ${env.name}` : env.name,
                                    value: env.id,
                                })),
                            ]}
                        />
                        {canCreateCollections && (
                            <Button type="button" size="sm" onClick={() => setNewColOpen(true)}>
                                <Plus className="h-3.5 w-3.5 mr-1.5" /> New Collection
                            </Button>
                        )}
                        <Button type="button" variant="outline" size="sm" onClick={() => loadAll()} aria-label="Refresh API Workspace">
                            <RefreshCw className="h-3.5 w-3.5" />
                        </Button>
                    </div>
                }
            />

            <div className="ent-seg-tabs">
                {([
                    { key: 'workbench', label: 'Workbench', icon: Code2 },
                    { key: 'environments', label: `Environments (${environments.length})`, icon: Variable },
                    { key: 'history', label: 'History', icon: History },
                ] as const).map((t) => {
                    const Icon = t.icon;
                    return (
                        <button
                            key={t.key}
                            type="button"
                            onClick={() => handleTabChange(t.key as PageTab)}
                            data-active={activeTab === t.key ? 'true' : 'false'}
                            className="ent-seg-tab inline-flex items-center gap-1.5"
                        >
                            <Icon className="h-3.5 w-3.5" /> {t.label}
                        </button>
                    );
                })}
            </div>

            {isMissingDeepLinkRequest && deepLinkRequestId && (
                <div
                    role="alert"
                    className="flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900"
                >
                    <div className="flex items-start gap-2.5 min-w-0">
                        <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                        <div className="space-y-0.5">
                            <p className="font-semibold">Shared API request unavailable</p>
                            <p className="text-amber-800/90">
                                This API request is either not shared with your portal account or no longer exists. Contact your project manager if you need access to it.
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => setDismissedDeepLinkWarning(deepLinkRequestId)}
                        aria-label="Dismiss notice"
                        className="rounded-lg p-1 text-amber-700 hover:bg-amber-100 transition-colors shrink-0"
                    >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                </div>
            )}

            {activeTab === 'workbench' && (
                <div className="grid grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)] gap-4 items-start">
                    <ApiTreePanel
                        collections={collections}
                        docs={docs}
                        selectedKind={selection?.kind ?? null}
                        selectedId={selection?.id ?? null}
                        canCreateCollection={canCreateCollections}
                        canCreateDoc={canCreateDocs}
                        onSelectCollection={handleSelectCollection}
                        onSelectFolder={handleSelectFolder}
                        onSelectRequest={handleSelectRequest}
                        onSelectDoc={handleSelectDoc}
                        onDuplicateRequestNode={handleDuplicatePortalRequestById}
                        onDeleteRequestNode={handleDeletePortalRequestFromRow}
                        onShareRequestLink={handleCopyShareLinkById}
                        seenRequests={seenRequests}
                        onMarkAllSeen={handleMarkAllSeen}
                        onNewCollection={handleOpenNewCollectionModal}
                        onNewFolder={handleOpenNewFolderModal}
                        onNewRequest={handleOpenNewRequestModal}
                        onNewDoc={handleOpenNewDocModal}
                        onDeleteCollection={
                            caps?.canManageCollections
                                ? async (col) => {
                                      const ok = await confirm({ title: 'Delete collection', message: `Delete "${col.name}"?`, confirmText: 'Delete', type: 'danger' });
                                      if (!ok) return;
                                      try {
                                          await portalApiWorkspace.deleteCollection(projectId, col.id, false);
                                      } catch (err) {
                                          if (httpStatusOf(err) === 409) {
                                              const fOk = await confirm({ title: 'Not empty', message: `${apiErrorMessage(err)} Force delete?`, confirmText: 'Force Delete', type: 'danger' });
                                              if (!fOk) return;
                                              await portalApiWorkspace.deleteCollection(projectId, col.id, true);
                                          } else {
                                              toast.error(apiErrorMessage(err, 'Delete failed'));
                                              return;
                                          }
                                      }
                                      removeSelectionAndTabIfDeleted('collection', col.id);
                                      toast.success('Collection deleted');
                                      loadAll(true);
                                  }
                                : undefined
                        }
                        onDeleteFolder={async (folder) => {
                            if (!hasApiAccess(folder.myAccess, 'manage')) {
                                toast.error('You do not have permission to delete this folder');
                                return;
                            }
                            const ok = await confirm({ title: 'Delete folder', message: `Delete "${folder.name}"?`, confirmText: 'Delete', type: 'danger' });
                            if (!ok) return;
                            try {
                                await portalApiWorkspace.deleteFolder(projectId, folder.id, false);
                            } catch (err) {
                                if (httpStatusOf(err) === 409) {
                                    const fOk = await confirm({ title: 'Not empty', message: `${apiErrorMessage(err)} Force delete?`, confirmText: 'Force Delete', type: 'danger' });
                                    if (!fOk) return;
                                    await portalApiWorkspace.deleteFolder(projectId, folder.id, true);
                                } else {
                                    toast.error(apiErrorMessage(err, 'Delete failed'));
                                    return;
                                }
                            }
                            removeSelectionAndTabIfDeleted('folder', folder.id);
                            toast.success('Folder deleted');
                            loadAll(true);
                        }}
                    />

                    <div className="space-y-4 min-w-0">
                        <ApiRequestTabsBar
                            tabs={openRequestTabs}
                            selection={selection}
                            onSelectTab={handleSelectRequest}
                            onCloseTab={handleCloseRequestTab}
                            onCloseAllTabs={handleCloseAllRequestTabs}
                        />

                        {!selection && (
                            <div className="ent-card p-10 text-center text-xs text-slate-500">
                                Select a request, folder, or documentation page from the left explorer.
                            </div>
                        )}

                        {selection?.kind === 'request' && foundReq && (
                            <>
                                <RequestEditor
                                    key={foundReq.request.id}
                                    projectId={projectId}
                                    actorKey={actorKey}
                                    summary={foundReq.request}
                                    detail={requestDetail?.id === foundReq.request.id ? requestDetail : null}
                                    loading={requestLoading}
                                    error={requestError}
                                    myAccess={foundReq.request.myAccess}
                                    executing={executing}
                                    executionMode={executionMode}
                                    onExecutionModeChange={setExecutionMode}
                                    onCancelExecute={() => abortRef.current?.abort()}
                                    availableEnvVars={envVarMap}
                                    initialTab={requestInnerTabs[foundReq.request.id]}
                                    onActiveTabChange={(tab) => setRequestInnerTab(foundReq.request.id, tab)}
                                    onSave={handleSavePortalRequest}
                                    onExecute={(opts) => runExecute({ requestId: foundReq.request.id, ...opts })}
                                    onDelete={
                                        hasApiAccess(foundReq.request.myAccess, 'edit')
                                            ? handleDeletePortalRequest
                                            : undefined
                                    }
                                    onCopyShareLink={handleCopyShareLink}
                                    onDirtyChange={setEditorDirty}
                                    externalPostScriptAppend={postScriptAppend}
                                />
                                <ResponsePanel
                                    result={execResult}
                                    executing={executing}
                                    error={execError}
                                    errorCode={execErrorCode}
                                    errorSuggestion={execErrorSuggestion}
                                    downloadName={foundReq.request.name.replace(/\W+/g, '_')}
                                    activeEnv={selectedEnv}
                                    environments={environments}
                                    canSaveToEnv={canModifyEnv}
                                    canEditRequest={hasApiAccess(foundReq.request.myAccess, 'edit')}
                                    onSaveEnvVariables={handleSaveEnvVars}
                                    onSaveLocalVariables={handleSaveLocalVars}
                                    onAppendPostScript={handleAppendPostScript}
                                    onRetryBrowserDirect={handleRetryBrowserDirect}
                                />
                            </>
                        )}

                        {(selection?.kind === 'collection' || selection?.kind === 'folder') && foundNode && (
                            <div className="space-y-4">
                                <MarkdownDocPanel
                                    title={`${selection.kind === 'collection' ? 'Collection' : 'Folder'} Documentation`}
                                    markdown={selection.kind === 'collection' ? collectionDetail?.documentation ?? '' : folderDetail?.documentation ?? ''}
                                    canEdit={selection.kind === 'collection' ? hasApiAccess(foundNode.node.myAccess, 'manage') : hasApiAccess(foundNode.node.myAccess, 'edit')}
                                    onSave={async (next) => {
                                        if (selection.kind === 'collection') {
                                            const updated = await portalApiWorkspace.updateCollection(projectId, selection.id, {
                                                documentation: next,
                                                expectedVersion: collectionDetail?.version,
                                            });
                                            setCollectionDetail(updated);
                                        } else {
                                            const updated = await portalApiWorkspace.updateFolder(projectId, selection.id, {
                                                documentation: next,
                                                expectedVersion: folderDetail?.version,
                                            });
                                            setFolderDetail(updated);
                                        }
                                        toast.success('Documentation saved');
                                    }}
                                />
                                <CollectionFolderScriptsCard
                                    title={`${selection.kind === 'collection' ? 'Collection' : 'Folder'} Scripts (inherited by child requests)`}
                                    initialScripts={selection.kind === 'collection' ? collectionDetail?.scripts : folderDetail?.scripts}
                                    canEdit={selection.kind === 'collection' ? hasApiAccess(foundNode.node.myAccess, 'manage') : hasApiAccess(foundNode.node.myAccess, 'edit')}
                                    onSave={async (scripts) => {
                                        if (selection.kind === 'collection') {
                                            const updated = await portalApiWorkspace.updateCollection(projectId, selection.id, {
                                                scripts,
                                                expectedVersion: collectionDetail?.version,
                                            });
                                            setCollectionDetail(updated);
                                        } else {
                                            const updated = await portalApiWorkspace.updateFolder(projectId, selection.id, {
                                                scripts,
                                                expectedVersion: folderDetail?.version,
                                            });
                                            setFolderDetail(updated);
                                        }
                                        toast.success('Scripts saved');
                                    }}
                                />
                            </div>
                        )}

                        {selection?.kind === 'doc' && docDetail && (
                            <div className="space-y-4">
                                <div className="ent-card p-4 flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <FileText className="h-4 w-4 text-primary-600 shrink-0" />
                                        <h3 className="text-sm font-semibold text-slate-900 truncate">{docDetail.title}</h3>
                                    </div>
                                    {hasApiAccess(docDetail.myAccess ?? docDetail.myAccessLevel, 'manage') && (
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            className="text-rose-600"
                                            onClick={async () => {
                                                const ok = await confirm({ title: 'Delete doc', message: `Delete "${docDetail.title}"?`, confirmText: 'Delete', type: 'danger' });
                                                if (!ok) return;
                                                try {
                                                    await portalApiWorkspace.deleteDoc(projectId, docDetail.id, false);
                                                } catch (err) {
                                                    if (httpStatusOf(err) === 409) {
                                                        const fOk = await confirm({ title: 'Has child pages', message: `${apiErrorMessage(err)} Force delete?`, confirmText: 'Force Delete', type: 'danger' });
                                                        if (!fOk) return;
                                                        await portalApiWorkspace.deleteDoc(projectId, docDetail.id, true);
                                                    } else {
                                                        toast.error(apiErrorMessage(err, 'Failed to delete doc'));
                                                        return;
                                                    }
                                                }
                                                removeSelectionAndTabIfDeleted('doc', docDetail.id);
                                                setDocDetail(null);
                                                loadAll(true);
                                            }}
                                        >
                                            <Trash2 className="h-3.5 w-3.5" />
                                        </Button>
                                    )}
                                </div>
                                <MarkdownDocPanel
                                    title="Page Content"
                                    markdown={docDetail.content ?? ''}
                                    canEdit={hasApiAccess(docDetail.myAccess ?? docDetail.myAccessLevel, 'edit')}
                                    onSave={async (next) => {
                                        const updated = await portalApiWorkspace.updateDoc(projectId, docDetail.id, { content: next, expectedVersion: docDetail.version });
                                        setDocDetail(updated);
                                        toast.success('Doc saved');
                                    }}
                                />
                            </div>
                        )}
                    </div>
                </div>
            )}

            {activeTab === 'environments' && (
                <EnvironmentPanel
                    projectId={projectId}
                    surface="portal"
                    actorKey={actorKey}
                    environments={environments}
                    selectedEnvId={selectedEnvId}
                    onSelectEnv={setSelectedEnvId}
                    onChanged={() => loadAll(true)}
                    canCreateProjectEnv={canCreateProjectEnv}
                    canManageProjectEnv={canManageProjectEnv}
                    canManageVariables={canManageVariables}
                    canCreatePersonalEnv={Boolean(caps?.canViewCollections || caps?.canExecute || caps?.canCreateEnvironments)}
                />
            )}

            {activeTab === 'history' && (
                <HistoryPanel
                    entries={historyEntries}
                    total={historyTotal}
                    page={historyPage}
                    pageSize={historyPageSize}
                    loading={historyLoading}
                    error={historyError}
                    filter={historyFilter}
                    onFilterChange={setHistoryFilter}
                    onRefresh={() => loadHistory(historyFilter)}
                    onOpenRequest={(reqId) => guardUnsavedAndSelect({ kind: 'request', id: reqId })}
                    onClear={async () => {
                        await portalApiWorkspace.clearHistory(projectId, 'mine');
                        toast.success('History cleared');
                        loadHistory(historyFilter);
                    }}
                />
            )}

            {/* Dialogs */}
            <Dialog isOpen={newColOpen} onClose={() => setNewColOpen(false)} title="New Collection" maxWidth="sm">
                <form
                    className="space-y-3"
                    onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newColName.trim()) return;
                        try {
                            await portalApiWorkspace.createCollection(projectId, { name: newColName.trim() });
                            setNewColOpen(false);
                            setNewColName('');
                            toast.success('Collection created');
                            loadAll(true);
                        } catch (err) {
                            toast.error(apiErrorMessage(err, 'Failed to create collection'));
                        }
                    }}
                >
                    <label htmlFor="portal-new-col-name" className="block space-y-1">
                        <span className="text-xs font-medium text-slate-700">Collection name</span>
                        <input
                            id="portal-new-col-name"
                            value={newColName}
                            onChange={(e) => setNewColName(e.target.value)}
                            className="ent-input w-full text-xs"
                            placeholder="e.g. Payments API"
                            required
                            autoFocus
                        />
                    </label>
                    <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" onClick={() => setNewColOpen(false)}>Cancel</Button>
                        <Button type="submit" disabled={!newColName.trim()}>Create</Button>
                    </div>
                </form>
            </Dialog>

            <Dialog isOpen={Boolean(newFolderTarget)} onClose={() => setNewFolderTarget(null)} title="New Folder" maxWidth="sm">
                <form
                    className="space-y-3"
                    onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newFolderTarget || !newFolderName.trim()) return;
                        try {
                            await portalApiWorkspace.createFolder(projectId, newFolderTarget.collectionId, { name: newFolderName.trim(), parentId: newFolderTarget.parentId });
                            setNewFolderTarget(null);
                            setNewFolderName('');
                            toast.success('Folder created');
                            loadAll(true);
                        } catch (err) {
                            toast.error(apiErrorMessage(err, 'Failed to create folder'));
                        }
                    }}
                >
                    <label htmlFor="portal-new-folder-name" className="block space-y-1">
                        <span className="text-xs font-medium text-slate-700">Folder name</span>
                        <input
                            id="portal-new-folder-name"
                            value={newFolderName}
                            onChange={(e) => setNewFolderName(e.target.value)}
                            className="ent-input w-full text-xs"
                            placeholder="e.g. Webhooks"
                            required
                            autoFocus
                        />
                    </label>
                    <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" onClick={() => setNewFolderTarget(null)}>Cancel</Button>
                        <Button type="submit" disabled={!newFolderName.trim()}>Create</Button>
                    </div>
                </form>
            </Dialog>

            <Dialog isOpen={Boolean(newReqTarget)} onClose={() => setNewReqTarget(null)} title="New Request" maxWidth="sm">
                <form
                    className="space-y-3"
                    onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newReqTarget || !newReqName.trim()) return;
                        try {
                            const created = await portalApiWorkspace.createRequest(projectId, newReqTarget.collectionId, { name: newReqName.trim(), folderId: newReqTarget.folderId, method: newReqMethod, url: newReqUrl });
                            setNewReqTarget(null);
                            setNewReqName('');
                            toast.success('Request created');
                            await loadAll(true);
                            setSelection({ kind: 'request', id: created.id }, { name: created.name, method: created.method });
                        } catch (err) {
                            toast.error(apiErrorMessage(err, 'Failed to create request'));
                        }
                    }}
                >
                    <label htmlFor="portal-new-req-name" className="block space-y-1">
                        <span className="text-xs font-medium text-slate-700">Request name</span>
                        <input
                            id="portal-new-req-name"
                            value={newReqName}
                            onChange={(e) => setNewReqName(e.target.value)}
                            className="ent-input w-full text-xs"
                            placeholder="e.g. List invoices"
                            required
                            autoFocus
                        />
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-[120px_1fr] gap-2">
                        <div className="space-y-1">
                            <span className="text-xs font-medium text-slate-700 block">Method</span>
                            <CustomSelect
                                searchable={false}
                                ariaLabel="HTTP method"
                                value={newReqMethod}
                                onChange={setNewReqMethod}
                                className="font-mono"
                                options={['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ label: m, value: m }))}
                            />
                        </div>
                        <label htmlFor="portal-new-req-url" className="block space-y-1">
                            <span className="text-xs font-medium text-slate-700">URL</span>
                            <input id="portal-new-req-url" value={newReqUrl} onChange={(e) => setNewReqUrl(e.target.value)} className="ent-input w-full text-xs font-mono" />
                        </label>
                    </div>
                    <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" onClick={() => setNewReqTarget(null)}>Cancel</Button>
                        <Button type="submit" disabled={!newReqName.trim()}>Create</Button>
                    </div>
                </form>
            </Dialog>

            <Dialog isOpen={newDocOpen} onClose={() => setNewDocOpen(false)} title="New Documentation Page" maxWidth="sm">
                <form
                    className="space-y-3"
                    onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newDocTitle.trim()) return;
                        try {
                            const created = await portalApiWorkspace.createDoc(projectId, { title: newDocTitle.trim(), content: '' });
                            setNewDocOpen(false);
                            setNewDocTitle('');
                            toast.success('Doc created');
                            await loadAll(true);
                            setSelection({ kind: 'doc', id: created.id });
                        } catch (err) {
                            toast.error(apiErrorMessage(err, 'Failed to create doc'));
                        }
                    }}
                >
                    <label htmlFor="portal-new-doc-title" className="block space-y-1">
                        <span className="text-xs font-medium text-slate-700">Page title</span>
                        <input
                            id="portal-new-doc-title"
                            value={newDocTitle}
                            onChange={(e) => setNewDocTitle(e.target.value)}
                            className="ent-input w-full text-xs"
                            placeholder="e.g. Authentication Guide"
                            required
                            autoFocus
                        />
                    </label>
                    <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" onClick={() => setNewDocOpen(false)}>Cancel</Button>
                        <Button type="submit" disabled={!newDocTitle.trim()}>Create</Button>
                    </div>
                </form>
            </Dialog>

            {/* Share dialog intentionally omitted: API access is staff-controlled */}
        </div>
    );
}

export default function PortalProjectApiWorkspacePage() {
    return (
        <Suspense fallback={null}>
            <PortalProjectApiWorkspaceContent />
        </Suspense>
    );
}

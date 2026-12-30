'use client';

/**
 * Staff Project API Workspace (`/projects/[id]/api`).
 *
 * Enterprise upgrades:
 * - Server-resolved pre-creation permissions (`/permissions/me`) gate every control accurately.
 * - Selected environment (`selectedEnvId`) is ALWAYS passed to `execute` (+ quick-look popover!).
 * - Dual Execution Mode (`Server Proxy` | `Browser Direct (Localhost)`) + 1-click localhost retry!
 * - Multi-request tab bar + AbortController race guards + unsaved-changes confirm!
 * - Full collection/folder documentation fetch before edit (no more blank overwrite!).
 * - cURL import/export, Postman import/export, duplicate collection/folder/request, Save Example!
 * - Shared `EnvironmentPanel`, `HistoryPanel`, `ApiAccessMatrix` (with Pre-Creation Permissions & Teams!).
 * - Realtime Socket.IO refresh on `API_WORKSPACE_UPDATED`!
 */

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
    AlertCircle,
    Code2,
    Eye,
    FileText,
    History,
    KeyRound,
    Plus,
    RefreshCw,
    Share2,
    Trash2,
    Upload,
    Variable,
    X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import { useAuth } from '@/context/AuthContext';
import { useSocket } from '@/context/SocketContext';
import { useApiWorkspaceSession } from '@/hooks/useApiWorkspaceSession';
import {
    API_LOCAL_OVERRIDES_EVENT,
    clearLocalEnvOverride,
    clearLocalRequestDraft,
    getLocalColOverrides,
    getLocalEnvOverrides,
    resolveEffectiveVariables,
    setLocalEnvOverridesBatch,
} from '@/lib/api/api-local-overrides';
import {
    API_IMPORT_MAX_BYTES,
    apiErrorDetails,
    apiErrorMessage,
    apiWorkspaceApi,
    environmentVariables,
    hasApiAccess,
    httpStatusOf,
    normalizeImportSummary,
    type ApiAccessScope,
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
    type ApiSavedExample,
    type ApiScripts,
    type ApiWorkspaceCapabilities,
} from '@/lib/api/api-workspace';
import {
    collectAllRequestIds,
    readSeenRequests,
    writeSeenRequests,
    type SeenRequestsMap,
} from '@/lib/api/api-workspace-badges';
import { orchestrateApiExecution } from '@/lib/api/api-script-execution';
import { ApiTreePanel, findRequestNode, findTreeNode } from '@/components/api-workspace/ApiTreePanel';
import { ApiRequestTabsBar } from '@/components/api-workspace/ApiRequestTabsBar';
import { RequestEditor, type ExecutionMode } from '@/components/api-workspace/RequestEditor';
import { ResponsePanel } from '@/components/api-workspace/ResponsePanel';
import { EnvironmentPanel } from '@/components/api-workspace/EnvironmentPanel';
import { HistoryPanel } from '@/components/api-workspace/HistoryPanel';
import { MarkdownDocPanel } from '@/components/api-workspace/MarkdownView';
import { CollectionFolderScriptsCard } from '@/components/api-workspace/CollectionFolderScriptsCard';
import { AccessPanel } from '@/components/api-workspace/AccessPanel';
import { ApiAccessMatrix } from '@/components/api-workspace/ApiAccessMatrix';

type PageTab = 'workbench' | 'environments' | 'history' | 'access';
const STAFF_API_TABS: readonly PageTab[] = ['workbench', 'environments', 'history', 'access'];
const resolveStaffApiTab = (raw: string | null): PageTab =>
    raw && (STAFF_API_TABS as readonly string[]).includes(raw) ? (raw as PageTab) : 'workbench';

type Selection =
    | { kind: 'collection'; id: string }
    | { kind: 'folder'; id: string }
    | { kind: 'request'; id: string }
    | { kind: 'doc'; id: string }
    | null;

function ProjectApiWorkspaceContent() {
    const params = useParams();
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const projectId = String(params?.id || '');
    const toast = useToast();
    const { confirm } = useConfirm();
    const { user } = useAuth();
    const { socket } = useSocket();
    const importInputRef = useRef<HTMLInputElement>(null);
    const actorKeyHint = user?.id ? `staff:${user.id}` : null;

    const [activeTab, setActiveTab] = useState<PageTab>(() => resolveStaffApiTab(searchParams.get('tab')));

    useEffect(() => {
        setActiveTab(resolveStaffApiTab(searchParams.get('tab')));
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
    const [envQuickLookOpen, setEnvQuickLookOpen] = useState(false);

    // Per-user persisted tabs, selection, active environment, execution mode & request sub-tabs
    const loadRemoteSession = useCallback(
        (pid: string) => apiWorkspaceApi.getSession(pid),
        [],
    );
    const saveRemoteSession = useCallback(
        (pid: string, state: any) => apiWorkspaceApi.putSession(pid, state),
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
        actorKeyHint,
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

    // Active detail state
    const [requestDetail, setRequestDetail] = useState<ApiRequestDetail | null>(null);
    const [requestLoading, setRequestLoading] = useState(false);
    const [requestError, setRequestError] = useState<string | null>(null);

    const [collectionDetail, setCollectionDetail] = useState<ApiCollectionDetail | null>(null);
    const [folderDetail, setFolderDetail] = useState<ApiFolderDetail | null>(null);
    const [docDetail, setDocDetail] = useState<ApiDocRecord | null>(null);

    // Execution state + AbortController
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

    // History state
    const [historyEntries, setHistoryEntries] = useState<ApiHistoryEntry[]>([]);
    const [historyTotal, setHistoryTotal] = useState(0);
    const [historyPage, setHistoryPage] = useState(1);
    const [historyPageSize, setHistoryPageSize] = useState(20);
    const [historyLoading, setHistoryLoading] = useState(false);
    const [historyError, setHistoryError] = useState<string | null>(null);
    const [historyFilter, setHistoryFilter] = useState<ApiHistoryFilter>({ page: 1, pageSize: 20, scope: 'mine' });

    // Dialogs
    const [newColOpen, setNewColOpen] = useState(false);
    const [newColName, setNewColName] = useState('');
    const [newColDesc, setNewColDesc] = useState('');
    const [newFolderTarget, setNewFolderTarget] = useState<{ collectionId: string; parentId: string | null } | null>(null);
    const [newFolderName, setNewFolderName] = useState('');
    const [newReqTarget, setNewReqTarget] = useState<{ collectionId: string; folderId: string | null } | null>(null);
    const [newReqName, setNewReqName] = useState('');
    const [newReqMethod, setNewReqMethod] = useState('GET');
    const [newReqUrl, setNewReqUrl] = useState('{{baseUrl}}/');
    const [newDocOpen, setNewDocOpen] = useState(false);
    const [newDocTitle, setNewDocTitle] = useState('');
    const [curlTarget, setCurlTarget] = useState<{ collectionId: string; folderId: string | null } | null>(null);
    const [curlText, setCurlText] = useState('');
    const [curlName, setCurlName] = useState('');
    const [shareTarget, setShareTarget] = useState<{ scope: ApiAccessScope; id: string; name: string } | null>(null);
    const [importing, setImporting] = useState(false);

    const handleModeChange = (mode: ExecutionMode) => {
        setExecutionMode(mode);
    };

    const loadAll = useCallback(async (silent = false) => {
        if (!projectId) return;
        if (!silent) {
            setLoading(true);
            setLoadError(null);
        }
        try {
            const [permRes, colRes, docRes, envRes, sessionRes] = await Promise.all([
                apiWorkspaceApi.getMyPermissions(projectId),
                apiWorkspaceApi.listCollections(projectId),
                apiWorkspaceApi.listDocs(projectId),
                apiWorkspaceApi.listEnvironments(projectId),
                silent
                    ? Promise.resolve(null)
                    : apiWorkspaceApi.getSession(projectId).catch(() => ({ state: null, updatedAt: null })),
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

    // Realtime Socket.IO sync when teammates edit workspace
    useEffect(() => {
        if (!socket || !projectId) return;
        socket.emit?.('join-project', projectId);
        const onUpdate = (payload: any) => {
            if (payload?.projectId && payload.projectId !== projectId) return;
            loadAll(true);
        };
        socket.on?.('API_WORKSPACE_UPDATED', onUpdate);
        return () => {
            socket.off?.('API_WORKSPACE_UPDATED', onUpdate);
        };
    }, [socket, projectId, loadAll]);

    // Fetch history when tab opens or filter changes
    const loadHistory = useCallback(async (filter: ApiHistoryFilter = historyFilter) => {
        if (!projectId) return;
        setHistoryLoading(true);
        setHistoryError(null);
        try {
            const res = await apiWorkspaceApi.listHistoryPage(projectId, filter);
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

    // Load detail when selection changes (with cancellation guard!)
    const fetchSelectedDetail = useCallback(async (sel: Selection, isCancelled: () => boolean) => {
        if (!sel) return;
        if (sel.kind === 'request') {
            setRequestLoading(true);
            setRequestError(null);
            try {
                const detail = await apiWorkspaceApi.getRequest(sel.id);
                if (!isCancelled()) {
                    setRequestDetail(detail);
                    upsertTabMeta({ id: detail.id, name: detail.name, method: detail.method });
                }
            } catch (err) {
                if (!isCancelled()) {
                    const status = httpStatusOf(err);
                    if (status === 403 || status === 404) {
                        removeSelectionAndTabIfDeleted('request', sel.id);
                    } else {
                        setRequestError(apiErrorMessage(err, 'Failed to load request'));
                    }
                }
            } finally {
                if (!isCancelled()) setRequestLoading(false);
            }
        } else if (sel.kind === 'collection') {
            try {
                const detail = await apiWorkspaceApi.getCollection(sel.id);
                if (!isCancelled()) setCollectionDetail(detail);
            } catch {
                if (!isCancelled()) setCollectionDetail(null);
            }
        } else if (sel.kind === 'folder') {
            try {
                const detail = await apiWorkspaceApi.getFolder(sel.id);
                if (!isCancelled()) setFolderDetail(detail);
            } catch {
                if (!isCancelled()) setFolderDetail(null);
            }
        } else if (sel.kind === 'doc') {
            try {
                const detail = await apiWorkspaceApi.getDoc(sel.id);
                if (!isCancelled()) setDocDetail(detail);
            } catch {
                if (!isCancelled()) setDocDetail(null);
            }
        }
    }, []);

    useEffect(() => {
        let cancelled = false;
        fetchSelectedDetail(selection, () => cancelled);
        return () => {
            cancelled = true;
        };
    }, [selection, fetchSelectedDetail]);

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
            // Device-local drafts auto-persist per user & requestId on switch, so no destructive confirm is needed.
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
    const handleOpenCurlModal = useCallback(
        (collectionId: string, folderId: string | null) => setCurlTarget({ collectionId, folderId }),
        [],
    );
    const handleOpenShareModal = useCallback(
        (scope: ApiAccessScope, id: string, name: string) => setShareTarget({ scope, id, name }),
        [],
    );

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
                message: 'Close all open tabs? Unsaved local drafts can be restored anytime or reset from the toolbar.',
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
            if (env.scope === 'personal') return true;
            return Boolean(caps?.isFullAdmin || caps?.canManageEnvironments || caps?.canManageVariables);
        },
        [caps]
    );

    const localEnvOverrides = useMemo(() => {
        void localVarTick;
        return getLocalEnvOverrides(projectId, actorKey, selectedEnv?.id);
    }, [projectId, actorKey, selectedEnv?.id, localVarTick]);

    const localEnvCount = Object.keys(localEnvOverrides).length;

    const envVarMap = useMemo(() => {
        void localVarTick;
        const baseEnv: Record<string, string> = {};
        if (selectedEnv) {
            for (const v of environmentVariables(selectedEnv)) {
                if (v.enabled !== false && v.key && !v.secret) {
                    baseEnv[v.key] = v.value;
                }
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

    // Execution (dual mode + Postman pre/post script sandbox + AbortController + sequence guard!)
    const runExecute = useCallback(
        async (args: {
            requestId?: string;
            method: string;
            url: string;
            headers: any[];
            queryParams: any[];
            pathParams?: any[];
            body: any;
            auth: any;
            scripts?: ApiScripts;
            timeoutMs?: number;
            followRedirects?: boolean;
            mode: ExecutionMode;
            isDirty?: boolean;
        }) => {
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
                    scripts: args.scripts,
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
                    executeServer: (input, sig) => apiWorkspaceApi.execute(input, sig),
                    patchEnvVariables: (envId, patch) => apiWorkspaceApi.patchEnvironmentVariables(envId, patch),
                    patchColVariables: (colId, patch) => apiWorkspaceApi.patchCollectionVariables(colId, patch),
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
            } catch (err: any) {
                if (controller.signal.aborted || execSeqRef.current !== seq) return;
                const details = apiErrorDetails(err, 'Execution failed');
                setExecError(details.message);
                setExecErrorCode(details.code ?? null);
                setExecErrorSuggestion(details.suggestion ?? null);
                toast.error(details.message);
            } finally {
                if (execSeqRef.current === seq) setExecuting(false);
            }
        },
        [selectedEnv, canModifyEnv, requestDetail, collections, sessionVars, toast]
    );

    const handleRetryBrowserDirect = useCallback(() => {
        if (!lastExecuteArgsRef.current) return;
        handleModeChange('browser');
        runExecute({ ...lastExecuteArgsRef.current, mode: 'browser' });
    }, [handleModeChange, runExecute]);

    const handleSaveEnvVars = useCallback(
        async (envId: string, entries: Array<{ key: string; value: string; secret?: boolean }>) => {
            const updated = await apiWorkspaceApi.patchEnvironmentVariables(envId, { set: entries });
            setEnvironments((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
        },
        [],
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

    const handleSaveRequest = async (input: ApiRequestInput) => {
        if (selection?.kind !== 'request') return;
        const updated = await apiWorkspaceApi.updateRequest(selection.id, input);
        setRequestDetail(updated);
        upsertTabMeta({ id: updated.id, name: updated.name, method: updated.method });
        toast.success('Request saved');
        loadAll(true);
    };

    const deleteRequestById = async (requestId: string) => {
        await apiWorkspaceApi.deleteRequest(requestId);
        clearLocalRequestDraft(projectId, actorKey, requestId);
        removeSelectionAndTabIfDeleted('request', requestId);
        setRequestDetail((prev) => (prev?.id === requestId ? null : prev));
        toast.success('Request deleted');
        loadAll(true);
    };

    // Editor header delete: the editor already asked for confirmation.
    const handleDeleteRequest = async () => {
        if (selection?.kind !== 'request') return;
        await deleteRequestById(selection.id);
    };

    // Tree-row delete: no editor involved, so confirm here.
    const handleDeleteRequestFromRow = async (requestId: string, name: string) => {
        const ok = await confirm({
            title: 'Delete request',
            message: `Delete "${name}"? This cannot be undone.`,
            confirmText: 'Delete',
            type: 'danger',
        });
        if (!ok) return;
        await deleteRequestById(requestId);
    };

    const handleDuplicateRequestById = async (requestId: string) => {
        const copy = await apiWorkspaceApi.duplicateRequest(requestId);
        toast.success(`Duplicated as "${copy.name}"`);
        await loadAll(true);
        setSelection({ kind: 'request', id: copy.id }, { name: copy.name, method: copy.method });
    };

    const handleDuplicateRequest = async () => {
        if (selection?.kind !== 'request') return;
        await handleDuplicateRequestById(selection.id);
    };

    const handleCopyCurl = async () => {
        if (selection?.kind !== 'request') return;
        try {
            const res = await apiWorkspaceApi.exportCurl(selection.id);
            await navigator.clipboard.writeText(res.curl);
            toast.success('cURL copied (secrets masked)');
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to export cURL'));
        }
    };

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

    const handleSaveExample = async (result: ApiExecutionResult) => {
        if (selection?.kind !== 'request' || !requestDetail) return;
        const existing = Array.isArray(requestDetail.examples) ? (requestDetail.examples as ApiSavedExample[]) : [];
        const newEx: ApiSavedExample = {
            id: `ex-${Date.now()}`,
            name: `${result.status ?? 'Response'} — ${new Date().toLocaleTimeString()}`,
            status: result.status,
            body:
                typeof result.body === 'string'
                    ? result.body.slice(0, 50_000)
                    : JSON.stringify(result.body ?? '', null, 2).slice(0, 50_000),
            createdAt: new Date().toISOString(),
        };
        const updated = await apiWorkspaceApi.updateRequest(requestDetail.id, {
            examples: [...existing, newEx].slice(-25),
        });
        setRequestDetail(updated);
        toast.success('Response saved as example');
    };

    const handleRemoveExample = async (exampleId: string) => {
        if (!requestDetail) return;
        const existing = Array.isArray(requestDetail.examples) ? (requestDetail.examples as ApiSavedExample[]) : [];
        const updated = await apiWorkspaceApi.updateRequest(requestDetail.id, {
            examples: existing.filter((e) => e.id !== exampleId),
        });
        setRequestDetail(updated);
        toast.success('Example removed');
    };

    const handleCreateCollection = async () => {
        if (!newColName.trim()) return;
        try {
            const created = await apiWorkspaceApi.createCollection(projectId, {
                name: newColName.trim(),
                description: newColDesc.trim() || undefined,
            });
            setNewColOpen(false);
            setNewColName('');
            setNewColDesc('');
            toast.success('Collection created');
            await loadAll(true);
            setSelection({ kind: 'collection', id: created.id });
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to create collection'));
        }
    };

    const handleCreateFolder = async () => {
        if (!newFolderTarget || !newFolderName.trim()) return;
        try {
            const created = await apiWorkspaceApi.createFolder(newFolderTarget.collectionId, {
                name: newFolderName.trim(),
                parentId: newFolderTarget.parentId,
            });
            setNewFolderTarget(null);
            setNewFolderName('');
            toast.success('Folder created');
            await loadAll(true);
            setSelection({ kind: 'folder', id: created.id });
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to create folder'));
        }
    };

    const handleCreateRequest = async () => {
        if (!newReqTarget || !newReqName.trim()) return;
        try {
            const created = await apiWorkspaceApi.createRequest(newReqTarget.collectionId, {
                name: newReqName.trim(),
                folderId: newReqTarget.folderId,
                method: newReqMethod,
                url: newReqUrl.trim(),
            });
            setNewReqTarget(null);
            setNewReqName('');
            toast.success('Request created');
            await loadAll(true);
            setSelection({ kind: 'request', id: created.id }, { name: created.name, method: created.method });
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to create request'));
        }
    };

    const handleCreateDoc = async () => {
        if (!newDocTitle.trim()) return;
        try {
            const created = await apiWorkspaceApi.createDoc(projectId, { title: newDocTitle.trim(), content: '' });
            setNewDocOpen(false);
            setNewDocTitle('');
            toast.success('Doc created');
            await loadAll(true);
            setSelection({ kind: 'doc', id: created.id });
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to create doc'));
        }
    };

    const handleImportCurl = async () => {
        if (!curlTarget || !curlText.trim()) return;
        try {
            const created = await apiWorkspaceApi.importCurl(curlTarget.collectionId, {
                curl: curlText,
                folderId: curlTarget.folderId,
                name: curlName.trim() || undefined,
            });
            setCurlTarget(null);
            setCurlText('');
            setCurlName('');
            toast.success(`Imported "${created.name}" from cURL`);
            await loadAll(true);
            setSelection({ kind: 'request', id: created.id }, { name: created.name, method: created.method });
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to parse cURL command'));
        }
    };

    const handleDeleteCollection = useCallback(
        async (col: ApiCollectionNode) => {
            const ok = await confirm({
                title: 'Delete collection',
                message: `Delete "${col.name}"?`,
                confirmText: 'Delete',
                type: 'danger',
            });
            if (!ok) return;
            try {
                await apiWorkspaceApi.deleteCollection(col.id, false);
            } catch (err) {
                if (httpStatusOf(err) === 409) {
                    const forceOk = await confirm({
                        title: 'Collection is not empty',
                        message: `${apiErrorMessage(err)} Force delete collection and ALL contents?`,
                        confirmText: 'Force Delete All',
                        type: 'danger',
                    });
                    if (!forceOk) return;
                    await apiWorkspaceApi.deleteCollection(col.id, true);
                } else {
                    toast.error(apiErrorMessage(err, 'Delete failed'));
                    return;
                }
            }
            removeSelectionAndTabIfDeleted('collection', col.id);
            toast.success('Collection deleted');
            loadAll(true);
        },
        [confirm, toast, removeSelectionAndTabIfDeleted, loadAll],
    );

    const handleDeleteFolder = useCallback(
        async (folder: any) => {
            const ok = await confirm({
                title: 'Delete folder',
                message: `Delete "${folder.name}"?`,
                confirmText: 'Delete',
                type: 'danger',
            });
            if (!ok) return;
            try {
                await apiWorkspaceApi.deleteFolder(folder.id, false);
            } catch (err) {
                if (httpStatusOf(err) === 409) {
                    const forceOk = await confirm({
                        title: 'Folder is not empty',
                        message: `${apiErrorMessage(err)} Force delete folder AND all nested requests/subfolders?`,
                        confirmText: 'Force Delete All',
                        type: 'danger',
                    });
                    if (!forceOk) return;
                    await apiWorkspaceApi.deleteFolder(folder.id, true);
                } else {
                    toast.error(apiErrorMessage(err, 'Delete failed'));
                    return;
                }
            }
            removeSelectionAndTabIfDeleted('folder', folder.id);
            toast.success('Folder deleted');
            loadAll(true);
        },
        [confirm, toast, removeSelectionAndTabIfDeleted, loadAll],
    );

    const handleDuplicateCollection = useCallback(
        async (col: ApiCollectionNode) => {
            try {
                await apiWorkspaceApi.duplicateCollection(col.id);
                toast.success('Collection duplicated');
                loadAll(true);
            } catch (err) {
                toast.error(apiErrorMessage(err, 'Duplicate failed'));
            }
        },
        [toast, loadAll],
    );

    const handleDuplicateFolder = useCallback(
        async (folder: any) => {
            try {
                await apiWorkspaceApi.duplicateFolder(folder.id);
                toast.success('Folder duplicated');
                loadAll(true);
            } catch (err) {
                toast.error(apiErrorMessage(err, 'Duplicate failed'));
            }
        },
        [toast, loadAll],
    );

    const handleImportPostman = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (file.size > API_IMPORT_MAX_BYTES) {
            toast.error('Import file must be at most 25MB');
            return;
        }
        setImporting(true);
        try {
            const rawRes = await apiWorkspaceApi.importPostman(projectId, file);
            const summary = normalizeImportSummary(rawRes);
            const importedCollectionId =
                rawRes && typeof rawRes === 'object' && typeof (rawRes as any).collectionId === 'string'
                    ? (rawRes as any).collectionId
                    : null;
            const collectionLabel =
                typeof summary.collections === 'number' && summary.collections > 1
                    ? `${summary.collections} collections`
                    : 'Postman collection';
            const countsText =
                typeof summary.requests === 'number'
                    ? ` (${summary.requests} request${summary.requests === 1 ? '' : 's'}, ${summary.folders ?? 0} folder${(summary.folders ?? 0) === 1 ? '' : 's'})`
                    : '';
            toast.success(`${collectionLabel} imported${countsText} — secrets encrypted at rest`);
            if (summary.warnings.length > 0) {
                toast.info(
                    `Imported with ${summary.warnings.length} note(s): ${summary.warnings[0]} (Postman local file paths cannot be bundled in JSON)`
                );
            }
            if (importedCollectionId) {
                setSelection({ kind: 'collection', id: importedCollectionId });
            }
            loadAll(true);
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Postman import failed'));
        } finally {
            setImporting(false);
        }
    };

    const handleExportPostman = useCallback(
        async (collectionId: string) => {
            try {
                const { blob, filename } = await apiWorkspaceApi.exportPostman(projectId, collectionId, false);
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = filename || 'collection.postman_collection.json';
                a.click();
                URL.revokeObjectURL(url);
                toast.success('Collection exported (secrets masked)');
            } catch (err) {
                toast.error(apiErrorMessage(err, 'Export failed'));
            }
        },
        [projectId, toast],
    );

    const canCreateCollections = Boolean(caps?.isFullAdmin || caps?.canCreateCollections || caps?.canManageCollections);
    const canCreateDocs = Boolean(caps?.isFullAdmin || caps?.canCreateDocs || caps?.canManageDocs);
    const canCreateProjectEnv = Boolean(caps?.isFullAdmin || caps?.canCreateEnvironments || caps?.canManageEnvironments);
    const canManageProjectEnv = Boolean(caps?.isFullAdmin || caps?.canManageEnvironments);
    const canManageVariables = Boolean(caps?.isFullAdmin || caps?.canManageVariables || caps?.canManageEnvironments);
    const canManageAccess = Boolean(caps?.isFullAdmin || caps?.canManageAccess);

    const foundReq = selection?.kind === 'request' ? findRequestNode(collections, selection.id) : null;
    const foundNode =
        selection?.kind === 'collection' || selection?.kind === 'folder'
            ? findTreeNode(collections, selection.id, selection.kind)
            : null;
    const currentDocNode = selection?.kind === 'doc' ? docDetail : null;
    const isMissingDeepLinkRequest = Boolean(
        !loading &&
        !loadError &&
        deepLinkRequestId &&
        dismissedDeepLinkWarning !== deepLinkRequestId &&
        !findRequestNode(collections, deepLinkRequestId)
    );

    if (loading) {
        return (
            <div className="space-y-4">
                <div className="h-14 ent-card animate-pulse" />
                <div className="grid grid-cols-1 lg:grid-cols-[290px_1fr] gap-4">
                    <div className="h-96 ent-card animate-pulse" />
                    <div className="h-96 ent-card animate-pulse" />
                </div>
            </div>
        );
    }

    if (loadError) {
        return <ErrorState title="Could not load API Workspace" message={loadError} onRetry={() => loadAll()} />;
    }

    return (
        <div className="space-y-4 api-workspace-shell">
            {/* Unified Single-Row API Workspace Command Bar */}
            <div className="ent-card px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                <div className="ent-seg-tabs flex-wrap" role="tablist" aria-label="API workspace sections">
                    {([
                        { key: 'workbench', label: 'Workbench', icon: Code2 },
                        { key: 'environments', label: `Environments (${environments.length})`, icon: Variable },
                        { key: 'history', label: 'History', icon: History },
                        { key: 'access', label: 'Access & permissions', icon: KeyRound },
                    ] as const).map((t) => {
                        const Icon = t.icon;
                        const active = activeTab === t.key;
                        return (
                            <button
                                key={t.key}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                data-active={active}
                                onClick={() => handleTabChange(t.key)}
                                className={`ent-seg-tab inline-flex items-center gap-1.5 ${
                                    active ? '!bg-[#111827] !text-white' : ''
                                }`}
                            >
                                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                                {t.label}
                            </button>
                        );
                    })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {/* Environment selector + Quick-Look */}
                    <div className="relative flex items-center gap-1.5">
                        <CustomSelect
                            searchable={false}
                            value={selectedEnvId}
                            onChange={setSelectedEnvId}
                            ariaLabel="Active environment"
                            className="w-[195px]"
                            options={[
                                { label: 'No environment', value: '' },
                                ...environments.map((env) => ({
                                    label: `${env.scope === 'personal' ? `Personal: ${env.name}` : env.name}${env.isActive ? ' (active)' : ''}`,
                                    value: env.id,
                                })),
                            ]}
                        />
                        {selectedEnv && (
                            <button
                                type="button"
                                onClick={() => setEnvQuickLookOpen((v) => !v)}
                                title="Quick-look environment variables"
                                aria-label="Quick-look environment variables"
                                className="w-8 h-8 inline-flex items-center justify-center rounded-lg border border-white bg-white/88 text-slate-600 hover:bg-white hover:text-slate-900 shadow-sm transition-colors"
                            >
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                        )}
                        {envQuickLookOpen && selectedEnv && (
                            <>
                                <div className="fixed inset-0 z-30" onClick={() => setEnvQuickLookOpen(false)} />
                                <div className="absolute right-0 top-10 z-40 w-72 rounded-xl border border-white bg-white/[0.97] p-3.5 shadow-[var(--shadow-modal)] text-xs space-y-2">
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                            <span className="font-semibold text-slate-900 truncate">{selectedEnv.name}</span>
                                            {localEnvCount > 0 && (
                                                <span className="shrink-0 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                                                    {localEnvCount} local
                                                </span>
                                            )}
                                        </div>
                                        <button type="button" onClick={() => setEnvQuickLookOpen(false)} aria-label="Close" className="w-6 h-6 rounded-lg inline-flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                                            <X className="h-3.5 w-3.5" />
                                        </button>
                                    </div>
                                    <div className="max-h-56 overflow-y-auto divide-y divide-slate-900/[0.06]">
                                        {(() => {
                                            const sharedList = environmentVariables(selectedEnv);
                                            const sharedKeys = new Set(sharedList.map((v) => v.key));
                                            const merged = [
                                                ...sharedList.map((v) => ({
                                                    key: v.key,
                                                    secret: Boolean(v.secret || localEnvOverrides[v.key]?.secret),
                                                    value: v.value,
                                                    local: localEnvOverrides[v.key],
                                                })),
                                                ...Object.entries(localEnvOverrides)
                                                    .filter(([k]) => !sharedKeys.has(k))
                                                    .map(([k, ov]) => ({
                                                        key: k,
                                                        secret: Boolean(ov.secret),
                                                        value: '',
                                                        local: ov,
                                                    })),
                                            ];
                                            if (merged.length === 0) {
                                                return <p className="py-2 text-slate-400 text-[11px]">No variables defined yet</p>;
                                            }
                                            return merged.map((item) => {
                                                const display = item.local
                                                    ? item.local.unset
                                                        ? '(unset locally)'
                                                        : item.secret
                                                          ? '•••••• (local)'
                                                          : item.local.value || '(empty)'
                                                    : item.secret
                                                      ? '••••••'
                                                      : item.value || '(empty)';
                                                return (
                                                    <div key={item.key} className="py-1.5 flex items-center justify-between gap-2 font-mono text-[11px]">
                                                        <div className="flex items-center gap-1 min-w-0">
                                                            <span className="font-semibold text-slate-800 truncate">{item.key}</span>
                                                            {item.local && (
                                                                <span className="shrink-0 rounded bg-emerald-50 px-1 py-0.5 text-[9px] font-sans font-semibold text-emerald-700">
                                                                    Local
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="flex items-center gap-1 min-w-0">
                                                            <span className={item.local ? 'text-emerald-700 truncate max-w-[125px]' : 'text-slate-500 truncate max-w-[135px]'}>
                                                                {display}
                                                            </span>
                                                            {item.local && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => clearLocalEnvOverride(projectId, actorKey, selectedEnv.id, item.key)}
                                                                    title="Reset to team shared value"
                                                                    aria-label={`Reset ${item.key} to shared`}
                                                                    className="text-slate-400 hover:text-rose-600"
                                                                >
                                                                    <X className="h-3 w-3" />
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            });
                                        })()}
                                    </div>
                                </div>
                            </>
                        )}
                    </div>

                    {canCreateCollections && (
                        <>
                            <input
                                ref={importInputRef}
                                type="file"
                                accept=".json,application/json"
                                className="hidden"
                                onChange={handleImportPostman}
                            />
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={importing}
                                title="Import Postman Collection JSON (v2.0 / v2.1 or workspace backup, up to 25MB and 5,000 requests)"
                                onClick={() => importInputRef.current?.click()}
                            >
                                <Upload className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                {importing ? 'Importing...' : 'Import'}
                            </Button>
                            <Button type="button" size="sm" onClick={() => setNewColOpen(true)}>
                                <Plus className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                New collection
                            </Button>
                        </>
                    )}

                    <Button type="button" variant="secondary" size="icon" className="!h-8 !w-8" onClick={() => loadAll()} aria-label="Refresh workspace">
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                </div>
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
                                This API request could not be found or you do not have access to it in this project.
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
                        onNewCollection={handleOpenNewCollectionModal}
                        onNewFolder={handleOpenNewFolderModal}
                        onNewRequest={handleOpenNewRequestModal}
                        onNewDoc={handleOpenNewDocModal}
                        onDeleteCollection={handleDeleteCollection}
                        onDeleteFolder={handleDeleteFolder}
                        onDuplicateCollection={handleDuplicateCollection}
                        onDuplicateFolder={handleDuplicateFolder}
                        onImportCurl={handleOpenCurlModal}
                        onExportPostman={handleExportPostman}
                        onShareNode={handleOpenShareModal}
                        onDuplicateRequestNode={handleDuplicateRequestById}
                        onDeleteRequestNode={handleDeleteRequestFromRow}
                        onShareRequestLink={handleCopyShareLinkById}
                        seenRequests={seenRequests}
                        onMarkAllSeen={handleMarkAllSeen}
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
                            <div className="ent-card p-10 text-center space-y-3">
                                <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                                    <Code2 className="h-5 w-5" aria-hidden="true" />
                                </div>
                                <h3 className="text-sm font-semibold text-slate-900">
                                    {collections.length === 0 ? 'Get started with API workspace' : 'Select a request, folder, or doc'}
                                </h3>
                                <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                                    {collections.length === 0
                                        ? 'Create your first collection, import Postman v2.1 JSON, or configure pre-creation permissions so your team can create collections and environments.'
                                        : 'Pick any item on the left to inspect docs, edit requests, or execute APIs via Server Proxy or Browser Direct (Localhost).'}
                                </p>
                                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                                    {canCreateCollections && (
                                        <Button type="button" size="sm" onClick={() => setNewColOpen(true)}>
                                            <Plus className="h-3.5 w-3.5 mr-1.5" /> New collection
                                        </Button>
                                    )}
                                    <Button type="button" variant="secondary" size="sm" onClick={() => handleTabChange('access')}>
                                        <KeyRound className="h-3.5 w-3.5 mr-1.5" /> Pre-creation permissions
                                    </Button>
                                </div>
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
                                    onRetry={() => fetchSelectedDetail(selection, () => false)}
                                    myAccess={foundReq.request.myAccess}
                                    executing={executing}
                                    executionMode={executionMode}
                                    onExecutionModeChange={handleModeChange}
                                    onCancelExecute={() => abortRef.current?.abort()}
                                    availableEnvVars={envVarMap}
                                    initialTab={requestInnerTabs[foundReq.request.id]}
                                    onActiveTabChange={(tab) => setRequestInnerTab(foundReq.request.id, tab)}
                                    onSave={handleSaveRequest}
                                    onExecute={(opts) => runExecute({ requestId: foundReq.request.id, ...opts })}
                                    onDuplicate={handleDuplicateRequest}
                                    onDelete={handleDeleteRequest}
                                    onCopyCurl={handleCopyCurl}
                                    onCopyShareLink={handleCopyShareLink}
                                    onDirtyChange={setEditorDirty}
                                    onRemoveExample={handleRemoveExample}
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
                                    onSaveExample={hasApiAccess(foundReq.request.myAccess, 'edit') ? handleSaveExample : undefined}
                                />
                            </>
                        )}

                        {(selection?.kind === 'collection' || selection?.kind === 'folder') && foundNode && (
                            <div className="space-y-4">
                                <div className="ent-card p-4 flex flex-wrap items-center justify-between gap-3">
                                    <div>
                                        <h3 className="text-sm font-semibold text-slate-900">{foundNode.node.name}</h3>
                                        {foundNode.node.description && (
                                            <p className="text-xs text-slate-500 mt-0.5">{foundNode.node.description}</p>
                                        )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        {hasApiAccess(foundNode.node.myAccess, 'manage') && (
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() =>
                                                    setShareTarget({
                                                        scope: selection.kind === 'collection' ? 'collections' : 'folders',
                                                        id: foundNode.node.id,
                                                        name: foundNode.node.name,
                                                    })
                                                }
                                            >
                                                <Share2 className="h-3.5 w-3.5 mr-1.5" /> Share / Access
                                            </Button>
                                        )}
                                    </div>
                                </div>
                                <MarkdownDocPanel
                                    title={`${selection.kind === 'collection' ? 'Collection' : 'Folder'} Documentation`}
                                    markdown={
                                        selection.kind === 'collection'
                                            ? collectionDetail?.documentation ?? ''
                                            : folderDetail?.documentation ?? ''
                                    }
                                    canEdit={
                                        selection.kind === 'collection'
                                            ? hasApiAccess(foundNode.node.myAccess, 'manage')
                                            : hasApiAccess(foundNode.node.myAccess, 'edit')
                                    }
                                    onSave={async (next) => {
                                        if (selection.kind === 'collection') {
                                            const updated = await apiWorkspaceApi.updateCollection(selection.id, {
                                                documentation: next,
                                                expectedVersion: collectionDetail?.version,
                                            });
                                            setCollectionDetail(updated);
                                        } else {
                                            const updated = await apiWorkspaceApi.updateFolder(selection.id, {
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
                                    initialScripts={
                                        selection.kind === 'collection'
                                            ? collectionDetail?.scripts
                                            : folderDetail?.scripts
                                    }
                                    canEdit={
                                        selection.kind === 'collection'
                                            ? hasApiAccess(foundNode.node.myAccess, 'manage')
                                            : hasApiAccess(foundNode.node.myAccess, 'edit')
                                    }
                                    onSave={async (scripts) => {
                                        if (selection.kind === 'collection') {
                                            const updated = await apiWorkspaceApi.updateCollection(selection.id, {
                                                scripts,
                                                expectedVersion: collectionDetail?.version,
                                            });
                                            setCollectionDetail(updated);
                                        } else {
                                            const updated = await apiWorkspaceApi.updateFolder(selection.id, {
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

                        {selection?.kind === 'doc' && currentDocNode && (
                            <div className="space-y-4">
                                <div className="ent-card p-4 flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <FileText className="h-4 w-4 text-primary-600 shrink-0" />
                                        <h3 className="text-sm font-semibold text-slate-900 truncate">{currentDocNode.title}</h3>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        {hasApiAccess(currentDocNode.myAccess ?? currentDocNode.myAccessLevel ?? (caps?.isFullAdmin ? 'manage' : null), 'manage') && (
                                            <>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => setShareTarget({ scope: 'docs', id: currentDocNode.id, name: currentDocNode.title })}
                                                >
                                                    <Share2 className="h-3.5 w-3.5 mr-1" /> Share
                                                </Button>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    className="text-rose-600 hover:bg-rose-50"
                                                    onClick={async () => {
                                                        const ok = await confirm({
                                                            title: 'Delete documentation page',
                                                            message: `Delete "${currentDocNode.title}"?`,
                                                            confirmText: 'Delete',
                                                            type: 'danger',
                                                        });
                                                        if (!ok) return;
                                                        try {
                                                            await apiWorkspaceApi.deleteDoc(currentDocNode.id, false);
                                                        } catch (err) {
                                                            if (httpStatusOf(err) === 409) {
                                                                const fOk = await confirm({
                                                                    title: 'Doc has nested pages',
                                                                    message: `${apiErrorMessage(err)} Force delete all?`,
                                                                    confirmText: 'Force Delete',
                                                                    type: 'danger',
                                                                });
                                                                if (!fOk) return;
                                                                await apiWorkspaceApi.deleteDoc(currentDocNode.id, true);
                                                            } else {
                                                                toast.error(apiErrorMessage(err, 'Delete failed'));
                                                                return;
                                                            }
                                                        }
                                                        removeSelectionAndTabIfDeleted('doc', currentDocNode.id);
                                                        setDocDetail(null);
                                                        toast.success('Doc deleted');
                                                        loadAll(true);
                                                    }}
                                                >
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                </Button>
                                            </>
                                        )}
                                    </div>
                                </div>
                                <MarkdownDocPanel
                                    title="Page Content"
                                    markdown={currentDocNode.content ?? ''}
                                    canEdit={Boolean(caps?.isFullAdmin || caps?.canManageDocs || hasApiAccess(currentDocNode.myAccess ?? currentDocNode.myAccessLevel, 'edit'))}
                                    onSave={async (next) => {
                                        const updated = await apiWorkspaceApi.updateDoc(currentDocNode.id, {
                                            content: next,
                                            expectedVersion: currentDocNode.version,
                                        });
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
                    surface="staff"
                    actorKey={actorKey}
                    environments={environments}
                    selectedEnvId={selectedEnvId}
                    onSelectEnv={setSelectedEnvId}
                    onChanged={() => loadAll(true)}
                    canCreateProjectEnv={canCreateProjectEnv}
                    canManageProjectEnv={canManageProjectEnv}
                    canManageVariables={canManageVariables}
                    canCreatePersonalEnv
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
                    canViewAll={Boolean(caps?.isFullAdmin || caps?.canViewAllHistory)}
                    canClearAll={Boolean(caps?.isFullAdmin || caps?.canManageAccess)}
                    filter={historyFilter}
                    onFilterChange={setHistoryFilter}
                    onRefresh={() => loadHistory(historyFilter)}
                    onOpenRequest={(reqId) => guardUnsavedAndSelect({ kind: 'request', id: reqId })}
                    onClear={async (scope) => {
                        await apiWorkspaceApi.clearHistory(projectId, scope);
                        toast.success('History cleared');
                        loadHistory(historyFilter);
                    }}
                />
            )}

            {activeTab === 'access' && (
                <ApiAccessMatrix
                    projectId={projectId}
                    surface="staff"
                    canManage={canManageAccess}
                    onAccessChanged={() => loadAll(true)}
                />
            )}

            {/* Dialogs */}
            <Dialog isOpen={newColOpen} onClose={() => setNewColOpen(false)} title="New API collection" maxWidth="sm">
                <div className="space-y-3">
                    <label className="block space-y-1">
                        <span className="ent-label">Name</span>
                        <input value={newColName} onChange={(e) => setNewColName(e.target.value)} className="ent-input w-full text-xs" placeholder="e.g. Auth Service" />
                    </label>
                    <label className="block space-y-1">
                        <span className="ent-label">Description</span>
                        <input value={newColDesc} onChange={(e) => setNewColDesc(e.target.value)} className="ent-input w-full text-xs" placeholder="Optional description" />
                    </label>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button type="button" variant="secondary" onClick={() => setNewColOpen(false)}>Cancel</Button>
                        <Button type="button" onClick={handleCreateCollection}>Create</Button>
                    </div>
                </div>
            </Dialog>

            <Dialog isOpen={Boolean(newFolderTarget)} onClose={() => setNewFolderTarget(null)} title="New folder" maxWidth="sm">
                <div className="space-y-3">
                    <label className="block space-y-1">
                        <span className="ent-label">Folder name</span>
                        <input value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} className="ent-input w-full text-xs" placeholder="e.g. Users" />
                    </label>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button type="button" variant="secondary" onClick={() => setNewFolderTarget(null)}>Cancel</Button>
                        <Button type="button" onClick={handleCreateFolder}>Create</Button>
                    </div>
                </div>
            </Dialog>

            <Dialog isOpen={Boolean(newReqTarget)} onClose={() => setNewReqTarget(null)} title="New request" maxWidth="sm">
                <div className="space-y-3">
                    <label className="block space-y-1">
                        <span className="ent-label">Name</span>
                        <input value={newReqName} onChange={(e) => setNewReqName(e.target.value)} className="ent-input w-full text-xs" placeholder="e.g. List Users" />
                    </label>
                    <div className="grid grid-cols-[120px_1fr] gap-2">
                        <CustomSelect
                            searchable={false}
                            ariaLabel="HTTP method"
                            value={newReqMethod}
                            onChange={setNewReqMethod}
                            className="font-mono"
                            options={['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => ({ label: m, value: m }))}
                        />
                        <input value={newReqUrl} onChange={(e) => setNewReqUrl(e.target.value)} className="ent-input text-xs font-mono" placeholder="{{baseUrl}}/users" />
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button type="button" variant="secondary" onClick={() => setNewReqTarget(null)}>Cancel</Button>
                        <Button type="button" onClick={handleCreateRequest}>Create</Button>
                    </div>
                </div>
            </Dialog>

            <Dialog isOpen={newDocOpen} onClose={() => setNewDocOpen(false)} title="New documentation page" maxWidth="sm">
                <div className="space-y-3">
                    <label className="block space-y-1">
                        <span className="ent-label">Title</span>
                        <input value={newDocTitle} onChange={(e) => setNewDocTitle(e.target.value)} className="ent-input w-full text-xs" placeholder="e.g. Authentication Guide" />
                    </label>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button type="button" variant="secondary" onClick={() => setNewDocOpen(false)}>Cancel</Button>
                        <Button type="button" onClick={handleCreateDoc}>Create</Button>
                    </div>
                </div>
            </Dialog>

            <Dialog isOpen={Boolean(curlTarget)} onClose={() => setCurlTarget(null)} title="Import cURL command" maxWidth="lg">
                <div className="space-y-3">
                    <label className="block space-y-1">
                        <span className="ent-label">Request name (optional)</span>
                        <input value={curlName} onChange={(e) => setCurlName(e.target.value)} className="ent-input w-full text-xs" placeholder="Auto-generated from URL if blank" />
                    </label>
                    <label className="block space-y-1">
                        <span className="ent-label">Paste cURL</span>
                        <textarea
                            value={curlText}
                            onChange={(e) => setCurlText(e.target.value)}
                            className="ent-textarea w-full min-h-[160px] font-mono text-xs"
                            placeholder={`curl -X POST http://localhost:5000/api/login -H "Content-Type: application/json" -d '{"email":"a@b.com"}'`}
                        />
                    </label>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button type="button" variant="secondary" onClick={() => setCurlTarget(null)}>Cancel</Button>
                        <Button type="button" onClick={handleImportCurl}>Import request</Button>
                    </div>
                </div>
            </Dialog>

            <Dialog
                isOpen={Boolean(shareTarget)}
                onClose={() => setShareTarget(null)}
                title={shareTarget ? `Share "${shareTarget.name}"` : 'Share'}
                maxWidth="lg"
            >
                {shareTarget && (
                    <AccessPanel
                        projectId={projectId}
                        scope={shareTarget.scope}
                        targetId={shareTarget.id}
                        targetName={shareTarget.name}
                        myAccess="manage"
                    />
                )}
            </Dialog>
        </div>
    );
}

export default function ProjectApiWorkspacePage() {
    return (
        <Suspense fallback={null}>
            <ProjectApiWorkspaceContent />
        </Suspense>
    );
}

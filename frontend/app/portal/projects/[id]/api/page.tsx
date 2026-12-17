'use client';

/**
 * Client portal → project API workspace (Phase A8 part 2).
 *
 * Read + execute only, gated by grants:
 *  - the tree is access-filtered by the backend (`myAccess` per node),
 *  - request detail is read-only (no create/edit/save),
 *  - Send is enabled only at execute+ level (RequestEditor gates the button),
 *  - docs render read-only,
 *  - the main client gets an Access tab on collections (manages their own
 *    team via the portal grant routes); team members never see it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, FileText, Lock, RefreshCw, TerminalSquare } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { AccessPanel, type AccessPanelApi } from '@/components/api-workspace/AccessPanel';
import {
    AccessBadge,
    ApiTreePanel,
    findRequestNode,
    findTreeNode,
    type ApiTreeSelection,
} from '@/components/api-workspace/ApiTreePanel';
import { HistoryPanel } from '@/components/api-workspace/HistoryPanel';
import { RequestEditor } from '@/components/api-workspace/RequestEditor';
import { ResponsePanel } from '@/components/api-workspace/ResponsePanel';
import { MarkdownDocPanel } from '@/components/api-workspace/MarkdownView';
import {
    apiErrorMessage,
    hasApiAccess,
    httpStatusOf,
    type ApiAccessLevel,
    type ApiCollectionNode,
    type ApiDocRecord,
    type ApiExecutionResult,
    type ApiRequestDetail,
    type ApiRequestSummary,
} from '@/lib/api/api-workspace';
import { portalApiWorkspace } from '@/lib/api/api-workspace-portal';
import { getMyTeam } from '@/lib/api/portal-team';
import { useIsMainClient } from '@/lib/portal-access';

export default function PortalProjectApiPage({ params }: { params: { id: string } }) {
    const projectId = params.id;

    // ------------------------------------------------------------------
    // Collections tree (backend filters by grants)
    // ------------------------------------------------------------------
    const [collections, setCollections] = useState<ApiCollectionNode[]>([]);
    const [collectionsLoading, setCollectionsLoading] = useState(true);
    const [collectionsError, setCollectionsError] = useState<string | null>(null);
    const [collectionsDenied, setCollectionsDenied] = useState(false);
    const [treeVersion, setTreeVersion] = useState(0);

    const loadCollections = useCallback(async () => {
        setCollectionsLoading(true);
        setCollectionsError(null);
        setCollectionsDenied(false);
        try {
            const data = await portalApiWorkspace.listCollections(projectId);
            setCollections(Array.isArray(data) ? data : []);
        } catch (error) {
            const status = httpStatusOf(error);
            if (status === 401 || status === 403) setCollectionsDenied(true);
            else setCollectionsError(apiErrorMessage(error, 'Failed to load API collections'));
        } finally {
            setCollectionsLoading(false);
        }
    }, [projectId]);

    useEffect(() => {
        loadCollections();
    }, [loadCollections, treeVersion]);

    // ------------------------------------------------------------------
    // Selection + request detail
    // ------------------------------------------------------------------
    const [selection, setSelection] = useState<ApiTreeSelection | null>(null);
    /** Right-pane tab for collection selections (Access is main-client only). */
    const [nodeTab, setNodeTab] = useState<'overview' | 'access'>('overview');
    const [detail, setDetail] = useState<ApiRequestDetail | null>(null);
    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState<string | null>(null);
    const [detailVersion, setDetailVersion] = useState(0);

    const handleSelect = (next: ApiTreeSelection) => {
        setSelection(next);
        setNodeTab('overview');
        setExecution(null);
        setExecutionError(null);
    };

    useEffect(() => {
        if (selection?.kind !== 'request') {
            setDetail(null);
            setDetailError(null);
            setDetailLoading(false);
            return;
        }
        let cancelled = false;
        setDetailLoading(true);
        setDetailError(null);
        setDetail(null);
        portalApiWorkspace
            .getRequest(selection.id)
            .then((data) => {
                if (!cancelled) setDetail(data);
            })
            .catch((error) => {
                if (cancelled) return;
                const status = httpStatusOf(error);
                setDetailError(
                    status === 404
                        ? 'Request details are not available. You can still send the saved request if you have run access.'
                        : apiErrorMessage(error, 'Failed to load request')
                );
            })
            .finally(() => {
                if (!cancelled) setDetailLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [selection, detailVersion]);

    const requestEntry = selection?.kind === 'request' ? findRequestNode(collections, selection.id) : null;
    const activeDetail = detail && selection?.kind === 'request' && detail.id === selection.id ? detail : null;
    const requestAccess: ApiAccessLevel | null =
        activeDetail?.myAccess ?? requestEntry?.request.myAccess ?? null;
    const requestSummary: ApiRequestSummary | null =
        selection?.kind === 'request'
            ? requestEntry?.request ?? {
                  id: selection.id,
                  name: activeDetail?.name ?? 'Request',
                  method: activeDetail?.method ?? 'GET',
                  myAccess: requestAccess ?? 'view',
              }
            : null;
    const canExecute = hasApiAccess(requestAccess, 'execute');

    // ------------------------------------------------------------------
    // Execution (portal route exists; gated by execute access)
    // ------------------------------------------------------------------
    const [execution, setExecution] = useState<ApiExecutionResult | null>(null);
    const [executing, setExecuting] = useState(false);
    const [executionError, setExecutionError] = useState<string | null>(null);
    /** Bumped after every Send so the history panel refetches. */
    const [historyVersion, setHistoryVersion] = useState(0);

    const executeRequestById = useCallback(
        async (requestId: string) => {
            setExecuting(true);
            setExecutionError(null);
            try {
                const result = await portalApiWorkspace.execute(projectId, requestId);
                setExecution(result);
            } catch (error) {
                setExecution(null);
                setExecutionError(apiErrorMessage(error, 'Execution failed'));
            } finally {
                setExecuting(false);
                setHistoryVersion((version) => version + 1);
            }
        },
        [projectId]
    );

    const handleExecute = () => {
        if (selection?.kind !== 'request' || !canExecute) return;
        void executeRequestById(selection.id);
    };

    const fetchHistory = useCallback(() => portalApiWorkspace.listHistory(projectId), [projectId]);

    // ------------------------------------------------------------------
    // Standalone docs (read-only)
    // ------------------------------------------------------------------
    const [docs, setDocs] = useState<ApiDocRecord[]>([]);
    const [docsLoading, setDocsLoading] = useState(true);
    const [docsError, setDocsError] = useState<string | null>(null);
    const [docsVersion, setDocsVersion] = useState(0);

    useEffect(() => {
        let cancelled = false;
        setDocsLoading(true);
        setDocsError(null);
        portalApiWorkspace
            .listDocs(projectId)
            .then((data) => {
                if (!cancelled) setDocs(Array.isArray(data) ? data : []);
            })
            .catch((error) => {
                if (cancelled) return;
                setDocs([]);
                setDocsError(apiErrorMessage(error, 'Failed to load docs'));
            })
            .finally(() => {
                if (!cancelled) setDocsLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [projectId, docsVersion]);

    const [docDetail, setDocDetail] = useState<ApiDocRecord | null>(null);
    const [docLoading, setDocLoading] = useState(false);
    const [docError, setDocError] = useState<string | null>(null);
    const [docVersion, setDocVersion] = useState(0);

    useEffect(() => {
        if (selection?.kind !== 'doc') {
            setDocDetail(null);
            setDocError(null);
            setDocLoading(false);
            return;
        }
        let cancelled = false;
        setDocLoading(true);
        setDocError(null);
        portalApiWorkspace
            .getDoc(selection.id)
            .then((data) => {
                if (!cancelled) setDocDetail(data);
            })
            .catch((error) => {
                if (cancelled) return;
                const status = httpStatusOf(error);
                const fromList = docs.find((doc) => doc.id === selection.id) ?? null;
                if (status === 404 && fromList) {
                    setDocDetail(fromList);
                } else {
                    setDocError(apiErrorMessage(error, 'Failed to load doc'));
                }
            })
            .finally(() => {
                if (!cancelled) setDocLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [selection, docs, docVersion]);

    const selectedTreeNode =
        selection && (selection.kind === 'collection' || selection.kind === 'folder')
            ? findTreeNode(collections, selection.id)
            : null;

    // ------------------------------------------------------------------
    // Access management (main client only; collection-level portal contract)
    // ------------------------------------------------------------------
    const isMainClientUser = useIsMainClient();
    const canManagePortalAccess =
        isMainClientUser && selection?.kind === 'collection' && Boolean(selectedTreeNode);

    const portalAccessApi = useMemo<AccessPanelApi>(
        () => ({
            listAccess: (scope, targetId) =>
                scope === 'collections'
                    ? portalApiWorkspace.listAccess(projectId, targetId)
                    : Promise.reject(new Error('Folder grants are managed by the project team')),
            upsertAccess: (scope, targetId, input) =>
                scope === 'collections'
                    ? portalApiWorkspace.upsertAccess(projectId, targetId, input)
                    : Promise.reject(new Error('Folder grants are managed by the project team')),
            deleteAccess: (scope, targetId, grantId) =>
                scope === 'collections'
                    ? portalApiWorkspace.deleteAccess(projectId, targetId, grantId)
                    : Promise.reject(new Error('Folder grants are managed by the project team')),
            listCandidates: async () => {
                try {
                    const team = await getMyTeam();
                    return {
                        candidates: team
                            .filter((member) => member.status !== 'disabled')
                            .map((member) => ({
                                value: `client:${member.id}`,
                                label: `${member.name} · Client`,
                                description: [member.email, member.status].filter(Boolean).join(' · '),
                            })),
                    };
                } catch (error) {
                    return { candidates: [], error: apiErrorMessage(error, 'Failed to load your team') };
                }
            },
        }),
        [projectId]
    );

    // ------------------------------------------------------------------
    // Render
    // ------------------------------------------------------------------
    const backLink = (
        <Link
            href={`/portal/projects/${projectId}`}
            className="mb-3 inline-flex items-center gap-1 rounded text-[10px] font-black uppercase tracking-widest text-slate-400 transition-colors hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
            <ArrowLeft size={10} aria-hidden="true" /> Back to project
        </Link>
    );

    if (collectionsDenied) {
        return (
            <div>
                {backLink}
                <div className="ent-card flex min-h-[320px] flex-col items-center justify-center p-8 text-center">
                    <Lock size={26} className="mb-3 text-slate-300" aria-hidden="true" />
                    <p className="text-sm font-bold text-slate-600">No API access</p>
                    <p className="mt-1 max-w-sm text-xs text-slate-400">
                        You do not have access to this project&apos;s API workspace. Ask the project manager to grant
                        you access to a collection or folder.
                    </p>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-4">
            {backLink}
            <PageHeader
                title="API Workspace"
                subtitle="Collections, requests and docs shared with you"
                icon={TerminalSquare}
            />

            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)]">
                <div className="lg:sticky lg:top-6">
                    <ApiTreePanel
                        collections={collections}
                        loading={collectionsLoading}
                        error={collectionsError}
                        onRetry={() => setTreeVersion((version) => version + 1)}
                        canCreateCollection={false}
                        onCreateCollection={() => undefined}
                        docs={docs}
                        docsLoading={docsLoading}
                        docsError={docsError}
                        onRetryDocs={() => setDocsVersion((version) => version + 1)}
                        canCreateDoc={false}
                        onCreateDoc={() => undefined}
                        selection={selection}
                        onSelect={handleSelect}
                        onCreateFolder={() => undefined}
                        onCreateRequest={() => undefined}
                        readOnly
                        emptyLabel="Nothing has been shared with you yet."
                    />
                </div>

                <div className="min-w-0 space-y-4">
                    {selection?.kind === 'request' && requestSummary && (
                        <>
                            <RequestEditor
                                key={selection.id}
                                requestId={selection.id}
                                summary={requestSummary}
                                detail={activeDetail}
                                loading={detailLoading}
                                error={detailError}
                                onRetry={() => setDetailVersion((version) => version + 1)}
                                access={requestAccess}
                                onSaved={() => undefined}
                                onExecute={handleExecute}
                                executing={executing}
                                readOnly
                            />
                            <ResponsePanel
                                result={execution}
                                executing={executing}
                                error={executionError}
                                downloadName={requestSummary ? `${requestSummary.name}-response` : 'response'}
                            />
                            <HistoryPanel
                                fetchHistory={fetchHistory}
                                refreshKey={historyVersion}
                                onRerun={executeRequestById}
                                canRerun={canExecute}
                                rerunning={executing}
                                emptyLabel="No executions yet for this project."
                            />
                        </>
                    )}

                    {selection && (selection.kind === 'collection' || selection.kind === 'folder') && selectedTreeNode && (
                        <>
                            {canManagePortalAccess && (
                                <div
                                    role="tablist"
                                    aria-label="Collection workspace sections"
                                    className="flex flex-wrap items-center gap-1 border-b border-slate-100 pb-1"
                                >
                                    {([
                                        { id: 'overview' as const, label: 'Overview' },
                                        { id: 'access' as const, label: 'Access' },
                                    ]).map((tab) => {
                                        const active = nodeTab === tab.id;
                                        return (
                                            <button
                                                key={tab.id}
                                                id={`portal-api-node-tab-${tab.id}`}
                                                type="button"
                                                role="tab"
                                                aria-selected={active}
                                                aria-controls="portal-api-node-panel"
                                                onClick={() => setNodeTab(tab.id)}
                                                className={`rounded-t-md px-3 py-2 text-[10px] font-black uppercase tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                                                    active
                                                        ? 'bg-slate-900 text-white'
                                                        : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'
                                                }`}
                                            >
                                                {tab.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}

                            <div
                                id="portal-api-node-panel"
                                role={canManagePortalAccess ? 'tabpanel' : undefined}
                                aria-labelledby={
                                    canManagePortalAccess
                                        ? `portal-api-node-tab-${nodeTab === 'access' ? 'access' : 'overview'}`
                                        : undefined
                                }
                                className="space-y-4"
                            >
                                {nodeTab === 'access' && canManagePortalAccess ? (
                                    <AccessPanel
                                        projectId={projectId}
                                        scope="collections"
                                        targetId={selectedTreeNode.node.id}
                                        targetName={selectedTreeNode.node.name}
                                        myAccess={selectedTreeNode.node.myAccess}
                                        api={portalAccessApi}
                                    />
                                ) : (
                                    <>
                                        <section className="ent-card p-5" aria-label={`${selectedTreeNode.kind} details`}>
                                            <div className="flex flex-wrap items-center gap-2">
                                                <h2 className="text-lg font-black tracking-tight text-slate-900">
                                                    {selectedTreeNode.node.name}
                                                </h2>
                                                <AccessBadge level={selectedTreeNode.node.myAccess} />
                                                <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-slate-500">
                                                    {selectedTreeNode.kind}
                                                </span>
                                            </div>
                                            <p className="mt-1 text-xs font-medium text-slate-500">
                                                {selectedTreeNode.node.description || 'No description.'}
                                            </p>
                                            <dl className="mt-4 flex flex-wrap gap-6 text-[10px] font-black uppercase tracking-widest text-slate-400">
                                                <div>
                                                    <dt>Folders</dt>
                                                    <dd className="mt-0.5 text-sm tabular-nums text-slate-700">
                                                        {selectedTreeNode.node.folders.length}
                                                    </dd>
                                                </div>
                                                <div>
                                                    <dt>Requests</dt>
                                                    <dd className="mt-0.5 text-sm tabular-nums text-slate-700">
                                                        {selectedTreeNode.node.requests.length}
                                                    </dd>
                                                </div>
                                            </dl>
                                            <p className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                                <Lock size={11} aria-hidden="true" /> Read-only in the client portal
                                            </p>
                                        </section>

                                        <MarkdownDocPanel
                                            title={`${selectedTreeNode.kind === 'collection' ? 'Collection' : 'Folder'} documentation`}
                                            markdown=""
                                            canEdit={false}
                                            onSave={async () => undefined}
                                            emptyLabel="No documentation loaded."
                                            notice="Collection and folder documentation is managed by the project team; the tree endpoint does not return it here yet."
                                        />
                                    </>
                                )}
                            </div>
                        </>
                    )}

                    {selection?.kind === 'doc' &&
                        (docLoading ? (
                            <div className="ent-card flex items-center gap-2 p-5 text-xs font-medium text-slate-500" role="status">
                                <LoadingSpinner size="sm" /> Loading doc…
                            </div>
                        ) : docError ? (
                            <div className="ent-card p-5" role="alert">
                                <p className="text-xs font-bold text-rose-700">Could not load doc</p>
                                <p className="mt-0.5 text-xs text-rose-600">{docError}</p>
                                <button
                                    type="button"
                                    onClick={() => setDocVersion((version) => version + 1)}
                                    className="mt-2 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-primary-600 hover:text-primary-700"
                                >
                                    <RefreshCw size={11} aria-hidden="true" /> Retry
                                </button>
                            </div>
                        ) : (
                            <>
                                <section className="ent-card p-5" aria-label="Documentation page header">
                                    <h2 className="flex items-center gap-2 text-lg font-black tracking-tight text-slate-900">
                                        <FileText size={16} className="text-primary-500" aria-hidden="true" />
                                        {docDetail?.title ?? 'Documentation'}
                                    </h2>
                                    <p className="mt-1 text-[10px] font-black uppercase tracking-widest text-slate-400">
                                        Shared documentation · read-only
                                    </p>
                                </section>
                                <MarkdownDocPanel
                                    title="Content"
                                    markdown={docDetail?.content ?? ''}
                                    canEdit={false}
                                    onSave={async () => undefined}
                                    emptyLabel="This doc is empty."
                                />
                            </>
                        ))}

                    {!selection && (
                        <div className="ent-card flex min-h-[420px] flex-col items-center justify-center p-8 text-center">
                            <TerminalSquare size={28} className="mb-3 text-slate-300" aria-hidden="true" />
                            <p className="text-sm font-bold text-slate-500">Select a collection, request or doc</p>
                            <p className="mt-1 max-w-sm text-xs text-slate-400">
                                You only see collections and folders that were shared with you.
                            </p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

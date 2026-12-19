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
import {
    ArrowLeft, FileText, Lock, Plus, RefreshCw, Share2, Settings, TerminalSquare, Trash2,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { Dialog } from '@/components/ui/Dialog';
import { Select } from '@/components/ui/Select';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { EnvironmentPanel, type EnvironmentPanelApi } from '@/components/api-workspace/EnvironmentPanel';
import { AccessPanel, type AccessPanelApi } from '@/components/api-workspace/AccessPanel';
import {
    AccessBadge,
    ApiTreePanel,
    findRequestNode,
    findTreeNode,
    isIdWithinTreeNode,
    type ApiTreeSelection,
} from '@/components/api-workspace/ApiTreePanel';
import { HistoryPanel } from '@/components/api-workspace/HistoryPanel';
import { RequestEditor } from '@/components/api-workspace/RequestEditor';
import { ResponsePanel } from '@/components/api-workspace/ResponsePanel';
import { MarkdownDocPanel } from '@/components/api-workspace/MarkdownView';
import {
    apiErrorMessage,
    findDocRecord,
    hasApiAccess,
    httpStatusOf,
    maxApiAccess,
    type ApiAccessLevel,
    type ApiAccessScope,
    type ApiCollectionNode,
    type ApiDocRecord,
    type ApiExecutionResult,
    type ApiRequestDetail,
    type ApiRequestSummary,
    type ApiTreeFolder,
} from '@/lib/api/api-workspace';
import { portalApiWorkspace } from '@/lib/api/api-workspace-portal';
import { getMyTeam } from '@/lib/api/portal-team';
import { useIsMainClient } from '@/lib/portal-access';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';

type PortalCreateTarget =
    | { kind: 'collection' }
    | { kind: 'folder'; collectionId: string; parentFolderId?: string }
    | { kind: 'request'; collectionId: string; folderId?: string }
    | { kind: 'doc' };

const CREATE_TITLES: Record<PortalCreateTarget['kind'], string> = {
    collection: 'New collection',
    folder: 'New folder',
    request: 'New request',
    doc: 'New documentation page',
};

export default function PortalProjectApiPage({ params }: { params: { id: string } }) {
    const projectId = params.id;
    const toast = useToast();
    const { confirm } = useConfirm();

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
    const requestCollection = requestEntry
        ? collections.find((collection) => collection.id === requestEntry.collectionId) ?? null
        : null;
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
    // Effective levels (UI affordances only; the server re-checks every call)
    // ------------------------------------------------------------------
    const isMainClientUser = useIsMainClient();

    /**
     * Project-level level is not exposed to portal actors, so the UI
     * approximates it with the highest resolved level across visible items.
     * The main client is manage by default. The server decides for real.
     */
    const workspaceLevel = useMemo<ApiAccessLevel | null>(() => {
        if (isMainClientUser) return 'manage';
        const levels: Array<ApiAccessLevel | null | undefined> = [];
        const walk = (node: ApiCollectionNode) => {
            levels.push(node.myAccess);
            node.folders.forEach(walk);
            node.requests.forEach((request) => levels.push(request.myAccess));
        };
        collections.forEach(walk);
        docs.forEach((doc) => levels.push(doc.myAccessLevel));
        return maxApiAccess(levels);
    }, [isMainClientUser, collections, docs]);
    const canEditWorkspace = hasApiAccess(workspaceLevel, 'edit');
    const canManageWorkspace = hasApiAccess(workspaceLevel, 'manage');

    const docEntry = selection?.kind === 'doc' ? findDocRecord(docs, selection.id) : null;
    const docAccess: ApiAccessLevel | null = docDetail?.myAccessLevel ?? docEntry?.myAccessLevel ?? null;
    const effectiveDocAccess: ApiAccessLevel | null = docAccess ?? (isMainClientUser ? 'manage' : null);
    const canEditDoc = hasApiAccess(effectiveDocAccess, 'edit');
    const canShareDoc = hasApiAccess(effectiveDocAccess, 'manage');

    /** Selected item as an ACL subject (delete + share affordances). */
    const selectionMeta = useMemo(() => {
        if (!selection) return null;
        if (selection.kind === 'collection' || selection.kind === 'folder') {
            const found = findTreeNode(collections, selection.id);
            if (!found) return null;
            return {
                kind: selection.kind,
                id: selection.id,
                name: found.node.name,
                access: found.node.myAccess as ApiAccessLevel,
                collectionId: found.collectionId,
            };
        }
        if (selection.kind === 'request') {
            const entry = findRequestNode(collections, selection.id);
            return {
                kind: 'request' as const,
                id: selection.id,
                name: entry?.request.name ?? activeDetail?.name ?? 'Request',
                access: requestAccess,
                collectionId: entry?.collectionId ?? null,
            };
        }
        return {
            kind: 'doc' as const,
            id: selection.id,
            name: docDetail?.title ?? docEntry?.title ?? 'Documentation',
            access: effectiveDocAccess,
            collectionId: null,
        };
    }, [selection, collections, requestAccess, activeDetail, docDetail, docEntry, effectiveDocAccess]);

    // ------------------------------------------------------------------
    // Access management (collection + doc grants; folder grants stay staff)
    // ------------------------------------------------------------------
    const canManagePortalAccess =
        (isMainClientUser || hasApiAccess(selectedTreeNode?.node.myAccess, 'manage')) &&
        selection?.kind === 'collection' &&
        Boolean(selectedTreeNode);

    const portalAccessApi = useMemo<AccessPanelApi>(
        () => ({
            listAccess: (scope: ApiAccessScope, targetId) => {
                if (scope === 'collections') return portalApiWorkspace.listAccess(projectId, targetId);
                if (scope === 'docs') return portalApiWorkspace.listDocAccess(projectId, targetId);
                return Promise.reject(new Error('Folder grants are managed by the project team'));
            },
            upsertAccess: (scope, targetId, input) => {
                if (scope === 'collections') return portalApiWorkspace.upsertAccess(projectId, targetId, input);
                if (scope === 'docs') return portalApiWorkspace.upsertDocAccess(projectId, targetId, input);
                return Promise.reject(new Error('Folder grants are managed by the project team'));
            },
            deleteAccess: (scope, targetId, grantId) => {
                if (scope === 'collections') return portalApiWorkspace.deleteAccess(projectId, targetId, grantId);
                if (scope === 'docs') return portalApiWorkspace.deleteDocAccess(projectId, targetId, grantId);
                return Promise.reject(new Error('Folder grants are managed by the project team'));
            },
            listCandidates: async () => {
                try {
                    const team = await getMyTeam();
                    return {
                        candidates: team
                            .filter((member) => member.status !== 'disabled')
                            .map((member) => ({
                                value: `client:${member.id}`,
                                label: `${member.name} · Client`,
                                name: member.name,
                                kind: 'client' as const,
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
    // Share dialog (doc grants; collection grants for a request)
    // ------------------------------------------------------------------
    const [shareTarget, setShareTarget] = useState<{
        scope: ApiAccessScope;
        id: string;
        name: string;
        myAccess: ApiAccessLevel;
        notice?: string;
    } | null>(null);

    // ------------------------------------------------------------------
    // Create (collection requires manage; folder/request/doc require edit)
    // ------------------------------------------------------------------
    const [createTarget, setCreateTarget] = useState<PortalCreateTarget | null>(null);
    const [createName, setCreateName] = useState('');
    const [createDescription, setCreateDescription] = useState('');
    const [createMethod, setCreateMethod] = useState('GET');
    const [createUrl, setCreateUrl] = useState('');
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState<string | null>(null);

    const openCreate = (target: PortalCreateTarget) => {
        setCreateTarget(target);
        setCreateName('');
        setCreateDescription('');
        setCreateMethod('GET');
        setCreateUrl('');
        setCreateError(null);
    };

    const handleCreate = async () => {
        if (!createTarget) return;
        const name = createName.trim();
        if (!name) {
            setCreateError('Name is required');
            return;
        }
        setCreating(true);
        setCreateError(null);
        try {
            if (createTarget.kind === 'collection') {
                const created = await portalApiWorkspace.createCollection(projectId, {
                    name,
                    description: createDescription.trim() || undefined,
                });
                setTreeVersion((version) => version + 1);
                handleSelect({ kind: 'collection', id: created.id });
            } else if (createTarget.kind === 'folder') {
                const created = await portalApiWorkspace.createFolder(projectId, createTarget.collectionId, {
                    name,
                    parentId: createTarget.parentFolderId ?? null,
                    description: createDescription.trim() || undefined,
                });
                setTreeVersion((version) => version + 1);
                handleSelect({ kind: 'folder', id: created.id });
            } else if (createTarget.kind === 'request') {
                const created = await portalApiWorkspace.createRequest(projectId, createTarget.collectionId, {
                    name,
                    folderId: createTarget.folderId ?? null,
                    method: createMethod,
                    url: createUrl,
                });
                setTreeVersion((version) => version + 1);
                handleSelect({ kind: 'request', id: created.id });
            } else {
                const created = await portalApiWorkspace.createDoc(projectId, { title: name, content: '' });
                setDocsVersion((version) => version + 1);
                handleSelect({ kind: 'doc', id: created.id });
            }
            toast.success('Created');
            setCreateTarget(null);
        } catch (error) {
            setCreateError(apiErrorMessage(error, 'Failed to create'));
        } finally {
            setCreating(false);
        }
    };

    // ------------------------------------------------------------------
    // Delete (manage only)
    // ------------------------------------------------------------------
    const [deletingSelection, setDeletingSelection] = useState(false);

    /** Delete an empty node; non-empty (409) par second force confirmation. */
    const deleteTreeNode = async (
        kind: 'collection' | 'folder',
        node: { id: string; name: string },
    ): Promise<boolean> => {
        const run = (force: boolean) =>
            kind === 'collection'
                ? portalApiWorkspace.deleteCollection(projectId, node.id, force)
                : portalApiWorkspace.deleteFolder(projectId, node.id, force);
        try {
            await run(false);
            return true;
        } catch (error) {
            if (httpStatusOf(error) !== 409) throw error;
            const forced = await confirm({
                title: `${kind === 'collection' ? 'Collection' : 'Folder'} is not empty`,
                message: `${apiErrorMessage(error, 'Not empty')} Force delete will permanently remove everything inside "${node.name}".`,
                type: 'danger',
                confirmText: 'Force delete',
            });
            if (!forced) return false;
            await run(true);
            return true;
        }
    };

    const handleDeleteSelection = async () => {
        if (!selectionMeta || deletingSelection) return;
        const approved = await confirm({
            title: `Delete ${selectionMeta.kind}`,
            message: `Delete "${selectionMeta.name}"? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!approved) return;
        setDeletingSelection(true);
        try {
            if (selectionMeta.kind === 'collection' || selectionMeta.kind === 'folder') {
                const deleted = await deleteTreeNode(selectionMeta.kind, selectionMeta);
                if (!deleted) return;
            } else if (selectionMeta.kind === 'request') {
                await portalApiWorkspace.deleteRequest(projectId, selectionMeta.id);
            } else {
                await portalApiWorkspace.deleteDoc(projectId, selectionMeta.id);
            }
            setSelection(null);
            setTreeVersion((version) => version + 1);
            setDocsVersion((version) => version + 1);
            toast.success('Deleted');
        } catch (error) {
            toast.error(apiErrorMessage(error, 'Failed to delete'));
        } finally {
            setDeletingSelection(false);
        }
    };

    /** Tree-row delete: same confirm / toast / selection-clear behavior as the selection delete. */
    const handleDeleteTreeNode = async (kind: 'collection' | 'folder', node: ApiTreeFolder) => {
        const approved = await confirm({
            title: `Delete ${kind}`,
            message: `Delete "${node.name}"? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!approved) return;
        try {
            const deleted = await deleteTreeNode(kind, node);
            if (!deleted) return;
            setSelection((current) => (current && isIdWithinTreeNode(node, current.id) ? null : current));
            setTreeVersion((version) => version + 1);
            toast.success('Deleted');
        } catch (error) {
            toast.error(apiErrorMessage(error, 'Failed to delete'));
        }
    };

    const handleSaveDoc = async (content: string) => {
        if (selection?.kind !== 'doc') return;
        await portalApiWorkspace.updateDoc(projectId, selection.id, { content });
        setDocDetail((previous) => (previous ? { ...previous, content } : previous));
        setDocsVersion((version) => version + 1);
        toast.success('Doc saved');
    };

    // ------------------------------------------------------------------
    // Environments (portal mutations gated by workspace level)
    // ------------------------------------------------------------------
    const environmentApi = useMemo<EnvironmentPanelApi>(
        () => ({
            list: () => portalApiWorkspace.listEnvironments(projectId),
            create: (input) => portalApiWorkspace.createEnvironment(projectId, input),
            update: (envId, input) => portalApiWorkspace.updateEnvironment(projectId, envId, input),
            activate: (envId) => portalApiWorkspace.activateEnvironment(projectId, envId),
            remove: (envId) => portalApiWorkspace.deleteEnvironment(projectId, envId),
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
                actions={
                    <Link
                        href={`/portal/projects/${projectId}/settings`}
                        className="ent-button-secondary inline-flex items-center gap-1.5 !px-3 !py-2 text-[10px] font-black uppercase tracking-wider focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                    >
                        <Settings size={12} aria-hidden="true" /> API access
                    </Link>
                }
            />

            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)]">
                <div className="lg:sticky lg:top-6">
                    <ApiTreePanel
                        collections={collections}
                        loading={collectionsLoading}
                        error={collectionsError}
                        onRetry={() => setTreeVersion((version) => version + 1)}
                        canCreateCollection={canManageWorkspace}
                        onCreateCollection={() => openCreate({ kind: 'collection' })}
                        docs={docs}
                        docsLoading={docsLoading}
                        docsError={docsError}
                        onRetryDocs={() => setDocsVersion((version) => version + 1)}
                        canCreateDoc={canEditWorkspace}
                        onCreateDoc={() => openCreate({ kind: 'doc' })}
                        selection={selection}
                        onSelect={handleSelect}
                        onCreateFolder={(collectionId, parentFolderId) =>
                            openCreate({ kind: 'folder', collectionId, parentFolderId })
                        }
                        onCreateRequest={(collectionId, folderId) =>
                            openCreate({ kind: 'request', collectionId, folderId })
                        }
                        onDeleteCollection={(collection) => handleDeleteTreeNode('collection', collection)}
                        onDeleteFolder={(folder) => handleDeleteTreeNode('folder', folder)}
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
                                onSaved={() => {
                                    setTreeVersion((version) => version + 1);
                                    setDetailVersion((version) => version + 1);
                                }}
                                onExecute={handleExecute}
                                executing={executing}
                                updateRequest={(requestId, input) =>
                                    portalApiWorkspace.updateRequest(projectId, requestId, input)
                                }
                                onShare={
                                    requestCollection
                                        ? () =>
                                              setShareTarget({
                                                  scope: 'collections',
                                                  id: requestCollection.id,
                                                  name: requestCollection.name,
                                                  myAccess: requestCollection.myAccess,
                                                  notice: 'Requests inherit access from their collection, so sharing happens there.',
                                              })
                                        : undefined
                                }
                                shareDisabledReason={
                                    requestCollection && !hasApiAccess(requestCollection.myAccess, 'manage')
                                        ? 'Manage access on the collection is required to share this request'
                                        : undefined
                                }
                                onDelete={
                                    hasApiAccess(requestAccess, 'manage') ? handleDeleteSelection : undefined
                                }
                                deleting={deletingSelection}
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
                                                <button
                                                    type="button"
                                                    onClick={() => setNodeTab('access')}
                                                    disabled={!canManagePortalAccess}
                                                    title={
                                                        canManagePortalAccess
                                                            ? `Share this ${selectedTreeNode.kind}`
                                                            : 'Manage access is required to share'
                                                    }
                                                    aria-disabled={!canManagePortalAccess}
                                                    className="ent-button-secondary ml-auto inline-flex items-center gap-1.5 !px-2.5 !py-1.5 text-[9px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                                                >
                                                    {canManagePortalAccess ? (
                                                        <Share2 size={11} aria-hidden="true" />
                                                    ) : (
                                                        <Lock size={11} aria-hidden="true" />
                                                    )}
                                                    Share
                                                </button>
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
                                                <Lock size={11} aria-hidden="true" />
                                                {hasApiAccess(selectedTreeNode.node.myAccess, 'edit')
                                                    ? 'Edit access on this item'
                                                    : 'View-only access'}
                                            </p>
                                            {hasApiAccess(selectedTreeNode.node.myAccess, 'manage') && (
                                                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                                                    <button
                                                        type="button"
                                                        onClick={handleDeleteSelection}
                                                        disabled={deletingSelection}
                                                        className="ent-button-danger inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                                                    >
                                                        {deletingSelection ? (
                                                            <LoadingSpinner size="sm" />
                                                        ) : (
                                                            <Trash2 size={12} aria-hidden="true" />
                                                        )}
                                                        Delete {selectedTreeNode.kind}
                                                    </button>
                                                </div>
                                            )}
                                        </section>

                                        <MarkdownDocPanel
                                            title={`${selectedTreeNode.kind === 'collection' ? 'Collection' : 'Folder'} documentation`}
                                            markdown=""
                                            canEdit={hasApiAccess(selectedTreeNode.node.myAccess, 'edit')}
                                            onSave={async (next) => {
                                                if (selectedTreeNode.kind === 'collection') {
                                                    await portalApiWorkspace.updateCollection(
                                                        projectId,
                                                        selectedTreeNode.node.id,
                                                        { documentation: next }
                                                    );
                                                } else {
                                                    await portalApiWorkspace.updateFolder(
                                                        projectId,
                                                        selectedTreeNode.node.id,
                                                        { documentation: next }
                                                    );
                                                }
                                                toast.success('Documentation saved');
                                            }}
                                            emptyLabel="No documentation loaded."
                                            notice="The tree endpoint does not return existing documentation, so this editor starts blank. Saving replaces the stored documentation."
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
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <h2 className="flex items-center gap-2 text-lg font-black tracking-tight text-slate-900">
                                                <FileText size={16} className="text-primary-500" aria-hidden="true" />
                                                {docDetail?.title ?? 'Documentation'}
                                            </h2>
                                            <p className="mt-1 flex flex-wrap items-center gap-2 text-[10px] font-black uppercase tracking-widest text-slate-400">
                                                Shared documentation
                                                {docAccess && <AccessBadge level={docAccess} compact />}
                                            </p>
                                        </div>
                                        <div className="flex flex-col items-end gap-1">
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        selection?.kind === 'doc' &&
                                                        setShareTarget({
                                                            scope: 'docs',
                                                            id: selection.id,
                                                            name: docDetail?.title ?? 'Documentation',
                                                            myAccess: effectiveDocAccess ?? 'view',
                                                        })
                                                    }
                                                    disabled={!canShareDoc}
                                                    title={
                                                        canShareDoc
                                                            ? 'Share this documentation page'
                                                            : 'Manage access is required to share this doc'
                                                    }
                                                    aria-disabled={!canShareDoc}
                                                    className="ent-button-secondary inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                                                >
                                                    {canShareDoc ? (
                                                        <Share2 size={12} aria-hidden="true" />
                                                    ) : (
                                                        <Lock size={12} aria-hidden="true" />
                                                    )}
                                                    Share
                                                </button>
                                                {hasApiAccess(effectiveDocAccess, 'manage') && (
                                                    <button
                                                        type="button"
                                                        onClick={handleDeleteSelection}
                                                        disabled={deletingSelection}
                                                        aria-label="Delete this doc"
                                                        className="ent-button-danger inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                                                    >
                                                        {deletingSelection ? (
                                                            <LoadingSpinner size="sm" />
                                                        ) : (
                                                            <Trash2 size={12} aria-hidden="true" />
                                                        )}
                                                        Delete
                                                    </button>
                                                )}
                                            </div>
                                            {!canShareDoc && (
                                                <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                                                    Manage access needed
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </section>
                                <MarkdownDocPanel
                                    title="Content"
                                    markdown={docDetail?.content ?? ''}
                                    canEdit={canEditDoc}
                                    onSave={handleSaveDoc}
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

            <EnvironmentPanel
                api={environmentApi}
                canEdit={canEditWorkspace}
                canManage={canManageWorkspace}
            />

            {/* Share dialog: doc grants, or the collection owning a request */}
            <Dialog
                isOpen={Boolean(shareTarget)}
                onClose={() => setShareTarget(null)}
                title={shareTarget ? `Share “${shareTarget.name}”` : 'Share'}
                maxWidth="2xl"
            >
                {shareTarget && (
                    <>
                        {shareTarget.notice && (
                            <p className="mb-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-medium text-slate-600">
                                {shareTarget.notice}
                            </p>
                        )}
                        <AccessPanel
                            projectId={projectId}
                            scope={shareTarget.scope}
                            targetId={shareTarget.id}
                            targetName={shareTarget.name}
                            myAccess={shareTarget.myAccess}
                            api={portalAccessApi}
                        />
                    </>
                )}
            </Dialog>

            {/* Create dialog (level-gated entry points above) */}
            <Dialog
                isOpen={Boolean(createTarget)}
                onClose={() => setCreateTarget(null)}
                title={createTarget ? CREATE_TITLES[createTarget.kind] : 'Create'}
                maxWidth="md"
            >
                {createTarget && (
                    <div className="space-y-3">
                        <div>
                            <label htmlFor="portal-api-create-name" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                                Name <span className="text-rose-500" aria-hidden="true">*</span>
                            </label>
                            <input
                                id="portal-api-create-name"
                                type="text"
                                value={createName}
                                onChange={(event) => {
                                    setCreateName(event.target.value);
                                    setCreateError(null);
                                }}
                                autoFocus
                                aria-invalid={createError === 'Name is required' ? true : undefined}
                                aria-describedby={createError ? 'portal-api-create-error' : undefined}
                                className="ent-input w-full text-sm"
                            />
                        </div>

                        {(createTarget.kind === 'collection' || createTarget.kind === 'folder') && (
                            <div>
                                <label htmlFor="portal-api-create-description" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                                    Description
                                </label>
                                <input
                                    id="portal-api-create-description"
                                    type="text"
                                    value={createDescription}
                                    onChange={(event) => setCreateDescription(event.target.value)}
                                    className="ent-input w-full text-sm"
                                />
                            </div>
                        )}

                        {createTarget.kind === 'request' && (
                            <>
                                <div>
                                    <label htmlFor="portal-api-create-method" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                                        Method
                                    </label>
                                    <Select
                                        id="portal-api-create-method"
                                        value={createMethod}
                                        onChange={(event) => setCreateMethod(event.target.value)}
                                    >
                                        {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((candidate) => (
                                            <option key={candidate} value={candidate}>{candidate}</option>
                                        ))}
                                    </Select>
                                </div>
                                <div>
                                    <label htmlFor="portal-api-create-url" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                                        URL
                                    </label>
                                    <input
                                        id="portal-api-create-url"
                                        type="text"
                                        value={createUrl}
                                        onChange={(event) => setCreateUrl(event.target.value)}
                                        placeholder="{{baseUrl}}/v1/resource"
                                        className="ent-input w-full font-mono text-xs"
                                    />
                                </div>
                            </>
                        )}

                        {createError && (
                            <p id="portal-api-create-error" className="text-xs font-medium text-rose-600" role="alert">
                                {createError}
                            </p>
                        )}

                        <div className="flex items-center justify-end gap-2 pt-1">
                            <button
                                type="button"
                                onClick={() => setCreateTarget(null)}
                                disabled={creating}
                                className="ent-button-secondary !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:opacity-60"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={handleCreate}
                                disabled={creating}
                                className="ent-button-primary inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                {creating ? <LoadingSpinner size="sm" /> : <Plus size={12} aria-hidden="true" />}
                                Create
                            </button>
                        </div>
                    </div>
                )}
            </Dialog>
        </div>
    );
}

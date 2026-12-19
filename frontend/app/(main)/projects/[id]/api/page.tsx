'use client';

/**
 * Project → API Workspace (Phase A8, part 1).
 *
 * Left: collections tree (collections → nested folders → requests) + standalone
 * docs tree. Right: request editor / response viewer, collection-folder details
 * with documentation, or a standalone doc.
 *
 * Backend phases still landing: request detail + docs (A5), execution (A4),
 * environments (A3), import/export (A7). Missing endpoints degrade to honest
 * inline notices; nothing is faked.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useParams } from 'next/navigation';
import {
    AlertTriangle, Download, FileText, Plus, Power, RefreshCw, Share2, TerminalSquare, Trash2, Upload,
    Variable, Lock, X,
} from 'lucide-react';
import AccessDenied from '@/components/AccessDenied';
import { AccessPanel } from '@/components/api-workspace/AccessPanel';
import { ApiTreePanel, AccessBadge, findRequestNode, findTreeNode, isIdWithinTreeNode, type ApiTreeSelection } from '@/components/api-workspace/ApiTreePanel';
import { HistoryPanel } from '@/components/api-workspace/HistoryPanel';
import { RequestEditor } from '@/components/api-workspace/RequestEditor';
import { ResponsePanel } from '@/components/api-workspace/ResponsePanel';
import { MarkdownDocPanel } from '@/components/api-workspace/MarkdownView';
import { Dialog } from '@/components/ui/Dialog';
import { Select } from '@/components/ui/Select';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useConfirm } from '@/hooks/useConfirm';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { useToast } from '@/hooks/useToast';
import api from '@/lib/api';
import {
    API_IMPORT_MAX_BYTES, apiErrorMessage, apiWorkspaceApi, environmentVariables, findDocRecord,
    hasApiAccess, httpStatusOf, isMaskedSecret, normalizeImportSummary,
    type ApiAccessLevel, type ApiAccessScope, type ApiCollectionNode, type ApiDocRecord,
    type ApiEnvironmentRecord, type ApiEnvironmentVariable, type ApiExecutionResult,
    type ApiImportSummary, type ApiRequestDetail, type ApiRequestSummary, type ApiTreeFolder,
} from '@/lib/api/api-workspace';

type CreateTarget =
    | { kind: 'collection' }
    | { kind: 'folder'; collectionId: string; parentFolderId?: string }
    | { kind: 'request'; collectionId: string; folderId?: string }
    | { kind: 'doc' };

const CREATE_TITLES: Record<CreateTarget['kind'], string> = {
    collection: 'New collection',
    folder: 'New folder',
    request: 'New request',
    doc: 'New documentation page',
};

interface EnvFormRow {
    id: string;
    key: string;
    value: string;
    secret: boolean;
}

/** Backend validateEnvVariables pattern (letters, digits, underscore; no leading digit). */
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

const nextEnvRowId = () => `env-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
};

export default function ProjectApiWorkspacePage() {
    const params = useParams();
    const projectId = params.id as string;
    const toast = useToast();
    const { confirm } = useConfirm();

    // ------------------------------------------------------------------
    // Project (permissions for project-level mutations)
    // ------------------------------------------------------------------
    const [project, setProject] = useState<any>(null);
    useEffect(() => {
        let cancelled = false;
        api.get(`/projects/${projectId}`)
            .then((res) => { if (!cancelled) setProject(res.data); })
            .catch(() => { if (!cancelled) setProject(null); });
        return () => { cancelled = true; };
    }, [projectId]);
    const { can } = useProjectPermissions(project);
    /** Collection create + standalone doc mutations require project update. */
    const canManageProject = can('settings', 'edit');

    // ------------------------------------------------------------------
    // Collections tree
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
            const data = await apiWorkspaceApi.listCollections(projectId);
            setCollections(Array.isArray(data) ? data : []);
        } catch (error) {
            const status = httpStatusOf(error);
            if (status === 401 || status === 403) setCollectionsDenied(true);
            else setCollectionsError(apiErrorMessage(error, 'Failed to load collections'));
        } finally {
            setCollectionsLoading(false);
        }
    }, [projectId]);

    useEffect(() => { loadCollections(); }, [loadCollections, treeVersion]);

    // ------------------------------------------------------------------
    // Selection
    // ------------------------------------------------------------------
    const [selection, setSelection] = useState<ApiTreeSelection | null>(null);
    /** Right-pane tab for collection/folder selections; Access only renders at manage level. */
    const [nodeTab, setNodeTab] = useState<'overview' | 'access'>('overview');
    /** Share dialog target (doc grants, or the collection owning a request). */
    const [shareTarget, setShareTarget] = useState<{
        scope: ApiAccessScope;
        id: string;
        name: string;
        myAccess: ApiAccessLevel;
        notice?: string;
    } | null>(null);

    const handleSelect = (next: ApiTreeSelection) => {
        setSelection(next);
        setNodeTab('overview');
        setExecution(null);
        setExecutionError(null);
    };

    // ------------------------------------------------------------------
    // Request detail
    // ------------------------------------------------------------------
    const [detail, setDetail] = useState<ApiRequestDetail | null>(null);
    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState<string | null>(null);
    const [detailVersion, setDetailVersion] = useState(0);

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
        apiWorkspaceApi.getRequest(selection.id)
            .then((data) => { if (!cancelled) setDetail(data); })
            .catch((error) => {
                if (cancelled) return;
                const status = httpStatusOf(error);
                setDetailError(
                    status === 404
                        ? 'The request detail endpoint is not available yet (Phase A5 in progress). You can still send the saved request.'
                        : apiErrorMessage(error, 'Failed to load request')
                );
            })
            .finally(() => { if (!cancelled) setDetailLoading(false); });
        return () => { cancelled = true; };
    }, [selection, detailVersion]);

    const requestEntry = selection?.kind === 'request' ? findRequestNode(collections, selection.id) : null;
    /** Collection that owns the selected request (request ACL is inherited from it). */
    const requestCollection = requestEntry
        ? collections.find((collection) => collection.id === requestEntry.collectionId) ?? null
        : null;
    // Guard against a stale detail from the previously selected request.
    const activeDetail =
        detail && selection?.kind === 'request' && detail.id === selection.id ? detail : null;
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

    const handleRequestSaved = () => {
        setTreeVersion((version) => version + 1);
        setDetailVersion((version) => version + 1);
    };

    // ------------------------------------------------------------------
    // Execution
    // ------------------------------------------------------------------
    const [execution, setExecution] = useState<ApiExecutionResult | null>(null);
    const [executing, setExecuting] = useState(false);
    const [executionError, setExecutionError] = useState<string | null>(null);
    /** Bumped after every Send so the history panel refetches. */
    const [historyVersion, setHistoryVersion] = useState(0);

    const executeRequestById = useCallback(async (requestId: string) => {
        setExecuting(true);
        setExecutionError(null);
        try {
            const result = await apiWorkspaceApi.execute({ requestId });
            setExecution(result);
        } catch (error) {
            const status = httpStatusOf(error);
            const message = apiErrorMessage(error, 'Execution failed');
            setExecution(null);
            setExecutionError(
                status === 404
                    ? `${message} The execution engine (Phase A4) is not available yet.`
                    : message
            );
            toast.error(status === 404 ? 'Execution engine is not available yet' : 'Execution failed');
        } finally {
            setExecuting(false);
            setHistoryVersion((version) => version + 1);
        }
    }, [toast]);

    const handleExecute = () => {
        if (selection?.kind !== 'request') return;
        void executeRequestById(selection.id);
    };

    const fetchHistory = useCallback(() => apiWorkspaceApi.listHistory(projectId), [projectId]);

    // ------------------------------------------------------------------
    // Standalone docs
    // ------------------------------------------------------------------
    const [docs, setDocs] = useState<ApiDocRecord[]>([]);
    const [docsLoading, setDocsLoading] = useState(true);
    const [docsError, setDocsError] = useState<string | null>(null);
    const [docsVersion, setDocsVersion] = useState(0);

    const loadDocs = useCallback(async () => {
        setDocsLoading(true);
        setDocsError(null);
        try {
            const data = await apiWorkspaceApi.listDocs(projectId);
            setDocs(Array.isArray(data) ? data : []);
        } catch (error) {
            setDocs([]);
            const status = httpStatusOf(error);
            setDocsError(
                status === 404
                    ? 'Docs endpoint is not available yet (Phase A5 in progress).'
                    : apiErrorMessage(error, 'Failed to load docs')
            );
        } finally {
            setDocsLoading(false);
        }
    }, [projectId]);

    useEffect(() => { loadDocs(); }, [loadDocs, docsVersion]);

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
        apiWorkspaceApi.getDoc(selection.id)
            .then((data) => { if (!cancelled) setDocDetail(data); })
            .catch((error) => {
                if (cancelled) return;
                const status = httpStatusOf(error);
                const fromList = docs.find((doc) => doc.id === selection.id) ?? null;
                if (status === 404 && fromList) {
                    // List already carries the row (ApiDoc model) -> use it.
                    setDocDetail(fromList);
                } else {
                    setDocError(
                        status === 404
                            ? 'Doc detail endpoint is not available yet (Phase A5 in progress).'
                            : apiErrorMessage(error, 'Failed to load doc')
                    );
                }
            })
            .finally(() => { if (!cancelled) setDocLoading(false); });
        return () => { cancelled = true; };
        // `docs` only changes when the docs list reloads.
    }, [selection, docs, docVersion]);

    const handleSaveDoc = async (content: string) => {
        if (selection?.kind !== 'doc') return;
        await apiWorkspaceApi.updateDoc(selection.id, { content });
        setDocDetail((previous) => (previous ? { ...previous, content } : previous));
        setDocsVersion((version) => version + 1);
        toast.success('Doc saved');
    };

    const docEntry = selection?.kind === 'doc' ? findDocRecord(docs, selection.id) : null;
    /** Resolved doc level (detail first, then the filtered list row). */
    const docAccess: ApiAccessLevel | null = docDetail?.myAccessLevel ?? docEntry?.myAccessLevel ?? null;
    /** edit content; falls back to the legacy project gate until myAccessLevel is served. */
    const canEditDoc = docAccess ? hasApiAccess(docAccess, 'edit') : canManageProject;
    const canShareDoc = hasApiAccess(docAccess, 'manage');

    // ------------------------------------------------------------------
    // Environments
    // ------------------------------------------------------------------
    const [environments, setEnvironments] = useState<ApiEnvironmentRecord[]>([]);
    const [envLoading, setEnvLoading] = useState(true);
    const [envError, setEnvError] = useState<string | null>(null);
    const [selectedEnvId, setSelectedEnvId] = useState('');
    const [envDialogOpen, setEnvDialogOpen] = useState(false);
    const [envVersion, setEnvVersion] = useState(0);

    // Environment create/edit form (A3 mutation endpoints are live).
    const [envDialogMode, setEnvDialogMode] = useState<'view' | 'create' | 'edit'>('view');
    const [envFormName, setEnvFormName] = useState('');
    const [envFormRows, setEnvFormRows] = useState<EnvFormRow[]>([]);
    const [envFormError, setEnvFormError] = useState<string | null>(null);
    const [envSaving, setEnvSaving] = useState(false);
    /** In-flight activate/delete action for the variables dialog. */
    const [envAction, setEnvAction] = useState<'activate' | 'delete' | null>(null);

    useEffect(() => {
        let cancelled = false;
        setEnvLoading(true);
        setEnvError(null);
        apiWorkspaceApi.listEnvironments(projectId)
            .then((data) => {
                if (cancelled) return;
                const list = Array.isArray(data) ? data : [];
                setEnvironments(list);
                const active = list.find((environment) => environment.isActive);
                if (active) setSelectedEnvId((previous) => previous || active.id);
            })
            .catch((error) => {
                if (cancelled) return;
                setEnvironments([]);
                const status = httpStatusOf(error);
                setEnvError(
                    status === 404
                        ? 'Environments endpoint is not available yet (Phase A3 in progress).'
                        : apiErrorMessage(error, 'Failed to load environments')
                );
            })
            .finally(() => { if (!cancelled) setEnvLoading(false); });
        return () => { cancelled = true; };
    }, [projectId, envVersion]);

    const selectedEnvironment = environments.find((environment) => environment.id === selectedEnvId) ?? null;
    const selectedEnvironmentVariables = useMemo(
        () => environmentVariables(selectedEnvironment),
        [selectedEnvironment]
    );
    const environmentOptions = environments.map((environment) => ({
        label: environment.name,
        value: environment.id,
        description: `${environmentVariables(environment).length} variables${environment.isActive ? ' · active' : ''}`,
    }));

    const openEnvDialog = () => {
        setEnvDialogMode('view');
        setEnvFormError(null);
        setEnvDialogOpen(true);
    };

    const startCreateEnvironment = () => {
        setEnvFormName('');
        setEnvFormRows([{ id: nextEnvRowId(), key: '', value: '', secret: false }]);
        setEnvFormError(null);
        setEnvDialogMode('create');
    };

    const startEditEnvironment = () => {
        if (!selectedEnvironment) return;
        setEnvFormName(selectedEnvironment.name);
        setEnvFormRows(
            selectedEnvironmentVariables.map((variable) => ({
                id: nextEnvRowId(),
                key: variable.key,
                value: variable.value,
                secret: Boolean(variable.secret),
            }))
        );
        setEnvFormError(null);
        setEnvDialogMode('edit');
    };

    const updateEnvRow = (id: string, patch: Partial<Omit<EnvFormRow, 'id'>>) => {
        setEnvFormRows((rows) =>
            rows.map((row) => {
                if (row.id !== id) return row;
                const next = { ...row, ...patch };
                // Never persist the mask sentinel as a literal when secrecy is turned off.
                if (patch.secret === false && isMaskedSecret(next.value)) next.value = '';
                return next;
            })
        );
        setEnvFormError(null);
    };

    const handleSaveEnvironment = async () => {
        const name = envFormName.trim();
        if (!name) {
            setEnvFormError('Environment name is required');
            return;
        }
        const variables: ApiEnvironmentVariable[] = envFormRows.map((row) => ({
            key: row.key.trim(),
            value: row.value,
            secret: row.secret,
        }));
        if (variables.some((variable) => !variable.key)) {
            setEnvFormError('Every variable needs a key');
            return;
        }
        if (variables.some((variable) => !ENV_KEY_PATTERN.test(variable.key))) {
            setEnvFormError('Keys may only contain letters, digits and underscores, and cannot start with a digit');
            return;
        }
        const keys = variables.map((variable) => variable.key);
        if (new Set(keys).size !== keys.length) {
            setEnvFormError('Variable keys must be unique');
            return;
        }

        setEnvSaving(true);
        setEnvFormError(null);
        try {
            const saved =
                envDialogMode === 'create'
                    ? await apiWorkspaceApi.createEnvironment(projectId, { name, variables })
                    : selectedEnvironment
                    ? await apiWorkspaceApi.updateEnvironment(selectedEnvironment.id, { name, variables })
                    : null;
            if (!saved) return;
            setSelectedEnvId(saved.id);
            // Show the saved row immediately; the version bump reconciles with the server list.
            setEnvironments((previous) => [
                ...previous.filter((environment) => environment.id !== saved.id),
                saved,
            ]);
            setEnvVersion((version) => version + 1);
            setEnvDialogMode('view');
            toast.success(envDialogMode === 'create' ? 'Environment created' : 'Environment saved');
        } catch (error) {
            setEnvFormError(apiErrorMessage(error, 'Failed to save environment'));
        } finally {
            setEnvSaving(false);
        }
    };

    const handleActivateEnvironment = async () => {
        if (!selectedEnvironment || envAction) return;
        setEnvAction('activate');
        try {
            await apiWorkspaceApi.activateEnvironment(selectedEnvironment.id);
            setEnvironments((previous) =>
                previous.map((environment) => ({
                    ...environment,
                    isActive: environment.id === selectedEnvironment.id,
                }))
            );
            setEnvVersion((version) => version + 1);
            toast.success(`${selectedEnvironment.name} is now the active environment`);
        } catch (error) {
            toast.error(apiErrorMessage(error, 'Failed to activate environment'));
        } finally {
            setEnvAction(null);
        }
    };

    const handleDeleteEnvironment = async () => {
        if (!selectedEnvironment || envAction) return;
        const approved = await confirm({
            title: 'Delete environment',
            message: `Delete "${selectedEnvironment.name}"? Its variables (including secrets) are removed permanently.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!approved) return;
        setEnvAction('delete');
        try {
            await apiWorkspaceApi.deleteEnvironment(selectedEnvironment.id);
            setSelectedEnvId('');
            setEnvVersion((version) => version + 1);
            toast.success('Environment deleted');
        } catch (error) {
            toast.error(apiErrorMessage(error, 'Failed to delete environment'));
        } finally {
            setEnvAction(null);
        }
    };

    // ------------------------------------------------------------------
    // Node docs (collection/folder documentation)
    // ------------------------------------------------------------------
    const [savedNodeDocs, setSavedNodeDocs] = useState<Record<string, string>>({});

    const selectedTreeNode =
        selection && (selection.kind === 'collection' || selection.kind === 'folder')
            ? findTreeNode(collections, selection.id)
            : null;
    /** Access tab is manage-level only (grant matrix is read/write for managers). */
    const canManageAccess = selectedTreeNode
        ? hasApiAccess(selectedTreeNode.node.myAccess, 'manage')
        : false;
    const nodeDocsKey = selection && (selection.kind === 'collection' || selection.kind === 'folder')
        ? `${selection.kind}:${selection.id}`
        : '';

    const handleSaveNodeDocs = async (next: string) => {
        if (!selection) return;
        if (selection.kind === 'collection') {
            await apiWorkspaceApi.updateCollection(selection.id, { documentation: next });
        } else if (selection.kind === 'folder') {
            await apiWorkspaceApi.updateFolder(selection.id, { documentation: next });
        } else {
            return;
        }
        setSavedNodeDocs((previous) => ({ ...previous, [nodeDocsKey]: next }));
        toast.success('Documentation saved');
    };

    // ------------------------------------------------------------------
    // Create dialog
    // ------------------------------------------------------------------
    const [createTarget, setCreateTarget] = useState<CreateTarget | null>(null);
    const [createName, setCreateName] = useState('');
    const [createDescription, setCreateDescription] = useState('');
    const [createMethod, setCreateMethod] = useState('GET');
    const [createUrl, setCreateUrl] = useState('');
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState<string | null>(null);

    const openCreate = (target: CreateTarget) => {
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
                const created = await apiWorkspaceApi.createCollection(projectId, {
                    name,
                    description: createDescription.trim() || undefined,
                });
                setTreeVersion((version) => version + 1);
                handleSelect({ kind: 'collection', id: created.id });
            } else if (createTarget.kind === 'folder') {
                const created = await apiWorkspaceApi.createFolder(createTarget.collectionId, {
                    name,
                    parentId: createTarget.parentFolderId ?? null,
                    description: createDescription.trim() || undefined,
                });
                setTreeVersion((version) => version + 1);
                handleSelect({ kind: 'folder', id: created.id });
            } else if (createTarget.kind === 'request') {
                const created = await apiWorkspaceApi.createRequest(createTarget.collectionId, {
                    name,
                    folderId: createTarget.folderId ?? null,
                    method: createMethod,
                    url: createUrl,
                });
                setTreeVersion((version) => version + 1);
                handleSelect({ kind: 'request', id: created.id });
            } else {
                const created = await apiWorkspaceApi.createDoc(projectId, { title: name, content: '' });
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
    // Delete collection / folder (manage-level tree rows)
    // ------------------------------------------------------------------
    const handleDeleteCollection = async (collection: ApiCollectionNode) => {
        const approved = await confirm({
            title: 'Delete collection',
            message: `Delete "${collection.name}"? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!approved) return;
        try {
            try {
                await apiWorkspaceApi.deleteCollection(collection.id);
            } catch (error) {
                if (httpStatusOf(error) !== 409) throw error;
                const forced = await confirm({
                    title: 'Collection is not empty',
                    message: `${apiErrorMessage(error, 'Collection is not empty')} Force delete will permanently remove every folder and request inside.`,
                    type: 'danger',
                    confirmText: 'Force delete',
                });
                if (!forced) return;
                await apiWorkspaceApi.deleteCollection(collection.id, true);
            }
            setSelection((current) => (current && isIdWithinTreeNode(collection, current.id) ? null : current));
            setTreeVersion((version) => version + 1);
            toast.success('Collection deleted');
        } catch (error) {
            toast.error(apiErrorMessage(error, 'Failed to delete collection'));
        }
    };

    const handleDeleteFolder = async (folder: ApiTreeFolder) => {
        const approved = await confirm({
            title: 'Delete folder',
            message: `Delete "${folder.name}"? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!approved) return;
        try {
            try {
                await apiWorkspaceApi.deleteFolder(folder.id);
            } catch (error) {
                if (httpStatusOf(error) !== 409) throw error;
                const forced = await confirm({
                    title: 'Folder is not empty',
                    message: `${apiErrorMessage(error, 'Folder is not empty')} Force delete will permanently remove every request and subfolder inside.`,
                    type: 'danger',
                    confirmText: 'Force delete',
                });
                if (!forced) return;
                await apiWorkspaceApi.deleteFolder(folder.id, true);
            }
            setSelection((current) => (current && isIdWithinTreeNode(folder, current.id) ? null : current));
            setTreeVersion((version) => version + 1);
            toast.success('Folder deleted');
        } catch (error) {
            toast.error(apiErrorMessage(error, 'Failed to delete folder'));
        }
    };

    // ------------------------------------------------------------------
    // Postman import / export (A7)
    // ------------------------------------------------------------------
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [importing, setImporting] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [ioError, setIoError] = useState<string | null>(null);
    const [importSummary, setImportSummary] = useState<ApiImportSummary | null>(null);
    const [importDialogOpen, setImportDialogOpen] = useState(false);

    /** Whole-collection export target resolved from the current selection. */
    const exportTarget = useMemo(() => {
        if (!selection) return null;
        const collectionFor = (collectionId: string) =>
            collections.find((collection) => collection.id === collectionId) ?? null;
        if (selection.kind === 'collection') {
            const collection = collectionFor(selection.id);
            return collection ? { id: collection.id, name: collection.name, access: collection.myAccess } : null;
        }
        if (selection.kind === 'folder') {
            const found = findTreeNode(collections, selection.id);
            const collection = found ? collectionFor(found.collectionId) : null;
            return collection ? { id: collection.id, name: collection.name, access: collection.myAccess } : null;
        }
        if (selection.kind === 'request') {
            const found = findRequestNode(collections, selection.id);
            const collection = found ? collectionFor(found.collectionId) : null;
            return collection ? { id: collection.id, name: collection.name, access: collection.myAccess } : null;
        }
        return null;
    }, [selection, collections]);

    const canExport =
        Boolean(exportTarget) &&
        (canManageProject || (exportTarget ? hasApiAccess(exportTarget.access, 'manage') : false));

    const handleExport = async () => {
        if (!exportTarget || !canExport || exporting) return;
        setExporting(true);
        setIoError(null);
        try {
            const { blob, filename } = await apiWorkspaceApi.exportPostman(projectId, exportTarget.id);
            const fallback = `${exportTarget.name.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'collection'}.postman_collection.json`;
            downloadBlob(blob, filename || fallback);
            toast.success('Collection exported');
        } catch (error) {
            setIoError(apiErrorMessage(error, 'Failed to export collection'));
        } finally {
            setExporting(false);
        }
    };

    const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        if (file.size > API_IMPORT_MAX_BYTES) {
            setIoError('Import file must be 5MB or smaller.');
            return;
        }
        setImporting(true);
        setIoError(null);
        try {
            const result = await apiWorkspaceApi.importPostman(projectId, file);
            setImportSummary(normalizeImportSummary(result));
            setImportDialogOpen(true);
            setTreeVersion((version) => version + 1);
            toast.success('Postman collection imported');
        } catch (error) {
            setIoError(apiErrorMessage(error, 'Failed to import collection'));
        } finally {
            setImporting(false);
        }
    };

    // ------------------------------------------------------------------
    // Render
    // ------------------------------------------------------------------
    if (collectionsDenied) return <AccessDenied />;

    return (
        <div className="space-y-4">
            <PageHeader
                title="API Workspace"
                subtitle="Collections, requests, docs and environments for this project"
                icon={TerminalSquare}
                actions={
                    <>
                        <div className="w-44">
                            <CustomSelect
                                options={environmentOptions}
                                value={selectedEnvId}
                                onChange={setSelectedEnvId}
                                placeholder={
                                    envLoading
                                        ? 'Loading environments…'
                                        : envError
                                        ? 'Environments unavailable'
                                        : 'No environment'
                                }
                                disabled={envLoading || Boolean(envError)}
                                searchable={false}
                                leftIcon={<Variable size={13} aria-hidden="true" />}
                            />
                        </div>
                        {(selectedEnvironment || canManageProject) && (
                            <button
                                type="button"
                                onClick={openEnvDialog}
                                className="ent-button-secondary inline-flex items-center gap-1.5 !px-3 !py-2 text-[10px] font-black uppercase tracking-wider"
                            >
                                Variables
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={!canManageProject || importing}
                            title={
                                canManageProject
                                    ? 'Import a Postman collection (JSON)'
                                    : 'Manager access is required to import collections'
                            }
                            aria-disabled={!canManageProject || importing}
                            className="ent-button-secondary inline-flex items-center gap-1.5 !px-3 !py-2 text-[10px] font-black uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {importing ? <LoadingSpinner size="sm" /> : <Upload size={12} aria-hidden="true" />} Import
                        </button>
                        <button
                            type="button"
                            onClick={handleExport}
                            disabled={!canExport || exporting}
                            title={
                                !exportTarget
                                    ? 'Select a collection to export'
                                    : canExport
                                    ? `Export ${exportTarget.name} as a Postman collection`
                                    : 'You need manage access on this collection to export it'
                            }
                            aria-disabled={!canExport || exporting}
                            aria-busy={exporting}
                            className="ent-button-secondary inline-flex items-center gap-1.5 !px-3 !py-2 text-[10px] font-black uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {exporting ? <LoadingSpinner size="sm" /> : <Download size={12} aria-hidden="true" />}
                            {exporting ? 'Exporting…' : 'Export'}
                        </button>
                    </>
                }
            />

            <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={handleImportFile}
                aria-label="Import Postman collection JSON"
            />

            {ioError && (
                <div
                    role="alert"
                    className="flex items-start justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 px-4 py-3"
                >
                    <p className="text-xs font-medium text-rose-600">{ioError}</p>
                    <button
                        type="button"
                        onClick={() => setIoError(null)}
                        aria-label="Dismiss import/export error"
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-rose-500 hover:bg-rose-100 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                    >
                        <X size={13} aria-hidden="true" />
                    </button>
                </div>
            )}

            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)]">
                <div className="lg:sticky lg:top-6">
                    <ApiTreePanel
                        collections={collections}
                        loading={collectionsLoading}
                        error={collectionsError}
                        onRetry={() => setTreeVersion((version) => version + 1)}
                        canCreateCollection={canManageProject}
                        onCreateCollection={() => openCreate({ kind: 'collection' })}
                        docs={docs}
                        docsLoading={docsLoading}
                        docsError={docsError}
                        onRetryDocs={() => setDocsVersion((version) => version + 1)}
                        canCreateDoc={canManageProject}
                        onCreateDoc={() => openCreate({ kind: 'doc' })}
                        selection={selection}
                        onSelect={handleSelect}
                        onCreateFolder={(collectionId, parentFolderId) =>
                            openCreate({ kind: 'folder', collectionId, parentFolderId })
                        }
                        onCreateRequest={(collectionId, folderId) =>
                            openCreate({ kind: 'request', collectionId, folderId })
                        }
                        onDeleteCollection={handleDeleteCollection}
                        onDeleteFolder={handleDeleteFolder}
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
                                onSaved={handleRequestSaved}
                                onExecute={handleExecute}
                                executing={executing}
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
                                canRerun={hasApiAccess(requestAccess, 'execute')}
                                rerunning={executing}
                            />
                        </>
                    )}

                    {selection && (selection.kind === 'collection' || selection.kind === 'folder') && selectedTreeNode && (
                        <>
                            <div
                                role="tablist"
                                aria-label={`${selectedTreeNode.kind} workspace sections`}
                                className="flex flex-wrap items-center gap-1 border-b border-slate-100 pb-1"
                            >
                                {[
                                    { id: 'overview' as const, label: 'Overview' },
                                    ...(canManageAccess ? [{ id: 'access' as const, label: 'Access' }] : []),
                                ].map((tab) => {
                                    const active = nodeTab === tab.id;
                                    return (
                                        <button
                                            key={tab.id}
                                            id={`api-node-tab-${tab.id}`}
                                            type="button"
                                            role="tab"
                                            aria-selected={active}
                                            aria-controls="api-node-panel"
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

                            <div
                                id="api-node-panel"
                                role="tabpanel"
                                aria-labelledby={`api-node-tab-${nodeTab === 'access' && canManageAccess ? 'access' : 'overview'}`}
                                className="space-y-4"
                            >
                                {nodeTab === 'access' && canManageAccess ? (
                                    <AccessPanel
                                        projectId={projectId}
                                        scope={selection.kind === 'collection' ? 'collections' : 'folders'}
                                        targetId={selectedTreeNode.node.id}
                                        targetName={selectedTreeNode.node.name}
                                        myAccess={selectedTreeNode.node.myAccess}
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
                                                    disabled={!canManageAccess}
                                                    title={
                                                        canManageAccess
                                                            ? `Share this ${selectedTreeNode.kind}`
                                                            : 'Manage access is required to share'
                                                    }
                                                    aria-disabled={!canManageAccess}
                                                    className="ent-button-secondary ml-auto inline-flex items-center gap-1.5 !px-2.5 !py-1.5 text-[9px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                                                >
                                                    {canManageAccess ? (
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
                                                    <dd className="mt-0.5 text-sm tabular-nums text-slate-700">{selectedTreeNode.node.folders.length}</dd>
                                                </div>
                                                <div>
                                                    <dt>Requests</dt>
                                                    <dd className="mt-0.5 text-sm tabular-nums text-slate-700">{selectedTreeNode.node.requests.length}</dd>
                                                </div>
                                            </dl>
                                        </section>

                                        <MarkdownDocPanel
                                            title={`${selectedTreeNode.kind === 'collection' ? 'Collection' : 'Folder'} documentation`}
                                            markdown={savedNodeDocs[nodeDocsKey] ?? ''}
                                            canEdit={hasApiAccess(selectedTreeNode.node.myAccess, 'edit')}
                                            onSave={handleSaveNodeDocs}
                                            emptyLabel="No documentation loaded."
                                            notice={
                                                savedNodeDocs[nodeDocsKey] === undefined
                                                    ? 'The tree endpoint does not return existing documentation yet, so this editor starts blank. Saving replaces the stored documentation.'
                                                    : undefined
                                            }
                                        />
                                    </>
                                )}
                            </div>
                        </>
                    )}

                    {selection && (selection.kind === 'collection' || selection.kind === 'folder') && !selectedTreeNode && (
                        collectionsLoading ? (
                            <div className="ent-card flex items-center gap-2 p-5 text-xs font-medium text-slate-500" role="status">
                                <LoadingSpinner size="sm" /> Loading {selection.kind}…
                            </div>
                        ) : (
                            <div className="ent-card p-5" role="alert">
                                <p className="text-xs font-bold text-slate-500">
                                    This {selection.kind} is no longer in the tree (deleted, or your access changed).
                                </p>
                                <button
                                    type="button"
                                    onClick={() => setTreeVersion((version) => version + 1)}
                                    className="mt-2 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-primary-600 hover:text-primary-700"
                                >
                                    <RefreshCw size={11} aria-hidden="true" /> Reload tree
                                </button>
                            </div>
                        )
                    )}

                    {selection?.kind === 'doc' && (
                        docLoading ? (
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
                                                Standalone documentation page
                                                {docAccess && <AccessBadge level={docAccess} compact />}
                                            </p>
                                        </div>
                                        <div className="flex flex-col items-end gap-1">
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    selection?.kind === 'doc' &&
                                                    setShareTarget({
                                                        scope: 'docs',
                                                        id: selection.id,
                                                        name: docDetail?.title ?? 'Documentation',
                                                        myAccess: docAccess ?? 'view',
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
                                    emptyLabel="This doc is empty. Edit to write the first section."
                                />
                            </>
                        )
                    )}

                    {!selection && (
                        <div className="ent-card flex min-h-[420px] flex-col items-center justify-center p-8 text-center">
                            <TerminalSquare size={28} className="mb-3 text-slate-300" aria-hidden="true" />
                            <p className="text-sm font-bold text-slate-500">Select a collection, request or doc</p>
                            <p className="mt-1 max-w-sm text-xs text-slate-400">
                                The tree on the left lists everything you can access. Create a collection to get started.
                            </p>
                        </div>
                    )}
                </div>
            </div>

            {/* Share dialog: doc-level grants, or the collection owning a request */}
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
                        />
                    </>
                )}
            </Dialog>

            {/* Environment variables (secrets masked) + create/edit form (A3) */}
            <Dialog
                isOpen={envDialogOpen}
                onClose={() => setEnvDialogOpen(false)}
                title={
                    envDialogMode === 'create'
                        ? 'New environment'
                        : envDialogMode === 'edit'
                        ? `Edit ${selectedEnvironment?.name ?? 'environment'}`
                        : selectedEnvironment
                        ? `${selectedEnvironment.name} variables`
                        : 'Environment variables'
                }
                maxWidth="lg"
            >
                {envDialogMode === 'view' ? (
                    <>
                        {selectedEnvironment ? (
                            selectedEnvironmentVariables.length === 0 ? (
                                <p className="text-xs font-medium text-slate-400">This environment has no variables.</p>
                            ) : (
                                <div className="ent-table-container max-h-[360px] overflow-auto">
                                    <table className="ent-table w-full text-xs">
                                        <caption className="sr-only">Environment variables</caption>
                                        <thead>
                                            <tr>
                                                <th scope="col" className="text-left">Key</th>
                                                <th scope="col" className="text-left">Value</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {selectedEnvironmentVariables.map((variable, index) => (
                                                <tr key={`${variable.key}-${index}`}>
                                                    <td className="font-mono font-bold text-slate-700">{variable.key}</td>
                                                    <td className="font-mono text-slate-600">
                                                        {variable.secret ? (
                                                            <span className="inline-flex items-center gap-1 text-slate-400">
                                                                <Lock size={11} aria-hidden="true" /> ••••••••
                                                            </span>
                                                        ) : (
                                                            variable.value
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )
                        ) : (
                            <p className="text-xs font-medium text-slate-400">
                                No environment selected. Create one to store variables like <code className="font-mono">baseUrl</code> or API tokens.
                            </p>
                        )}
                        {selectedEnvironment && (
                            <p className="mt-2 inline-flex items-center gap-1.5 text-[9px] font-black uppercase tracking-wider text-slate-400">
                                <span
                                    className={`h-1.5 w-1.5 rounded-full ${selectedEnvironment.isActive ? 'bg-emerald-500' : 'bg-slate-300'}`}
                                    aria-hidden="true"
                                />
                                {selectedEnvironment.isActive ? 'Active environment' : 'Not active'}
                            </p>
                        )}
                        <p className="mt-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Secret values are masked by the server.
                        </p>
                        {canManageProject && (
                            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                                <button
                                    type="button"
                                    onClick={startCreateEnvironment}
                                    className="ent-button-primary inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider"
                                >
                                    <Plus size={12} aria-hidden="true" /> New environment
                                </button>
                                {selectedEnvironment && (
                                    <button
                                        type="button"
                                        onClick={startEditEnvironment}
                                        className="ent-button-secondary inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider"
                                    >
                                        Edit
                                    </button>
                                )}
                                {selectedEnvironment && !selectedEnvironment.isActive && (
                                    <button
                                        type="button"
                                        onClick={handleActivateEnvironment}
                                        disabled={envAction !== null}
                                        className="ent-button-secondary inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                        {envAction === 'activate' ? <LoadingSpinner size="sm" /> : <Power size={12} aria-hidden="true" />}
                                        Activate
                                    </button>
                                )}
                                {selectedEnvironment && (
                                    <button
                                        type="button"
                                        onClick={handleDeleteEnvironment}
                                        disabled={envAction !== null}
                                        className="ent-button-danger inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                        {envAction === 'delete' ? <LoadingSpinner size="sm" /> : <Trash2 size={12} aria-hidden="true" />}
                                        Delete
                                    </button>
                                )}
                            </div>
                        )}
                    </>
                ) : (
                    <div className="space-y-3">
                        <div>
                            <label htmlFor="api-env-name" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                                Environment name <span className="text-rose-500" aria-hidden="true">*</span>
                            </label>
                            <input
                                id="api-env-name"
                                type="text"
                                value={envFormName}
                                autoFocus
                                onChange={(event) => {
                                    setEnvFormName(event.target.value);
                                    setEnvFormError(null);
                                }}
                                aria-invalid={envFormError?.toLowerCase().includes('name') ? true : undefined}
                                aria-describedby={envFormError ? 'api-env-form-error' : undefined}
                                className="ent-input h-9 w-full text-sm"
                            />
                        </div>

                        <div>
                            <div className="mb-1 grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto_auto] items-center gap-2 px-1 text-[9px] font-black uppercase tracking-widest text-slate-400">
                                <span>Key</span>
                                <span>Value</span>
                                <span>Secret</span>
                                <span className="w-8" aria-hidden="true" />
                            </div>
                            <div className="space-y-1.5">
                                {envFormRows.map((row, index) => (
                                    <div key={row.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto_auto] items-center gap-2">
                                        <input
                                            type="text"
                                            value={row.key}
                                            onChange={(event) => updateEnvRow(row.id, { key: event.target.value })}
                                            aria-label={`Variable key, row ${index + 1}`}
                                            placeholder="baseUrl"
                                            className="ent-input h-9 min-w-0 font-mono text-xs"
                                        />
                                        <input
                                            type="text"
                                            value={row.value}
                                            autoComplete="off"
                                            onChange={(event) => updateEnvRow(row.id, { value: event.target.value })}
                                            aria-label={`Variable value, row ${index + 1}`}
                                            placeholder={row.secret ? 'secret value (masked stays hidden)' : 'https://api.example.com'}
                                            className="ent-input h-9 min-w-0 font-mono text-xs"
                                        />
                                        <label className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-slate-500">
                                            <input
                                                type="checkbox"
                                                checked={row.secret}
                                                onChange={(event) => updateEnvRow(row.id, { secret: event.target.checked })}
                                                aria-label={`Mark variable ${index + 1} as secret`}
                                                className="h-3.5 w-3.5 rounded border-slate-300 text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                                            />
                                            Secret
                                        </label>
                                        <button
                                            type="button"
                                            onClick={() => setEnvFormRows((rows) => rows.filter((candidate) => candidate.id !== row.id))}
                                            aria-label={`Remove variable row ${index + 1}`}
                                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                                        >
                                            <Trash2 size={13} aria-hidden="true" />
                                        </button>
                                    </div>
                                ))}
                            </div>
                            <button
                                type="button"
                                onClick={() => setEnvFormRows((rows) => [...rows, { id: nextEnvRowId(), key: '', value: '', secret: false }])}
                                className="mt-2 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1.5 text-[10px] font-black uppercase tracking-wider text-primary-600 transition-colors hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                            >
                                <Plus size={12} aria-hidden="true" /> Add variable
                            </button>
                        </div>

                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Keys: letters, digits, underscore (not starting with a digit) · masked secret values are kept unless you type a new one
                        </p>

                        {envFormError && (
                            <p id="api-env-form-error" className="text-xs font-medium text-rose-600" role="alert">
                                {envFormError}
                            </p>
                        )}

                        <div className="flex items-center justify-end gap-2 pt-1">
                            <button
                                type="button"
                                onClick={() => setEnvDialogMode('view')}
                                disabled={envSaving}
                                className="ent-button-secondary !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:opacity-60"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={handleSaveEnvironment}
                                disabled={envSaving}
                                className="ent-button-primary inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                {envSaving ? <LoadingSpinner size="sm" /> : null}
                                {envDialogMode === 'create' ? 'Create' : 'Save'}
                            </button>
                        </div>
                    </div>
                )}
            </Dialog>

            {/* Postman import summary (A7) */}
            <Dialog
                isOpen={importDialogOpen}
                onClose={() => setImportDialogOpen(false)}
                title="Postman import"
                maxWidth="md"
            >
                {importSummary && (
                    <div className="space-y-3">
                        <p className="text-xs font-medium text-slate-500">
                            The import finished and the tree was refreshed. Counts come from the backend response.
                        </p>
                        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {([
                                { key: 'collections', label: 'Collections' },
                                { key: 'folders', label: 'Folders' },
                                { key: 'requests', label: 'Requests' },
                                { key: 'skipped', label: 'Skipped' },
                            ] as const).map((item) => {
                                const value = importSummary[item.key];
                                if (value === undefined) return null;
                                return (
                                    <div key={item.key} className="rounded-md border border-slate-100 bg-slate-50 px-2.5 py-2">
                                        <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">{item.label}</dt>
                                        <dd className="mt-0.5 text-sm font-black tabular-nums text-slate-800">{value}</dd>
                                    </div>
                                );
                            })}
                        </dl>
                        {importSummary.warnings.length > 0 && (
                            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
                                <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-amber-700">
                                    <AlertTriangle size={12} aria-hidden="true" /> Warnings ({importSummary.warnings.length})
                                </p>
                                <ul className="mt-1 max-h-32 list-disc space-y-0.5 overflow-auto pl-4 text-[11px] font-medium text-amber-800">
                                    {importSummary.warnings.map((warning, index) => (
                                        <li key={index}>{warning}</li>
                                    ))}
                                </ul>
                            </div>
                        )}
                        <details className="text-[11px] text-slate-500">
                            <summary className="cursor-pointer font-bold">Raw response</summary>
                            <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-slate-900 p-3 font-mono text-[10px] text-white">
                                {JSON.stringify(importSummary.raw, null, 2)}
                            </pre>
                        </details>
                        <div className="flex justify-end pt-1">
                            <button
                                type="button"
                                onClick={() => setImportDialogOpen(false)}
                                className="ent-button-secondary !px-3 !py-1.5 text-[10px] uppercase tracking-wider"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                )}
            </Dialog>

            {/* Create dialog */}
            <Dialog
                isOpen={Boolean(createTarget)}
                onClose={() => setCreateTarget(null)}
                title={createTarget ? CREATE_TITLES[createTarget.kind] : 'Create'}
                maxWidth="md"
            >
                {createTarget && (
                    <div className="space-y-3">
                        <div>
                            <label htmlFor="api-create-name" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                                Name <span className="text-rose-500" aria-hidden="true">*</span>
                            </label>
                            <input
                                id="api-create-name"
                                type="text"
                                value={createName}
                                onChange={(event) => {
                                    setCreateName(event.target.value);
                                    setCreateError(null);
                                }}
                                autoFocus
                                aria-invalid={createError === 'Name is required' ? true : undefined}
                                aria-describedby={createError ? 'api-create-error' : undefined}
                                className="ent-input w-full text-sm"
                            />
                        </div>

                        {(createTarget.kind === 'collection' || createTarget.kind === 'folder') && (
                            <div>
                                <label htmlFor="api-create-description" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                                    Description
                                </label>
                                <input
                                    id="api-create-description"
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
                                    <label htmlFor="api-create-method" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                                        Method
                                    </label>
                                    <Select
                                        id="api-create-method"
                                        value={createMethod}
                                        onChange={(event) => setCreateMethod(event.target.value)}
                                    >
                                        {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((candidate) => (
                                            <option key={candidate} value={candidate}>{candidate}</option>
                                        ))}
                                    </Select>
                                </div>
                                <div>
                                    <label htmlFor="api-create-url" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                                        URL
                                    </label>
                                    <input
                                        id="api-create-url"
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
                            <p id="api-create-error" className="text-xs font-medium text-rose-600" role="alert">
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

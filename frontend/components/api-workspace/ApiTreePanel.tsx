'use client';

/**
 * Left panel of the API workspace: collections → nested folders → requests,
 * plus the standalone docs tree. Access badges show the resolved ACL level;
 * create actions are only rendered for edit+ nodes (the server enforces).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
    ChevronDown, ChevronRight, FileText, Folder, FolderOpen, FolderPlus, Lock, Plus, RefreshCw, Trash2,
} from 'lucide-react';
import {
    flattenDocTree, hasApiAccess, type ApiAccessLevel, type ApiCollectionNode, type ApiDocRecord, type ApiTreeFolder,
} from '@/lib/api/api-workspace';

export type ApiTreeSelection =
    | { kind: 'collection'; id: string }
    | { kind: 'folder'; id: string }
    | { kind: 'request'; id: string }
    | { kind: 'doc'; id: string };

const ACCESS_META: Record<ApiAccessLevel, { label: string; className: string; dot: string }> = {
    view: { label: 'View', className: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' },
    execute: { label: 'Run', className: 'bg-sky-50 text-sky-700 border-sky-200', dot: 'bg-sky-500' },
    edit: { label: 'Edit', className: 'bg-amber-50 text-amber-700 border-amber-200', dot: 'bg-amber-500' },
    manage: { label: 'Manage', className: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
};

/** Access badge: token background + dot + text label (never color-only). */
export function AccessBadge({ level, compact = false }: { level: ApiAccessLevel; compact?: boolean }) {
    const meta = ACCESS_META[level] ?? ACCESS_META.view;
    return (
        <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border font-black uppercase tracking-wider ${meta.className} ${
                compact ? 'px-1.5 py-0.5 text-[8px]' : 'px-2 py-0.5 text-[9px]'
            }`}
            title={`Your access: ${meta.label}`}
        >
            {level === 'view' ? (
                <Lock size={9} aria-hidden="true" />
            ) : (
                <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
            )}
            {meta.label}
        </span>
    );
}

const METHOD_CLASS: Record<string, string> = {
    GET: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    POST: 'bg-sky-50 text-sky-700 border-sky-200',
    PUT: 'bg-amber-50 text-amber-700 border-amber-200',
    PATCH: 'bg-violet-50 text-violet-700 border-violet-200',
    DELETE: 'bg-rose-50 text-rose-700 border-rose-200',
};

export function MethodChip({ method }: { method: string }) {
    const upper = (method || 'GET').toUpperCase();
    return (
        <span
            className={`inline-flex min-w-[3.5rem] shrink-0 justify-center rounded border px-1 py-0.5 font-mono text-[9px] font-black uppercase ${
                METHOD_CLASS[upper] ?? 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
        >
            {upper}
        </span>
    );
}

// ---------------------------------------------------------------------------
// Tree helpers
// ---------------------------------------------------------------------------

export interface FoundTreeNode {
    node: ApiTreeFolder;
    kind: 'collection' | 'folder';
    collectionId: string;
}

export function findTreeNode(
    collections: ApiCollectionNode[],
    id: string
): FoundTreeNode | null {
    const walk = (folder: ApiTreeFolder, kind: 'collection' | 'folder', collectionId: string): FoundTreeNode | null => {
        if (folder.id === id) return { node: folder, kind, collectionId };
        for (const child of folder.folders) {
            const found = walk(child, 'folder', collectionId);
            if (found) return found;
        }
        return null;
    };
    for (const collection of collections) {
        const found = walk(collection, 'collection', collection.id);
        if (found) return found;
    }
    return null;
}

/** True when `id` is the node itself, a nested folder, or a request inside it. */
export function isIdWithinTreeNode(node: ApiTreeFolder, id: string): boolean {
    if (node.id === id) return true;
    if (node.requests.some((request) => request.id === id)) return true;
    return node.folders.some((child) => isIdWithinTreeNode(child, id));
}

export function findRequestNode(
    collections: ApiCollectionNode[],
    id: string
): { request: ApiCollectionNode['requests'][number]; collectionId: string; folderId?: string } | null {
    const walkRequests = (
        requests: ApiCollectionNode['requests'],
        collectionId: string,
        folderId?: string
    ) => {
        const request = requests.find((candidate) => candidate.id === id);
        return request ? { request, collectionId, folderId } : null;
    };
    const walk = (folder: ApiTreeFolder, collectionId: string): ReturnType<typeof walkRequests> => {
        const direct = walkRequests(folder.requests, collectionId, folder.id === collectionId ? undefined : folder.id);
        if (direct) return direct;
        for (const child of folder.folders) {
            const found = walk(child, collectionId);
            if (found) return found;
        }
        return null;
    };
    for (const collection of collections) {
        const found = walk(collection, collection.id);
        if (found) return found;
    }
    return null;
}

/**
 * Docs rows are flattened by the shared helper (nested `children` tree ->
 * depth-ordered list); the panel only renders them.
 */

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

function SkeletonRows({ rows = 4 }: { rows?: number }) {
    return (
        <div className="space-y-1.5 p-2" aria-hidden="true">
            {Array.from({ length: rows }).map((_, index) => (
                <div key={index} className="h-7 w-full shimmer rounded" />
            ))}
        </div>
    );
}

function TreeChevron({ expanded, label, onClick }: { expanded: boolean; label: string; onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-label={label}
            aria-expanded={expanded}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
            {expanded ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
        </button>
    );
}

function RowAction({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-label={label}
            title={label}
            className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-100 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
            {children}
        </button>
    );
}

// ---------------------------------------------------------------------------
// Tree rows
// ---------------------------------------------------------------------------

interface TreeRowProps {
    expanded: Set<string>;
    toggleExpanded: (id: string) => void;
    selection: ApiTreeSelection | null;
    onSelect: (selection: ApiTreeSelection) => void;
    onCreateFolder: (collectionId: string, parentFolderId?: string) => void;
    onCreateRequest: (collectionId: string, folderId?: string) => void;
    /** Manage-level delete affordance; omitted on surfaces that cannot delete. */
    onDeleteFolder?: (folder: ApiTreeFolder, collectionId: string) => void;
    /** Portal / read-only surface: hides create affordances even on edit-level nodes. */
    readOnly?: boolean;
}

function RequestRow({
    request, depth, selection, onSelect,
}: {
    request: ApiCollectionNode['requests'][number];
    depth: number;
    selection: ApiTreeSelection | null;
    onSelect: (selection: ApiTreeSelection) => void;
}) {
    const selected = selection?.kind === 'request' && selection.id === request.id;
    return (
        <li role="treeitem" aria-selected={selected}>
            <button
                type="button"
                onClick={() => onSelect({ kind: 'request', id: request.id })}
                style={{ paddingLeft: depth * 14 + 28 }}
                className={`flex w-full items-center gap-2 rounded-md py-1 pr-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                    selected ? 'bg-primary-50 font-bold text-primary-700' : 'text-slate-600 hover:bg-slate-50'
                }`}
            >
                <MethodChip method={request.method} />
                <span className="min-w-0 flex-1 truncate">{request.name}</span>
                <AccessBadge level={request.myAccess} compact />
            </button>
        </li>
    );
}

function FolderRow({
    node, collectionId, depth, expanded, toggleExpanded, selection, onSelect, onCreateFolder, onCreateRequest, onDeleteFolder, readOnly = false,
}: TreeRowProps & { node: ApiTreeFolder; collectionId: string; depth: number }) {
    const selected = selection?.kind === 'folder' && selection.id === node.id;
    const hasChildren = node.folders.length > 0 || node.requests.length > 0;
    const isExpanded = expanded.has(node.id);
    const canEdit = !readOnly && hasApiAccess(node.myAccess, 'edit');
    const canDelete = !readOnly && Boolean(onDeleteFolder) && hasApiAccess(node.myAccess, 'manage');

    return (
        <li role="treeitem" aria-expanded={hasChildren ? isExpanded : undefined} aria-selected={selected}>
            <div className="group flex items-center gap-1 pr-2" style={{ paddingLeft: depth * 14 + 8 }}>
                {hasChildren ? (
                    <TreeChevron
                        expanded={isExpanded}
                        label={`${isExpanded ? 'Collapse' : 'Expand'} ${node.name}`}
                        onClick={() => toggleExpanded(node.id)}
                    />
                ) : (
                    <span className="h-5 w-5 shrink-0" aria-hidden="true" />
                )}
                <button
                    type="button"
                    onClick={() => onSelect({ kind: 'folder', id: node.id })}
                    className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                        selected ? 'bg-primary-50 font-bold text-primary-700' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                >
                    {isExpanded && hasChildren ? (
                        <FolderOpen size={13} className="shrink-0 text-amber-500" aria-hidden="true" />
                    ) : (
                        <Folder size={13} className="shrink-0 text-amber-500" aria-hidden="true" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{node.name}</span>
                </button>
                <AccessBadge level={node.myAccess} compact />
                {(canEdit || canDelete) && (
                    <span className={`${selected ? 'flex' : 'hidden'} items-center gap-0.5 group-hover:flex group-focus-within:flex`}>
                        {canEdit && (
                            <>
                                <RowAction label={`New folder in ${node.name}`} onClick={() => onCreateFolder(collectionId, node.id)}>
                                    <FolderPlus size={12} aria-hidden="true" />
                                </RowAction>
                                <RowAction label={`New request in ${node.name}`} onClick={() => onCreateRequest(collectionId, node.id)}>
                                    <Plus size={12} aria-hidden="true" />
                                </RowAction>
                            </>
                        )}
                        {canDelete && (
                            <RowAction label={`Delete folder ${node.name}`} onClick={() => onDeleteFolder?.(node, collectionId)}>
                                <Trash2 size={12} aria-hidden="true" />
                            </RowAction>
                        )}
                    </span>
                )}
            </div>
            {hasChildren && isExpanded && (
                <ul role="group" className="space-y-0.5">
                    {node.folders.map((child) => (
                        <FolderRow
                            key={child.id}
                            node={child}
                            collectionId={collectionId}
                            depth={depth + 1}
                            expanded={expanded}
                            toggleExpanded={toggleExpanded}
                            selection={selection}
                            onSelect={onSelect}
                            onCreateFolder={onCreateFolder}
                            onCreateRequest={onCreateRequest}
                            onDeleteFolder={onDeleteFolder}
                            readOnly={readOnly}
                        />
                    ))}
                    {node.requests.map((request) => (
                        <RequestRow
                            key={request.id}
                            request={request}
                            depth={depth + 1}
                            selection={selection}
                            onSelect={onSelect}
                        />
                    ))}
                </ul>
            )}
        </li>
    );
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

export interface ApiTreePanelProps {
    collections: ApiCollectionNode[];
    loading: boolean;
    error: string | null;
    onRetry: () => void;
    canCreateCollection: boolean;
    onCreateCollection: () => void;
    docs: ApiDocRecord[];
    docsLoading: boolean;
    docsError: string | null;
    onRetryDocs: () => void;
    canCreateDoc: boolean;
    onCreateDoc: () => void;
    selection: ApiTreeSelection | null;
    onSelect: (selection: ApiTreeSelection) => void;
    onCreateFolder: (collectionId: string, parentFolderId?: string) => void;
    onCreateRequest: (collectionId: string, folderId?: string) => void;
    /** Manage-level delete affordances; omitted on surfaces that cannot delete. */
    onDeleteCollection?: (collection: ApiCollectionNode) => void;
    onDeleteFolder?: (folder: ApiTreeFolder, collectionId: string) => void;
    /** Portal / read-only surface: hides create affordances even on edit-level nodes. */
    readOnly?: boolean;
    /** Empty-state text (portal says "nothing shared" instead of "nothing created"). */
    emptyLabel?: string;
}

export function ApiTreePanel({
    collections,
    loading,
    error,
    onRetry,
    canCreateCollection,
    onCreateCollection,
    docs,
    docsLoading,
    docsError,
    onRetryDocs,
    canCreateDoc,
    onCreateDoc,
    selection,
    onSelect,
    onCreateFolder,
    onCreateRequest,
    onDeleteCollection,
    onDeleteFolder,
    readOnly = false,
    emptyLabel = 'No collections yet.',
}: ApiTreePanelProps) {
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    const seenCollectionIds = useRef<Set<string>>(new Set());

    useEffect(() => {
        // New collections start expanded; user toggles are preserved.
        const fresh = collections.filter((collection) => !seenCollectionIds.current.has(collection.id));
        if (!fresh.length) return;
        fresh.forEach((collection) => seenCollectionIds.current.add(collection.id));
        setExpanded((prev) => {
            const next = new Set(prev);
            fresh.forEach((collection) => next.add(collection.id));
            return next;
        });
    }, [collections]);

    const toggleExpanded = (id: string) => {
        setExpanded((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const flatDocs = useMemo(() => flattenDocTree(docs), [docs]);

    return (
        <aside className="ent-card flex min-h-[420px] flex-col overflow-hidden p-0" aria-label="API workspace navigation">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5">
                <h2 className="text-[10px] font-black uppercase tracking-widest text-slate-500">Collections</h2>
                {canCreateCollection && (
                    <button
                        type="button"
                        onClick={onCreateCollection}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1.5 text-[9px] font-black uppercase tracking-wider text-primary-600 transition-colors hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                    >
                        <Plus size={11} aria-hidden="true" /> Collection
                    </button>
                )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto" tabIndex={0} aria-label="Collections tree, scrollable">
                {loading ? (
                    <SkeletonRows rows={6} />
                ) : error ? (
                    <div className="p-3" role="alert">
                        <p className="text-xs font-medium text-rose-600">{error}</p>
                        <button
                            type="button"
                            onClick={onRetry}
                            className="mt-2 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-primary-600 hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                        >
                            <RefreshCw size={11} aria-hidden="true" /> Retry
                        </button>
                    </div>
                ) : collections.length === 0 ? (
                    <div className="p-4 text-center">
                        <FolderOpen size={20} className="mx-auto mb-2 text-slate-300" aria-hidden="true" />
                        <p className="text-xs font-medium text-slate-400">{emptyLabel}</p>
                        {canCreateCollection && (
                            <button
                                type="button"
                                onClick={onCreateCollection}
                                className="mt-2 text-[10px] font-black uppercase tracking-wider text-primary-600 hover:text-primary-700"
                            >
                                Create the first collection
                            </button>
                        )}
                    </div>
                ) : (
                    <ul role="tree" aria-label="Collections" className="space-y-0.5 p-1.5">
                        {collections.map((collection) => {
                            const selected = selection?.kind === 'collection' && selection.id === collection.id;
                            const hasChildren = collection.folders.length > 0 || collection.requests.length > 0;
                            const isExpanded = expanded.has(collection.id);
                            const canEdit = !readOnly && hasApiAccess(collection.myAccess, 'edit');
                            const canDelete =
                                !readOnly && Boolean(onDeleteCollection) && hasApiAccess(collection.myAccess, 'manage');
                            return (
                                <li
                                    key={collection.id}
                                    role="treeitem"
                                    aria-expanded={hasChildren ? isExpanded : undefined}
                                    aria-selected={selected}
                                >
                                    <div className="group flex items-center gap-1 pr-2">
                                        {hasChildren ? (
                                            <TreeChevron
                                                expanded={isExpanded}
                                                label={`${isExpanded ? 'Collapse' : 'Expand'} ${collection.name}`}
                                                onClick={() => toggleExpanded(collection.id)}
                                            />
                                        ) : (
                                            <span className="h-5 w-5 shrink-0" aria-hidden="true" />
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => onSelect({ kind: 'collection', id: collection.id })}
                                            className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                                                selected ? 'bg-primary-50 text-primary-700' : 'text-slate-700 hover:bg-slate-50'
                                            }`}
                                        >
                                            <FolderOpen size={13} className="shrink-0 text-primary-500" aria-hidden="true" />
                                            <span className="min-w-0 flex-1 truncate">{collection.name}</span>
                                        </button>
                                        <AccessBadge level={collection.myAccess} compact />
                                        {(canEdit || canDelete) && (
                                            <span className={`${selected ? 'flex' : 'hidden'} items-center gap-0.5 group-hover:flex group-focus-within:flex`}>
                                                {canEdit && (
                                                    <>
                                                        <RowAction
                                                            label={`New folder in ${collection.name}`}
                                                            onClick={() => onCreateFolder(collection.id)}
                                                        >
                                                            <FolderPlus size={12} aria-hidden="true" />
                                                        </RowAction>
                                                        <RowAction
                                                            label={`New request in ${collection.name}`}
                                                            onClick={() => onCreateRequest(collection.id)}
                                                        >
                                                            <Plus size={12} aria-hidden="true" />
                                                        </RowAction>
                                                    </>
                                                )}
                                                {canDelete && (
                                                    <RowAction
                                                        label={`Delete collection ${collection.name}`}
                                                        onClick={() => onDeleteCollection?.(collection)}
                                                    >
                                                        <Trash2 size={12} aria-hidden="true" />
                                                    </RowAction>
                                                )}
                                            </span>
                                        )}
                                    </div>
                                    {hasChildren && isExpanded && (
                                        <ul role="group" className="space-y-0.5">
                                            {collection.folders.map((folder) => (
                                                <FolderRow
                                                    key={folder.id}
                                                    node={folder}
                                                    collectionId={collection.id}
                                                    depth={1}
                                                    expanded={expanded}
                                                    toggleExpanded={toggleExpanded}
                                                    selection={selection}
                                                    onSelect={onSelect}
                                                    onCreateFolder={onCreateFolder}
                                                    onCreateRequest={onCreateRequest}
                                                    onDeleteFolder={onDeleteFolder}
                                                    readOnly={readOnly}
                                                />
                                            ))}
                                            {collection.requests.map((request) => (
                                                <RequestRow
                                                    key={request.id}
                                                    request={request}
                                                    depth={1}
                                                    selection={selection}
                                                    onSelect={onSelect}
                                                />
                                            ))}
                                        </ul>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>

            {/* Standalone docs tree */}
            <div className="border-t border-slate-100 p-2">
                <div className="mb-1 flex items-center justify-between px-1">
                    <h2 className="text-[10px] font-black uppercase tracking-widest text-slate-500">Docs</h2>
                    {canCreateDoc && (
                        <button
                            type="button"
                            onClick={onCreateDoc}
                            aria-label="New documentation page"
                            title="New documentation page"
                            className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-100 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                        >
                            <Plus size={12} aria-hidden="true" />
                        </button>
                    )}
                </div>

                {docsLoading ? (
                    <SkeletonRows rows={2} />
                ) : docsError ? (
                    <div className="px-1 py-1" role="alert">
                        <p className="text-[11px] font-medium text-rose-600">{docsError}</p>
                        <button
                            type="button"
                            onClick={onRetryDocs}
                            className="mt-1 inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-primary-600 hover:text-primary-700"
                        >
                            <RefreshCw size={10} aria-hidden="true" /> Retry
                        </button>
                    </div>
                ) : flatDocs.length === 0 ? (
                    <p className="px-1 py-1 text-[11px] font-medium text-slate-400">No docs yet.</p>
                ) : (
                    <ul className="max-h-40 space-y-0.5 overflow-y-auto" aria-label="Documentation pages">
                        {flatDocs.map((doc) => {
                            const selected = selection?.kind === 'doc' && selection.id === doc.id;
                            return (
                                <li key={doc.id}>
                                    <button
                                        type="button"
                                        onClick={() => onSelect({ kind: 'doc', id: doc.id })}
                                        style={{ paddingLeft: doc.depth * 12 + 6 }}
                                        aria-current={selected ? 'page' : undefined}
                                        className={`flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                                            selected
                                                ? 'bg-primary-50 font-bold text-primary-700'
                                                : 'text-slate-600 hover:bg-slate-50'
                                        }`}
                                    >
                                        <FileText size={12} className="shrink-0 text-slate-400" aria-hidden="true" />
                                        <span className="min-w-0 flex-1 truncate">{doc.title}</span>
                                        {doc.myAccessLevel && <AccessBadge level={doc.myAccessLevel} compact />}
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        </aside>
    );
}

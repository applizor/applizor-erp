'use client';

/**
 * Enterprise API Tree Panel (Collections / Folders / Requests / Standalone Docs).
 * Fixes:
 * - Instant search/filter by name, method, or URL!
 * - Collapse All / Expand All buttons!
 * - Touch-friendly always-visible `...` action menu (no hover-only hidden actions!)
 * - Duplicate Collection / Folder / Request + Import cURL + Export Postman + Share!
 * - Removes `max-h-40` cap on standalone docs!
 * - Keyboard navigation support + readable `text-xs` typography!
 */

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
    ChevronDown,
    ChevronRight,
    CheckCheck,
    Copy,
    Download,
    FileText,
    Folder,
    FolderPlus,
    MoreVertical,
    Plus,
    Search,
    Share2,
    Terminal,
    Trash2,
    ChevronsDownUp,
    ChevronsUpDown,
} from 'lucide-react';
import {
    flattenDocTree,
    hasApiAccess,
    type ApiAccessLevel,
    type ApiCollectionNode,
    type ApiDocRecord,
    type ApiRequestSummary,
    type ApiTreeFolder,
} from '@/lib/api/api-workspace';
import {
    countTreeBadges,
    getRequestBadge,
    type SeenRequestsMap,
} from '@/lib/api/api-workspace-badges';

const ACCESS_STYLE: Record<ApiAccessLevel, string> = {
    view: 'bg-slate-100 text-slate-700 border-slate-200',
    execute: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    edit: 'bg-blue-50 text-blue-700 border-blue-200',
    manage: 'bg-violet-50 text-violet-700 border-violet-200',
};

const METHOD_BADGE: Record<string, string> = {
    GET: 'text-emerald-700 bg-emerald-50',
    POST: 'text-blue-700 bg-blue-50',
    PUT: 'text-amber-800 bg-amber-50',
    PATCH: 'text-violet-700 bg-violet-50',
    DELETE: 'text-rose-700 bg-rose-50',
    HEAD: 'text-slate-700 bg-slate-100',
    OPTIONS: 'text-slate-700 bg-slate-100',
};

export function AccessBadge({ level, compact = false }: { level: ApiAccessLevel; compact?: boolean }) {
    const label = level === 'execute' ? 'Run' : level.charAt(0).toUpperCase() + level.slice(1);
    return (
        <span
            className={`inline-flex items-center rounded border font-medium shrink-0 ${
                ACCESS_STYLE[level]
            } ${compact ? 'px-1 py-0.5 text-[10px]' : 'px-1.5 py-0.5 text-[11px]'}`}
        >
            {label}
        </span>
    );
}

export function MethodChip({ method }: { method: string }) {
    const upper = (method || 'GET').toUpperCase();
    return (
        <span
            className={`inline-flex items-center justify-center rounded px-1.5 py-0.5 font-mono text-[10px] font-bold shrink-0 min-w-[2.9rem] ${
                METHOD_BADGE[upper] ?? 'text-slate-700 bg-slate-100'
            }`}
        >
            {upper}
        </span>
    );
}

export interface FoundTreeNode {
    node: ApiTreeFolder;
    kind: 'collection' | 'folder';
    collectionId: string;
}

export function findTreeNode(
    collections: ApiCollectionNode[],
    id: string,
    kind?: 'collection' | 'folder'
): FoundTreeNode | null {
    const walk = (folders: ApiTreeFolder[], collectionId: string): FoundTreeNode | null => {
        for (const f of folders) {
            if ((!kind || kind === 'folder') && f.id === id) return { node: f, kind: 'folder', collectionId };
            const nested = walk(f.folders ?? [], collectionId);
            if (nested) return nested;
        }
        return null;
    };
    for (const c of collections) {
        if ((!kind || kind === 'collection') && c.id === id) return { node: c, kind: 'collection', collectionId: c.id };
        const found = walk(c.folders ?? [], c.id);
        if (found) return found;
    }
    return null;
}

export function isIdWithinTreeNode(node: ApiTreeFolder, id: string): boolean {
    if (node.id === id) return true;
    if ((node.requests ?? []).some((r) => r.id === id)) return true;
    return (node.folders ?? []).some((f) => isIdWithinTreeNode(f, id));
}

export function findRequestNode(
    collections: ApiCollectionNode[],
    requestId: string
): { request: ApiRequestSummary; collectionId: string; folderId: string | null } | null {
    const walk = (
        folders: ApiTreeFolder[],
        collectionId: string
    ): { request: ApiRequestSummary; collectionId: string; folderId: string | null } | null => {
        for (const f of folders) {
            const match = (f.requests ?? []).find((r) => r.id === requestId);
            if (match) return { request: match, collectionId, folderId: f.id };
            const nested = walk(f.folders ?? [], collectionId);
            if (nested) return nested;
        }
        return null;
    };
    for (const c of collections) {
        const rootMatch = (c.requests ?? []).find((r) => r.id === requestId);
        if (rootMatch) return { request: rootMatch, collectionId: c.id, folderId: null };
        const found = walk(c.folders ?? [], c.id);
        if (found) return found;
    }
    return null;
}

function collectAllExpandableIds(collections: ApiCollectionNode[]): string[] {
    const ids: string[] = [];
    const walk = (nodes: ApiTreeFolder[]) => {
        for (const n of nodes) {
            ids.push(n.id);
            walk(n.folders ?? []);
        }
    };
    walk(collections);
    return ids;
}

function filterTree(nodes: ApiTreeFolder[], q: string): ApiTreeFolder[] {
    if (!q) return nodes;
    const out: ApiTreeFolder[] = [];
    for (const node of nodes) {
        const nodeMatches = node.name.toLowerCase().includes(q);
        const filteredFolders = filterTree(node.folders ?? [], q);
        const filteredReqs = (node.requests ?? []).filter(
            (r) =>
                r.name.toLowerCase().includes(q) ||
                r.method.toLowerCase().includes(q) ||
                (r.url ?? '').toLowerCase().includes(q)
        );
        if (nodeMatches || filteredFolders.length > 0 || filteredReqs.length > 0) {
            out.push({
                ...node,
                folders: nodeMatches ? node.folders : filteredFolders,
                requests: nodeMatches ? node.requests : filteredReqs,
            });
        }
    }
    return out;
}

export interface ApiTreePanelProps {
    collections: ApiCollectionNode[];
    docs: ApiDocRecord[];
    selectedKind: 'collection' | 'folder' | 'request' | 'doc' | null;
    selectedId: string | null;
    canCreateCollection?: boolean;
    canCreateDoc?: boolean;
    onSelectCollection: (id: string) => void;
    onSelectFolder: (id: string) => void;
    onSelectRequest: (id: string) => void;
    onSelectDoc: (id: string) => void;
    onNewCollection?: () => void;
    onNewFolder: (collectionId: string, parentId: string | null) => void;
    onNewRequest: (collectionId: string, folderId: string | null) => void;
    onNewDoc?: () => void;
    onDeleteCollection?: (node: ApiCollectionNode) => void;
    onDeleteFolder?: (node: ApiTreeFolder) => void;
    onDuplicateCollection?: (node: ApiCollectionNode) => void;
    onDuplicateFolder?: (node: ApiTreeFolder) => void;
    onImportCurl?: (collectionId: string, folderId: string | null) => void;
    onExportPostman?: (collectionId: string) => void;
    onShareNode?: (scope: 'collections' | 'folders' | 'docs', id: string, name: string) => void;
    onDuplicateRequestNode?: (requestId: string) => void;
    onDeleteRequestNode?: (requestId: string, name: string) => void;
    onShareRequestLink?: (requestId: string) => void;
    seenRequests?: SeenRequestsMap;
    onMarkAllSeen?: () => void;
}

function collectAncestorIdsForSelection(
    collections: ApiCollectionNode[],
    selectedKind: 'collection' | 'folder' | 'request' | 'doc' | null,
    selectedId: string | null
): string[] {
    if (!selectedId || !selectedKind || selectedKind === 'doc') return [];

    const findInFolders = (folders: ApiTreeFolder[], ancestors: string[]): string[] | null => {
        for (const f of folders) {
            const nextAncestors = [...ancestors, f.id];
            if (selectedKind === 'folder' && f.id === selectedId) return nextAncestors;
            if (selectedKind === 'request' && (f.requests ?? []).some((r) => r.id === selectedId)) {
                return nextAncestors;
            }
            const nested = findInFolders(f.folders ?? [], nextAncestors);
            if (nested) return nested;
        }
        return null;
    };

    for (const c of collections) {
        if (selectedKind === 'collection' && c.id === selectedId) return [c.id];
        if (selectedKind === 'request' && (c.requests ?? []).some((r) => r.id === selectedId)) {
            return [c.id];
        }
        const nested = findInFolders(c.folders ?? [], [c.id]);
        if (nested) return nested;
    }
    return [];
}

export const ApiTreePanel = React.memo(function ApiTreePanel({
    collections,
    docs,
    selectedKind,
    selectedId,
    canCreateCollection = false,
    canCreateDoc = false,
    onSelectCollection,
    onSelectFolder,
    onSelectRequest,
    onSelectDoc,
    onNewCollection,
    onNewFolder,
    onNewRequest,
    onNewDoc,
    onDeleteCollection,
    onDeleteFolder,
    onDuplicateCollection,
    onDuplicateFolder,
    onImportCurl,
    onExportPostman,
    onShareNode,
    onDuplicateRequestNode,
    onDeleteRequestNode,
    onShareRequestLink,
    seenRequests,
    onMarkAllSeen,
}: ApiTreePanelProps) {
    const [search, setSearch] = useState('');
    const [expanded, setExpanded] = useState<Set<string>>(() => new Set(collections.map((c) => c.id)));
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);

    // Auto-expand ancestors when a saved selection is restored or switched externally (e.g. reload / deep-link)
    useEffect(() => {
        const ancestors = collectAncestorIdsForSelection(collections, selectedKind, selectedId);
        if (ancestors.length === 0) return;
        setExpanded((prev) => {
            if (ancestors.every((id) => prev.has(id))) return prev;
            const next = new Set(prev);
            for (const id of ancestors) next.add(id);
            return next;
        });
    }, [collections, selectedKind, selectedId]);

    const deferredSearch = useDeferredValue(search);
    const q = deferredSearch.trim().toLowerCase();
    const visibleCollections = useMemo(() => filterTree(collections, q), [collections, q]);
    const flatDocs = useMemo(() => {
        const all = flattenDocTree(docs);
        if (!q) return all;
        return all.filter((d) => d.title.toLowerCase().includes(q));
    }, [docs, q]);

    const seenMap = seenRequests ?? {};
    const badgeNow = Date.now();
    const hasAnyBadge = useMemo(() => {
        const counts = countTreeBadges(collections, [], seenRequests ?? {}, badgeNow);
        return counts.newCount > 0 || counts.updatedCount > 0;
    }, [collections, seenRequests, badgeNow]);

    const toggleExpand = (id: string) => {
        setExpanded((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const expandAll = () => setExpanded(new Set(collectAllExpandableIds(collections)));
    const collapseAll = () => setExpanded(new Set());

    const isExpanded = (id: string) => Boolean(q) || expanded.has(id);

    const renderActionMenu = (
        kind: 'collection' | 'folder',
        node: ApiTreeFolder,
        collectionId: string
    ) => {
        const isOpen = openMenuId === `${kind}:${node.id}`;
        const canEdit = hasApiAccess(node.myAccess, 'edit');
        const canManage = hasApiAccess(node.myAccess, 'manage');
        const parentId = kind === 'folder' ? node.id : null;

        return (
            <div className="relative shrink-0">
                <button
                    type="button"
                    aria-label={`Actions for ${node.name}`}
                    onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenuId(isOpen ? null : `${kind}:${node.id}`);
                    }}
                    className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                    <MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {isOpen && (
                    <>
                        <div className="fixed inset-0 z-30" onClick={() => setOpenMenuId(null)} />
                        <div className="absolute right-0 top-7 z-40 w-44 rounded-lg border border-slate-200 bg-white py-1 shadow-lg text-xs">
                            {canEdit && (
                                <>
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenMenuId(null);
                                            onNewRequest(collectionId, parentId);
                                        }}
                                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50"
                                    >
                                        <Plus className="h-3.5 w-3.5" /> New Request
                                    </button>
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenMenuId(null);
                                            onNewFolder(collectionId, parentId);
                                        }}
                                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50"
                                    >
                                        <FolderPlus className="h-3.5 w-3.5" /> New Folder
                                    </button>
                                    {onImportCurl && (
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuId(null);
                                                onImportCurl(collectionId, parentId);
                                            }}
                                            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50"
                                        >
                                            <Terminal className="h-3.5 w-3.5" /> Import cURL
                                        </button>
                                    )}
                                </>
                            )}
                            {kind === 'collection' && canCreateCollection && onDuplicateCollection && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setOpenMenuId(null);
                                        onDuplicateCollection(node);
                                    }}
                                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50"
                                >
                                    <Copy className="h-3.5 w-3.5" /> Duplicate
                                </button>
                            )}
                            {kind === 'folder' && canEdit && onDuplicateFolder && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setOpenMenuId(null);
                                        onDuplicateFolder(node);
                                    }}
                                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50"
                                >
                                    <Copy className="h-3.5 w-3.5" /> Duplicate
                                </button>
                            )}
                            {canManage && onShareNode && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setOpenMenuId(null);
                                        onShareNode(kind === 'collection' ? 'collections' : 'folders', node.id, node.name);
                                    }}
                                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50"
                                >
                                    <Share2 className="h-3.5 w-3.5" /> Share / Access
                                </button>
                            )}
                            {kind === 'collection' && onExportPostman && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setOpenMenuId(null);
                                        onExportPostman(node.id);
                                    }}
                                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50"
                                >
                                    <Download className="h-3.5 w-3.5" /> Export Postman
                                </button>
                            )}
                            {canManage && (kind === 'collection' ? onDeleteCollection : onDeleteFolder) && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setOpenMenuId(null);
                                        if (kind === 'collection') onDeleteCollection?.(node);
                                        else onDeleteFolder?.(node);
                                    }}
                                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50 border-t border-slate-100 mt-1"
                                >
                                    <Trash2 className="h-3.5 w-3.5" /> Delete
                                </button>
                            )}
                        </div>
                    </>
                )}
            </div>
        );
    };

    const renderRequestActionMenu = (req: ApiRequestSummary) => {
        if (!onDuplicateRequestNode && !onDeleteRequestNode && !onShareRequestLink) return null;
        const isOpen = openMenuId === `request:${req.id}`;
        const canEdit = hasApiAccess(req.myAccess, 'edit');
        const canManage = hasApiAccess(req.myAccess, 'manage');

        return (
            <div className="relative shrink-0">
                <button
                    type="button"
                    aria-label={`Actions for ${req.name}`}
                    aria-haspopup="menu"
                    aria-expanded={isOpen}
                    onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenuId(isOpen ? null : `request:${req.id}`);
                    }}
                    className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                    <MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {isOpen && (
                    <>
                        <div className="fixed inset-0 z-30" onClick={() => setOpenMenuId(null)} />
                        <div role="menu" className="absolute right-0 top-7 z-40 w-44 rounded-lg border border-slate-200 bg-white py-1 shadow-lg text-xs">
                            {canEdit && onDuplicateRequestNode && (
                                <button
                                    type="button"
                                    role="menuitem"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setOpenMenuId(null);
                                        onDuplicateRequestNode(req.id);
                                    }}
                                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50"
                                >
                                    <Copy className="h-3.5 w-3.5" /> Duplicate
                                </button>
                            )}
                            {onShareRequestLink && (
                                <button
                                    type="button"
                                    role="menuitem"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setOpenMenuId(null);
                                        onShareRequestLink(req.id);
                                    }}
                                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50"
                                >
                                    <Share2 className="h-3.5 w-3.5" /> Share link
                                </button>
                            )}
                            {canManage && onDeleteRequestNode && (
                                <button
                                    type="button"
                                    role="menuitem"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setOpenMenuId(null);
                                        onDeleteRequestNode(req.id, req.name);
                                    }}
                                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50 border-t border-slate-100 mt-1"
                                >
                                    <Trash2 className="h-3.5 w-3.5" /> Delete
                                </button>
                            )}
                        </div>
                    </>
                )}
            </div>
        );
    };

    const renderRequestBadge = (req: ApiRequestSummary) => {
        const badge = getRequestBadge(req, seenMap, badgeNow);
        if (badge === 'new') {
            return (
                <span
                    className="shrink-0 rounded-full bg-emerald-100 px-1.5 py-px text-[9px] font-bold tracking-wide text-emerald-700"
                    title="New request"
                >
                    NEW
                </span>
            );
        }
        if (badge === 'updated') {
            return (
                <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                    title="Recently updated"
                    aria-label="Recently updated"
                />
            );
        }
        return null;
    };

    const renderGroupBadge = (folders: ApiTreeFolder[], requests: ApiRequestSummary[]) => {
        const { newCount, updatedCount } = countTreeBadges(folders, requests, seenMap, badgeNow);
        if (!newCount && !updatedCount) return null;
        const title = [
            newCount ? `${newCount} new` : '',
            updatedCount ? `${updatedCount} updated` : '',
        ]
            .filter(Boolean)
            .join(', ');
        return (
            <span className="inline-flex shrink-0 items-center gap-1" title={title}>
                {newCount > 0 && (
                    <span className="rounded-full bg-emerald-100 px-1.5 py-px text-[9px] font-bold tracking-wide text-emerald-700">
                        {newCount}
                    </span>
                )}
                {updatedCount > 0 && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />}
            </span>
        );
    };

    const renderFolder = (node: ApiTreeFolder, collectionId: string, depth: number): React.ReactNode => {
        const open = isExpanded(node.id);
        const active = selectedKind === 'folder' && selectedId === node.id;
        return (
            <div key={node.id} className="select-none">
                <div
                    className={`flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs transition-colors ${
                        active ? 'bg-primary-50 text-primary-900 font-semibold' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                    style={{ paddingLeft: `${Math.min(depth, 5) * 12 + 6}px` }}
                >
                    <button
                        type="button"
                        onClick={() => toggleExpand(node.id)}
                        aria-label={open ? `Collapse ${node.name}` : `Expand ${node.name}`}
                        aria-expanded={open}
                        className="rounded p-0.5 text-slate-400 hover:text-slate-700 shrink-0"
                    >
                        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    </button>
                    <button
                        type="button"
                        onClick={() => onSelectFolder(node.id)}
                        className="flex flex-1 items-center gap-1.5 min-w-0 text-left"
                    >
                        <Folder className="h-3.5 w-3.5 text-amber-500 shrink-0" aria-hidden="true" />
                        <span className="truncate">{node.name}</span>
                    </button>
                    {renderGroupBadge(node.folders ?? [], node.requests ?? [])}
                    {renderActionMenu('folder', node, collectionId)}
                </div>

                {open && (
                    <div>
                        {(node.folders ?? []).map((child) => renderFolder(child, collectionId, depth + 1))}
                        {(node.requests ?? []).map((req) => {
                            const reqActive = selectedKind === 'request' && selectedId === req.id;
                            return (
                                <div
                                    key={req.id}
                                    style={{ paddingLeft: `${Math.min(depth + 1, 6) * 12 + 22}px` }}
                                    className={`flex items-center gap-1 rounded-lg pr-1 py-1.5 text-xs transition-colors ${
                                        reqActive ? 'bg-primary-50 text-primary-900 font-semibold' : 'text-slate-700 hover:bg-slate-100'
                                    }`}
                                >
                                    <button
                                        type="button"
                                        onClick={() => onSelectRequest(req.id)}
                                        className="flex flex-1 items-center gap-2 min-w-0 text-left"
                                    >
                                        <MethodChip method={req.method} />
                                        <span className="truncate flex-1">{req.name}</span>
                                    </button>
                                    {renderRequestBadge(req)}
                                    {renderRequestActionMenu(req)}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        );
    };

    return (
        <aside className="ent-card flex flex-col overflow-hidden" aria-label="API workspace explorer">
            {/* Search & Controls */}
            <div className="p-3 border-b border-slate-100 space-y-2">
                <div className="relative">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                        type="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search APIs, URLs, docs..."
                        aria-label="Search API workspace"
                        className="ent-input pl-8 h-8 text-xs w-full"
                    />
                </div>
                <div className="flex items-center justify-between gap-1 text-[11px]">
                    <span className="text-xs font-semibold text-slate-600">
                        Collections ({visibleCollections.length})
                    </span>
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            onClick={expandAll}
                            title="Expand all"
                            aria-label="Expand all folders"
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                            <ChevronsUpDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                            type="button"
                            onClick={collapseAll}
                            title="Collapse all"
                            aria-label="Collapse all folders"
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                            <ChevronsDownUp className="h-3.5 w-3.5" />
                        </button>
                        {onMarkAllSeen && hasAnyBadge && (
                            <button
                                type="button"
                                onClick={onMarkAllSeen}
                                title="Mark all seen"
                                aria-label="Mark all requests as seen"
                                className="rounded p-1 text-primary-600 hover:bg-primary-50"
                            >
                                <CheckCheck className="h-3.5 w-3.5" />
                            </button>
                        )}
                        {canCreateCollection && onNewCollection && (
                            <button
                                type="button"
                                onClick={onNewCollection}
                                title="New collection"
                                aria-label="New collection"
                                className="rounded p-1 text-primary-600 hover:bg-primary-50"
                            >
                                <Plus className="h-3.5 w-3.5" />
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* Scrollable Collections + Standalone Docs */}
            <div className="flex-1 overflow-y-auto p-2 space-y-4 max-h-[calc(100vh-220px)]">
                {/* Collections */}
                <div className="space-y-1">
                    {visibleCollections.length === 0 ? (
                        <p className="px-2 py-4 text-center text-xs text-slate-500">
                            {q ? 'No matching collections or requests.' : 'No collections yet.'}
                        </p>
                    ) : (
                        visibleCollections.map((col) => {
                            const open = isExpanded(col.id);
                            const active = selectedKind === 'collection' && selectedId === col.id;
                            return (
                                <div key={col.id} className="space-y-0.5">
                                    <div
                                        className={`flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-semibold transition-colors ${
                                            active ? 'bg-primary-50 text-primary-900' : 'text-slate-800 hover:bg-slate-100'
                                        }`}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => toggleExpand(col.id)}
                                            aria-label={open ? `Collapse ${col.name}` : `Expand ${col.name}`}
                                            aria-expanded={open}
                                            className="rounded p-0.5 text-slate-400 hover:text-slate-700 shrink-0"
                                        >
                                            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => onSelectCollection(col.id)}
                                            className="flex flex-1 items-center gap-1.5 min-w-0 text-left"
                                        >
                                            <span className="truncate">{col.name}</span>
                                        </button>
                                        {renderGroupBadge(col.folders ?? [], col.requests ?? [])}
                                        <AccessBadge level={col.myAccess} compact />
                                        {renderActionMenu('collection', col, col.id)}
                                    </div>

                                    {open && (
                                        <div>
                                            {(col.folders ?? []).map((f) => renderFolder(f, col.id, 1))}
                                            {(col.requests ?? []).map((req) => {
                                                const reqActive = selectedKind === 'request' && selectedId === req.id;
                                                return (
                                                    <div
                                                        key={req.id}
                                                        className={`flex items-center gap-1 rounded-lg pl-7 pr-1 py-1.5 text-xs transition-colors ${
                                                            reqActive
                                                                ? 'bg-primary-50 text-primary-900 font-semibold'
                                                                : 'text-slate-700 hover:bg-slate-100'
                                                        }`}
                                                    >
                                                        <button
                                                            type="button"
                                                            onClick={() => onSelectRequest(req.id)}
                                                            className="flex flex-1 items-center gap-2 min-w-0 text-left"
                                                        >
                                                            <MethodChip method={req.method} />
                                                            <span className="truncate flex-1">{req.name}</span>
                                                        </button>
                                                        {renderRequestBadge(req)}
                                                        {renderRequestActionMenu(req)}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            );
                        })
                    )}
                </div>

                {/* Standalone Docs (no artificial max-h-40 cap!) */}
                <div className="border-t border-slate-100 pt-3 space-y-1">
                    <div className="flex items-center justify-between px-2 pb-1">
                        <span className="text-xs font-semibold text-slate-600">
                            Docs ({flatDocs.length})
                        </span>
                        {canCreateDoc && onNewDoc && (
                            <button
                                type="button"
                                onClick={onNewDoc}
                                aria-label="New doc page"
                                className="rounded p-1 text-primary-600 hover:bg-primary-50"
                            >
                                <Plus className="h-3.5 w-3.5" />
                            </button>
                        )}
                    </div>
                    {flatDocs.length === 0 ? (
                        <p className="px-2 py-2 text-xs text-slate-400">No documentation pages yet.</p>
                    ) : (
                        flatDocs.map((doc) => {
                            const active = selectedKind === 'doc' && selectedId === doc.id;
                            return (
                                <button
                                    key={doc.id}
                                    type="button"
                                    onClick={() => onSelectDoc(doc.id)}
                                    style={{ paddingLeft: `${Math.min(doc.depth, 4) * 12 + 10}px` }}
                                    className={`w-full flex items-center gap-1.5 rounded-lg pr-2 py-1.5 text-left text-xs transition-colors ${
                                        active ? 'bg-primary-50 text-primary-900 font-semibold' : 'text-slate-700 hover:bg-slate-100'
                                    }`}
                                >
                                    <FileText className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                                    <span className="truncate flex-1">{doc.title}</span>
                                </button>
                            );
                        })
                    )}
                </div>
            </div>
        </aside>
    );
});

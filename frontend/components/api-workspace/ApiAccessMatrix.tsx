'use client';

/**
 * Enterprise API Access Matrix (100+ Member Scale).
 *
 * Key upgrades over legacy matrix:
 * - Single batched, server-paginated `/access-matrix` call (replaces 20+ CHUNK=5 round-trips!).
 * - Search members (name/email), filter by type (staff / EmployeeTeam / client), scope (collections/folders/docs).
 * - Team-based grants (1 click grants 50+ engineers!).
 * - Bulk actions: select rows -> apply level across visible targets, copy permissions from member/team, CSV export.
 * - Pre-creation settings & capabilities tab embedded right here so 0-collection projects are never deadlocked!
 * - Atomic batch save (`batchUpdateAccessMatrix`) preserving unsaved drafts on failure!
 * - Sticky top header + solid Liquid-Glass safe sticky left column (no transparent overlap!).
 * - Portal folder sharing bug FIXED (both staff & portal call unified matrix endpoints!).
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Copy,
    Download,
    KeyRound,
    RefreshCw,
    Save,
    Search,
    Undo2,
    Users,
    Building2,
    UserRound,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { useToast } from '@/hooks/useToast';
import {
    apiErrorMessage,
    apiWorkspaceApi,
    type AccessMatrixMember,
    type AccessMatrixResponse,
    type AccessMatrixTarget,
    type ApiAccessLevel,
    type ApiAccessScope,
    type BatchAccessChange,
} from '@/lib/api/api-workspace';
import { ProjectApiSettingsPanel } from './ProjectApiSettingsPanel';

interface ApiAccessMatrixProps {
    projectId: string;
    surface?: 'staff' | 'portal';
    canManage: boolean;
    onAccessChanged?: () => void;
    /** Backwards-compat optional props (ignored since matrix fetches batched server-side) */
    collections?: unknown;
    docs?: unknown;
    accessApi?: unknown;
    selfMember?: unknown;
}

const LEVEL_OPTIONS: Array<{ value: string; label: string }> = [
    { value: '', label: 'Default' },
    { value: 'view', label: 'View' },
    { value: 'execute', label: 'Run' },
    { value: 'edit', label: 'Edit' },
    { value: 'manage', label: 'Manage' },
];

const DOC_LEVEL_OPTIONS = LEVEL_OPTIONS.filter((o) => o.value !== 'execute');

function targetKey(t: AccessMatrixTarget): string {
    return `${t.scope}:${t.id}`;
}

function escapeCsv(val: string): string {
    const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
    return `"${safe.replace(/"/g, '""')}"`;
}

export function ApiAccessMatrix({
    projectId,
    surface = 'staff',
    canManage,
    onAccessChanged,
}: ApiAccessMatrixProps) {
    const toast = useToast();
    const isPortal = surface === 'portal';
    // Strictly staff-controlled: Client Portal surface never edits API access grants or settings.
    const effectiveCanManage = canManage && !isPortal;

    const [activeSubTab, setActiveSubTab] = useState<'defaults' | 'matrix'>('defaults');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [data, setData] = useState<AccessMatrixResponse | null>(null);

    const [search, setSearch] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [memberType, setMemberType] = useState<'all' | 'staff' | 'team' | 'client'>(isPortal ? 'client' : 'all');
    const [scope, setScope] = useState<'all' | ApiAccessScope>('all');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);

    // Draft overrides keyed by `${memberKey}::${targetKey}` -> ApiAccessLevel | '' (clear)
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    const [saving, setSaving] = useState(false);

    // Bulk selection & actions
    const [selectedMemberKeys, setSelectedMemberKeys] = useState<Set<string>>(new Set());
    const [bulkLevel, setBulkLevel] = useState<string>('view');
    const [copySourceKey, setCopySourceKey] = useState<string>('');

    useEffect(() => {
        const t = setTimeout(() => {
            setDebouncedSearch(search);
            setPage(1);
        }, 250);
        return () => clearTimeout(t);
    }, [search]);

    const loadMatrix = useCallback(async () => {
        if (!effectiveCanManage) {
            setLoading(false);
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const params = {
                q: debouncedSearch || undefined,
                type: memberType,
                scope,
                page,
                pageSize,
            };
            const res = await apiWorkspaceApi.getAccessMatrix(projectId, params);
            setData(res);
        } catch (err) {
            setError(apiErrorMessage(err, 'Failed to load access matrix'));
        } finally {
            setLoading(false);
        }
    }, [projectId, effectiveCanManage, debouncedSearch, memberType, scope, page, pageSize]);

    useEffect(() => {
        if (activeSubTab === 'matrix') {
            loadMatrix();
        }
    }, [activeSubTab, loadMatrix]);

    const members = useMemo(() => data?.members ?? [], [data]);
    const targets = useMemo(() => data?.targets ?? [], [data]);

    const effectiveValue = useCallback(
        (memberKey: string, tKey: string): string => {
            const draftKey = `${memberKey}::${tKey}`;
            if (Object.prototype.hasOwnProperty.call(drafts, draftKey)) return drafts[draftKey];
            return data?.grants?.[memberKey]?.[tKey]?.level ?? '';
        },
        [data, drafts]
    );

    const setCell = (memberKey: string, tKey: string, value: string) => {
        const serverVal = data?.grants?.[memberKey]?.[tKey]?.level ?? '';
        const draftKey = `${memberKey}::${tKey}`;
        setDrafts((prev) => {
            const next = { ...prev };
            if (value === serverVal) delete next[draftKey];
            else next[draftKey] = value;
            return next;
        });
    };

    const dirtyCount = Object.keys(drafts).length;

    const handleSaveAll = async () => {
        if (!data || dirtyCount === 0) return;
        const memberByKey = new Map(members.map((m) => [m.key, m]));
        const targetByKey = new Map(targets.map((t) => [targetKey(t), t]));

        const changes: BatchAccessChange[] = [];
        for (const [draftKey, val] of Object.entries(drafts)) {
            const [mKey, tKey] = draftKey.split('::');
            const m = memberByKey.get(mKey);
            const t = targetByKey.get(tKey);
            if (!m || !t) continue;
            const change: BatchAccessChange = {
                scope: t.scope,
                targetId: t.id,
                level: (val === '' ? null : val) as ApiAccessLevel | null,
            };
            if (m.kind === 'staff') change.userId = m.id;
            else if (m.kind === 'team') change.teamId = m.id;
            else change.clientTeamMemberId = m.id;
            changes.push(change);
        }

        if (changes.length === 0 || !effectiveCanManage) return;
        setSaving(true);
        try {
            await apiWorkspaceApi.batchUpdateAccessMatrix(projectId, changes);
            setDrafts({});
            toast.success(`Saved ${changes.length} access change(s)`);
            await loadMatrix();
            onAccessChanged?.();
        } catch (err) {
            // Keep drafts intact so user never loses edits on failure!
            toast.error(apiErrorMessage(err, 'Failed to save access changes — your drafts are preserved.'));
        } finally {
            setSaving(false);
        }
    };

    const toggleMemberSelect = (key: string) => {
        setSelectedMemberKeys((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };

    const toggleSelectAllPage = () => {
        const allKeys = members.map((m) => m.key);
        const allSelected = allKeys.length > 0 && allKeys.every((k) => selectedMemberKeys.has(k));
        if (allSelected) setSelectedMemberKeys(new Set());
        else setSelectedMemberKeys(new Set(allKeys));
    };

    const applyBulkToSelected = () => {
        if (selectedMemberKeys.size === 0 || targets.length === 0) return;
        setDrafts((prev) => {
            const next = { ...prev };
            selectedMemberKeys.forEach((mKey) => {
                targets.forEach((t) => {
                    const tKey = targetKey(t);
                    const lvl = t.scope === 'docs' && bulkLevel === 'execute' ? 'view' : bulkLevel;
                    const serverVal = data?.grants?.[mKey]?.[tKey]?.level ?? '';
                    const dKey = `${mKey}::${tKey}`;
                    if (lvl === serverVal) delete next[dKey];
                    else next[dKey] = lvl;
                });
            });
            return next;
        });
        toast.info(`Applied "${bulkLevel || 'Default'}" to ${selectedMemberKeys.size} selected row(s). Click Save to persist.`);
    };

    const applyCopyFromMember = () => {
        if (!copySourceKey || selectedMemberKeys.size === 0) return;
        setDrafts((prev) => {
            const next = { ...prev };
            selectedMemberKeys.forEach((mKey) => {
                if (mKey === copySourceKey) return;
                targets.forEach((t) => {
                    const tKey = targetKey(t);
                    const srcVal = effectiveValue(copySourceKey, tKey);
                    const serverVal = data?.grants?.[mKey]?.[tKey]?.level ?? '';
                    const dKey = `${mKey}::${tKey}`;
                    if (srcVal === serverVal) delete next[dKey];
                    else next[dKey] = srcVal;
                });
            });
            return next;
        });
        toast.info('Copied permissions into draft. Review and click Save Changes.');
    };

    const handleExportCsv = () => {
        if (!data) return;
        const headers = ['Type', 'Name', 'Email', 'Role', ...targets.map((t) => `${t.scope}:${t.label}`)];
        const csvRows = [headers.map(escapeCsv).join(',')];
        members.forEach((m: AccessMatrixMember) => {
            const cols = [
                m.kind,
                m.label,
                m.email ?? '',
                m.role ?? '',
                ...targets.map((t) => effectiveValue(m.key, targetKey(t)) || 'default'),
            ];
            csvRows.push(cols.map(escapeCsv).join(','));
        });
        const blob = new Blob(['\ufeff' + csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `api-access-matrix-page-${page}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const memberIcon = (kind: AccessMatrixMember['kind']) => {
        if (kind === 'team') return <Users className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />;
        if (kind === 'staff') return <Building2 className="h-3.5 w-3.5 text-primary-600 shrink-0" aria-hidden="true" />;
        return <UserRound className="h-3.5 w-3.5 text-violet-600 shrink-0" aria-hidden="true" />;
    };

    return (
        <div className="space-y-5">
            {/* Sub-navigation: Pre-creation defaults/capabilities ALWAYS visible first! */}
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
                <button
                    type="button"
                    onClick={() => setActiveSubTab('defaults')}
                    className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                        activeSubTab === 'defaults'
                            ? 'bg-primary-600 text-white shadow-sm'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    Pre-Creation Permissions & Defaults
                </button>
                <button
                    type="button"
                    onClick={() => setActiveSubTab('matrix')}
                    className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                        activeSubTab === 'matrix'
                            ? 'bg-primary-600 text-white shadow-sm'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                >
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    Item Access Matrix (Collections / Folders / Docs)
                </button>
            </div>

            {activeSubTab === 'defaults' ? (
                <ProjectApiSettingsPanel
                    projectId={projectId}
                    surface={surface}
                    canEdit={effectiveCanManage}
                    onPermissionsChanged={onAccessChanged}
                />
            ) : !effectiveCanManage ? (
                <div className="ent-card p-8 text-center text-xs text-slate-500">
                    {isPortal
                        ? 'Client Portal API access is managed strictly by your delivery team. Contact your project manager to request access changes.'
                        : 'Only project managers or staff with "Manage API Access" can edit the item access matrix and Client Portal API access.'}
                </div>
            ) : (
                <div className="space-y-4">
                    {/* Filter & Action Toolbar */}
                    <div className="ent-card p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                                <div className="relative min-w-0 w-full sm:w-auto sm:min-w-[200px] flex-1 max-w-xs">
                                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                                    <input
                                        type="search"
                                        value={search}
                                        onChange={(e) => setSearch(e.target.value)}
                                        placeholder="Search member, email, or team..."
                                        className="ent-input pl-8 h-9 text-xs w-full"
                                    />
                                </div>
                                {!isPortal && (
                                    <select
                                        value={memberType}
                                        onChange={(e) => {
                                            setMemberType(e.target.value as any);
                                            setPage(1);
                                        }}
                                        aria-label="Filter member type"
                                        className="ent-input h-9 text-xs"
                                    >
                                        <option value="all">All Types</option>
                                        <option value="team">Employee Teams</option>
                                        <option value="staff">Staff Members</option>
                                        <option value="client">Client Members</option>
                                    </select>
                                )}
                                <select
                                    value={scope}
                                    onChange={(e) => setScope(e.target.value as any)}
                                    aria-label="Filter item scope"
                                    className="ent-input h-9 text-xs"
                                >
                                    <option value="all">All Items</option>
                                    <option value="collections">Collections Only</option>
                                    <option value="folders">Folders Only</option>
                                    <option value="docs">Docs Only</option>
                                </select>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <Button type="button" variant="outline" size="sm" onClick={handleExportCsv} disabled={!data}>
                                    <Download className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                    CSV
                                </Button>
                                <Button type="button" variant="outline" size="sm" onClick={loadMatrix} disabled={loading || saving}>
                                    <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                    Refresh
                                </Button>
                                {dirtyCount > 0 && (
                                    <Button type="button" variant="outline" size="sm" onClick={() => setDrafts({})} disabled={saving}>
                                        <Undo2 className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                        Discard ({dirtyCount})
                                    </Button>
                                )}
                                <Button type="button" size="sm" onClick={handleSaveAll} disabled={dirtyCount === 0 || saving}>
                                    <Save className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                    {saving ? 'Saving...' : `Save Changes${dirtyCount ? ` (${dirtyCount})` : ''}`}
                                </Button>
                            </div>
                        </div>

                        {/* Bulk Action Bar */}
                        {selectedMemberKeys.size > 0 && (
                            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary-200 bg-primary-50/70 px-3 py-2 text-xs">
                                <span className="font-semibold text-primary-900">
                                    {selectedMemberKeys.size} selected
                                </span>
                                <span className="text-slate-400">|</span>
                                <select
                                    value={bulkLevel}
                                    onChange={(e) => setBulkLevel(e.target.value)}
                                    aria-label="Bulk access level"
                                    className="ent-input h-8 text-xs py-0"
                                >
                                    {LEVEL_OPTIONS.map((o) => (
                                        <option key={o.value} value={o.value}>{o.label}</option>
                                    ))}
                                </select>
                                <Button type="button" variant="outline" size="sm" onClick={applyBulkToSelected}>
                                    Apply to visible items
                                </Button>
                                <span className="text-slate-400">|</span>
                                <select
                                    value={copySourceKey}
                                    onChange={(e) => setCopySourceKey(e.target.value)}
                                    aria-label="Copy permissions from"
                                    className="ent-input h-8 text-xs py-0 max-w-[180px]"
                                >
                                    <option value="">Copy from...</option>
                                    {members.map((m) => (
                                        <option key={m.key} value={m.key}>
                                            {m.label} ({m.kind})
                                        </option>
                                    ))}
                                </select>
                                <Button type="button" variant="outline" size="sm" onClick={applyCopyFromMember} disabled={!copySourceKey}>
                                    <Copy className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                                    Copy
                                </Button>
                            </div>
                        )}
                    </div>

                    {loading ? (
                        <div className="ent-card p-8 animate-pulse h-64" />
                    ) : error ? (
                        <ErrorState title="Failed to load matrix" message={error} onRetry={loadMatrix} />
                    ) : targets.length === 0 ? (
                        <div className="ent-card p-8 text-center space-y-2">
                            <p className="text-sm font-medium text-slate-800">
                                No API collections, folders, or docs exist yet.
                            </p>
                            <p className="text-xs text-slate-500">
                                Switch to <strong>Pre-Creation Permissions & Defaults</strong> above to grant members or teams permission to create collections, environments, and docs before anything exists!
                            </p>
                            <div className="pt-2">
                                <Button type="button" size="sm" onClick={() => setActiveSubTab('defaults')}>
                                    Open Pre-Creation Permissions
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <div className="ent-card overflow-hidden">
                            <div className="overflow-auto max-h-[540px]">
                                <table className="w-full border-collapse text-xs">
                                    <caption className="sr-only">API item access matrix</caption>
                                    <thead className="sticky top-0 z-20" style={{ backgroundColor: 'rgb(var(--surface, 255 255 255))' }}>
                                        <tr className="border-b border-slate-200">
                                            <th
                                                className="sticky left-0 z-30 border-r border-slate-200 px-3 py-2.5 text-left min-w-[210px]"
                                                style={{ backgroundColor: 'rgb(var(--surface, 255 255 255))' }}
                                            >
                                                <label className="flex items-center gap-2 cursor-pointer">
                                                    <input
                                                        type="checkbox"
                                                        checked={members.length > 0 && members.every((m) => selectedMemberKeys.has(m.key))}
                                                        onChange={toggleSelectAllPage}
                                                        aria-label="Select all members on page"
                                                        className="h-4 w-4 rounded border-slate-300"
                                                    />
                                                    <span className="font-semibold text-slate-700">Member / Team</span>
                                                </label>
                                            </th>
                                            {targets.map((t) => (
                                                <th
                                                    key={targetKey(t)}
                                                    className="border-r border-slate-100 px-3 py-2.5 text-left min-w-[140px] max-w-[180px]"
                                                >
                                                    <span className="block text-[11px] font-medium uppercase tracking-wide text-slate-500">
                                                        {t.scope === 'collections' ? 'Collection' : t.scope === 'folders' ? 'Folder' : 'Doc'}
                                                    </span>
                                                    <span className="block truncate font-semibold text-slate-800" title={t.label}>
                                                        {t.label}
                                                    </span>
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {members.length === 0 ? (
                                            <tr>
                                                <td colSpan={targets.length + 1} className="p-8 text-center text-slate-500">
                                                    No members or teams match your current filters.
                                                </td>
                                            </tr>
                                        ) : (
                                            members.map((m) => (
                                                <tr key={m.key} className="hover:bg-slate-50/60">
                                                    <td
                                                        className="sticky left-0 z-10 border-r border-slate-200 px-3 py-2 min-w-[210px]"
                                                        style={{ backgroundColor: 'rgb(var(--surface, 255 255 255))' }}
                                                    >
                                                        <div className="flex items-center gap-2 min-w-0">
                                                            <input
                                                                type="checkbox"
                                                                checked={selectedMemberKeys.has(m.key)}
                                                                onChange={() => toggleMemberSelect(m.key)}
                                                                aria-label={`Select ${m.label}`}
                                                                className="h-4 w-4 rounded border-slate-300 shrink-0"
                                                            />
                                                            {memberIcon(m.kind)}
                                                            <div className="min-w-0">
                                                                <div className="font-medium text-slate-900 truncate" title={m.label}>
                                                                    {m.label}
                                                                </div>
                                                                <div className="text-[11px] text-slate-500 truncate">
                                                                    {m.kind === 'team'
                                                                        ? `${m.memberCount ?? 0} members`
                                                                        : m.email || m.role || m.kind}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    {targets.map((t) => {
                                                        const tKey = targetKey(t);
                                                        const val = effectiveValue(m.key, tKey);
                                                        const isDirty = Object.prototype.hasOwnProperty.call(
                                                            drafts,
                                                            `${m.key}::${tKey}`
                                                        );
                                                        const opts = t.scope === 'docs' ? DOC_LEVEL_OPTIONS : LEVEL_OPTIONS;
                                                        return (
                                                            <td
                                                                key={tKey}
                                                                className={`border-r border-slate-100 px-2 py-1.5 ${
                                                                    isDirty ? 'bg-amber-50' : ''
                                                                }`}
                                                            >
                                                                <select
                                                                    value={val}
                                                                    disabled={saving}
                                                                    aria-label={`${m.label} access on ${t.label}`}
                                                                    onChange={(e) => setCell(m.key, tKey, e.target.value)}
                                                                    className={`w-full rounded-md border px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500 ${
                                                                        isDirty
                                                                            ? 'border-amber-400 bg-amber-50 font-semibold text-amber-900'
                                                                            : val
                                                                            ? 'border-primary-200 bg-primary-50/40 font-medium text-primary-900'
                                                                            : 'border-slate-200 bg-white text-slate-600'
                                                                    }`}
                                                                >
                                                                    {opts.map((o) => (
                                                                        <option key={o.value} value={o.value}>
                                                                            {o.label}
                                                                        </option>
                                                                    ))}
                                                                </select>
                                                            </td>
                                                        );
                                                    })}
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                            <Pagination
                                page={page}
                                pageSize={pageSize}
                                total={data?.total ?? 0}
                                onPageChange={setPage}
                                onPageSizeChange={(nextSize) => {
                                    setPageSize(nextSize);
                                    setPage(1);
                                }}
                                pageSizeOptions={[25, 50, 100]}
                                disabled={loading || saving}
                            />
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

'use client';

/**
 * Enterprise Execution History Panel:
 * - Server pagination (`Pagination` component)
 * - Filters: search URL, method, status class (2xx/4xx/5xx/error), scope (Mine / All Project)
 * - Clear history button (confirm modal)
 * - Responsive desktop table + mobile `MobileCardList` (fixes ui-rules + a11y clickable <tr>!)
 * - Open request / Re-run actions
 */

import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Play, RefreshCw, Search, Trash2, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Pagination } from '@/components/ui/Pagination';
import {
    MobileCard,
    MobileCardActions,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
} from '@/components/ui/MobileCardList';
import { useConfirm } from '@/context/ConfirmationContext';
import type { ApiHistoryEntry, ApiHistoryFilter } from '@/lib/api/api-workspace';

export interface HistoryPanelProps {
    entries: ApiHistoryEntry[];
    total?: number;
    page?: number;
    pageSize?: number;
    loading: boolean;
    error: string | null;
    canViewAll?: boolean;
    canClearAll?: boolean;
    filter?: ApiHistoryFilter;
    onFilterChange?: (next: ApiHistoryFilter) => void;
    onRefresh: () => void;
    onRerun?: (entry: ApiHistoryEntry) => void;
    onOpenRequest?: (requestId: string) => void;
    onClear?: (scope: 'mine' | 'all') => Promise<void>;
    emptyMessage?: string;
}

function statusClass(status: number | null, error: string | null): string {
    if (error || status === null) return 'bg-rose-50 text-rose-700 border-rose-200';
    if (status >= 200 && status < 300) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (status >= 300 && status < 400) return 'bg-blue-50 text-blue-700 border-blue-200';
    if (status >= 400 && status < 500) return 'bg-amber-50 text-amber-800 border-amber-200';
    return 'bg-rose-50 text-rose-700 border-rose-200';
}

function formatTime(iso: string | null): string {
    if (!iso) return '—';
    try {
        return new Date(iso).toLocaleString();
    } catch {
        return iso;
    }
}

export function HistoryPanel({
    entries,
    total,
    page = 1,
    pageSize = 20,
    loading,
    error,
    canViewAll = false,
    canClearAll = false,
    filter = {},
    onFilterChange,
    onRefresh,
    onRerun,
    onOpenRequest,
    onClear,
    emptyMessage = 'No API execution history yet.',
}: HistoryPanelProps) {
    const { confirm } = useConfirm();
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [clearing, setClearing] = useState(false);

    const updateFilter = (patch: Partial<ApiHistoryFilter>) => {
        onFilterChange?.({ ...filter, ...patch, page: patch.page ?? 1 });
    };

    const handleClear = async (scope: 'mine' | 'all') => {
        if (!onClear) return;
        const ok = await confirm({
            title: scope === 'all' ? 'Clear all project history' : 'Clear my history',
            message:
                scope === 'all'
                    ? 'Delete execution history for ALL members in this project?'
                    : 'Delete your execution history in this project?',
            confirmText: 'Clear History',
            type: 'danger',
        });
        if (!ok) return;
        setClearing(true);
        try {
            await onClear(scope);
        } finally {
            setClearing(false);
        }
    };

    const effectiveTotal = total ?? entries.length;

    return (
        <section className="ent-card overflow-hidden" aria-label="Execution history">
            <div className="border-b border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h3 className="text-sm font-semibold text-slate-900">Execution History</h3>
                        <p className="text-xs text-slate-500">URLs and snapshots are sanitized — secrets are never stored in history.</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={onRefresh} disabled={loading}>
                            <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                            Refresh
                        </Button>
                        {onClear && entries.length > 0 && (
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={clearing}
                                onClick={() => handleClear(canClearAll && filter.scope === 'all' ? 'all' : 'mine')}
                                className="text-rose-600 hover:bg-rose-50 hover:border-rose-200"
                            >
                                <Trash2 className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                                Clear
                            </Button>
                        )}
                    </div>
                </div>

                {onFilterChange && (
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="relative flex-1 min-w-[180px] max-w-xs">
                            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                            <input
                                type="search"
                                value={filter.search ?? ''}
                                onChange={(e) => updateFilter({ search: e.target.value })}
                                placeholder="Filter by URL..."
                                className="ent-input pl-8 h-8 text-xs w-full"
                            />
                        </div>
                        <CustomSelect
                            searchable={false}
                            value={filter.method ?? ''}
                            onChange={(val) => updateFilter({ method: val || undefined })}
                            ariaLabel="Filter by method"
                            className="w-[140px]"
                            options={[
                                { label: 'All methods', value: '' },
                                ...['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => ({
                                    label: m,
                                    value: m,
                                })),
                            ]}
                        />
                        <CustomSelect
                            searchable={false}
                            value={filter.status ?? ''}
                            onChange={(val) => updateFilter({ status: val || undefined })}
                            ariaLabel="Filter by status"
                            className="w-[175px]"
                            options={[
                                { label: 'All statuses', value: '' },
                                { label: '2xx Success', value: '2xx' },
                                { label: '3xx Redirect', value: '3xx' },
                                { label: '4xx Client Error', value: '4xx' },
                                { label: '5xx Server Error', value: '5xx' },
                                { label: 'Network/Blocked Error', value: 'error' },
                            ]}
                        />
                        {canViewAll && (
                            <CustomSelect
                                searchable={false}
                                value={filter.scope ?? 'mine'}
                                onChange={(val) => updateFilter({ scope: val as 'mine' | 'all' })}
                                ariaLabel="History scope"
                                className="w-[155px]"
                                options={[
                                    { label: 'My runs', value: 'mine' },
                                    { label: 'All project runs', value: 'all' },
                                ]}
                            />
                        )}
                    </div>
                )}
            </div>

            {error && (
                <p role="alert" className="m-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    {error}
                </p>
            )}

            {loading ? (
                <div className="p-6 text-center text-xs text-slate-500">Loading history…</div>
            ) : entries.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">{emptyMessage}</div>
            ) : (
                <>
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table w-full text-xs">
                            <caption className="sr-only">API execution history</caption>
                            <thead>
                                <tr>
                                    <th className="w-8"><span className="sr-only">Expand</span></th>
                                    <th>Method</th>
                                    <th>URL</th>
                                    <th>Status</th>
                                    <th>Time</th>
                                    <th>When</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {entries.map((entry) => {
                                    const expanded = expandedId === entry.id;
                                    return (
                                        <React.Fragment key={entry.id}>
                                            <tr>
                                                <td>
                                                    <button
                                                        type="button"
                                                        aria-expanded={expanded}
                                                        aria-label={`Toggle details for ${entry.method} ${entry.url}`}
                                                        onClick={() => setExpandedId(expanded ? null : entry.id)}
                                                        className="rounded p-1 text-slate-500 hover:bg-slate-100"
                                                    >
                                                        {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                                    </button>
                                                </td>
                                                <td>
                                                    <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                                                        {entry.method}
                                                    </span>
                                                </td>
                                                <td className="font-mono text-slate-700 max-w-xs truncate" title={entry.url}>
                                                    {entry.url || '—'}
                                                </td>
                                                <td>
                                                    <span className={`inline-flex rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${statusClass(entry.status, entry.error)}`}>
                                                        {entry.status ?? 'ERR'}
                                                    </span>
                                                </td>
                                                <td className="font-mono text-slate-600">
                                                    {entry.durationMs !== null ? `${entry.durationMs} ms` : '—'}
                                                </td>
                                                <td className="text-slate-500 whitespace-nowrap">{formatTime(entry.createdAt)}</td>
                                                <td className="text-right whitespace-nowrap">
                                                    <div className="inline-flex items-center gap-1">
                                                        {entry.requestId && onOpenRequest && (
                                                            <Button type="button" variant="outline" size="sm" onClick={() => onOpenRequest(entry.requestId!)} aria-label="Open request">
                                                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                                            </Button>
                                                        )}
                                                        {entry.requestId && onRerun && (
                                                            <Button type="button" variant="outline" size="sm" onClick={() => onRerun(entry)} aria-label="Re-run request">
                                                                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                                                            </Button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                            {expanded && (
                                                <tr className="bg-slate-50/70">
                                                    <td colSpan={7} className="p-3 space-y-2">
                                                        {entry.error && (
                                                            <p className="text-xs font-medium text-rose-700">Error: {entry.error}</p>
                                                        )}
                                                        <pre className="max-h-48 overflow-auto rounded bg-slate-900 p-3 font-mono text-[11px] text-slate-100">
                                                            {JSON.stringify(entry.requestSnapshot ?? entry.raw, null, 2)}
                                                        </pre>
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    <MobileCardList label="API execution history">
                        {entries.map((entry) => (
                            <MobileCard key={entry.id}>
                                <MobileCardHeader
                                    primary={<span className="font-mono">{entry.method} {entry.url || '—'}</span>}
                                    secondary={formatTime(entry.createdAt)}
                                    right={
                                        <span className={`inline-flex rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${statusClass(entry.status, entry.error)}`}>
                                            {entry.status ?? 'ERR'}
                                        </span>
                                    }
                                />
                                <MobileCardFields>
                                    <MobileCardField label="Duration" mono value={entry.durationMs !== null ? `${entry.durationMs} ms` : '—'} />
                                    {entry.error && (
                                        <MobileCardField label="Error" value={<span className="text-rose-600">{entry.error}</span>} />
                                    )}
                                </MobileCardFields>
                                <MobileCardActions>
                                    {entry.requestId && onOpenRequest && (
                                        <button
                                            type="button"
                                            onClick={() => onOpenRequest(entry.requestId!)}
                                            className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700"
                                        >
                                            Open
                                        </button>
                                    )}
                                    {entry.requestId && onRerun && (
                                        <button
                                            type="button"
                                            onClick={() => onRerun(entry)}
                                            className="rounded-md border border-primary-200 px-2.5 py-1.5 text-xs font-medium text-primary-700"
                                        >
                                            Re-run
                                        </button>
                                    )}
                                </MobileCardActions>
                            </MobileCard>
                        ))}
                    </MobileCardList>

                    {onFilterChange && effectiveTotal > pageSize && (
                        <Pagination
                            page={page}
                            pageSize={pageSize}
                            total={effectiveTotal}
                            onPageChange={(nextPage) => updateFilter({ page: nextPage })}
                            disabled={loading}
                        />
                    )}
                </>
            )}
        </section>
    );
}

'use client';

/**
 * Recent executions for one project (`GET .../api/history`). Rows show the
 * method, a shortened URL, a status badge (token bg + dot + text), duration,
 * relative time and actor name; clicking a row reveals metadata plus a
 * Re-run action when the row still points at a saved request.
 *
 * The response shape is not frozen yet, so rows come from
 * `normalizeHistoryEntries` (lib/api/api-workspace.ts) and every field degrades
 * to an explicit dash instead of being invented. Loading / empty / error states
 * are all rendered inline; `refreshKey` lets the page refetch after Send.
 */
import { Fragment, useEffect, useRef, useState } from 'react';
import {
    AlertTriangle, ChevronDown, ChevronRight, History, Play, RefreshCw,
} from 'lucide-react';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { apiErrorMessage, httpStatusOf, type ApiHistoryEntry } from '@/lib/api/api-workspace';
import { MethodChip } from './ApiTreePanel';
import { formatDateTime } from '@/lib/format';

const shortUrl = (url: string, max = 72): string => {
    if (!url) return '—';
    return url.length <= max ? url : `${url.slice(0, max - 1)}…`;
};

const formatDuration = (ms: number | null): string => (ms == null ? '—' : `${ms} ms`);

const formatBytes = (bytes: number | null): string => {
    if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatTime = (iso: string | null): { label: string; title: string } => {
    if (!iso) return { label: '—', title: 'Unknown time' };
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return { label: iso, title: iso };
    const minutes = Math.floor((Date.now() - date.getTime()) / 60000);
    const label =
        minutes < 1
            ? 'Just now'
            : minutes < 60
            ? `${minutes}m ago`
            : minutes < 60 * 24
            ? `${Math.floor(minutes / 60)}h ago`
            : `${Math.floor(minutes / (60 * 24))}d ago`;
    return { label, title: formatDateTime(date) };
};

const statusMeta = (
    status: number | null,
    error: string | null
): { label: string; className: string; dot: string } => {
    if (status == null) {
        return error
            ? { label: 'Failed', className: 'bg-rose-50 text-rose-700 border-rose-200', dot: 'bg-rose-500' }
            : { label: 'Unknown', className: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' };
    }
    if (status >= 200 && status < 300)
        return { label: `${status}`, className: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' };
    if (status >= 300 && status < 400)
        return { label: `${status}`, className: 'bg-sky-50 text-sky-700 border-sky-200', dot: 'bg-sky-500' };
    if (status >= 400 && status < 500)
        return { label: `${status}`, className: 'bg-amber-50 text-amber-700 border-amber-200', dot: 'bg-amber-500' };
    return { label: `${status}`, className: 'bg-rose-50 text-rose-700 border-rose-200', dot: 'bg-rose-500' };
};

export interface HistoryPanelProps {
    /** Loads one page of history; the panel owns loading/error/empty states. */
    fetchHistory: () => Promise<ApiHistoryEntry[]>;
    /** Bumped by the page after Send so the panel refetches. */
    refreshKey?: number;
    /** Re-run a saved request by id (the server enforces execute access). */
    onRerun?: (requestId: string) => void;
    /** Whether the current surface has execute access (UI affordance only). */
    canRerun?: boolean;
    /** An execution triggered from history is in flight. */
    rerunning?: boolean;
    emptyLabel?: string;
}

export function HistoryPanel({
    fetchHistory,
    refreshKey = 0,
    onRerun,
    canRerun = false,
    rerunning = false,
    emptyLabel = 'No executions yet. Send a request and it will appear here.',
}: HistoryPanelProps) {
    const [entries, setEntries] = useState<ApiHistoryEntry[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [version, setVersion] = useState(0);
    const [expandedId, setExpandedId] = useState<string | null>(null);

    // Keep the loader in a ref so an inline arrow from the page does not refetch on every render.
    const fetchRef = useRef(fetchHistory);
    useEffect(() => {
        fetchRef.current = fetchHistory;
    });

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError(null);
        fetchRef.current()
            .then((rows) => {
                if (!cancelled) setEntries(rows);
            })
            .catch((loadError) => {
                if (cancelled) return;
                setEntries([]);
                setError(
                    httpStatusOf(loadError) === 404
                        ? 'Execution history is not available yet (the history read route is still landing).'
                        : apiErrorMessage(loadError, 'Failed to load execution history')
                );
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [refreshKey, version]);

    return (
        <section className="ent-card p-4 md:p-5" aria-label="Execution history">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-slate-500">
                    <History size={12} aria-hidden="true" /> History
                    {!loading && !error && entries.length > 0 && (
                        <span className="rounded-full bg-slate-100 px-1.5 text-[9px] tabular-nums text-slate-500">
                            {entries.length}
                        </span>
                    )}
                </h3>
                <button
                    type="button"
                    onClick={() => setVersion((current) => current + 1)}
                    aria-label="Reload execution history"
                    title="Reload execution history"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                    <RefreshCw size={13} aria-hidden="true" className={loading ? 'animate-spin' : undefined} />
                </button>
            </div>

            {loading ? (
                <div className="space-y-1.5" role="status" aria-label="Loading execution history">
                    {[0, 1, 2].map((row) => (
                        <div key={row} className="h-8 w-full shimmer rounded" aria-hidden="true" />
                    ))}
                    <span className="sr-only">Loading execution history…</span>
                </div>
            ) : error ? (
                <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2" role="alert">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-rose-700">
                        <AlertTriangle size={13} aria-hidden="true" /> Could not load history
                    </p>
                    <p className="mt-0.5 text-xs text-rose-600">{error}</p>
                    <button
                        type="button"
                        onClick={() => setVersion((current) => current + 1)}
                        className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-rose-700 hover:text-rose-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                    >
                        <RefreshCw size={11} aria-hidden="true" /> Retry
                    </button>
                </div>
            ) : entries.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-slate-200 px-4 py-6 text-center">
                    <History size={18} className="mb-2 text-slate-300" aria-hidden="true" />
                    <p className="text-xs font-medium text-slate-400">{emptyLabel}</p>
                </div>
            ) : (
                <div className="ent-table-container max-h-[340px] overflow-auto">
                    <table className="ent-table w-full text-xs">
                        <caption className="sr-only">Recent executions for this project</caption>
                        <thead>
                            <tr>
                                <th scope="col" className="w-8">
                                    <span className="sr-only">Details</span>
                                </th>
                                <th scope="col" className="text-left">Method</th>
                                <th scope="col" className="text-left">URL</th>
                                <th scope="col" className="text-left">Status</th>
                                <th scope="col" className="text-right">Duration</th>
                                <th scope="col" className="text-left">Time</th>
                                <th scope="col" className="text-left">Actor</th>
                            </tr>
                        </thead>
                        <tbody>
                            {entries.map((entry, index) => {
                                const expanded = expandedId === entry.id;
                                const meta = statusMeta(entry.status, entry.error);
                                const time = formatTime(entry.createdAt);
                                const detailsId = `api-history-details-${index}`;
                                const requestId = entry.requestId;
                                return (
                                    <Fragment key={entry.id}>
                                        <tr
                                            className="cursor-pointer transition-colors hover:bg-slate-50"
                                            onClick={() => setExpandedId(expanded ? null : entry.id)}
                                        >
                                            <td>
                                                <button
                                                    type="button"
                                                    aria-expanded={expanded}
                                                    aria-controls={detailsId}
                                                    aria-label={`${expanded ? 'Hide' : 'Show'} details for ${entry.method} ${entry.url || 'execution'}`}
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        setExpandedId(expanded ? null : entry.id);
                                                    }}
                                                    className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                                                >
                                                    {expanded ? (
                                                        <ChevronDown size={13} aria-hidden="true" />
                                                    ) : (
                                                        <ChevronRight size={13} aria-hidden="true" />
                                                    )}
                                                </button>
                                            </td>
                                            <td><MethodChip method={entry.method} /></td>
                                            <td className="max-w-[280px]">
                                                <span
                                                    className="block truncate font-mono text-[11px] text-slate-600"
                                                    title={entry.url}
                                                >
                                                    {shortUrl(entry.url)}
                                                </span>
                                            </td>
                                            <td>
                                                <span
                                                    className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider ${meta.className}`}
                                                >
                                                    <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
                                                    {meta.label}
                                                </span>
                                            </td>
                                            <td className="text-right font-mono tabular-nums text-slate-600">
                                                {formatDuration(entry.durationMs)}
                                            </td>
                                            <td>
                                                <span className="whitespace-nowrap text-slate-500" title={time.title}>
                                                    {time.label}
                                                </span>
                                            </td>
                                            <td className="max-w-[140px]">
                                                <span className="block truncate text-slate-600">
                                                    {entry.actorName ?? '—'}
                                                </span>
                                            </td>
                                        </tr>
                                        {expanded && (
                                            <tr id={detailsId} className="bg-slate-50/70">
                                                <td colSpan={7} className="!py-3">
                                                    <div className="space-y-2">
                                                        <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-[10px] sm:grid-cols-2">
                                                            <div className="min-w-0">
                                                                <dt className="font-black uppercase tracking-widest text-slate-400">Full URL</dt>
                                                                <dd className="break-all font-mono text-[11px] text-slate-600">
                                                                    {entry.url || '—'}
                                                                </dd>
                                                            </div>
                                                            <div>
                                                                <dt className="font-black uppercase tracking-widest text-slate-400">Request ID</dt>
                                                                <dd className="font-mono text-[11px] text-slate-600">
                                                                    {requestId ?? 'Ad-hoc execution'}
                                                                </dd>
                                                            </div>
                                                            <div>
                                                                <dt className="font-black uppercase tracking-widest text-slate-400">Duration</dt>
                                                                <dd className="tabular-nums text-slate-600">{formatDuration(entry.durationMs)}</dd>
                                                            </div>
                                                            <div>
                                                                <dt className="font-black uppercase tracking-widest text-slate-400">Response size</dt>
                                                                <dd className="tabular-nums text-slate-600">{formatBytes(entry.responseSize)}</dd>
                                                            </div>
                                                            <div>
                                                                <dt className="font-black uppercase tracking-widest text-slate-400">Actor</dt>
                                                                <dd className="text-slate-600">{entry.actorName ?? 'Unknown'}</dd>
                                                            </div>
                                                            <div>
                                                                <dt className="font-black uppercase tracking-widest text-slate-400">Executed at</dt>
                                                                <dd className="text-slate-600">
                                                                    {entry.createdAt
                                                                        ? formatDateTime(entry.createdAt)
                                                                        : 'Unknown'}
                                                                </dd>
                                                            </div>
                                                        </dl>

                                                        {entry.error && (
                                                            <p
                                                                role="alert"
                                                                className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-600"
                                                            >
                                                                {entry.error}
                                                            </p>
                                                        )}

                                                        <div className="flex flex-wrap items-center gap-3">
                                                            {onRerun && requestId && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => onRerun(requestId)}
                                                                    disabled={!canRerun || rerunning}
                                                                    title={
                                                                        canRerun
                                                                            ? 'Execute this saved request again'
                                                                            : 'You need run (execute) access to re-run this request'
                                                                    }
                                                                    className="ent-button-primary inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                                                                >
                                                                    {rerunning ? (
                                                                        <LoadingSpinner size="sm" />
                                                                    ) : (
                                                                        <Play size={11} aria-hidden="true" />
                                                                    )}
                                                                    Re-run
                                                                </button>
                                                            )}
                                                            <details className="text-[10px] text-slate-500">
                                                                <summary className="cursor-pointer font-bold">Raw entry</summary>
                                                                <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-slate-900 p-2 font-mono text-[10px] text-white">
                                                                    {JSON.stringify(entry.raw, null, 2)}
                                                                </pre>
                                                            </details>
                                                        </div>
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}

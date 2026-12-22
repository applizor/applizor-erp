'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Filter, RefreshCw, Users } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { PermissionGuard } from '@/components/PermissionGuard';
import { ExportButton } from '@/components/import-export/ExportButton';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { CustomSelect, SelectOption } from '@/components/ui/CustomSelect';
import { usePermission } from '@/hooks/usePermission';
import { formatDateTime } from '@/lib/format';
import {
    funnelApi,
    FunnelParams,
    FunnelReport,
    FunnelStageKey,
    jobOpeningsApi,
    JobOpening
} from '@/lib/api/recruitment';

/** Fixed chain order from the API contract (rejected is terminal and not part of it). */
const CHAIN_KEYS: FunnelStageKey[] = ['applied', 'screening', 'interview', 'offer', 'hired'];

const toDateInput = (date: Date): string =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** Default report window: the last 30 days, inclusive of today. */
const lastThirtyDays = () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    return { from: toDateInput(start), to: toDateInput(now) };
};

const describeRange = (range: FunnelReport['range']): string => {
    if (!range.from && !range.to) return 'All time';
    return `${range.from ?? 'Start'} → ${range.to ?? 'Today'}`;
};

const formatRate = (rate: number): string => `${rate.toFixed(1)}%`;

function SummaryCard({
    label,
    value,
    hint,
    tone = 'default'
}: {
    label: string;
    value: string;
    hint?: string;
    tone?: 'default' | 'hired' | 'rejected' | 'rate';
}) {
    const toneClass =
        tone === 'hired'
            ? 'text-emerald-700'
            : tone === 'rejected'
              ? 'text-rose-700'
              : tone === 'rate'
                ? 'text-primary-700'
                : 'text-slate-900';
    return (
        <div className="ent-card min-w-0 p-4">
            <p className="stat-label">{label}</p>
            <p className={`stat-value mt-1 font-mono tabular-nums ${toneClass}`}>{value}</p>
            {hint && (
                <p className="mt-0.5 truncate text-[9px] font-bold uppercase tracking-widest text-slate-500">
                    {hint}
                </p>
            )}
        </div>
    );
}

function OfferBadge({
    label,
    count,
    tone
}: {
    label: string;
    count: number;
    tone: 'warning' | 'success' | 'danger';
}) {
    const toneClass =
        tone === 'success' ? 'ent-badge-success' : tone === 'danger' ? 'ent-badge-danger' : 'ent-badge-warning';
    return (
        <span className={`ent-badge inline-flex items-center gap-1.5 ${toneClass}`}>
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            {label}
            <span className="font-mono tabular-nums">{count}</span>
        </span>
    );
}

/** Loading branch: summary card skeletons + the chart placeholder. */
function FunnelSkeleton() {
    return (
        <div className="space-y-4" role="status" aria-label="Loading funnel report">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
                {Array.from({ length: 4 }).map((_, index) => (
                    <div key={index} className="ent-card p-4">
                        <Skeleton className="h-3 w-2/3" />
                        <Skeleton className="mt-2 h-5 w-1/2" />
                    </div>
                ))}
            </div>
            <div className="ent-card p-5">
                <Skeleton className="h-4 w-1/4" />
                <div className="mt-5 space-y-4">
                    {Array.from({ length: 5 }).map((_, index) => (
                        <div key={index}>
                            <div className="flex items-center justify-between gap-4">
                                <Skeleton className="h-3 w-24" />
                                <Skeleton className="h-3 w-10" />
                            </div>
                            <Skeleton className="mt-1.5 h-2.5 w-full" />
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}

export default function FunnelReportPage() {
    const { can } = usePermission();
    const canRead = can('Recruitment', 'read');

    const initial = useMemo(lastThirtyDays, []);
    const [from, setFrom] = useState(initial.from);
    const [to, setTo] = useState(initial.to);
    const [jobOpeningId, setJobOpeningId] = useState('');
    const [jobOptions, setJobOptions] = useState<SelectOption[]>([]);
    const [report, setReport] = useState<FunnelReport | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');

    // Same rule as the API: equal dates are valid, only from > to is rejected.
    const rangeError = from && to && from > to ? 'From must be before to' : '';

    // Guards against out-of-order responses when filters change quickly.
    const requestIdRef = useRef(0);

    const load = useCallback(async () => {
        if (rangeError) return;
        const requestId = ++requestIdRef.current;
        try {
            setError('');
            setIsLoading(true);
            const params: FunnelParams = {
                jobOpeningId: jobOpeningId || undefined,
                from: from || undefined,
                to: to || undefined
            };
            const data = await funnelApi.get(params);
            if (requestId !== requestIdRef.current) return;
            setReport(data);
        } catch (err: any) {
            if (requestId !== requestIdRef.current) return;
            setError(err?.response?.data?.error || 'Failed to load funnel report');
        } finally {
            if (requestId === requestIdRef.current) setIsLoading(false);
        }
    }, [jobOpeningId, from, to, rangeError]);

    useEffect(() => {
        if (!canRead) return;
        let cancelled = false;
        jobOpeningsApi
            .getAll()
            .then((jobs) => {
                if (cancelled) return;
                const list = Array.isArray(jobs) ? (jobs as JobOpening[]) : [];
                setJobOptions([
                    { label: 'All job openings', value: '' },
                    ...list.map((job) => ({ label: job.title, value: job.id }))
                ]);
            })
            .catch((err) => {
                console.error('Failed to load job openings for funnel filters:', err);
            });
        return () => {
            cancelled = true;
        };
    }, [canRead]);

    useEffect(() => {
        if (!canRead) return;
        load();
    }, [canRead, load]);

    const stageByKey = useMemo(
        () => new Map((report?.stages ?? []).map((stage) => [stage.key, stage])),
        [report]
    );
    const conversionByFrom = useMemo(
        () => new Map((report?.conversion ?? []).map((row) => [row.from, row])),
        [report]
    );

    const total = report?.total ?? 0;
    const hired = stageByKey.get('hired')?.count ?? 0;
    const rejected = stageByKey.get('rejected')?.count ?? 0;
    const hireRate = total > 0 ? Math.round((hired / total) * 1000) / 10 : 0;
    const chainCounts = CHAIN_KEYS.map((key) => stageByKey.get(key)?.count ?? 0);
    const maxChainCount = Math.max(...chainCounts, 1);
    const hasRange = Boolean(from || to);

    const clearDateRange = () => {
        setFrom('');
        setTo('');
    };

    if (!canRead) return <AccessDenied />;

    return (
        <div className="space-y-4">
            <PageHeader
                title="Funnel Report"
                subtitle="Candidate pipeline conversion by stage"
                icon={Filter}
                actions={
                    <PermissionGuard module="Recruitment" action="read">
                        <ExportButton
                            label="Export CSV"
                            filename={`recruitment-funnel_${from || 'all'}_${to || 'all'}.csv`}
                            title="Download the funnel report as CSV"
                            disabled={isLoading || Boolean(rangeError)}
                            request={() =>
                                funnelApi.exportCsv({
                                    jobOpeningId: jobOpeningId || undefined,
                                    from: from || undefined,
                                    to: to || undefined
                                })
                            }
                        />
                    </PermissionGuard>
                }
            />

            <form
                className="ent-card flex flex-col gap-3 p-3 lg:flex-row lg:items-end"
                onSubmit={(event) => {
                    event.preventDefault();
                    load();
                }}
            >
                <div className="min-w-0 lg:w-72">
                    <CustomSelect
                        label="Job opening"
                        options={jobOptions}
                        value={jobOpeningId}
                        onChange={setJobOpeningId}
                        placeholder="All job openings"
                        searchable
                        ariaLabel="Filter by job opening"
                    />
                </div>
                <div className="min-w-0 lg:w-44">
                    <label htmlFor="funnel-from" className="ent-label">
                        From
                    </label>
                    <input
                        id="funnel-from"
                        type="date"
                        className={`ent-input ${rangeError ? 'ent-input-error' : ''}`}
                        value={from}
                        onChange={(event) => setFrom(event.target.value)}
                        aria-invalid={Boolean(rangeError)}
                        aria-describedby={rangeError ? 'funnel-range-error' : undefined}
                    />
                </div>
                <div className="min-w-0 lg:w-44">
                    <label htmlFor="funnel-to" className="ent-label">
                        To
                    </label>
                    <input
                        id="funnel-to"
                        type="date"
                        className={`ent-input ${rangeError ? 'ent-input-error' : ''}`}
                        value={to}
                        onChange={(event) => setTo(event.target.value)}
                        aria-invalid={Boolean(rangeError)}
                        aria-describedby={rangeError ? 'funnel-range-error' : undefined}
                    />
                </div>
                <div className="flex items-center gap-2 lg:ml-auto">
                    <button
                        type="submit"
                        className="ent-button-secondary inline-flex items-center gap-2"
                        disabled={isLoading || Boolean(rangeError)}
                    >
                        <RefreshCw
                            size={14}
                            className={isLoading ? 'animate-spin motion-reduce:animate-none' : ''}
                            aria-hidden="true"
                        />
                        Refresh
                    </button>
                </div>
            </form>

            {rangeError && (
                <p id="funnel-range-error" role="alert" className="text-[11px] font-bold text-rose-600">
                    {rangeError}
                </p>
            )}

            {error ? (
                <ErrorState title="Unable to load funnel report" message={error} onRetry={load} />
            ) : isLoading ? (
                <FunnelSkeleton />
            ) : report ? (
                <>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
                        <SummaryCard
                            label="Total candidates"
                            value={String(total)}
                            hint={describeRange(report.range)}
                        />
                        <SummaryCard
                            label="Hired"
                            value={String(hired)}
                            hint="Reached the hired stage"
                            tone="hired"
                        />
                        <SummaryCard
                            label="Hire rate"
                            value={formatRate(hireRate)}
                            hint={`${hired} of ${total} candidates`}
                            tone="rate"
                        />
                        <SummaryCard
                            label="Rejected"
                            value={String(rejected)}
                            hint="Terminal stage"
                            tone="rejected"
                        />
                    </div>

                    {total === 0 ? (
                        <EmptyState
                            icon={Users}
                            title="No candidates in this range"
                            description="Adjust the date range or job opening filter to see pipeline data."
                            action={
                                hasRange ? (
                                    <button type="button" onClick={clearDateRange} className="ent-button-secondary">
                                        Search all time
                                    </button>
                                ) : jobOpeningId ? (
                                    <button
                                        type="button"
                                        onClick={() => setJobOpeningId('')}
                                        className="ent-button-secondary"
                                    >
                                        All job openings
                                    </button>
                                ) : undefined
                            }
                        />
                    ) : (
                        <section className="ent-card p-4 md:p-5" aria-labelledby="funnel-chart-heading">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <h2
                                        id="funnel-chart-heading"
                                        className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-500"
                                    >
                                        Pipeline stages
                                    </h2>
                                    <p className="mt-1 text-[9px] font-bold uppercase tracking-widest text-slate-500">
                                        {describeRange(report.range)} · {report.range.timezone} · generated{' '}
                                        {formatDateTime(report.generatedAt)}
                                    </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">
                                        Offers
                                    </span>
                                    <OfferBadge label="Pending" count={report.offers.pending} tone="warning" />
                                    <OfferBadge label="Accepted" count={report.offers.accepted} tone="success" />
                                    <OfferBadge label="Rejected" count={report.offers.rejected} tone="danger" />
                                </div>
                            </div>

                            <ol className="mt-5 space-y-4">
                                {CHAIN_KEYS.map((key) => {
                                    const stage = stageByKey.get(key);
                                    const count = stage?.count ?? 0;
                                    const width = Math.round((count / maxChainCount) * 1000) / 10;
                                    const conversion = conversionByFrom.get(key);
                                    const nextLabel = conversion
                                        ? stageByKey.get(conversion.to)?.label ?? conversion.to
                                        : null;
                                    return (
                                        <li key={key} className="min-w-0">
                                            <div className="flex items-baseline justify-between gap-3">
                                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-600">
                                                    {stage?.label ?? key}
                                                </span>
                                                <span className="font-mono text-xs font-black tabular-nums text-slate-900">
                                                    {count}
                                                </span>
                                            </div>
                                            <div
                                                className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-100"
                                                aria-hidden="true"
                                            >
                                                <div
                                                    className="h-full rounded-full bg-primary-600 transition-[width] duration-300 motion-reduce:transition-none"
                                                    style={{ width: `${count > 0 ? Math.max(width, 2) : 0}%` }}
                                                />
                                            </div>
                                            {conversion && nextLabel && (
                                                <p className="mt-1 text-[9px] font-bold uppercase tracking-widest text-slate-500">
                                                    {formatRate(conversion.rate)}{' '}
                                                    <span aria-hidden="true">→</span>
                                                    <span className="sr-only">to</span> {nextLabel}
                                                </p>
                                            )}
                                        </li>
                                    );
                                })}
                            </ol>
                        </section>
                    )}
                </>
            ) : null}
        </div>
    );
}

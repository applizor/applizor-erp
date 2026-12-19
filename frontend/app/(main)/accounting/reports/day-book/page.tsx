'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
    BookOpen,
    CalendarDays,
    Filter,
    RefreshCw,
    RotateCcw,
    Search,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { ExportButton } from '@/components/import-export/ExportButton';
import { Pagination } from '@/components/ui/Pagination';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import {
    MobileCard,
    MobileCardHeader,
    MobileCardList,
    MobileCardSkeleton,
} from '@/components/ui/MobileCardList';
import { usePermission } from '@/hooks/usePermission';
import { useCurrency } from '@/context/CurrencyContext';
import { formatDate } from '@/lib/format';
import {
    accountingApi,
    DayBookEntry,
    DayBookParams,
    DayBookReport,
    DayBookStatus,
    LedgerAccount,
} from '@/lib/api/accounting';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const toDateInput = (date: Date): string =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** Default range for new accounting report pages: first of the current month → today. */
const currentMonthToToday = () => {
    const now = new Date();
    return {
        start: toDateInput(new Date(now.getFullYear(), now.getMonth(), 1)),
        end: toDateInput(now),
    };
};

const isValidDateKey = (key: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
    const [year, month, day] = key.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    );
};

const toUtcMs = (key: string): number => {
    const [year, month, day] = key.split('-').map(Number);
    return Date.UTC(year, month - 1, day);
};

/** Same messages as the API (spec §3.0), so inline errors match a 400 exactly. */
const validateRange = (startDate: string, endDate: string): string => {
    if (!startDate || !endDate) return 'startDate and endDate are required';
    if (!isValidDateKey(startDate) || !isValidDateKey(endDate)) {
        return 'startDate and endDate must be valid dates';
    }
    const start = toUtcMs(startDate);
    const end = toUtcMs(endDate);
    if (start > end) return 'startDate must be before or equal to endDate';
    if ((end - start) / MS_PER_DAY > 366) return 'Date range must not exceed 366 days';
    return '';
};

/** '@db.Date' keys parse as UTC; render them in local time without a day shift. */
const parseDateKey = (key: string): Date => {
    const [year, month, day] = key.split('-').map(Number);
    return new Date(year, month - 1, day);
};

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

const STATUS_STYLES: Record<string, string> = {
    posted: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    draft: 'border-amber-200 bg-amber-50 text-amber-700',
};

function StatusBadge({ status }: { status: string }) {
    const style = STATUS_STYLES[status] ?? 'border-slate-200 bg-slate-100 text-slate-600';
    return (
        <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${style}`}
        >
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            {status}
        </span>
    );
}

interface DayBookFilters {
    startDate: string;
    endDate: string;
    accountId: string;
    search: string;
    status: DayBookStatus;
}

export default function DayBookPage() {
    const { can } = usePermission();
    const canRead = can('Accounting', 'read');
    const { formatCurrency } = useCurrency();

    const initialRange = useMemo(currentMonthToToday, []);
    const [filters, setFilters] = useState<DayBookFilters>({
        startDate: initialRange.start,
        endDate: initialRange.end,
        accountId: '',
        search: '',
        status: 'posted',
    });
    const [applied, setApplied] = useState<DayBookParams>({
        startDate: initialRange.start,
        endDate: initialRange.end,
        status: 'posted',
    });
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(50);
    const [report, setReport] = useState<DayBookReport | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');
    const [accounts, setAccounts] = useState<LedgerAccount[]>([]);
    const [accountsError, setAccountsError] = useState('');

    const rangeError = validateRange(filters.startDate, filters.endDate);

    const load = useCallback(async () => {
        if (!canRead) return;
        if (validateRange(applied.startDate, applied.endDate)) return;
        try {
            setIsLoading(true);
            setError('');
            const result = await accountingApi.getDayBook({ ...applied, page, limit });
            setReport(result);
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to generate day book report');
            setReport(null);
        } finally {
            setIsLoading(false);
        }
    }, [canRead, applied, page, limit]);

    useEffect(() => {
        load();
    }, [load]);

    useEffect(() => {
        if (!canRead) return;
        let cancelled = false;
        accountingApi
            .getAccounts()
            .then((list) => {
                if (!cancelled) setAccounts(list);
            })
            .catch(() => {
                if (!cancelled) setAccountsError('Could not load accounts.');
            });
        return () => {
            cancelled = true;
        };
    }, [canRead]);

    const handleApply = (event?: React.FormEvent) => {
        event?.preventDefault();
        if (rangeError) return;
        setPage(1);
        setApplied({
            startDate: filters.startDate,
            endDate: filters.endDate,
            accountId: filters.accountId || undefined,
            search: filters.search.trim() || undefined,
            status: filters.status,
        });
    };

    const handleReset = () => {
        const range = currentMonthToToday();
        setFilters({
            startDate: range.start,
            endDate: range.end,
            accountId: '',
            search: '',
            status: 'posted',
        });
        setPage(1);
        setApplied({ startDate: range.start, endDate: range.end, status: 'posted' });
    };

    const dayGroups = useMemo(() => {
        const map = new Map<string, DayBookEntry[]>();
        for (const entry of report?.entries ?? []) {
            const list = map.get(entry.date) ?? [];
            list.push(entry);
            map.set(entry.date, list);
        }
        return Array.from(map.entries()).map(([date, entries]) => ({
            date,
            entries,
            debit: round2(entries.reduce((sum, entry) => sum + entry.totalDebit, 0)),
            credit: round2(entries.reduce((sum, entry) => sum + entry.totalCredit, 0)),
        }));
    }, [report]);

    const isEmpty = !!report && report.entries.length === 0;
    const exportFilename = `day-book_${applied.startDate}_${applied.endDate}.csv`;

    if (!canRead) return <AccessDenied />;

    return (
        <div className="space-y-4">
            <PageHeader
                title="Day Book"
                subtitle="Date-ranged journal entries · grouped by day with debit/credit totals"
                icon={BookOpen}
                actions={
                    <ExportButton
                        label="Export CSV"
                        filename={exportFilename}
                        title="Download the filtered day book as CSV"
                        disabled={!!rangeError || isLoading}
                        request={() => accountingApi.downloadDayBook(applied)}
                    />
                }
            />

            <form
                onSubmit={handleApply}
                className="ent-card flex flex-col gap-3 p-3 lg:flex-row lg:flex-wrap lg:items-end"
            >
                <div>
                    <label htmlFor="daybook-start" className="ent-label">
                        From
                    </label>
                    <input
                        id="daybook-start"
                        type="date"
                        className={`ent-input ${rangeError ? 'ent-input-error' : ''}`}
                        value={filters.startDate}
                        onChange={(e) => setFilters({ ...filters, startDate: e.target.value })}
                        aria-invalid={!!rangeError}
                        aria-describedby={rangeError ? 'daybook-range-error' : undefined}
                    />
                </div>
                <div>
                    <label htmlFor="daybook-end" className="ent-label">
                        To
                    </label>
                    <input
                        id="daybook-end"
                        type="date"
                        className={`ent-input ${rangeError ? 'ent-input-error' : ''}`}
                        value={filters.endDate}
                        onChange={(e) => setFilters({ ...filters, endDate: e.target.value })}
                        aria-invalid={!!rangeError}
                        aria-describedby={rangeError ? 'daybook-range-error' : undefined}
                    />
                </div>
                <div className="min-w-0">
                    <label htmlFor="daybook-account" className="ent-label">
                        Account
                    </label>
                    <select
                        id="daybook-account"
                        className="ent-select w-full lg:w-56"
                        value={filters.accountId}
                        onChange={(e) => setFilters({ ...filters, accountId: e.target.value })}
                    >
                        <option value="">All accounts</option>
                        {accounts.map((account) => (
                            <option key={account.id} value={account.id}>
                                {account.code} · {account.name}
                            </option>
                        ))}
                    </select>
                    {accountsError && (
                        <p className="mt-1 text-[10px] font-bold text-rose-600">{accountsError}</p>
                    )}
                </div>
                <div className="min-w-0">
                    <label htmlFor="daybook-search" className="ent-label">
                        Search
                    </label>
                    <div className="relative">
                        <Search
                            size={13}
                            aria-hidden="true"
                            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                        />
                        <input
                            id="daybook-search"
                            type="search"
                            maxLength={100}
                            placeholder="Reference or description"
                            className="ent-input w-full pl-8 lg:w-60"
                            value={filters.search}
                            onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                        />
                    </div>
                </div>
                <div>
                    <label htmlFor="daybook-status" className="ent-label">
                        Status
                    </label>
                    <select
                        id="daybook-status"
                        className="ent-select"
                        value={filters.status}
                        onChange={(e) =>
                            setFilters({ ...filters, status: e.target.value as DayBookStatus })
                        }
                    >
                        <option value="posted">Posted</option>
                        <option value="draft">Draft</option>
                        <option value="all">All</option>
                    </select>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        type="submit"
                        disabled={!!rangeError}
                        className="ent-button-primary inline-flex items-center gap-2"
                    >
                        <Filter size={14} aria-hidden="true" />
                        Apply
                    </button>
                    <button
                        type="button"
                        onClick={handleReset}
                        className="ent-button-secondary inline-flex items-center gap-2"
                        title="Reset to the current month"
                    >
                        <RotateCcw size={14} aria-hidden="true" />
                        Reset
                    </button>
                </div>
            </form>

            {rangeError && (
                <p id="daybook-range-error" role="alert" className="text-[11px] font-bold text-rose-600">
                    {rangeError}
                </p>
            )}

            {error ? (
                <ErrorState title="Unable to load day book" message={error} onRetry={load} />
            ) : isEmpty && !isLoading ? (
                <EmptyState
                    icon={BookOpen}
                    title="No entries"
                    description="No journal entries match this period, account, status and search."
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/50 px-4 py-3">
                        <div>
                            <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
                                Transactions
                            </h2>
                            <p className="mt-0.5 text-[10px] font-bold uppercase tracking-widest text-slate-500">
                                {report
                                    ? `${report.totals.entryCount} entries · ${report.totals.lineCount} lines · ${report.period.startDate} → ${report.period.endDate}`
                                    : 'Loading period…'}
                            </p>
                        </div>
                        <div className="flex items-center gap-4 font-mono text-[11px] tabular-nums">
                            <span className="text-slate-500">
                                Dr{' '}
                                <span className="font-black text-slate-900">
                                    {isLoading ? '…' : formatCurrency(report?.totals.debit ?? 0)}
                                </span>
                            </span>
                            <span className="text-slate-500">
                                Cr{' '}
                                <span className="font-black text-slate-900">
                                    {isLoading ? '…' : formatCurrency(report?.totals.credit ?? 0)}
                                </span>
                            </span>
                        </div>
                    </div>

                    <div className="ent-table-container">
                        <table className="ent-table hidden md:table">
                            <caption className="sr-only">Day book entries grouped by day</caption>
                            <thead>
                                <tr>
                                    <th className="text-left">Entry / Reference</th>
                                    <th className="text-left">Description</th>
                                    <th className="text-left">Status</th>
                                    <th className="text-left">Account</th>
                                    <th className="text-right">Debit</th>
                                    <th className="text-right">Credit</th>
                                </tr>
                            </thead>
                            <tbody>
                                {isLoading ? (
                                    <TableRowSkeleton columns={6} rows={8} />
                                ) : (
                                    dayGroups.map((group) => (
                                        <Fragment key={group.date}>
                                            <tr className="bg-slate-100/80">
                                                <td colSpan={4} className="py-2">
                                                    <span className="inline-flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-slate-600">
                                                        <CalendarDays size={12} aria-hidden="true" />
                                                        {formatDate(parseDateKey(group.date), {
                                                            weekday: 'short',
                                                            year: 'numeric',
                                                            month: 'short',
                                                            day: 'numeric',
                                                        })}
                                                    </span>
                                                </td>
                                                <td className="py-2 text-right font-mono text-[10px] font-black tabular-nums text-slate-700">
                                                    {formatCurrency(group.debit)}
                                                </td>
                                                <td className="py-2 text-right font-mono text-[10px] font-black tabular-nums text-slate-700">
                                                    {formatCurrency(group.credit)}
                                                </td>
                                            </tr>
                                            {group.entries.map((entry) =>
                                                entry.lines.map((line, index) => (
                                                    <tr key={line.id}>
                                                        <td className="whitespace-nowrap">
                                                            {index === 0 ? (
                                                                <span className="text-[11px] font-bold text-primary-700">
                                                                    {entry.reference || 'Journal entry'}
                                                                </span>
                                                            ) : (
                                                                <span className="text-slate-300">↳</span>
                                                            )}
                                                        </td>
                                                        <td
                                                            className="max-w-[280px] truncate text-[11px] text-slate-600"
                                                            title={
                                                                index === 0
                                                                    ? entry.description || ''
                                                                    : line.description || ''
                                                            }
                                                        >
                                                            {index === 0
                                                                ? entry.description || '—'
                                                                : line.description || '—'}
                                                        </td>
                                                        <td>
                                                            {index === 0 ? (
                                                                <StatusBadge status={entry.status} />
                                                            ) : null}
                                                        </td>
                                                        <td className="min-w-0">
                                                            <span className="font-mono text-[10px] font-black text-slate-400">
                                                                {line.code}
                                                            </span>{' '}
                                                            <span className="text-[11px] font-bold text-slate-800">
                                                                {line.name}
                                                            </span>
                                                        </td>
                                                        <td className="text-right font-mono text-[11px] tabular-nums">
                                                            {line.debit ? (
                                                                formatCurrency(line.debit)
                                                            ) : (
                                                                <span className="text-slate-300">—</span>
                                                            )}
                                                        </td>
                                                        <td className="text-right font-mono text-[11px] tabular-nums">
                                                            {line.credit ? (
                                                                formatCurrency(line.credit)
                                                            ) : (
                                                                <span className="text-slate-300">—</span>
                                                            )}
                                                        </td>
                                                    </tr>
                                                ))
                                            )}
                                        </Fragment>
                                    ))
                                )}
                            </tbody>
                            {report && !isLoading && (
                                <tfoot>
                                    <tr className="bg-slate-900 text-white">
                                        <td
                                            colSpan={4}
                                            className="py-3 text-right text-[9px] font-black uppercase tracking-[0.25em] text-white/60"
                                        >
                                            Period totals
                                        </td>
                                        <td className="py-3 text-right font-mono text-[11px] font-black tabular-nums">
                                            {formatCurrency(report.totals.debit)}
                                        </td>
                                        <td className="py-3 text-right font-mono text-[11px] font-black tabular-nums">
                                            {formatCurrency(report.totals.credit)}
                                        </td>
                                    </tr>
                                </tfoot>
                            )}
                        </table>

                        {isLoading ? (
                            <MobileCardSkeleton label="Loading day book entries" rows={4} />
                        ) : (
                            <MobileCardList label="Day book entries">
                                {dayGroups.map((group) => (
                                    <Fragment key={group.date}>
                                        <li className="flex items-center justify-between gap-3 bg-slate-100/80 px-4 py-2">
                                            <span className="inline-flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-slate-600">
                                                <CalendarDays size={11} aria-hidden="true" />
                                                {formatDate(parseDateKey(group.date), {
                                                    day: '2-digit',
                                                    month: 'short',
                                                })}
                                            </span>
                                            <span className="font-mono text-[9px] font-black tabular-nums text-slate-600">
                                                Dr {formatCurrency(group.debit)} · Cr {formatCurrency(group.credit)}
                                            </span>
                                        </li>
                                        {group.entries.map((entry) => (
                                            <MobileCard key={entry.id}>
                                                <MobileCardHeader
                                                    primary={entry.reference || 'Journal entry'}
                                                    secondary={`${entry.status} · ${entry.lines.length} ${entry.lines.length === 1 ? 'line' : 'lines'}`}
                                                    right={
                                                        <span className="font-mono text-[11px] font-black tabular-nums text-slate-900">
                                                            {formatCurrency(entry.totalDebit)}
                                                        </span>
                                                    }
                                                />
                                                {entry.description && (
                                                    <p className="line-clamp-2 text-[10px] italic text-slate-500">
                                                        {entry.description}
                                                    </p>
                                                )}
                                                <dl className="border-t border-slate-100 pt-2 font-mono text-[10px]">
                                                    {entry.lines.map((line) => (
                                                        <div
                                                            key={line.id}
                                                            className="flex items-center justify-between gap-3 py-0.5"
                                                        >
                                                            <dt className="min-w-0 truncate font-sans text-[10px] text-slate-600">
                                                                <span className="font-mono text-slate-400">{line.code}</span>{' '}
                                                                {line.name}
                                                            </dt>
                                                            <dd className="shrink-0 tabular-nums text-slate-900">
                                                                {line.debit
                                                                    ? `Dr ${formatCurrency(line.debit)}`
                                                                    : `Cr ${formatCurrency(line.credit)}`}
                                                            </dd>
                                                        </div>
                                                    ))}
                                                </dl>
                                            </MobileCard>
                                        ))}
                                    </Fragment>
                                ))}
                            </MobileCardList>
                        )}
                    </div>

                    {report && report.totals.entryCount > 0 && (
                        <Pagination
                            page={report.pagination.page}
                            pageSize={limit}
                            total={report.pagination.total}
                            onPageChange={setPage}
                            onPageSizeChange={(size) => {
                                setLimit(size);
                                setPage(1);
                            }}
                            pageSizeOptions={[25, 50, 100, 200]}
                            disabled={isLoading}
                        />
                    )}
                </div>
            )}
        </div>
    );
}

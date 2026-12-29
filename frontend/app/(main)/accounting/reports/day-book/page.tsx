'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
    BookOpen,
    CalendarDays,
    Filter,
    RotateCcw,
    Search,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import AccessDenied from '@/components/AccessDenied';
import { ExportButton } from '@/components/import-export/ExportButton';
import { Pagination } from '@/components/ui/Pagination';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { CustomSelect } from '@/components/ui/CustomSelect';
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

const parseDateKey = (key: string): Date => {
    const [year, month, day] = key.split('-').map(Number);
    return new Date(year, month - 1, day);
};

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

const STATUS_STYLES: Record<string, { badge: string; dot: string }> = {
    posted: { badge: 'ent-badge-success', dot: 'bg-[#16a34a]' },
    draft: { badge: 'ent-badge-warning', dot: 'bg-[#ea580c]' },
};

function StatusBadge({ status }: { status: string }) {
    const style = STATUS_STYLES[status] ?? { badge: 'ent-badge-neutral', dot: 'bg-[#64748b]' };
    return (
        <span className={`ent-badge capitalize ${style.badge}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} aria-hidden="true" />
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
        <div className="space-y-4 pb-8">
            <PageHeader
                title="Day book"
                subtitle="Date-ranged journal entries grouped by day with debit and credit totals"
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

            {!error && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <MicroBentoCard
                        label="Entries in period"
                        value={isLoading ? '—' : report?.totals.entryCount ?? 0}
                        sublabel={report ? `${report.totals.lineCount} ledger lines` : 'Loading lines…'}
                        highlight
                        visual="bars"
                    />
                    <MicroBentoCard
                        label="Active posting days"
                        value={isLoading ? '—' : dayGroups.length}
                        sublabel={
                            report
                                ? `Page ${report.pagination.page} of ${Math.max(1, report.pagination.totalPages)}`
                                : 'Grouped by date'
                        }
                        badge={applied.status === 'all' ? 'All' : applied.status}
                        badgeTone={applied.status === 'draft' ? 'warning' : 'info'}
                    />
                    <MicroBentoCard
                        label="Period debits"
                        value={isLoading ? '—' : formatCurrency(report?.totals.debit ?? 0)}
                        sublabel="Total Dr across period"
                        badge="Debit"
                        badgeTone="success"
                    />
                    <MicroBentoCard
                        label="Period credits"
                        value={isLoading ? '—' : formatCurrency(report?.totals.credit ?? 0)}
                        sublabel="Total Cr across period"
                        badge="Credit"
                        badgeTone="neutral"
                    />
                </div>
            )}

            <form
                onSubmit={handleApply}
                className="ent-card flex flex-col gap-3 p-3.5 lg:flex-row lg:flex-wrap lg:items-end"
            >
                <div>
                    <label htmlFor="daybook-start" className="ent-label mb-1">
                        From
                    </label>
                    <input
                        id="daybook-start"
                        type="date"
                        className={`ent-input h-9 tabular-nums ${rangeError ? 'ent-input-error' : ''}`}
                        value={filters.startDate}
                        onChange={(e) => setFilters({ ...filters, startDate: e.target.value })}
                        aria-invalid={!!rangeError}
                        aria-describedby={rangeError ? 'daybook-range-error' : undefined}
                    />
                </div>
                <div>
                    <label htmlFor="daybook-end" className="ent-label mb-1">
                        To
                    </label>
                    <input
                        id="daybook-end"
                        type="date"
                        className={`ent-input h-9 tabular-nums ${rangeError ? 'ent-input-error' : ''}`}
                        value={filters.endDate}
                        onChange={(e) => setFilters({ ...filters, endDate: e.target.value })}
                        aria-invalid={!!rangeError}
                        aria-describedby={rangeError ? 'daybook-range-error' : undefined}
                    />
                </div>
                <div className="min-w-0 lg:w-56">
                    <CustomSelect
                        label="Account"
                        options={[
                            { label: 'All accounts', value: '' },
                            ...accounts.map((account) => ({
                                label: `${account.code} · ${account.name}`,
                                value: account.id,
                            })),
                        ]}
                        value={filters.accountId}
                        onChange={(val) => setFilters({ ...filters, accountId: val })}
                        ariaLabel="Account"
                    />
                    {accountsError && (
                        <p className="mt-1 text-[11.5px] font-medium text-[#be123c]">{accountsError}</p>
                    )}
                </div>
                <div className="min-w-0 flex-1 lg:max-w-xs">
                    <label htmlFor="daybook-search" className="ent-label mb-1">
                        Search
                    </label>
                    <div className="relative">
                        <Search
                            size={14}
                            aria-hidden="true"
                            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#64748b]"
                        />
                        <input
                            id="daybook-search"
                            type="search"
                            maxLength={100}
                            placeholder="Reference or description"
                            className="ent-input h-9 w-full pl-9"
                            value={filters.search}
                            onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                        />
                    </div>
                </div>
                <div className="lg:w-36">
                    <CustomSelect
                        label="Status"
                        options={[
                            { label: 'Posted', value: 'posted' },
                            { label: 'Draft', value: 'draft' },
                            { label: 'All', value: 'all' },
                        ]}
                        value={filters.status}
                        onChange={(val) => setFilters({ ...filters, status: val as DayBookStatus })}
                        searchable={false}
                        ariaLabel="Status"
                    />
                </div>
                <div className="flex items-center gap-2">
                    <button
                        type="submit"
                        disabled={!!rangeError}
                        className="btn-primary h-9 gap-2 whitespace-nowrap"
                    >
                        <Filter size={14} aria-hidden="true" />
                        Apply
                    </button>
                    <button
                        type="button"
                        onClick={handleReset}
                        className="btn-secondary h-9 gap-2 whitespace-nowrap"
                        title="Reset to the current month"
                    >
                        <RotateCcw size={14} aria-hidden="true" />
                        Reset
                    </button>
                </div>
            </form>

            {rangeError && (
                <p id="daybook-range-error" role="alert" className="text-[12px] font-medium text-[#be123c]">
                    {rangeError}
                </p>
            )}

            {error ? (
                <ErrorState title="Unable to load day book" message={error} onRetry={load} />
            ) : isEmpty && !isLoading ? (
                <EmptyState
                    icon={BookOpen}
                    title="No entries"
                    description="No journal entries match this period, account, status, and search."
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/[0.06] px-5 py-3.5">
                        <div>
                            <h2 className="text-[14px] font-semibold text-[#0f172a]">
                                Transactions
                            </h2>
                            <p className="mt-0.5 text-[11.5px] text-[#64748b] tabular-nums">
                                {report
                                    ? `${report.totals.entryCount} entries · ${report.totals.lineCount} lines · ${report.period.startDate} → ${report.period.endDate}`
                                    : 'Loading period…'}
                            </p>
                        </div>
                        <div className="flex items-center gap-4 font-mono text-[12.5px] tabular-nums">
                            <span className="text-[#64748b]">
                                Dr{' '}
                                <span className="font-semibold text-[#0f172a]">
                                    {isLoading ? '…' : formatCurrency(report?.totals.debit ?? 0)}
                                </span>
                            </span>
                            <span className="text-[#64748b]">
                                Cr{' '}
                                <span className="font-semibold text-[#0f172a]">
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
                                    <th className="text-left">Entry / reference</th>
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
                                            <tr className="bg-slate-50/85">
                                                <td colSpan={4} className="py-2.5">
                                                    <span className="inline-flex items-center gap-2 text-[12px] font-semibold text-[#334155]">
                                                        <CalendarDays size={13} aria-hidden="true" />
                                                        {formatDate(parseDateKey(group.date), {
                                                            weekday: 'short',
                                                            year: 'numeric',
                                                            month: 'short',
                                                            day: 'numeric',
                                                        })}
                                                    </span>
                                                </td>
                                                <td className="py-2.5 text-right font-mono text-[12px] font-semibold tabular-nums text-[#0f172a]">
                                                    {formatCurrency(group.debit)}
                                                </td>
                                                <td className="py-2.5 text-right font-mono text-[12px] font-semibold tabular-nums text-[#0f172a]">
                                                    {formatCurrency(group.credit)}
                                                </td>
                                            </tr>
                                            {group.entries.map((entry) =>
                                                entry.lines.map((line, index) => (
                                                    <tr key={line.id}>
                                                        <td className="whitespace-nowrap">
                                                            {index === 0 ? (
                                                                <span className="font-medium text-[#0f172a]">
                                                                    {entry.reference || 'Journal entry'}
                                                                </span>
                                                            ) : (
                                                                <span className="text-slate-300">↳</span>
                                                            )}
                                                        </td>
                                                        <td
                                                            className="max-w-[280px] truncate text-[#475569]"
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
                                                            <span className="font-mono text-[12px] text-[#64748b]">
                                                                {line.code}
                                                            </span>{' '}
                                                            <span className="font-medium text-[#0f172a]">
                                                                {line.name}
                                                            </span>
                                                        </td>
                                                        <td className="text-right font-mono tabular-nums">
                                                            {line.debit ? (
                                                                formatCurrency(line.debit)
                                                            ) : (
                                                                <span className="text-slate-300">—</span>
                                                            )}
                                                        </td>
                                                        <td className="text-right font-mono tabular-nums">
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
                                    <tr className="bg-[#f8fafc] border-t border-slate-900/[0.08] font-semibold text-[#0f172a]">
                                        <td
                                            colSpan={4}
                                            className="px-4 py-3 text-right text-[12.5px] text-[#475569]"
                                        >
                                            Period totals
                                        </td>
                                        <td className="px-4 py-3 text-right font-mono text-[13.5px] tabular-nums">
                                            {formatCurrency(report.totals.debit)}
                                        </td>
                                        <td className="px-4 py-3 text-right font-mono text-[13.5px] tabular-nums">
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
                                        <li className="flex items-center justify-between gap-3 bg-slate-50/85 px-4 py-2.5">
                                            <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#334155]">
                                                <CalendarDays size={12} aria-hidden="true" />
                                                {formatDate(parseDateKey(group.date), {
                                                    day: '2-digit',
                                                    month: 'short',
                                                })}
                                            </span>
                                            <span className="font-mono text-[11.5px] font-semibold tabular-nums text-[#475569]">
                                                Dr {formatCurrency(group.debit)} · Cr {formatCurrency(group.credit)}
                                            </span>
                                        </li>
                                        {group.entries.map((entry) => (
                                            <MobileCard key={entry.id}>
                                                <MobileCardHeader
                                                    primary={entry.reference || 'Journal entry'}
                                                    secondary={`${entry.status} · ${entry.lines.length} ${entry.lines.length === 1 ? 'line' : 'lines'}`}
                                                    right={
                                                        <span className="font-mono text-[13px] font-semibold tabular-nums text-[#0f172a]">
                                                            {formatCurrency(entry.totalDebit)}
                                                        </span>
                                                    }
                                                />
                                                {entry.description && (
                                                    <p className="line-clamp-2 text-[12px] text-[#475569]">
                                                        {entry.description}
                                                    </p>
                                                )}
                                                <dl className="border-t border-slate-100/80 pt-2 font-mono text-[11.5px]">
                                                    {entry.lines.map((line) => (
                                                        <div
                                                            key={line.id}
                                                            className="flex items-center justify-between gap-3 py-0.5"
                                                        >
                                                            <dt className="min-w-0 truncate font-sans text-[12px] text-[#475569]">
                                                                <span className="font-mono text-[#64748b]">{line.code}</span>{' '}
                                                                {line.name}
                                                            </dt>
                                                            <dd className="shrink-0 tabular-nums text-[#0f172a]">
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

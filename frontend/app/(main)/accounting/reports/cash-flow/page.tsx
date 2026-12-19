'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, ArrowDownLeft, ArrowUpRight, Filter, Landmark, Wallet } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { ExportButton } from '@/components/import-export/ExportButton';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { MobileCard, MobileCardHeader, MobileCardList } from '@/components/ui/MobileCardList';
import { usePermission } from '@/hooks/usePermission';
import { useCurrency } from '@/context/CurrencyContext';
import {
    accountingApi,
    CashFlowReport,
    CashFlowSection,
    CashFlowSectionKey,
    ReportDateRangeParams,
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

const SECTIONS: { key: CashFlowSectionKey; label: string; hint: string }[] = [
    { key: 'operating', label: 'Operating Activities', hint: 'Day-to-day receipts and payments' },
    { key: 'investing', label: 'Investing Activities', hint: 'Asset purchases and disposals' },
    { key: 'financing', label: 'Financing Activities', hint: 'Capital, loans and equity' },
    { key: 'unclassified', label: 'Unclassified', hint: 'Accounts with no matching classification' },
];

type FormatCurrency = (amount: number | string | null | undefined) => string;

function SummaryCard({
    label,
    value,
    hint,
    tone = 'default',
}: {
    label: string;
    value: string;
    hint?: string;
    tone?: 'default' | 'in' | 'out';
}) {
    const toneClass =
        tone === 'in' ? 'text-emerald-700' : tone === 'out' ? 'text-rose-700' : 'text-slate-900';
    return (
        <div className="ent-card p-4">
            <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">{label}</p>
            <p className={`mt-1 font-mono text-lg font-black tabular-nums tracking-tight ${toneClass}`}>
                {value}
            </p>
            {hint && (
                <p className="mt-0.5 truncate text-[9px] font-bold uppercase tracking-widest text-slate-400">
                    {hint}
                </p>
            )}
        </div>
    );
}

function SectionTable({
    label,
    hint,
    section,
    formatCurrency,
}: {
    label: string;
    hint: string;
    section: CashFlowSection;
    formatCurrency: FormatCurrency;
}) {
    const formatSigned = (value: number) =>
        value < 0 ? `(${formatCurrency(Math.abs(value))})` : formatCurrency(value);

    return (
        <div className="ent-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/50 px-4 py-3">
                <div>
                    <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-500">
                        {label}
                    </h2>
                    <p className="mt-0.5 text-[9px] font-bold uppercase tracking-widest text-slate-400">
                        {hint}
                    </p>
                </div>
                <div className="flex items-center gap-3 font-mono text-[10px] font-black tabular-nums">
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                        <ArrowDownLeft size={11} aria-hidden="true" />
                        {formatCurrency(section.inflow)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-rose-700">
                        <ArrowUpRight size={11} aria-hidden="true" />
                        {formatCurrency(section.outflow)}
                    </span>
                    <span className="text-slate-900">Net {formatSigned(section.net)}</span>
                </div>
            </div>

            {section.lines.length === 0 ? (
                <p className="px-4 py-6 text-center text-[10px] font-bold uppercase tracking-widest text-slate-400">
                    No activity in this period
                </p>
            ) : (
                <>
                    <div className="ent-table-container">
                        <table className="ent-table hidden md:table">
                            <caption className="sr-only">{label} lines</caption>
                            <thead>
                                <tr>
                                    <th className="text-left">Account</th>
                                    <th className="text-left">Type</th>
                                    <th className="text-right">Inflow</th>
                                    <th className="text-right">Outflow</th>
                                    <th className="text-right">Net</th>
                                </tr>
                            </thead>
                            <tbody>
                                {section.lines.map((line) => (
                                    <tr key={line.accountId}>
                                        <td>
                                            <span className="font-mono text-[10px] font-black text-slate-400">
                                                {line.code}
                                            </span>{' '}
                                            <span className="text-[11px] font-bold text-slate-800">
                                                {line.name}
                                            </span>
                                        </td>
                                        <td className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                                            {line.type}
                                        </td>
                                        <td className="text-right font-mono text-[11px] tabular-nums">
                                            {line.inflow ? (
                                                formatCurrency(line.inflow)
                                            ) : (
                                                <span className="text-slate-300">—</span>
                                            )}
                                        </td>
                                        <td className="text-right font-mono text-[11px] tabular-nums">
                                            {line.outflow ? (
                                                formatCurrency(line.outflow)
                                            ) : (
                                                <span className="text-slate-300">—</span>
                                            )}
                                        </td>
                                        <td className="text-right font-mono text-[11px] font-bold tabular-nums">
                                            {formatSigned(line.net)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <MobileCardList label={`${label} lines`}>
                        {section.lines.map((line) => (
                            <MobileCard key={line.accountId}>
                                <MobileCardHeader
                                    primary={`${line.code} · ${line.name}`}
                                    secondary={line.type}
                                    right={
                                        <span className="font-mono text-[11px] font-black tabular-nums text-slate-900">
                                            {formatSigned(line.net)}
                                        </span>
                                    }
                                />
                                <div className="flex justify-between font-mono text-[10px] text-slate-500">
                                    <span>In {formatCurrency(line.inflow)}</span>
                                    <span>Out {formatCurrency(line.outflow)}</span>
                                </div>
                            </MobileCard>
                        ))}
                    </MobileCardList>
                </>
            )}
        </div>
    );
}

export default function CashFlowPage() {
    const { can } = usePermission();
    const canRead = can('Accounting', 'read');
    const { formatCurrency } = useCurrency();

    const initialRange = useMemo(currentMonthToToday, []);
    const [startDate, setStartDate] = useState(initialRange.start);
    const [endDate, setEndDate] = useState(initialRange.end);
    const [applied, setApplied] = useState<ReportDateRangeParams>({
        startDate: initialRange.start,
        endDate: initialRange.end,
    });
    const [report, setReport] = useState<CashFlowReport | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');

    const rangeError = validateRange(startDate, endDate);

    const load = useCallback(async () => {
        if (!canRead) return;
        if (validateRange(applied.startDate, applied.endDate)) return;
        try {
            setIsLoading(true);
            setError('');
            const result = await accountingApi.getCashFlow(applied);
            setReport(result);
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to generate cash flow report');
            setReport(null);
        } finally {
            setIsLoading(false);
        }
    }, [canRead, applied]);

    useEffect(() => {
        load();
    }, [load]);

    const handleApply = (event?: React.FormEvent) => {
        event?.preventDefault();
        if (rangeError) return;
        setApplied({ startDate, endDate });
    };

    const formatSigned = (value: number) =>
        value < 0 ? `(${formatCurrency(Math.abs(value))})` : formatCurrency(value);

    const summary = report?.summary;
    const entryCount = report?.meta.entryCount ?? 0;
    const hasCashAccounts = (report?.cashAccounts.length ?? 0) > 0;

    if (!canRead) return <AccessDenied />;

    return (
        <div className="space-y-4">
            <PageHeader
                title="Cash Flow"
                subtitle="Direct method · cash and bank movements by activity"
                icon={Activity}
                actions={
                    <ExportButton
                        label="Export CSV"
                        filename={`cash-flow_${applied.startDate}_${applied.endDate}.csv`}
                        title="Download the cash-flow statement as CSV"
                        disabled={!!rangeError || isLoading}
                        request={() => accountingApi.downloadCashFlow(applied)}
                    />
                }
            />

            <form
                onSubmit={handleApply}
                className="ent-card flex flex-col gap-3 p-3 lg:flex-row lg:items-end"
            >
                <div>
                    <label htmlFor="cashflow-start" className="ent-label">
                        From
                    </label>
                    <input
                        id="cashflow-start"
                        type="date"
                        className={`ent-input ${rangeError ? 'ent-input-error' : ''}`}
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        aria-invalid={!!rangeError}
                        aria-describedby={rangeError ? 'cashflow-range-error' : undefined}
                    />
                </div>
                <div>
                    <label htmlFor="cashflow-end" className="ent-label">
                        To
                    </label>
                    <input
                        id="cashflow-end"
                        type="date"
                        className={`ent-input ${rangeError ? 'ent-input-error' : ''}`}
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        aria-invalid={!!rangeError}
                        aria-describedby={rangeError ? 'cashflow-range-error' : undefined}
                    />
                </div>
                <button
                    type="submit"
                    disabled={!!rangeError}
                    className="ent-button-primary inline-flex items-center gap-2"
                >
                    <Filter size={14} aria-hidden="true" />
                    Apply
                </button>
                {report && (
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400 lg:ml-auto">
                        {report.period.startDate} → {report.period.endDate} · {entryCount} cash
                        entries
                    </p>
                )}
            </form>

            {rangeError && (
                <p id="cashflow-range-error" role="alert" className="text-[11px] font-bold text-rose-600">
                    {rangeError}
                </p>
            )}

            {error ? (
                <ErrorState title="Unable to load cash flow" message={error} onRetry={load} />
            ) : isLoading ? (
                <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                        {Array.from({ length: 4 }).map((_, index) => (
                            <div key={index} className="ent-card p-4">
                                <Skeleton className="h-3 w-2/3" />
                                <Skeleton className="mt-2 h-5 w-1/2" />
                            </div>
                        ))}
                    </div>
                    <div className="ent-card p-5">
                        <Skeleton className="h-5 w-1/4" />
                        <Skeleton className="mt-3 h-40 w-full" />
                    </div>
                </div>
            ) : report && summary ? (
                <>
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                        <SummaryCard
                            label="Opening cash"
                            value={formatCurrency(summary.openingBalance)}
                            hint="Before period start"
                        />
                        <SummaryCard
                            label="Total inflow"
                            value={formatCurrency(summary.totalInflow)}
                            tone="in"
                            hint="Receipts into cash/bank"
                        />
                        <SummaryCard
                            label="Total outflow"
                            value={formatCurrency(summary.totalOutflow)}
                            tone="out"
                            hint="Payments from cash/bank"
                        />
                        <SummaryCard
                            label="Closing cash"
                            value={formatCurrency(summary.closingBalance)}
                            hint={`Net change ${formatSigned(summary.netChange)}`}
                        />
                    </div>

                    {hasCashAccounts && (
                        <div className="ent-card px-4 py-3">
                            <h2 className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
                                <Wallet size={12} aria-hidden="true" />
                                Cash &amp; bank accounts
                            </h2>
                            <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1.5">
                                {report.cashAccounts.map((account) => (
                                    <div key={account.id} className="flex items-baseline gap-2">
                                        <dt className="text-[10px] font-bold text-slate-700">
                                            <span className="font-mono text-slate-400">
                                                {account.code}
                                            </span>{' '}
                                            {account.name}
                                        </dt>
                                        <dd className="font-mono text-[10px] tabular-nums text-slate-500">
                                            {formatCurrency(account.openingBalance)} →{' '}
                                            <span className="font-black text-slate-900">
                                                {formatCurrency(account.closingBalance)}
                                            </span>
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                    )}

                    {!hasCashAccounts ? (
                        <EmptyState
                            icon={Landmark}
                            title="No cash or bank accounts"
                            description="Cash equivalents come from the cash/bank posting-account mappings (or legacy ledger codes 1000/1001). No accounts were found, so the statement is zeroed."
                        />
                    ) : entryCount === 0 ? (
                        <EmptyState
                            icon={Activity}
                            title="No cash movements"
                            description="No posted journal entries touched cash or bank accounts in this period."
                        />
                    ) : (
                        <div className="space-y-4">
                            {SECTIONS.map((section) => (
                                <SectionTable
                                    key={section.key}
                                    label={section.label}
                                    hint={section.hint}
                                    section={report.sections[section.key]}
                                    formatCurrency={formatCurrency}
                                />
                            ))}
                        </div>
                    )}
                </>
            ) : null}
        </div>
    );
}

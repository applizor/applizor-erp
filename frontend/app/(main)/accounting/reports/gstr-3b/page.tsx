'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, Filter, Info, Receipt } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { ExportButton } from '@/components/import-export/ExportButton';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { usePermission } from '@/hooks/usePermission';
import { useCurrency } from '@/context/CurrencyContext';
import {
    accountingApi,
    Gstr3bReport,
    Gstr3bTaxHeads,
    ReportDateRangeParams,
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

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;
const negate = (value: number): number => (value === 0 ? 0 : -value);
const headTotal = (heads: Gstr3bTaxHeads): number => round2(heads.cgst + heads.sgst + heads.igst);

type FormatCurrency = (amount: number | string | null | undefined) => string;

function SummaryCard({
    label,
    value,
    hint,
    heads,
    formatCurrency,
    tone = 'default',
    highlighted = false,
}: {
    label: string;
    value: string;
    hint?: string;
    heads: Gstr3bTaxHeads;
    formatCurrency: FormatCurrency;
    tone?: 'default' | 'credit';
    highlighted?: boolean;
}) {
    const formatSigned = (amount: number) =>
        amount < 0 ? `(${formatCurrency(Math.abs(amount))})` : formatCurrency(amount);

    return (
        <div className={`ent-kpi-cell ${highlighted ? 'ent-hero-tint' : ''}`}>
            <p className="text-[12px] font-medium text-[#64748b]">{label}</p>
            <p
                className={`mt-1 font-mono text-[20px] font-semibold tabular-nums tracking-[-0.025em] ${
                    tone === 'credit' ? 'text-[#15803d]' : 'text-[#0f172a]'
                }`}
            >
                {value}
            </p>
            {hint && (
                <p className="mt-0.5 text-[11.5px] text-[#64748b]">
                    {hint}
                </p>
            )}
            <p className="mt-1 font-mono text-[11px] tabular-nums text-[#475569]">
                C {formatSigned(heads.cgst)} · S {formatSigned(heads.sgst)} · I{' '}
                {formatSigned(heads.igst)}
            </p>
        </div>
    );
}

export default function Gstr3bPage() {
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
    const [report, setReport] = useState<Gstr3bReport | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');

    const rangeError = validateRange(startDate, endDate);

    const load = useCallback(async () => {
        if (!canRead) return;
        if (validateRange(applied.startDate, applied.endDate)) return;
        try {
            setIsLoading(true);
            setError('');
            const result = await accountingApi.getGstr3b(applied);
            setReport(result);
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to generate GSTR-3B report');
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

    const formatSigned = (amount: number) =>
        amount < 0 ? `(${formatCurrency(Math.abs(amount))})` : formatCurrency(amount);

    const csvPeriod = `${applied.endDate.slice(5, 7)}${applied.endDate.slice(0, 4)}`;
    const isEmpty = !!report
        && report.outward.invoiceCount === 0
        && report.creditNotes.count === 0
        && report.itc.cgst + report.itc.sgst + report.itc.igst === 0;

    if (!canRead) return <AccessDenied />;

    const rows = report
        ? [
            {
                key: 'outward',
                label: 'Outward taxable supplies (invoices)',
                taxable: formatCurrency(report.outward.taxableValue),
                heads: report.outward,
            },
            {
                key: 'credit-notes',
                label: 'Less: Credit notes',
                taxable: report.creditNotes.taxableValue
                    ? formatSigned(negate(report.creditNotes.taxableValue))
                    : formatCurrency(0),
                heads: {
                    cgst: negate(report.creditNotes.cgst),
                    sgst: negate(report.creditNotes.sgst),
                    igst: negate(report.creditNotes.igst),
                },
            },
            {
                key: 'net-outward',
                label: 'Net outward supplies',
                taxable: formatCurrency(
                    round2(report.outward.taxableValue - report.creditNotes.taxableValue)
                ),
                heads: report.netOutward,
            },
            {
                key: 'itc',
                label: 'ITC availed',
                taxable: '—',
                heads: report.itc,
            },
            {
                key: 'net-payable',
                label: 'Net tax payable (no cross-utilization)',
                taxable: '—',
                heads: report.netPayable,
            },
        ]
        : [];

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="GSTR-3B summary"
                subtitle="Outward supplies minus credit notes and ITC per tax head"
                icon={FileSpreadsheet}
                actions={
                    <ExportButton
                        label="Export CSV"
                        filename={`GSTR3B_${csvPeriod}.csv`}
                        title="Download the GSTR-3B summary as CSV"
                        disabled={!!rangeError || isLoading}
                        request={() => accountingApi.downloadGstr3bCsv(applied)}
                    />
                }
            />

            <form
                onSubmit={handleApply}
                className="ent-card flex flex-col gap-3 p-3.5 lg:flex-row lg:items-end"
            >
                <div>
                    <label htmlFor="gstr3b-start" className="ent-label mb-1">
                        From
                    </label>
                    <input
                        id="gstr3b-start"
                        type="date"
                        className={`ent-input h-9 tabular-nums ${rangeError ? 'ent-input-error' : ''}`}
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        aria-invalid={!!rangeError}
                        aria-describedby={rangeError ? 'gstr3b-range-error' : undefined}
                    />
                </div>
                <div>
                    <label htmlFor="gstr3b-end" className="ent-label mb-1">
                        To
                    </label>
                    <input
                        id="gstr3b-end"
                        type="date"
                        className={`ent-input h-9 tabular-nums ${rangeError ? 'ent-input-error' : ''}`}
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        aria-invalid={!!rangeError}
                        aria-describedby={rangeError ? 'gstr3b-range-error' : undefined}
                    />
                </div>
                <button
                    type="submit"
                    disabled={!!rangeError}
                    className="btn-primary h-9 gap-2 whitespace-nowrap"
                >
                    <Filter size={14} aria-hidden="true" />
                    Apply
                </button>
                {report && (
                    <p className="text-[12px] text-[#64748b] lg:ml-auto">
                        {report.companyName || 'Company'}
                        {report.gstin ? ` · GSTIN ${report.gstin}` : ' · GSTIN not set'}
                    </p>
                )}
            </form>

            {rangeError && (
                <p id="gstr3b-range-error" role="alert" className="text-[12px] font-medium text-[#be123c]">
                    {rangeError}
                </p>
            )}

            {error ? (
                <ErrorState title="Unable to generate GSTR-3B" message={error} onRetry={load} />
            ) : isLoading ? (
                <div className="space-y-4">
                    <div className="ent-kpi-strip grid-cols-2 md:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-900/[0.06]">
                        {Array.from({ length: 4 }).map((_, index) => (
                            <div key={index} className="ent-kpi-cell">
                                <Skeleton className="h-3 w-2/3" />
                                <Skeleton className="mt-2 h-6 w-1/2" />
                            </div>
                        ))}
                    </div>
                    <div className="ent-card p-5">
                        <Skeleton className="h-5 w-1/4" />
                        <Skeleton className="mt-3 h-40 w-full" />
                    </div>
                </div>
            ) : report ? (
                <>
                    <div className="ent-kpi-strip grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-900/[0.06]">
                        <SummaryCard
                            label="Outward tax"
                            value={formatCurrency(headTotal(report.outward))}
                            hint={`${report.outward.invoiceCount} invoices`}
                            heads={report.outward}
                            formatCurrency={formatCurrency}
                        />
                        <SummaryCard
                            label="Credit notes"
                            value={formatSigned(negate(headTotal(report.creditNotes)))}
                            hint={`${report.creditNotes.count} notes`}
                            heads={{
                                cgst: negate(report.creditNotes.cgst),
                                sgst: negate(report.creditNotes.sgst),
                                igst: negate(report.creditNotes.igst),
                            }}
                            formatCurrency={formatCurrency}
                        />
                        <SummaryCard
                            label="ITC availed"
                            value={formatCurrency(headTotal(report.itc))}
                            hint="Posted GST input"
                            heads={report.itc}
                            formatCurrency={formatCurrency}
                        />
                        <SummaryCard
                            label="Net payable"
                            value={formatSigned(headTotal(report.netPayable))}
                            hint={
                                headTotal(report.netPayable) < 0
                                    ? 'Negative = credit'
                                    : 'No cross-head utilization'
                            }
                            heads={report.netPayable}
                            formatCurrency={formatCurrency}
                            tone={headTotal(report.netPayable) < 0 ? 'credit' : 'default'}
                            highlighted
                        />
                    </div>

                    <div
                        role="note"
                        className="flex items-start gap-2.5 rounded-xl border border-[#ea580c]/20 bg-[#fff2e5] px-4 py-3"
                    >
                        <Info size={15} className="mt-0.5 shrink-0 text-[#c2410c]" aria-hidden="true" />
                        <p className="text-[12.5px] font-medium text-[#c2410c]">{report.note}</p>
                    </div>

                    {isEmpty ? (
                        <EmptyState
                            icon={Receipt}
                            title="No GST activity"
                            description="No invoices, credit notes, or ITC were recorded in this period."
                        />
                    ) : (
                        <div className="ent-card overflow-hidden">
                            <div className="border-b border-slate-900/[0.06] px-5 py-3.5">
                                <h2 className="text-[14px] font-semibold text-[#0f172a]">
                                    Tax summary · {report.period.startDate} → {report.period.endDate}
                                </h2>
                            </div>
                            <div className="ent-table-container">
                                <table className="ent-table">
                                    <caption className="sr-only">
                                        GSTR-3B summary per tax head. Values in parentheses are
                                        credits.
                                    </caption>
                                    <thead>
                                        <tr>
                                            <th className="text-left">Particulars</th>
                                            <th className="text-right">Taxable value</th>
                                            <th className="text-right">CGST</th>
                                            <th className="text-right">SGST</th>
                                            <th className="text-right">IGST</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {rows.map((row) => (
                                            <tr
                                                key={row.key}
                                                className={
                                                    row.key === 'net-payable'
                                                        ? 'bg-[#f8fafc] font-semibold'
                                                        : undefined
                                                }
                                            >
                                                <td className="font-medium text-[#0f172a]">
                                                    {row.label}
                                                </td>
                                                <td className="text-right font-mono tabular-nums text-[#475569]">
                                                    {row.taxable}
                                                </td>
                                                <td className="text-right font-mono tabular-nums">
                                                    {formatSigned(row.heads.cgst)}
                                                </td>
                                                <td className="text-right font-mono tabular-nums">
                                                    {formatSigned(row.heads.sgst)}
                                                </td>
                                                <td className="text-right font-mono tabular-nums">
                                                    {formatSigned(row.heads.igst)}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <p className="border-t border-slate-900/[0.06] px-5 py-2.5 text-[11.5px] text-[#64748b]">
                                Values in parentheses are credits · no cross-head utilization applied
                            </p>
                        </div>
                    )}
                </>
            ) : null}
        </div>
    );
}

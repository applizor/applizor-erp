'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, Download, FileSpreadsheet, Percent, RefreshCw, Receipt } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { useCurrency } from '@/context/CurrencyContext';
import { accountingApi, Gstr1Data } from '@/lib/api/accounting';
import { formatDate } from '@/lib/format';

type TabKey = 'b2b' | 'b2cs' | 'cdnr' | 'cdnur';

const toDateInput = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const currentMonthRange = () => {
    const now = new Date();
    return {
        start: toDateInput(new Date(now.getFullYear(), now.getMonth(), 1)),
        end: toDateInput(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
    };
};

const TABS: { key: TabKey; label: string }[] = [
    { key: 'b2b', label: 'B2B' },
    { key: 'b2cs', label: 'B2CS' },
    { key: 'cdnr', label: 'CDNR' },
    { key: 'cdnur', label: 'CDNUR' },
];

export default function Gstr1ExportPage() {
    const { can } = usePermission();
    const canRead = can('Accounting', 'read');
    const toast = useToast();
    const { formatCurrency } = useCurrency();

    const initialRange = useMemo(currentMonthRange, []);
    const [startDate, setStartDate] = useState(initialRange.start);
    const [endDate, setEndDate] = useState(initialRange.end);
    const [data, setData] = useState<Gstr1Data | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [isDownloading, setIsDownloading] = useState(false);
    const [error, setError] = useState('');
    const [activeTab, setActiveTab] = useState<TabKey>('b2b');

    const rangeError = !startDate || !endDate
        ? 'Both dates are required.'
        : startDate > endDate
            ? 'Start date must be on or before the end date.'
            : '';

    const load = useCallback(async () => {
        if (rangeError) return;
        try {
            setIsLoading(true);
            setError('');
            const result = await accountingApi.getGstr1(startDate, endDate);
            setData(result);
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to generate GSTR-1');
            setData(null);
        } finally {
            setIsLoading(false);
        }
    }, [startDate, endDate, rangeError]);

    useEffect(() => {
        if (!canRead) return;
        load();
    }, [canRead, load]);

    const downloadCsv = async () => {
        if (rangeError) return;
        try {
            setIsDownloading(true);
            await accountingApi.downloadGstr1Csv(startDate, endDate);
            toast.success('GSTR-1 CSV downloaded');
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'CSV download failed');
        } finally {
            setIsDownloading(false);
        }
    };

    if (!canRead) return <AccessDenied />;

    const summary = data?.summary;
    const isEmpty = !!summary && summary.invoiceCount === 0 && summary.creditNoteCount === 0;
    const missingGstin = !!data && !data.gstin;
    const tabRows: Record<TabKey, number> = {
        b2b: data?.b2b?.length || 0,
        b2cs: data?.b2cs?.length || 0,
        cdnr: data?.cdnr?.length || 0,
        cdnur: data?.cdnur?.length || 0,
    };

    const summaryCards: { label: string; value: string; hint?: string }[] = summary ? [
        { label: 'Taxable value', value: formatCurrency(summary.taxableValue), hint: `${summary.invoiceCount} invoices` },
        { label: 'CGST', value: formatCurrency(summary.cgst) },
        { label: 'SGST', value: formatCurrency(summary.sgst) },
        { label: 'IGST', value: formatCurrency(summary.igst) },
        { label: 'Total tax', value: formatCurrency(summary.totalTax) },
        { label: 'Credit notes', value: formatCurrency(summary.creditNoteValue), hint: `${summary.creditNoteCount} notes · taxable ${formatCurrency(summary.creditNoteTaxableValue)}` },
    ] : [];

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="GSTR-1 export"
                subtitle="Outward supplies return · B2B, B2CS, CDNR, and CDNUR"
                icon={FileSpreadsheet}
                actions={
                    <button
                        type="button"
                        onClick={downloadCsv}
                        disabled={!!rangeError || isDownloading}
                        className="btn-primary gap-2 whitespace-nowrap"
                    >
                        <Download size={14} aria-hidden="true" />
                        {isDownloading ? 'Downloading…' : 'Download CSV'}
                    </button>
                }
            />

            <div className="ent-card flex flex-col gap-3 p-3.5 lg:flex-row lg:items-end">
                <div>
                    <label htmlFor="gstr1-start" className="ent-label mb-1">Period start</label>
                    <input
                        id="gstr1-start"
                        type="date"
                        className={`ent-input h-9 tabular-nums ${rangeError ? 'ent-input-error' : ''}`}
                        value={startDate}
                        onChange={e => setStartDate(e.target.value)}
                        aria-invalid={!!rangeError}
                        aria-describedby={rangeError ? 'gstr1-range-error' : undefined}
                    />
                </div>
                <div>
                    <label htmlFor="gstr1-end" className="ent-label mb-1">Period end</label>
                    <input
                        id="gstr1-end"
                        type="date"
                        className={`ent-input h-9 tabular-nums ${rangeError ? 'ent-input-error' : ''}`}
                        value={endDate}
                        onChange={e => setEndDate(e.target.value)}
                        aria-invalid={!!rangeError}
                        aria-describedby={rangeError ? 'gstr1-range-error' : undefined}
                    />
                </div>
                <button
                    type="button"
                    onClick={load}
                    disabled={!!rangeError || isLoading}
                    className="btn-secondary h-9 gap-2 whitespace-nowrap"
                >
                    <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} aria-hidden="true" />
                    {isLoading ? 'Generating…' : 'Generate'}
                </button>
                {data && (
                    <p className="text-[12px] text-[#64748b] lg:ml-auto tabular-nums">
                        Period {data.periodStart} → {data.periodEnd} · generated {formatDate(data.generatedAt)}
                    </p>
                )}
            </div>

            {rangeError && (
                <p id="gstr1-range-error" role="alert" className="text-[12px] font-medium text-[#be123c]">{rangeError}</p>
            )}

            {error ? (
                <div className="ent-card flex flex-col items-center justify-center gap-3 border-[#be123c]/20 px-6 py-12 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#fdecec]">
                        <AlertCircle size={22} className="text-[#be123c]" aria-hidden="true" />
                    </div>
                    <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Unable to generate GSTR-1</h2>
                    <p role="alert" className="max-w-md text-[12.5px] text-[#64748b]">{error}</p>
                    <button type="button" onClick={load} className="btn-primary mt-2 whitespace-nowrap">Retry</button>
                </div>
            ) : isLoading ? (
                <div className="space-y-4">
                    <div className="ent-kpi-strip grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-900/[0.06]">
                        {Array.from({ length: 6 }).map((_, index) => (
                            <div key={index} className="ent-kpi-cell">
                                <Skeleton className="h-3 w-2/3" />
                                <Skeleton className="mt-2 h-5 w-1/2" />
                            </div>
                        ))}
                    </div>
                    <div className="ent-card p-5">
                        <Skeleton className="h-5 w-1/4" />
                        <Skeleton className="mt-3 h-32 w-full" />
                    </div>
                </div>
            ) : !data ? null : (
                <>
                    {missingGstin && (
                        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-[#ea580c]/20 bg-[#fff2e5] px-4 py-3">
                            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-[#c2410c]" aria-hidden="true" />
                            <p className="text-[12.5px] font-medium text-[#c2410c]">
                                Company GSTIN is missing. Set it in company settings before filing this return.
                            </p>
                        </div>
                    )}

                    <div className="ent-kpi-strip grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-900/[0.06]">
                        {summaryCards.map(card => (
                            <div key={card.label} className="ent-kpi-cell">
                                <p className="text-[12px] font-medium text-[#64748b]">{card.label}</p>
                                <p className="mt-1 text-[17px] font-semibold font-mono tabular-nums tracking-[-0.02em] text-[#0f172a]">{card.value}</p>
                                {card.hint && <p className="mt-0.5 text-[11px] text-[#64748b]">{card.hint}</p>}
                            </div>
                        ))}
                    </div>

                    {isEmpty ? (
                        <EmptyState
                            icon={Receipt}
                            title="No outward supplies"
                            description="No invoices or applied credit notes were issued in this period."
                        />
                    ) : (
                        <div className="space-y-3">
                            <div className="ent-seg-tabs" role="tablist" aria-label="GSTR-1 sections">
                                {TABS.map(tab => (
                                    <button
                                        key={tab.key}
                                        type="button"
                                        role="tab"
                                        id={`gstr1-tab-${tab.key}`}
                                        data-active={activeTab === tab.key}
                                        aria-selected={activeTab === tab.key}
                                        aria-controls={`gstr1-panel-${tab.key}`}
                                        onClick={() => setActiveTab(tab.key)}
                                        className="ent-seg-tab inline-flex items-center gap-1.5"
                                    >
                                        {tab.label}
                                        <span className={`rounded-md px-1.5 py-0.5 text-[10.5px] tabular-nums ${activeTab === tab.key ? 'bg-slate-900/[0.06] text-[#0f172a]' : 'bg-slate-100 text-[#64748b]'}`}>
                                            {tabRows[tab.key]}
                                        </span>
                                    </button>
                                ))}
                            </div>

                            <div className="ent-card overflow-hidden">
                                <div
                                    id={`gstr1-panel-${activeTab}`}
                                    role="tabpanel"
                                    aria-labelledby={`gstr1-tab-${activeTab}`}
                                    className="ent-table-container"
                                >
                                    {activeTab === 'b2b' && (
                                        <table className="ent-table hidden md:table">
                                            <caption className="sr-only">B2B invoices</caption>
                                            <thead>
                                                <tr>
                                                    <th>Invoice</th>
                                                    <th>Date</th>
                                                    <th>Client</th>
                                                    <th>GSTIN</th>
                                                    <th>Place of supply</th>
                                                    <th className="text-right">Taxable</th>
                                                    <th className="text-right">CGST</th>
                                                    <th className="text-right">SGST</th>
                                                    <th className="text-right">IGST</th>
                                                    <th className="text-right">Total tax</th>
                                                    <th className="text-right">Invoice value</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {data.b2b.length === 0 ? (
                                                    <tr><td colSpan={11} className="py-8 text-center text-[12.5px] text-[#64748b]">No B2B supplies</td></tr>
                                                ) : data.b2b.map(row => (
                                                    <tr key={row.invoiceNumber}>
                                                        <td className="font-semibold text-[#0f172a]">{row.invoiceNumber}</td>
                                                        <td className="text-[#64748b] tabular-nums">{formatDate(row.invoiceDate)}</td>
                                                        <td className="text-[#334155]">{row.clientName}</td>
                                                        <td className="text-[#64748b] font-mono text-[12px]">{row.clientGstin || '—'}</td>
                                                        <td className="text-[#64748b]">{row.placeOfSupply || '—'}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.taxableValue)}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.cgst)}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.sgst)}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.igst)}</td>
                                                        <td className="text-right font-mono font-medium tabular-nums">{formatCurrency(row.totalTax)}</td>
                                                        <td className="text-right font-mono font-semibold tabular-nums">{formatCurrency(row.invoiceValue)}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    )}

                                    {activeTab === 'b2cs' && (
                                        <table className="ent-table hidden md:table">
                                            <caption className="sr-only">B2CS aggregated supplies</caption>
                                            <thead>
                                                <tr>
                                                    <th>Type</th>
                                                    <th className="text-right">Tax rate</th>
                                                    <th className="text-right">Taxable value</th>
                                                    <th className="text-right">CGST</th>
                                                    <th className="text-right">SGST</th>
                                                    <th className="text-right">IGST</th>
                                                    <th className="text-right">Total tax</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {data.b2cs.length === 0 ? (
                                                    <tr><td colSpan={7} className="py-8 text-center text-[12.5px] text-[#64748b]">No B2CS supplies</td></tr>
                                                ) : data.b2cs.map((row, index) => (
                                                    <tr key={`${row.type}-${row.taxRate}-${index}`}>
                                                        <td className="font-semibold text-[#0f172a]">{row.type}</td>
                                                        <td className="text-right font-mono tabular-nums">
                                                            <span className="inline-flex items-center gap-1"><Percent size={11} className="text-[#64748b]" aria-hidden="true" />{row.taxRate}</span>
                                                        </td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.taxableValue)}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.cgst)}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.sgst)}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.igst)}</td>
                                                        <td className="text-right font-mono font-semibold tabular-nums">{formatCurrency(row.totalTax)}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    )}

                                    {activeTab === 'cdnr' && (
                                        <table className="ent-table hidden md:table">
                                            <caption className="sr-only">CDNR credit notes to registered clients</caption>
                                            <thead>
                                                <tr>
                                                    <th>Credit note</th>
                                                    <th>Date</th>
                                                    <th>Client</th>
                                                    <th>GSTIN</th>
                                                    <th>Reason</th>
                                                    <th className="text-right">Taxable</th>
                                                    <th className="text-right">CGST</th>
                                                    <th className="text-right">SGST</th>
                                                    <th className="text-right">IGST</th>
                                                    <th className="text-right">Total</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {data.cdnr.length === 0 ? (
                                                    <tr><td colSpan={10} className="py-8 text-center text-[12.5px] text-[#64748b]">No CDNR credit notes</td></tr>
                                                ) : data.cdnr.map(row => (
                                                    <tr key={row.creditNoteNumber}>
                                                        <td className="font-semibold text-[#0f172a]">{row.creditNoteNumber}</td>
                                                        <td className="text-[#64748b] tabular-nums">{formatDate(row.creditNoteDate)}</td>
                                                        <td className="text-[#334155]">{row.clientName}</td>
                                                        <td className="text-[#64748b] font-mono text-[12px]">{row.clientGstin || '—'}</td>
                                                        <td className="max-w-[200px] truncate text-[#64748b]" title={row.reason}>{row.reason}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.taxableValue)}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.cgst)}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.sgst)}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.igst)}</td>
                                                        <td className="text-right font-mono font-semibold tabular-nums">{formatCurrency(row.totalAmount)}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    )}

                                    {activeTab === 'cdnur' && (
                                        <table className="ent-table hidden md:table">
                                            <caption className="sr-only">CDNUR credit notes to unregistered clients</caption>
                                            <thead>
                                                <tr>
                                                    <th>Credit note</th>
                                                    <th>Date</th>
                                                    <th>Client</th>
                                                    <th>Reason</th>
                                                    <th className="text-right">Taxable</th>
                                                    <th className="text-right">CGST</th>
                                                    <th className="text-right">SGST</th>
                                                    <th className="text-right">IGST</th>
                                                    <th className="text-right">Total</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {data.cdnur.length === 0 ? (
                                                    <tr><td colSpan={9} className="py-8 text-center text-[12.5px] text-[#64748b]">No CDNUR credit notes</td></tr>
                                                ) : data.cdnur.map(row => (
                                                    <tr key={row.creditNoteNumber}>
                                                        <td className="font-semibold text-[#0f172a]">{row.creditNoteNumber}</td>
                                                        <td className="text-[#64748b] tabular-nums">{formatDate(row.creditNoteDate)}</td>
                                                        <td className="text-[#334155]">{row.clientName}</td>
                                                        <td className="max-w-[200px] truncate text-[#64748b]" title={row.reason}>{row.reason}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.taxableValue)}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.cgst)}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.sgst)}</td>
                                                        <td className="text-right font-mono tabular-nums">{formatCurrency(row.igst)}</td>
                                                        <td className="text-right font-mono font-semibold tabular-nums">{formatCurrency(row.totalAmount)}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    )}

                                    <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="GSTR-1 rows">
                                        {activeTab === 'b2b' && (data.b2b.length === 0 ? (
                                            <li className="py-8 text-center text-[12.5px] text-[#64748b]">No B2B supplies</li>
                                        ) : data.b2b.map(row => (
                                            <li key={row.invoiceNumber} className="space-y-2 p-4">
                                                <div className="flex items-start justify-between gap-3">
                                                    <div className="min-w-0">
                                                        <p className="truncate text-[13px] font-semibold text-[#0f172a]">{row.invoiceNumber}</p>
                                                        <p className="text-[11.5px] text-[#64748b]">{formatDate(row.invoiceDate)}</p>
                                                    </div>
                                                    <div className="shrink-0 text-right">
                                                        <p className="font-mono text-[13px] font-semibold tabular-nums text-[#0f172a]">{formatCurrency(row.invoiceValue)}</p>
                                                        <p className="text-[11.5px] text-[#64748b]">Tax {formatCurrency(row.totalTax)}</p>
                                                    </div>
                                                </div>
                                                <div className="min-w-0">
                                                    <p className="truncate text-[12.5px] font-medium text-[#334155]">{row.clientName}</p>
                                                    <p className="truncate text-[11.5px] text-[#64748b]">
                                                        GSTIN {row.clientGstin || '—'} · POS {row.placeOfSupply || '—'}
                                                    </p>
                                                </div>
                                                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-slate-100/80 pt-2 font-mono text-[12px]">
                                                    {([['Taxable', row.taxableValue], ['CGST', row.cgst], ['SGST', row.sgst], ['IGST', row.igst]] as [string, number][]).map(([label, value]) => (
                                                        <div key={label} className="min-w-0">
                                                            <dt className="font-sans text-[11px] font-medium text-[#64748b]">{label}</dt>
                                                            <dd className="truncate text-right tabular-nums text-[#334155]">{formatCurrency(value)}</dd>
                                                        </div>
                                                    ))}
                                                </dl>
                                            </li>
                                        )))}

                                        {activeTab === 'b2cs' && (data.b2cs.length === 0 ? (
                                            <li className="py-8 text-center text-[12.5px] text-[#64748b]">No B2CS supplies</li>
                                        ) : data.b2cs.map((row, index) => (
                                            <li key={`${row.type}-${row.taxRate}-${index}`} className="space-y-2 p-4">
                                                <div className="flex items-start justify-between gap-3">
                                                    <div className="min-w-0">
                                                        <p className="truncate text-[13px] font-semibold text-[#0f172a]">{row.type}</p>
                                                        <p className="inline-flex items-center gap-1 text-[11.5px] text-[#64748b]">
                                                            <Percent size={11} className="text-[#64748b]" aria-hidden="true" /> Rate {row.taxRate}
                                                        </p>
                                                    </div>
                                                    <div className="shrink-0 text-right">
                                                        <p className="font-mono text-[13px] font-semibold tabular-nums text-[#0f172a]">{formatCurrency(row.totalTax)}</p>
                                                        <p className="text-[11.5px] text-[#64748b]">Total tax</p>
                                                    </div>
                                                </div>
                                                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-slate-100/80 pt-2 font-mono text-[12px]">
                                                    {([['Taxable', row.taxableValue], ['CGST', row.cgst], ['SGST', row.sgst], ['IGST', row.igst]] as [string, number][]).map(([label, value]) => (
                                                        <div key={label} className="min-w-0">
                                                            <dt className="font-sans text-[11px] font-medium text-[#64748b]">{label}</dt>
                                                            <dd className="truncate text-right tabular-nums text-[#334155]">{formatCurrency(value)}</dd>
                                                        </div>
                                                    ))}
                                                </dl>
                                            </li>
                                        )))}

                                        {activeTab === 'cdnr' && (data.cdnr.length === 0 ? (
                                            <li className="py-8 text-center text-[12.5px] text-[#64748b]">No CDNR credit notes</li>
                                        ) : data.cdnr.map(row => (
                                            <li key={row.creditNoteNumber} className="space-y-2 p-4">
                                                <div className="flex items-start justify-between gap-3">
                                                    <div className="min-w-0">
                                                        <p className="truncate text-[13px] font-semibold text-[#0f172a]">{row.creditNoteNumber}</p>
                                                        <p className="text-[11.5px] text-[#64748b]">{formatDate(row.creditNoteDate)}</p>
                                                    </div>
                                                    <div className="shrink-0 text-right">
                                                        <p className="font-mono text-[13px] font-semibold tabular-nums text-[#0f172a]">{formatCurrency(row.totalAmount)}</p>
                                                        <p className="text-[11.5px] text-[#64748b]">Tax {formatCurrency(row.totalTax)}</p>
                                                    </div>
                                                </div>
                                                <div className="min-w-0">
                                                    <p className="truncate text-[12.5px] font-medium text-[#334155]">{row.clientName}</p>
                                                    <p className="truncate text-[11.5px] text-[#64748b]">GSTIN {row.clientGstin || '—'}</p>
                                                </div>
                                                <p className="line-clamp-2 text-[12px] text-[#64748b]" title={row.reason}>{row.reason}</p>
                                                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-slate-100/80 pt-2 font-mono text-[12px]">
                                                    {([['Taxable', row.taxableValue], ['CGST', row.cgst], ['SGST', row.sgst], ['IGST', row.igst]] as [string, number][]).map(([label, value]) => (
                                                        <div key={label} className="min-w-0">
                                                            <dt className="font-sans text-[11px] font-medium text-[#64748b]">{label}</dt>
                                                            <dd className="truncate text-right tabular-nums text-[#334155]">{formatCurrency(value)}</dd>
                                                        </div>
                                                    ))}
                                                </dl>
                                            </li>
                                        )))}

                                        {activeTab === 'cdnur' && (data.cdnur.length === 0 ? (
                                            <li className="py-8 text-center text-[12.5px] text-[#64748b]">No CDNUR credit notes</li>
                                        ) : data.cdnur.map(row => (
                                            <li key={row.creditNoteNumber} className="space-y-2 p-4">
                                                <div className="flex items-start justify-between gap-3">
                                                    <div className="min-w-0">
                                                        <p className="truncate text-[13px] font-semibold text-[#0f172a]">{row.creditNoteNumber}</p>
                                                        <p className="text-[11.5px] text-[#64748b]">{formatDate(row.creditNoteDate)}</p>
                                                    </div>
                                                    <div className="shrink-0 text-right">
                                                        <p className="font-mono text-[13px] font-semibold tabular-nums text-[#0f172a]">{formatCurrency(row.totalAmount)}</p>
                                                        <p className="text-[11.5px] text-[#64748b]">Tax {formatCurrency(row.totalTax)}</p>
                                                    </div>
                                                </div>
                                                <div className="min-w-0">
                                                    <p className="truncate text-[12.5px] font-medium text-[#334155]">{row.clientName}</p>
                                                </div>
                                                <p className="line-clamp-2 text-[12px] text-[#64748b]" title={row.reason}>{row.reason}</p>
                                                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-slate-100/80 pt-2 font-mono text-[12px]">
                                                    {([['Taxable', row.taxableValue], ['CGST', row.cgst], ['SGST', row.sgst], ['IGST', row.igst]] as [string, number][]).map(([label, value]) => (
                                                        <div key={label} className="min-w-0">
                                                            <dt className="font-sans text-[11px] font-medium text-[#64748b]">{label}</dt>
                                                            <dd className="truncate text-right tabular-nums text-[#334155]">{formatCurrency(value)}</dd>
                                                        </div>
                                                    ))}
                                                </dl>
                                            </li>
                                        )))}
                                    </ul>
                                </div>
                            </div>
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

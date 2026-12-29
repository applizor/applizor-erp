'use client';

import { useState, useEffect } from 'react';
import { accountingApi, downloadCsv } from '@/lib/api/accounting';
import { FileText, Download, Calendar, ArrowUpRight, ArrowDownLeft, RefreshCw, ShieldCheck, BarChart as BarChartIcon, FileSpreadsheet } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useCurrency } from '@/context/CurrencyContext';
import { startOfMonth } from 'date-fns/startOfMonth';
import { endOfMonth } from 'date-fns/endOfMonth';
import { format } from 'date-fns/format';
import dynamic from 'next/dynamic';
import PageHeader from '@/components/ui/PageHeader';
import { MobileCardList, MobileCard, MobileCardHeader, MobileCardFields, MobileCardField } from '@/components/ui/MobileCardList';

const GstSummaryChart = dynamic(() => import('./GstSummaryChart'), {
    ssr: false,
    loading: () => <div className="h-full w-full animate-pulse rounded-xl bg-slate-100/70" aria-hidden="true" />,
});

interface GstData {
    summary: Record<string, { input: number, output: number }>;
    transactions: Array<{
        date: string;
        invoiceNumber: string;
        clientName: string;
        clientGstin: string;
        taxableValue: number;
        cgst: number;
        sgst: number;
        igst: number;
        totalTax: number;
        totalAmount: number;
    }>;
}

export default function GstSummaryPage() {
    const toast = useToast();
    const { currency, formatCurrency } = useCurrency();
    const [data, setData] = useState<GstData>({ summary: {}, transactions: [] });
    const [isLoading, setIsLoading] = useState(true);
    const [dateRange, setDateRange] = useState({
        startDate: format(startOfMonth(new Date()), 'yyyy-MM-dd'),
        endDate: format(endOfMonth(new Date()), 'yyyy-MM-dd')
    });

    useEffect(() => {
        fetchData();
    }, [dateRange]);

    const fetchData = async () => {
        try {
            setIsLoading(true);
            const results = await accountingApi.getGstSummary(dateRange.startDate, dateRange.endDate);

            const allTransactions = [
                ...(results.b2bTransactions || []),
                ...(results.b2cTransactions || [])
            ];

            if (results.summary) {
                setData({ ...results, transactions: allTransactions });
            } else {
                setData({ summary: results, transactions: [] });
            }
        } catch (error) {
            toast.error('Failed to fetch GST summary');
        } finally {
            setIsLoading(false);
        }
    };

    const handleSync = async () => {
        try {
            toast.info('Syncing ledger balances…');
            setIsLoading(true);
            await accountingApi.reconcileLedger();
            toast.success('Ledgers synced successfully');
            fetchData();
        } catch (error) {
            toast.error('Sync failed');
            setIsLoading(false);
        }
    };

    const handleExportPdf = async () => {
        try {
            toast.info('Generating PDF…');
            await accountingApi.downloadExport(
                'GST_SUMMARY',
                `GST_Summary_${dateRange.startDate}_${dateRange.endDate}.pdf`,
                dateRange.startDate,
                dateRange.endDate
            );
            toast.success('PDF exported successfully');
        } catch (error) {
            toast.error('Failed to export PDF');
        }
    };

    const handleExportCsv = () => {
        try {
            const rows: (string | number)[][] = Object.entries(data.summary).flatMap(([tax, vals]) => ([
                ['Summary', `${tax} Input`, vals.input, '', ''],
                ['Summary', `${tax} Output`, vals.output, '', ''],
            ]));
            (data.transactions || []).forEach(tx => {
                rows.push([
                    tx.invoiceNumber,
                    tx.clientName,
                    tx.taxableValue,
                    tx.totalTax,
                    tx.totalAmount
                ]);
            });
            downloadCsv(
                `GST_Summary_${dateRange.startDate}_${dateRange.endDate}.csv`,
                ['Ref', 'Client/Label', 'Taxable/Value', 'Tax', 'Total'],
                rows
            );
            toast.success('CSV exported successfully');
        } catch {
            toast.error('Failed to export CSV');
        }
    };

    const totalOutput = Object.values(data.summary).reduce((sum, v) => sum + v.output, 0);
    const totalInput = Object.values(data.summary).reduce((sum, v) => sum + v.input, 0);
    const netPayable = totalOutput - totalInput;

    const chartData = Object.entries(data.summary).map(([type, vals]) => ({
        name: type,
        Output: vals.output,
        Input: vals.input
    }));

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="GST summary"
                subtitle="Tax liability overview and transaction breakdown for GSTR-1 & GSTR-3B preparation"
                icon={FileText}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={handleSync}
                            className="btn-secondary gap-2 whitespace-nowrap"
                            title="Recalculate account balances from posted journal lines"
                        >
                            <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} aria-hidden="true" />
                            Sync ledgers
                        </button>
                        <button type="button" onClick={handleExportCsv} className="btn-secondary gap-2 whitespace-nowrap">
                            <FileSpreadsheet size={14} aria-hidden="true" />
                            Export CSV
                        </button>
                        <button type="button" onClick={handleExportPdf} className="btn-secondary gap-2 whitespace-nowrap">
                            <Download size={14} aria-hidden="true" />
                            Export PDF
                        </button>
                    </div>
                }
            />

            <div className="ent-card p-3.5 flex flex-wrap items-end gap-3">
                <div>
                    <label htmlFor="gst-start" className="ent-label mb-1">From</label>
                    <div className="relative">
                        <Calendar size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748b]" aria-hidden="true" />
                        <input
                            id="gst-start"
                            type="date"
                            className="ent-input h-9 pl-9 tabular-nums"
                            value={dateRange.startDate}
                            onChange={e => setDateRange({ ...dateRange, startDate: e.target.value })}
                        />
                    </div>
                </div>
                <div>
                    <label htmlFor="gst-end" className="ent-label mb-1">To</label>
                    <div className="relative">
                        <Calendar size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748b]" aria-hidden="true" />
                        <input
                            id="gst-end"
                            type="date"
                            className="ent-input h-9 pl-9 tabular-nums"
                            value={dateRange.endDate}
                            onChange={e => setDateRange({ ...dateRange, endDate: e.target.value })}
                        />
                    </div>
                </div>
            </div>

            <div className="ent-kpi-strip grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-900/[0.06]">
                <div className="ent-kpi-cell flex items-center justify-between gap-3">
                    <div>
                        <p className="text-[12px] font-medium text-[#64748b]">Total output tax</p>
                        <p className="text-[22px] font-semibold font-mono text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5">
                            {formatCurrency(totalOutput)}
                        </p>
                        <p className="text-[11.5px] text-[#64748b] mt-0.5">Generated from sales invoices</p>
                    </div>
                    <span className="w-9 h-9 rounded-full bg-[#fdecec] text-[#be123c] flex items-center justify-center shrink-0">
                        <ArrowUpRight size={16} aria-hidden="true" />
                    </span>
                </div>

                <div className="ent-kpi-cell flex items-center justify-between gap-3">
                    <div>
                        <p className="text-[12px] font-medium text-[#64748b]">Input tax credit</p>
                        <p className="text-[22px] font-semibold font-mono text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5">
                            {formatCurrency(totalInput)}
                        </p>
                        <p className="text-[11.5px] text-[#64748b] mt-0.5">Claimed from purchase bills</p>
                    </div>
                    <span className="w-9 h-9 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                        <ArrowDownLeft size={16} aria-hidden="true" />
                    </span>
                </div>

                <div className="ent-kpi-cell ent-hero-tint flex items-center justify-between gap-3">
                    <div>
                        <p className="text-[12px] font-medium text-[#64748b]">Net GST payable</p>
                        <div className="flex items-center gap-2 mt-0.5">
                            <p className="text-[22px] font-semibold font-mono text-[#0f172a] tracking-[-0.025em] tabular-nums">
                                {formatCurrency(netPayable)}
                            </p>
                            <span className={`ent-badge ${netPayable > 0 ? 'ent-badge-warning' : 'ent-badge-success'}`}>
                                {netPayable > 0 ? 'Payable' : 'Credit'}
                            </span>
                        </div>
                        <p className="text-[11.5px] text-[#64748b] mt-0.5">Output minus input credit</p>
                    </div>
                    <span className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0">
                        <FileText size={16} aria-hidden="true" />
                    </span>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                <div className="ent-card p-5">
                    <h3 className="text-[13.5px] font-semibold text-[#0f172a] mb-4 flex items-center gap-2">
                        <BarChartIcon size={15} className="text-[#64748b]" aria-hidden="true" />
                        Input vs. output comparison
                    </h3>
                    <div className="h-72">
                        <GstSummaryChart data={chartData} currency={currency} />
                    </div>
                </div>

                <div className="ent-card overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex justify-between items-center">
                        <h3 className="text-[13.5px] font-semibold text-[#0f172a]">Tax component summary</h3>
                        <span className="ent-badge ent-badge-neutral">{currency}</span>
                    </div>
                    <div className="ent-table-container">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Tax component</th>
                                    <th className="text-right">Output</th>
                                    <th className="text-right">Input</th>
                                    <th className="text-right">Net balance</th>
                                </tr>
                            </thead>
                            <tbody>
                                {Object.entries(data.summary).length === 0 ? (
                                    <tr>
                                        <td colSpan={4} className="py-8 text-center text-[12.5px] text-[#64748b]">
                                            No GST components recorded for this period.
                                        </td>
                                    </tr>
                                ) : Object.entries(data.summary).map(([type, values]) => (
                                    <tr key={type}>
                                        <td>
                                            <div className="font-semibold text-[#0f172a]">{type}</div>
                                            <div className="text-[11.5px] text-[#64748b]">Standard GST rate</div>
                                        </td>
                                        <td className="text-right font-mono font-medium text-[#be123c] tabular-nums">
                                            {formatCurrency(values.output)}
                                        </td>
                                        <td className="text-right font-mono font-medium text-[#15803d] tabular-nums">
                                            {formatCurrency(values.input)}
                                        </td>
                                        <td className={`text-right font-mono font-semibold tabular-nums ${values.output - values.input > 0 ? 'text-[#0f172a]' : 'text-[#15803d]'}`}>
                                            {formatCurrency(values.output - values.input)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            <div className="ent-card overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-900/[0.06] flex flex-wrap justify-between items-center gap-3">
                    <div>
                        <h3 className="text-[14px] font-semibold text-[#0f172a]">Transaction breakdown (GSTR-1)</h3>
                        <p className="text-[12px] text-[#64748b] mt-0.5">Invoices and their GST tax components</p>
                    </div>
                    <span className="ent-badge ent-badge-neutral tabular-nums">
                        {data.transactions ? data.transactions.length : 0} transactions
                    </span>
                </div>
                <div className="ent-table-container hidden md:block">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th className="text-left w-28">Date</th>
                                <th className="text-left w-32">Invoice</th>
                                <th className="text-left">Client / GSTIN</th>
                                <th className="text-right">Taxable value</th>
                                <th className="text-right">CGST</th>
                                <th className="text-right">SGST</th>
                                <th className="text-right">IGST</th>
                                <th className="text-right">Total tax</th>
                                <th className="text-right">Total</th>
                            </tr>
                        </thead>
                        <tbody>
                            {(!data.transactions || data.transactions.length === 0) ? (
                                <tr>
                                    <td colSpan={9} className="px-6 py-10 text-center text-[12.5px] text-[#64748b]">
                                        No sales transactions found for this period
                                    </td>
                                </tr>
                            ) : (
                                data.transactions.map((tx, i) => (
                                    <tr key={i}>
                                        <td className="text-[#64748b] tabular-nums">
                                            {format(new Date(tx.date), 'dd MMM yyyy')}
                                        </td>
                                        <td className="font-semibold text-[#0f172a] tabular-nums">
                                            {tx.invoiceNumber}
                                        </td>
                                        <td>
                                            <div className="font-medium text-[#0f172a]">{tx.clientName}</div>
                                            <div className="text-[11.5px] text-[#64748b] font-mono">GSTIN: {tx.clientGstin}</div>
                                        </td>
                                        <td className="text-right font-mono text-[#334155] tabular-nums">
                                            {formatCurrency(tx.taxableValue)}
                                        </td>
                                        <td className="text-right font-mono text-[#64748b] tabular-nums">
                                            {tx.cgst > 0 ? formatCurrency(tx.cgst) : '—'}
                                        </td>
                                        <td className="text-right font-mono text-[#64748b] tabular-nums">
                                            {tx.sgst > 0 ? formatCurrency(tx.sgst) : '—'}
                                        </td>
                                        <td className="text-right font-mono text-[#64748b] tabular-nums">
                                            {tx.igst > 0 ? formatCurrency(tx.igst) : '—'}
                                        </td>
                                        <td className="text-right font-mono font-medium text-[#be123c] tabular-nums">
                                            {formatCurrency(tx.totalTax)}
                                        </td>
                                        <td className="text-right font-mono font-semibold text-[#0f172a] tabular-nums">
                                            {formatCurrency(tx.totalAmount)}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                        {data.transactions && data.transactions.length > 0 && (
                            <tfoot>
                                <tr className="bg-[#f8fafc] border-t border-slate-900/[0.08] font-semibold text-[#0f172a]">
                                    <td colSpan={3} className="px-4 py-3 text-right text-[12.5px] text-[#475569]">Totals</td>
                                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                                        {formatCurrency(data.transactions.reduce((sum, t) => sum + t.taxableValue, 0))}
                                    </td>
                                    <td className="px-4 py-3 text-right font-mono text-[#64748b] tabular-nums">
                                        {formatCurrency(data.transactions.reduce((sum, t) => sum + t.cgst, 0))}
                                    </td>
                                    <td className="px-4 py-3 text-right font-mono text-[#64748b] tabular-nums">
                                        {formatCurrency(data.transactions.reduce((sum, t) => sum + t.sgst, 0))}
                                    </td>
                                    <td className="px-4 py-3 text-right font-mono text-[#64748b] tabular-nums">
                                        {formatCurrency(data.transactions.reduce((sum, t) => sum + t.igst, 0))}
                                    </td>
                                    <td className="px-4 py-3 text-right font-mono text-[#be123c] tabular-nums">
                                        {formatCurrency(data.transactions.reduce((sum, t) => sum + t.totalTax, 0))}
                                    </td>
                                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                                        {formatCurrency(data.transactions.reduce((sum, t) => sum + t.totalAmount, 0))}
                                    </td>
                                </tr>
                            </tfoot>
                        )}
                    </table>
                </div>

                {(!data.transactions || data.transactions.length === 0) ? (
                    <p className="md:hidden px-6 py-10 text-center text-[12.5px] text-[#64748b]">
                        No sales transactions found for this period
                    </p>
                ) : (
                    <MobileCardList label="GST transactions">
                        {data.transactions.map((tx, i) => (
                            <MobileCard key={i}>
                                <MobileCardHeader
                                    primary={tx.invoiceNumber}
                                    secondary={`${format(new Date(tx.date), 'dd MMM yyyy')} · ${tx.clientName}`}
                                    right={
                                        <p className="font-mono text-[13px] font-semibold text-[#0f172a] tabular-nums">
                                            {formatCurrency(tx.totalAmount)}
                                        </p>
                                    }
                                />
                                <p className="text-[11.5px] font-mono text-[#64748b]">GSTIN: {tx.clientGstin}</p>
                                <MobileCardFields>
                                    <MobileCardField label="Taxable" value={formatCurrency(tx.taxableValue)} mono align="right" />
                                    <MobileCardField label="Total tax" value={formatCurrency(tx.totalTax)} mono align="right" />
                                    <MobileCardField label="CGST" value={tx.cgst > 0 ? formatCurrency(tx.cgst) : '—'} mono align="right" />
                                    <MobileCardField label="SGST" value={tx.sgst > 0 ? formatCurrency(tx.sgst) : '—'} mono align="right" />
                                    <MobileCardField label="IGST" value={tx.igst > 0 ? formatCurrency(tx.igst) : '—'} mono align="right" />
                                </MobileCardFields>
                            </MobileCard>
                        ))}
                    </MobileCardList>
                )}
            </div>

            <div className="ent-card bg-slate-50/75 p-5 flex gap-3 items-start">
                <span className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                    <ShieldCheck size={15} aria-hidden="true" />
                </span>
                <div>
                    <p className="text-[13px] font-semibold text-[#0f172a]">Compliance note</p>
                    <p className="text-[12.5px] text-[#64748b] leading-relaxed mt-0.5">
                        This summary reflects GST liability based on posted journal entries for GSTR-1 and GSTR-3B preparation. Make sure bank statements and purchase bills are reconciled and run <span className="font-medium text-[#0f172a]">Sync ledgers</span> before final filing.
                    </p>
                </div>
            </div>
        </div>
    );
}

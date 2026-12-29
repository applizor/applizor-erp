'use client';

import { useState, useEffect } from 'react';
import { accountingApi, LedgerAccount, downloadCsv } from '@/lib/api/accounting';
import { LineChart, Download, Calendar, TrendingUp, TrendingDown, RefreshCw, PieChart as PieChartIcon, BarChart as BarChartIcon, FileSpreadsheet } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useCurrency } from '@/context/CurrencyContext';
import { startOfMonth } from 'date-fns/startOfMonth';
import { endOfMonth } from 'date-fns/endOfMonth';
import { format } from 'date-fns/format';
import dynamic from 'next/dynamic';
import PageHeader from '@/components/ui/PageHeader';

const ProfitLossChart = dynamic(() => import('./ProfitLossChart'), {
    ssr: false,
    loading: () => <div className="h-full w-full animate-pulse rounded-xl bg-slate-100/70" aria-hidden="true" />,
});

export default function ProfitLossPage() {
    const toast = useToast();
    const { formatCurrency, currency } = useCurrency();
    const [data, setData] = useState<{
        revenue: LedgerAccount[];
        costOfGoodsSold: LedgerAccount[];
        otherIncome: LedgerAccount[];
        operatingExpenses: LedgerAccount[];
    }>({
        revenue: [],
        costOfGoodsSold: [],
        otherIncome: [],
        operatingExpenses: []
    });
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
            const results = await accountingApi.getProfitAndLoss(dateRange.startDate, dateRange.endDate);
            setData(results);
        } catch (error) {
            toast.error('Failed to fetch profit & loss');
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
                'PROFIT_LOSS',
                `Profit_Loss_${dateRange.startDate}_${dateRange.endDate}.pdf`,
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
            const rows: (string | number)[][] = [];
            const push = (section: string, items: LedgerAccount[]) => {
                items.forEach(i => rows.push([section, i.code, i.name, Number(i.balance)]));
            };
            push('Revenue', data.revenue);
            push('COGS', data.costOfGoodsSold);
            push('Operating Expenses', data.operatingExpenses);
            push('Other Income', data.otherIncome);
            downloadCsv(
                `Profit_Loss_${dateRange.startDate}_${dateRange.endDate}.csv`,
                ['Section', 'Code', 'Name', 'Amount'],
                rows
            );
            toast.success('CSV exported successfully');
        } catch {
            toast.error('Failed to export CSV');
        }
    };

    const totalIncome = data.revenue.reduce((sum, a) => sum + Number(a.balance), 0);
    const totalCOGS = data.costOfGoodsSold.reduce((sum, a) => sum + Number(a.balance), 0);
    const grossProfit = totalIncome - totalCOGS;

    const totalOtherIncome = data.otherIncome.reduce((sum, a) => sum + Number(a.balance), 0);
    const totalOperatingExpenses = data.operatingExpenses.reduce((sum, a) => sum + Number(a.balance), 0);
    const netIncome = (grossProfit + totalOtherIncome) - totalOperatingExpenses;
    const netMarginPct = totalIncome > 0 ? (netIncome / totalIncome) * 100 : 0;

    const kpis = [
        { title: 'Total revenue', value: formatCurrency(totalIncome), icon: TrendingUp, pillClass: 'bg-[#e6f7ee] text-[#15803d]' },
        { title: 'Total expenses', value: formatCurrency(totalOperatingExpenses + totalCOGS), icon: TrendingDown, pillClass: 'bg-[#fdecec] text-[#be123c]' },
        { title: 'Gross profit', value: formatCurrency(grossProfit), icon: BarChartIcon, pillClass: 'bg-[#fff2e5] text-[#c2410c]' },
        { title: 'Net margin', value: `${netMarginPct.toFixed(1)}%`, icon: PieChartIcon, pillClass: 'bg-[#f1ebff] text-[#6d28d9]' },
    ];

    const renderSection = (title: string, items: LedgerAccount[], dotClass: string, emptyText: string) => (
        <div>
            <div className="flex items-center gap-2 border-b border-slate-900/[0.06] pb-2.5 mb-2.5">
                <span className={`w-2 h-2 rounded-full ${dotClass}`} aria-hidden="true" />
                <h3 className="text-[13px] font-semibold text-[#0f172a]">{title}</h3>
            </div>
            {items.length === 0 ? (
                <p className="text-[12px] text-[#64748b] py-1">{emptyText}</p>
            ) : (
                <div className="divide-y divide-slate-100/80">
                    {items.map(acc => (
                        <div key={acc.id} className="flex justify-between items-center text-[13px] py-2 hover:bg-slate-50/75 px-2 rounded-xl transition-colors">
                            <a
                                href={`/accounting/reports/ledger/${acc.id}`}
                                className="font-medium text-[#334155] hover:text-[#1d4ed8] transition-colors"
                            >
                                {acc.name}
                            </a>
                            <span className="font-mono font-semibold text-[#0f172a] tabular-nums">
                                {formatCurrency(Number(acc.balance))}
                            </span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="Profit & loss"
                subtitle="Income statement for the selected period"
                icon={LineChart}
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
                    <label htmlFor="pl-start" className="ent-label mb-1">From</label>
                    <div className="relative">
                        <Calendar size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748b]" aria-hidden="true" />
                        <input
                            id="pl-start"
                            type="date"
                            className="ent-input h-9 pl-9 tabular-nums"
                            value={dateRange.startDate}
                            onChange={e => setDateRange({ ...dateRange, startDate: e.target.value })}
                        />
                    </div>
                </div>
                <div>
                    <label htmlFor="pl-end" className="ent-label mb-1">To</label>
                    <div className="relative">
                        <Calendar size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748b]" aria-hidden="true" />
                        <input
                            id="pl-end"
                            type="date"
                            className="ent-input h-9 pl-9 tabular-nums"
                            value={dateRange.endDate}
                            onChange={e => setDateRange({ ...dateRange, endDate: e.target.value })}
                        />
                    </div>
                </div>
            </div>

            <div className="ent-kpi-strip grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-900/[0.06]">
                {kpis.map((stat) => (
                    <div key={stat.title} className="ent-kpi-cell flex items-center justify-between gap-3">
                        <div className="min-w-0">
                            <p className="text-[12px] font-medium text-[#64748b] truncate">{stat.title}</p>
                            <p className="text-[20px] font-semibold text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5 truncate">
                                {stat.value}
                            </p>
                        </div>
                        <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${stat.pillClass}`}>
                            <stat.icon size={16} aria-hidden="true" />
                        </span>
                    </div>
                ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-8 ent-card p-6 space-y-6">
                    {renderSection('Revenue', data.revenue, 'bg-[#16a34a]', 'No revenue recorded for this period.')}
                    {renderSection('Cost of goods sold', data.costOfGoodsSold, 'bg-[#ea580c]', 'No direct costs recorded for this period.')}

                    <div className="rounded-xl bg-white/80 border border-slate-900/[0.08] px-4 py-3.5 flex justify-between items-center">
                        <span className="text-[13px] font-semibold text-[#0f172a]">Gross profit</span>
                        <span className="text-[15px] font-semibold font-mono text-[#0f172a] tabular-nums">
                            {formatCurrency(grossProfit)}
                        </span>
                    </div>

                    {renderSection('Other income', data.otherIncome, 'bg-[#2563eb]', 'No other income recorded.')}
                    {renderSection('Operating expenses', data.operatingExpenses, 'bg-[#e11d48]', 'No operating expenses recorded.')}

                    <div className="rounded-xl ent-hero-tint border border-white p-5 flex flex-wrap justify-between items-center gap-3">
                        <div>
                            <div className="flex items-center gap-2">
                                <h2 className="text-[15px] font-semibold text-[#0f172a]">Net income</h2>
                                <span className={`ent-badge ${netIncome >= 0 ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                    {netIncome >= 0 ? 'Profit' : 'Loss'}
                                </span>
                            </div>
                            <p className="text-[12px] text-[#64748b] mt-0.5 tabular-nums">
                                {format(new Date(dateRange.startDate), 'MMM dd')} – {format(new Date(dateRange.endDate), 'MMM dd, yyyy')}
                            </p>
                        </div>
                        <span className={`text-[24px] font-semibold font-mono tracking-[-0.025em] tabular-nums ${netIncome >= 0 ? 'text-[#15803d]' : 'text-[#be123c]'}`}>
                            {formatCurrency(netIncome)}
                        </span>
                    </div>
                </div>

                <div className="lg:col-span-4 space-y-4">
                    <div className="ent-card p-5">
                        <h3 className="text-[13.5px] font-semibold text-[#0f172a] mb-4">Revenue vs. expenses</h3>
                        <div className="h-64">
                            <ProfitLossChart
                                data={[
                                    { name: 'Revenue', value: totalIncome },
                                    { name: 'Expenses', value: totalOperatingExpenses + totalCOGS },
                                    { name: 'Profit', value: netIncome },
                                ]}
                                currency={currency}
                            />
                        </div>
                    </div>

                    <div className="ent-card ent-hero-tint p-5 space-y-4">
                        <div className="flex justify-between items-center">
                            <h3 className="text-[13.5px] font-semibold text-[#0f172a]">Profitability</h3>
                            <span className={`ent-badge ${netIncome >= 0 ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                {netIncome >= 0 ? 'Profitable' : 'Deficit'}
                            </span>
                        </div>
                        <div>
                            <p className="text-[12px] text-[#64748b]">Net margin</p>
                            <div className="flex items-baseline gap-2 mt-0.5">
                                <span className="text-[28px] font-semibold font-mono text-[#0f172a] tracking-[-0.025em] tabular-nums">
                                    {netMarginPct.toFixed(1)}%
                                </span>
                            </div>
                        </div>
                        <div className="h-2 bg-slate-900/[0.08] rounded-full overflow-hidden">
                            <div
                                className={`h-full rounded-full ${netIncome >= 0 ? 'bg-[#16a34a]' : 'bg-[#e11d48]'}`}
                                style={{ width: `${Math.min(100, Math.max(0, netMarginPct))}%` }}
                            />
                        </div>
                        <p className="text-[12px] text-[#475569] leading-relaxed">
                            {netIncome >= 0
                                ? 'Operating within positive profit margins for the selected period.'
                                : 'Expenses exceed revenue for the selected period.'}
                        </p>
                    </div>
                </div>
            </div>
        </div>
    );
}

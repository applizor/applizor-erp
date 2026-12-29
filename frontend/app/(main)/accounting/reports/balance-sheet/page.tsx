'use client';

import { useState, useEffect } from 'react';
import { accountingApi, LedgerAccount, downloadCsv } from '@/lib/api/accounting';
import { Building2, Download, ShieldCheck, Wallet, Landmark, RefreshCw, PieChart as PieChartIcon, FileSpreadsheet } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useCurrency } from '@/context/CurrencyContext';
import dynamic from 'next/dynamic';
import PageHeader from '@/components/ui/PageHeader';

const BalanceSheetChart = dynamic(() => import('./BalanceSheetChart'), {
    ssr: false,
    loading: () => <div className="h-full w-full animate-pulse rounded-xl bg-slate-100/70" aria-hidden="true" />,
});

export default function BalanceSheetPage() {
    const toast = useToast();
    const { formatCurrency, currency } = useCurrency();
    const [accounts, setAccounts] = useState<LedgerAccount[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [showZeroBalances, setShowZeroBalances] = useState(false);

    useEffect(() => {
        fetchData();
    }, []);

    const fetchData = async () => {
        try {
            setIsLoading(true);
            const data = await accountingApi.getBalanceSheet();
            setAccounts(data);
        } catch (error) {
            toast.error('Failed to fetch balance sheet');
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
                'BALANCE_SHEET',
                `Balance_Sheet_${new Date().toISOString().split('T')[0]}.pdf`
            );
            toast.success('PDF exported successfully');
        } catch (error) {
            toast.error('Failed to export PDF');
        }
    };

    const handleExportCsv = () => {
        try {
            const filteredAccounts = showZeroBalances ? accounts : accounts.filter(a => Math.abs(Number(a.balance)) > 0.001);
            downloadCsv(
                `Balance_Sheet_${new Date().toISOString().split('T')[0]}.csv`,
                ['Code', 'Name', 'Type', 'Balance'],
                filteredAccounts.map(a => [a.code, a.name, a.type, Number(a.balance)])
            );
            toast.success('CSV exported successfully');
        } catch {
            toast.error('Failed to export CSV');
        }
    };

    const allAssets = accounts.filter(a => a.type === 'asset');
    const allLiabilities = accounts.filter(a => a.type === 'liability');
    const allEquity = accounts.filter(a => a.type === 'equity');

    const totalAssets = allAssets.reduce((sum, a) => sum + Number(a.balance), 0);
    const totalLiabilities = allLiabilities.reduce((sum, a) => sum + Number(a.balance), 0);
    const totalEquity = allEquity.reduce((sum, a) => sum + Number(a.balance), 0);
    const totalLiabilitiesEquity = totalLiabilities + totalEquity;
    const isBalanced = Math.abs(totalAssets - totalLiabilitiesEquity) < 1;

    const assets = showZeroBalances ? allAssets : allAssets.filter(a => Math.abs(Number(a.balance)) > 0.001);
    const liabilities = showZeroBalances ? allLiabilities : allLiabilities.filter(a => Math.abs(Number(a.balance)) > 0.001);
    const equity = showZeroBalances ? allEquity : allEquity.filter(a => Math.abs(Number(a.balance)) > 0.001);

    const chartData = [
        { name: 'Assets', value: Math.abs(totalAssets) },
        { name: 'Liabilities', value: Math.abs(totalLiabilities) },
        { name: 'Equity', value: Math.abs(totalEquity) }
    ];

    const kpis = [
        { title: 'Total assets', value: totalAssets, icon: Landmark, pillClass: 'bg-[#e6f7ee] text-[#15803d]' },
        { title: 'Total liabilities', value: totalLiabilities, icon: ShieldCheck, pillClass: 'bg-[#fdecec] text-[#be123c]' },
        { title: 'Shareholder equity', value: totalEquity, icon: Wallet, pillClass: 'bg-[#e8f2ff] text-[#1d4ed8]' },
    ];

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="Balance sheet"
                subtitle="Statement of financial position across assets, liabilities, and equity"
                icon={Building2}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setShowZeroBalances(!showZeroBalances)}
                            className={`${showZeroBalances ? 'btn-primary' : 'btn-secondary'} whitespace-nowrap`}
                        >
                            {showZeroBalances ? 'Hide zero balances' : 'Show zero balances'}
                        </button>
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

            <div className="ent-kpi-strip grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-900/[0.06]">
                {kpis.map((stat) => (
                    <div key={stat.title} className="ent-kpi-cell flex items-center justify-between gap-3">
                        <div className="min-w-0">
                            <p className="text-[12px] font-medium text-[#64748b]">{stat.title}</p>
                            <p className="text-[22px] font-semibold text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5 truncate">
                                {formatCurrency(stat.value)}
                            </p>
                        </div>
                        <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${stat.pillClass}`}>
                            <stat.icon size={16} aria-hidden="true" />
                        </span>
                    </div>
                ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Assets Column */}
                    <div className="ent-card p-6 flex flex-col justify-between gap-6">
                        <div>
                            <div className="flex items-center gap-2.5 pb-4 border-b border-slate-900/[0.06]">
                                <span className="w-8 h-8 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                                    <Landmark size={15} aria-hidden="true" />
                                </span>
                                <h3 className="text-[14px] font-semibold text-[#0f172a]">Assets</h3>
                            </div>
                            <div className="divide-y divide-slate-100/80 mt-2">
                                {assets.length === 0 ? (
                                    <p className="text-[12.5px] text-[#64748b] py-3">No assets recorded.</p>
                                ) : assets.map(acc => (
                                    <div key={acc.id} className="flex justify-between items-center text-[13px] py-2.5">
                                        <a
                                            href={`/accounting/reports/ledger/${acc.id}`}
                                            className="font-medium text-[#334155] hover:text-[#15803d] transition-colors"
                                        >
                                            {acc.name}
                                        </a>
                                        <span className="font-mono font-semibold text-[#0f172a] tabular-nums">
                                            {formatCurrency(Number(acc.balance))}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                        <div className="pt-4 border-t border-slate-900/[0.08] flex justify-between items-center">
                            <span className="text-[12.5px] font-medium text-[#64748b]">Total assets</span>
                            <span className="text-[16px] font-semibold text-[#15803d] font-mono tabular-nums">
                                {formatCurrency(totalAssets)}
                            </span>
                        </div>
                    </div>

                    {/* Liabilities & Equity Column */}
                    <div className="ent-card p-6 flex flex-col justify-between gap-6">
                        <div className="space-y-6">
                            <div>
                                <div className="flex items-center gap-2.5 pb-4 border-b border-slate-900/[0.06]">
                                    <span className="w-8 h-8 rounded-full bg-[#fdecec] text-[#be123c] flex items-center justify-center shrink-0">
                                        <ShieldCheck size={15} aria-hidden="true" />
                                    </span>
                                    <h3 className="text-[14px] font-semibold text-[#0f172a]">Liabilities</h3>
                                </div>
                                <div className="divide-y divide-slate-100/80 mt-2">
                                    {liabilities.length === 0 ? (
                                        <p className="text-[12.5px] text-[#64748b] py-3">No liabilities recorded.</p>
                                    ) : liabilities.map(acc => (
                                        <div key={acc.id} className="flex justify-between items-center text-[13px] py-2.5">
                                            <a
                                                href={`/accounting/reports/ledger/${acc.id}`}
                                                className="font-medium text-[#334155] hover:text-[#be123c] transition-colors"
                                            >
                                                {acc.name}
                                            </a>
                                            <span className="font-mono font-semibold text-[#0f172a] tabular-nums">
                                                {formatCurrency(Number(acc.balance))}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div>
                                <div className="flex items-center gap-2.5 pb-4 border-b border-slate-900/[0.06]">
                                    <span className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                        <Wallet size={15} aria-hidden="true" />
                                    </span>
                                    <h3 className="text-[14px] font-semibold text-[#0f172a]">Equity</h3>
                                </div>
                                <div className="divide-y divide-slate-100/80 mt-2">
                                    {equity.length === 0 ? (
                                        <p className="text-[12.5px] text-[#64748b] py-3">No equity recorded.</p>
                                    ) : equity.map(acc => (
                                        <div key={acc.id} className="flex justify-between items-center text-[13px] py-2.5">
                                            {acc.id === 'virtual-net-profit' ? (
                                                <a
                                                    href="/accounting/reports/profit-loss"
                                                    className="font-medium text-[#15803d] hover:underline transition-colors"
                                                >
                                                    {acc.name}
                                                </a>
                                            ) : (
                                                <a
                                                    href={`/accounting/reports/ledger/${acc.id}`}
                                                    className="font-medium text-[#334155] hover:text-[#1d4ed8] transition-colors"
                                                >
                                                    {acc.name}
                                                </a>
                                            )}
                                            <span className="font-mono font-semibold text-[#0f172a] tabular-nums">
                                                {formatCurrency(Number(acc.balance))}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>

                        <div className="pt-4 border-t border-slate-900/[0.08] flex justify-between items-center">
                            <span className="text-[12.5px] font-medium text-[#64748b]">Liabilities &amp; equity</span>
                            <span className="text-[16px] font-semibold text-[#0f172a] font-mono tabular-nums">
                                {formatCurrency(totalLiabilitiesEquity)}
                            </span>
                        </div>
                    </div>
                </div>

                <div className="lg:col-span-4 space-y-4">
                    <div className="ent-card p-5">
                        <h3 className="text-[13.5px] font-semibold text-[#0f172a] mb-4 flex items-center gap-2">
                            <PieChartIcon size={15} className="text-[#64748b]" aria-hidden="true" />
                            Financial mix
                        </h3>
                        <div className="h-64">
                            <BalanceSheetChart data={chartData} currency={currency} />
                        </div>
                    </div>

                    <div className="ent-card ent-hero-tint p-5 space-y-4">
                        <div className="flex justify-between items-center">
                            <h3 className="text-[13.5px] font-semibold text-[#0f172a]">Balance check</h3>
                            <span className={`ent-badge ${isBalanced ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                {isBalanced ? 'Balanced' : 'Out of balance'}
                            </span>
                        </div>
                        <p className="text-[12px] text-[#475569] leading-relaxed">
                            {isBalanced
                                ? 'Total assets equal total liabilities plus equity.'
                                : 'Assets do not match liabilities plus equity. Run Sync ledgers to recalculate balances.'}
                        </p>
                        <div className="flex items-center gap-3 pt-2 border-t border-slate-900/[0.07]">
                            <div className="flex-1">
                                <p className="text-[11px] font-medium text-[#64748b]">Status</p>
                                <p className="text-[13px] font-semibold text-[#0f172a]">
                                    {isBalanced ? 'Balanced' : 'Variance detected'}
                                </p>
                            </div>
                            <div className="h-8 w-px bg-slate-900/[0.08]" aria-hidden="true" />
                            <div className="flex-1">
                                <p className="text-[11px] font-medium text-[#64748b]">Variance</p>
                                <p className="text-[13px] font-semibold font-mono text-[#0f172a] tabular-nums">
                                    {(totalAssets - totalLiabilitiesEquity).toFixed(2)}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

'use client';

import { useState, useEffect } from 'react';
import { accountingApi, LedgerAccount, downloadCsv } from '@/lib/api/accounting';
import { Scale, Download, ShieldCheck, Activity, Landmark, ArrowRightLeft, RefreshCw, FileSpreadsheet } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useCurrency } from '@/context/CurrencyContext';
import PageHeader from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import { formatDate } from '@/lib/format';

const TYPE_DOTS: Record<string, string> = {
    asset: 'bg-[#16a34a]',
    liability: 'bg-[#ea580c]',
    equity: 'bg-[#2563eb]',
    income: 'bg-[#7c3aed]',
    expense: 'bg-[#e11d48]',
};

export default function TrialBalancePage() {
    const toast = useToast();
    const { formatCurrency } = useCurrency();
    const [accounts, setAccounts] = useState<LedgerAccount[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        fetchData();
    }, []);

    const fetchData = async () => {
        try {
            setIsLoading(true);
            const data = await accountingApi.getTrialBalance();
            setAccounts(data);
        } catch (error) {
            toast.error('Failed to fetch trial balance');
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
                'TRIAL_BALANCE',
                `Trial_Balance_${new Date().toISOString().split('T')[0]}.pdf`
            );
            toast.success('PDF exported successfully');
        } catch (error) {
            toast.error('Failed to export PDF');
        }
    };

    const handleExportCsv = () => {
        try {
            const rows = accounts.map(acc => {
                const { debit, credit } = calculateDebitCredit(acc);
                return [acc.code, acc.name, acc.type, debit, credit];
            });
            downloadCsv(
                `Trial_Balance_${new Date().toISOString().split('T')[0]}.csv`,
                ['Code', 'Name', 'Type', 'Debit', 'Credit'],
                rows
            );
            toast.success('CSV exported successfully');
        } catch {
            toast.error('Failed to export CSV');
        }
    };

    const calculateDebitCredit = (account: LedgerAccount) => {
        const balance = Number(account.balance);
        let debit = 0;
        let credit = 0;

        if (['asset', 'expense'].includes(account.type)) {
            if (balance >= 0) debit = balance;
            else credit = Math.abs(balance);
        } else {
            if (balance >= 0) credit = balance;
            else debit = Math.abs(balance);
        }

        return { debit, credit };
    };

    const totalDebit = accounts.reduce((sum, acc) => sum + calculateDebitCredit(acc).debit, 0);
    const totalCredit = accounts.reduce((sum, acc) => sum + calculateDebitCredit(acc).credit, 0);
    const difference = totalDebit - totalCredit;
    const isBalanced = Math.abs(difference) < 0.01;

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="Trial balance"
                subtitle={`Summary of ledger accounts · ${formatDate(new Date(), { month: 'long', year: 'numeric' })}`}
                icon={Scale}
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

            <div className="ent-kpi-strip grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-900/[0.06]">
                <div className="ent-kpi-cell flex items-center justify-between gap-3">
                    <div>
                        <p className="text-[12px] font-medium text-[#64748b]">Total debits</p>
                        <p className="text-[22px] font-semibold font-mono text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5">
                            {formatCurrency(totalDebit)}
                        </p>
                    </div>
                    <span className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                        <Landmark size={16} aria-hidden="true" />
                    </span>
                </div>

                <div className="ent-kpi-cell flex items-center justify-between gap-3">
                    <div>
                        <p className="text-[12px] font-medium text-[#64748b]">Total credits</p>
                        <p className="text-[22px] font-semibold font-mono text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5">
                            {formatCurrency(totalCredit)}
                        </p>
                    </div>
                    <span className="w-9 h-9 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center shrink-0">
                        <ShieldCheck size={16} aria-hidden="true" />
                    </span>
                </div>

                <div className="ent-kpi-cell ent-hero-tint flex items-center justify-between gap-3">
                    <div>
                        <p className="text-[12px] font-medium text-[#64748b]">Ledger balance check</p>
                        <div className="flex items-center gap-2.5 mt-1">
                            <p className="text-[20px] font-semibold font-mono text-[#0f172a] tracking-[-0.025em] tabular-nums">
                                {isBalanced ? 'Balanced' : formatCurrency(difference)}
                            </p>
                            <span className={`ent-badge ${isBalanced ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                {isBalanced ? 'In balance' : 'Variance'}
                            </span>
                        </div>
                    </div>
                    <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${isBalanced ? 'bg-[#e6f7ee] text-[#15803d]' : 'bg-[#fdecec] text-[#be123c]'}`}>
                        <Activity size={16} aria-hidden="true" />
                    </span>
                </div>
            </div>

            {!isLoading && accounts.length === 0 ? (
                <EmptyState
                    icon={Scale}
                    title="No ledger balances"
                    description="Accounts with posted journal activity will appear in the trial balance."
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex justify-between items-center gap-3">
                        <h2 className="text-[13.5px] font-semibold text-[#0f172a]">Account balances</h2>
                        <span className={`ent-badge ${isBalanced ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${isBalanced ? 'bg-[#16a34a]' : 'bg-[#e11d48]'}`} aria-hidden="true" />
                            {isBalanced ? 'Debits equal credits' : 'Discrepancy detected'}
                        </span>
                    </div>
                    <div className="ent-table-container">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left w-32">Code</th>
                                    <th className="text-left">Account</th>
                                    <th className="text-right w-48">Debit (DR)</th>
                                    <th className="text-right w-48">Credit (CR)</th>
                                </tr>
                            </thead>
                            <tbody>
                                {isLoading ? (
                                    <TableRowSkeleton rows={6} columns={4} />
                                ) : (
                                    accounts.map(acc => {
                                        const { debit, credit } = calculateDebitCredit(acc);
                                        return (
                                            <tr key={acc.id}>
                                                <td className="font-mono text-[#64748b] text-[12px] tabular-nums">
                                                    {acc.code}
                                                </td>
                                                <td>
                                                    <div className="flex items-center gap-2.5">
                                                        <span className={`w-2 h-2 rounded-full shrink-0 ${TYPE_DOTS[acc.type] || 'bg-slate-400'}`} aria-hidden="true" />
                                                        <a
                                                            href={`/accounting/reports/ledger/${acc.id}`}
                                                            className="font-medium text-[#0f172a] hover:text-[#1d4ed8] transition-colors"
                                                        >
                                                            {acc.name}
                                                        </a>
                                                    </div>
                                                </td>
                                                <td className="text-right font-mono font-medium text-[#0f172a] tabular-nums">
                                                    {debit > 0 ? formatCurrency(debit) : <span className="text-slate-300">—</span>}
                                                </td>
                                                <td className="text-right font-mono font-medium text-[#0f172a] tabular-nums">
                                                    {credit > 0 ? formatCurrency(credit) : <span className="text-slate-300">—</span>}
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                            {!isLoading && accounts.length > 0 && (
                                <tfoot>
                                    <tr className="bg-[#f8fafc] border-t border-slate-900/[0.08] font-semibold text-[#0f172a]">
                                        <td colSpan={2} className="px-4 py-3.5 text-right text-[12.5px] text-[#475569]">
                                            Total
                                        </td>
                                        <td className="px-4 py-3.5 text-right font-mono text-[14px] tabular-nums">
                                            {formatCurrency(totalDebit)}
                                        </td>
                                        <td className="px-4 py-3.5 text-right font-mono text-[14px] tabular-nums">
                                            {formatCurrency(totalCredit)}
                                        </td>
                                    </tr>
                                </tfoot>
                            )}
                        </table>
                    </div>
                </div>
            )}

            <div className="ent-card bg-slate-50/75 p-4 flex gap-3 items-start">
                <span className="w-8 h-8 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                    <ArrowRightLeft size={15} aria-hidden="true" />
                </span>
                <div>
                    <p className="text-[12.5px] font-semibold text-[#0f172a]">About this report</p>
                    <p className="text-[12px] text-[#64748b] leading-relaxed mt-0.5">
                        This trial balance summarizes debit and credit balances across all ledger accounts. If a variance appears, use <span className="font-medium text-[#0f172a]">Sync ledgers</span> to recalculate account balances from posted journal lines.
                    </p>
                </div>
            </div>
        </div>
    );
}

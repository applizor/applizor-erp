'use client';

import { useState, useEffect } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { accountingApi } from '@/lib/api/accounting';
import { BookOpen, Calendar, ArrowLeft } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { ExportButton } from '@/components/import-export/ExportButton';
import { useCurrency } from '@/context/CurrencyContext';
import { startOfMonth } from 'date-fns/startOfMonth';
import { endOfMonth } from 'date-fns/endOfMonth';
import { format } from 'date-fns/format';
import Link from 'next/link';
import { TableRowSkeleton } from '@/components/ui/Skeleton';

export default function GeneralLedgerPage() {
    const params = useParams();
    const searchParams = useSearchParams();
    const accountId = params.accountId as string;
    const toast = useToast();
    const { formatCurrency } = useCurrency();
    const { can } = usePermission();
    const canExport = can('Accounting', 'read');

    const [entries, setEntries] = useState<any[]>([]);
    const [account, setAccount] = useState<any>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [dateRange, setDateRange] = useState({
        startDate: searchParams.get('startDate') || format(startOfMonth(new Date()), 'yyyy-MM-dd'),
        endDate: searchParams.get('endDate') || format(endOfMonth(new Date()), 'yyyy-MM-dd')
    });

    useEffect(() => {
        if (accountId) fetchData();
    }, [accountId, dateRange]);

    const fetchData = async () => {
        try {
            setIsLoading(true);
            const data = await accountingApi.getGeneralLedger(accountId, dateRange.startDate, dateRange.endDate);
            setEntries(data.lines || []);
            setAccount(data.account);
        } catch (error) {
            toast.error('Failed to fetch general ledger');
        } finally {
            setIsLoading(false);
        }
    };

    let runningBalance = Number(account?.openingBalance || 0);

    return (
        <div className="space-y-4 pb-8">
            <div className="ent-page-header-container !mb-0 !p-4">
                <div className="flex items-center gap-3 min-w-0">
                    <Link
                        href="/accounting/reports/trial-balance"
                        className="w-9 h-9 rounded-full bg-white/90 border border-white shadow-[var(--shadow-pill)] hover:bg-white flex items-center justify-center transition-colors text-[#475569] hover:text-[#0f172a] shrink-0"
                        title="Back to trial balance"
                        aria-label="Back to trial balance"
                    >
                        <ArrowLeft size={16} />
                    </Link>
                    <div className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0">
                        <BookOpen size={16} aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                        <h1 className="ent-page-title truncate">
                            {account?.name || 'Account ledger'}
                        </h1>
                        <p className="ent-page-subtitle truncate capitalize">
                            {account?.code ? `${account.code} · ${account.type}` : 'General ledger statement'}
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex items-center gap-2 bg-white/90 px-3 h-9 rounded-lg border border-slate-900/[0.08] shadow-sm">
                        <Calendar size={14} className="text-[#64748b] shrink-0" aria-hidden="true" />
                        <input
                            type="date"
                            aria-label="Start date"
                            className="bg-transparent border-none text-[12px] font-medium text-[#0f172a] focus:ring-0 p-0 tabular-nums"
                            value={dateRange.startDate}
                            onChange={e => setDateRange({ ...dateRange, startDate: e.target.value })}
                        />
                        <span className="text-[#94a3b8]">–</span>
                        <input
                            type="date"
                            aria-label="End date"
                            className="bg-transparent border-none text-[12px] font-medium text-[#0f172a] focus:ring-0 p-0 tabular-nums"
                            value={dateRange.endDate}
                            onChange={e => setDateRange({ ...dateRange, endDate: e.target.value })}
                        />
                    </div>
                    {canExport && (
                        <ExportButton
                            label="Export CSV"
                            filename={`statement_${account?.code || accountId}_${dateRange.startDate}_${dateRange.endDate}.csv`}
                            title="Download the account statement as CSV (server-side running balance)"
                            request={() => accountingApi.downloadStatement(accountId, dateRange)}
                        />
                    )}
                </div>
            </div>

            <div className="ent-card overflow-hidden">
                <div className="ent-table-container">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th className="text-left">Date</th>
                                <th className="text-left">Reference</th>
                                <th className="text-left w-1/3">Description</th>
                                <th className="text-right">Debit</th>
                                <th className="text-right">Credit</th>
                                <th className="text-right">Balance</th>
                            </tr>
                        </thead>
                        <tbody>
                            {isLoading ? (
                                <TableRowSkeleton rows={6} columns={6} />
                            ) : entries.length === 0 ? (
                                <tr>
                                    <td colSpan={6} className="text-center py-10 text-[12.5px] text-[#64748b]">
                                        No transactions found in this period.
                                    </td>
                                </tr>
                            ) : entries.map((line) => {
                                const debit = Number(line.debit);
                                const credit = Number(line.credit);

                                if (account?.type === 'asset' || account?.type === 'expense') {
                                    runningBalance += (debit - credit);
                                } else {
                                    runningBalance += (credit - debit);
                                }

                                return (
                                    <tr key={line.id}>
                                        <td className="text-[#64748b] tabular-nums">{format(new Date(line.journalEntry.date), 'dd MMM yyyy')}</td>
                                        <td className="font-semibold text-[#0f172a]">{line.journalEntry.reference || '—'}</td>
                                        <td className="text-[#475569]">{line.journalEntry.description || '—'}</td>
                                        <td className="text-right font-mono text-[#0f172a] tabular-nums">
                                            {debit > 0 ? formatCurrency(debit) : <span className="text-slate-300">—</span>}
                                        </td>
                                        <td className="text-right font-mono text-[#0f172a] tabular-nums">
                                            {credit > 0 ? formatCurrency(credit) : <span className="text-slate-300">—</span>}
                                        </td>
                                        <td className="text-right font-mono font-semibold text-[#0f172a] tabular-nums">
                                            {formatCurrency(runningBalance)}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}

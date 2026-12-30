'use client';

import { useState, useEffect } from 'react';
import { DollarSign, TrendingDown, TrendingUp, Wallet, PieChart } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { useCurrency } from '@/context/CurrencyContext';
import AccessDenied from '@/components/AccessDenied';
import dynamic from 'next/dynamic';

const CostBreakdownChart = dynamic(() => import('./CostBreakdownChart'), {
    ssr: false,
    loading: () => <div className="h-full w-full animate-pulse rounded-md bg-slate-100/70" aria-hidden="true" />,
});
import { formatDate } from '@/lib/format';

export default function ProjectFinancials({ params }: { params: { id: string } }) {
    const toast = useToast();
    const { formatCurrency, currency } = useCurrency();
    const [project, setProject] = useState<any>(null);
    const projectPerms = useProjectPermissions(project);
    const [stats, setStats] = useState<any>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        fetchFinancials();
    }, [params.id]);

    const fetchFinancials = async () => {
        try {
            const res = await api.get(`/projects/${params.id}`);
            setProject(res.data);
            if (res.data.stats && res.data.stats.financials) {
                setStats(res.data.stats.financials);
            } else {
                // Fallback if stats not populated
                setStats({
                    budget: res.data.budget || 0,
                    revenue: res.data.actualRevenue || 0,
                    baseAmount: 0,
                    expenses: res.data.actualExpenses || 0,
                    margin: 0
                });
            }
        } catch (error) {
            console.error(error);
            toast.error('Failed to load financials');
        } finally {
            setLoading(false);
        }
    };

    if (loading) return <div className="p-12"><LoadingSpinner /></div>;

    if (!projectPerms.can('financials', 'view')) {
        return <AccessDenied />;
    }

    if (!stats) return <div>No financial data available.</div>;

    const budget = Number(stats.budget) || 0;
    const baseAmount = Number(stats.baseAmount) || 0;
    const expenses = Number(stats.expenses) || 0;
    // Backend formula: Remaining Budget = Budget − Invoiced Base Amount (project.controller financials).
    const remainingBudget = Number(stats.remainingBudget !== undefined ? stats.remainingBudget : budget - baseAmount);
    // Expenses breakdown: timesheet cost (agar backend bhej raha hai) + baaki expenses.
    // Backend shape: stats.expensesBreakdown.timesheetCost (project.controller financials).
    const ts = stats.expensesBreakdown?.timesheetCost;
    const hasTimesheetCost = ts !== undefined && ts !== null;
    const timesheetCost = Number(ts) || 0;
    const otherExpenses = Math.max(0, expenses - timesheetCost);
    const isProfitable = stats.margin >= 0;

    // Pie "Remaining Budget" slice uses the same source as the Remaining card
    // (remainingBudget) so one page never shows two different "Remaining" figures.
    const costBreakdown = hasTimesheetCost && timesheetCost > 0
        ? [
            { name: 'Timesheet cost', value: timesheetCost, fill: '#f59e0b' },
            { name: 'Other expenses', value: otherExpenses, fill: '#e11d48' },
            { name: 'Remaining budget', value: Math.max(0, remainingBudget), fill: '#111827' }
        ]
        : [
            { name: 'Expenses', value: expenses, fill: '#e11d48' },
            { name: 'Remaining budget', value: Math.max(0, remainingBudget), fill: '#111827' }
        ];
    const hasCostData = costBreakdown.some(slice => slice.value > 0);

    return (
        <div className="space-y-5 pb-12">
            <div className="flex flex-wrap justify-between items-center gap-3">
                <div>
                    <h2 className="text-lg font-semibold text-slate-900 tracking-tight">Financial overview</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Budget allocation, revenue, and operational costs</p>
                </div>
                <div className="ent-card ent-hero-tint px-3.5 py-2 flex items-center gap-2.5">
                    <span className="text-xs font-medium text-slate-600">Net margin</span>
                    <span className={`ent-badge tabular-nums ${isProfitable ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                        {stats.margin}%
                    </span>
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="ent-card ent-hero-tint p-4 sm:p-5 flex flex-col justify-between gap-3">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-500">Budget</span>
                        <span className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 inline-flex items-center justify-center shrink-0">
                            <DollarSign size={15} aria-hidden="true" />
                        </span>
                    </div>
                    <div>
                        <p className="text-xl xl:text-2xl font-semibold text-slate-900 tracking-tight tabular-nums whitespace-nowrap">{formatCurrency(budget)}</p>
                        <p className="text-[11px] text-slate-500 mt-1">Allocated total</p>
                    </div>
                </div>

                <div className="ent-card p-4 sm:p-5 flex flex-col justify-between gap-3">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-500">Revenue</span>
                        <span className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 inline-flex items-center justify-center shrink-0">
                            <TrendingUp size={15} aria-hidden="true" />
                        </span>
                    </div>
                    <div>
                        <p className="text-xl xl:text-2xl font-semibold text-slate-900 tracking-tight tabular-nums whitespace-nowrap">{formatCurrency(Number(stats.revenue))}</p>
                        <div className="flex flex-wrap justify-between items-center gap-x-3 gap-y-0.5 mt-1 text-[11px] tabular-nums">
                            <span className="text-slate-500 whitespace-nowrap">Base: {formatCurrency(Number(stats.baseAmount || 0))}</span>
                            <span className="text-amber-700 font-medium whitespace-nowrap">GST: {formatCurrency(Number(stats.taxAmount || 0))}</span>
                        </div>
                    </div>
                </div>

                <div className="ent-card p-4 sm:p-5 flex flex-col justify-between gap-3">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-500">Expenses</span>
                        <span className="w-8 h-8 rounded-lg bg-rose-50 text-rose-700 inline-flex items-center justify-center shrink-0">
                            <TrendingDown size={15} aria-hidden="true" />
                        </span>
                    </div>
                    <div>
                        <p className="text-xl xl:text-2xl font-semibold text-slate-900 tracking-tight tabular-nums whitespace-nowrap">{formatCurrency(expenses)}</p>
                        {hasTimesheetCost ? (
                            <div className="mt-1 space-y-0.5 text-[11px] tabular-nums">
                                <p className="text-slate-500 flex justify-between gap-2">
                                    <span>Timesheets</span>
                                    <span className="font-semibold text-amber-700 whitespace-nowrap">{formatCurrency(timesheetCost)}</span>
                                </p>
                                <p className="text-slate-500 flex justify-between gap-2">
                                    <span>Other</span>
                                    <span className="font-semibold text-slate-700 whitespace-nowrap">{formatCurrency(otherExpenses)}</span>
                                </p>
                            </div>
                        ) : (
                            <p className="text-[11px] text-slate-500 mt-1">Operational costs</p>
                        )}
                    </div>
                </div>

                <div className="ent-card p-4 sm:p-5 flex flex-col justify-between gap-3">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-500">Remaining</span>
                        <span className="w-8 h-8 rounded-lg bg-sky-50 text-sky-700 inline-flex items-center justify-center shrink-0">
                            <Wallet size={15} aria-hidden="true" />
                        </span>
                    </div>
                    <div>
                        <p className="text-xl xl:text-2xl font-semibold text-slate-900 tracking-tight tabular-nums whitespace-nowrap">{formatCurrency(remainingBudget)}</p>
                        <p className="text-[11px] text-slate-500 mt-1">Budget vs invoiced base</p>
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="ent-card p-5 flex flex-col min-h-[300px]">
                    <h3 className="text-sm font-semibold text-slate-900 mb-5 flex items-center gap-2">
                        <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 inline-flex items-center justify-center">
                            <PieChart size={14} aria-hidden="true" />
                        </span>
                        Cost breakdown
                    </h3>
                    <div className="h-56 w-full">
                        {hasCostData ? (
                            <CostBreakdownChart data={costBreakdown} currency={currency} />
                        ) : (
                            <div className="flex flex-col items-center justify-center h-48 text-center rounded-xl bg-white/50 border border-dashed border-slate-900/[0.12]">
                                <p className="text-sm font-medium text-slate-600">No budget or expense data</p>
                                <p className="text-xs text-slate-400 mt-1">Set a project budget to view the cost breakdown.</p>
                            </div>
                        )}
                    </div>
                </div>

                <div className="ent-card p-5 sm:p-6 min-h-[300px]">
                    <h3 className="text-sm font-semibold text-slate-900 mb-5 flex items-center gap-2">
                        <span className="w-7 h-7 rounded-lg bg-[#e6f7ee] text-[#15803d] inline-flex items-center justify-center">
                            <TrendingUp size={14} aria-hidden="true" />
                        </span>
                        Recent transactions
                    </h3>
                    <div className="space-y-2.5">
                        {stats.recentTransactions && stats.recentTransactions.length > 0 ? (
                            stats.recentTransactions.map((tx: any) => (
                                <div key={tx.id} className="p-3.5 bg-white/70 rounded-xl border border-slate-900/[0.08] flex justify-between items-center gap-3 hover:bg-white transition-colors">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${tx.status === 'paid' ? 'bg-[#e6f7ee] text-[#15803d]' : 'bg-[#fff2e5] text-[#b45309]'}`}>
                                            <TrendingUp size={13} aria-hidden="true" />
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-xs font-semibold text-slate-900">Payment {tx.status === 'paid' ? 'received' : 'pending'}</p>
                                            <p className="text-[11px] text-slate-500 truncate tabular-nums">Invoice #{tx.number} · {formatDate(tx.date)}</p>
                                        </div>
                                    </div>
                                    <span className={`text-xs font-semibold tabular-nums shrink-0 ${tx.status === 'paid' ? 'text-[#15803d]' : 'text-[#b45309]'}`}>
                                        +{formatCurrency(tx.amount)}
                                    </span>
                                </div>
                            ))
                        ) : (
                            <div className="flex flex-col items-center justify-center h-48 text-center rounded-xl bg-white/50 border border-dashed border-slate-900/[0.12]">
                                <p className="text-sm font-medium text-slate-600">No transactions yet</p>
                                <p className="text-xs text-slate-400 mt-1">Invoices and payments will appear here.</p>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    )
}

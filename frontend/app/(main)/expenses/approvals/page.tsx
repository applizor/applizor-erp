'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, ClipboardCheck, Eye, RefreshCw, XCircle } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import AccessDenied from '@/components/AccessDenied';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { usePermission } from '@/hooks/usePermission';
import { expensesApi, Expense, PendingApprovalExpense } from '@/lib/api/expenses';
import { formatCurrency, formatDate } from '@/lib/format';
import { ExpenseStatusBadge } from '@/components/expenses/ExpenseStatusBadge';
import { ExpenseActionDialog, ExpenseAction } from '@/components/expenses/ExpenseActionDialog';

export default function ExpenseApprovalsPage() {
    const { can } = usePermission();
    const canRead = can('Expense', 'read');

    const [queue, setQueue] = useState<PendingApprovalExpense[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isFetching, setIsFetching] = useState(false);
    const [error, setError] = useState('');
    const [actionTarget, setActionTarget] = useState<{ expense: Expense; action: ExpenseAction } | null>(null);

    const load = useCallback(async () => {
        try {
            setError('');
            setIsFetching(true);
            const data = await expensesApi.getPendingApprovals();
            setQueue(Array.isArray(data) ? data : []);
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to load approval queue');
        } finally {
            setIsLoading(false);
            setIsFetching(false);
        }
    }, []);

    useEffect(() => {
        if (!canRead) return;
        load();
    }, [canRead, load]);

    if (!canRead) return <AccessDenied />;

    return (
        <div className="space-y-4">
            <PageHeader
                title="Expense Approvals"
                subtitle="Expenses waiting on your approval level"
                icon={ClipboardCheck}
                actions={
                    <div className="flex items-center gap-2">
                        <Link href="/expenses" className="ent-button-secondary inline-flex items-center gap-2">
                            All expenses
                        </Link>
                        <button
                            type="button"
                            onClick={load}
                            className="ent-button-secondary inline-flex items-center gap-2"
                            disabled={isFetching}
                        >
                            <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} aria-hidden="true" />
                            Refresh
                        </button>
                    </div>
                }
            />

            {!error && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <MicroBentoCard
                        label="Awaiting decision"
                        value={isLoading ? '—' : queue.length}
                        sublabel="Claims at your approval tier"
                        highlight
                        visual="bars"
                    />
                    <MicroBentoCard
                        label="Total claim value"
                        value={
                            isLoading
                                ? '—'
                                : formatCurrency(
                                      queue.reduce((sum, e) => sum + Number(e.amount || 0), 0),
                                      queue[0]?.currency
                                  )
                        }
                        sublabel={
                            new Set(queue.map((e) => e.currency).filter(Boolean)).size > 1
                                ? 'Mixed currencies'
                                : 'Aggregate queue value'
                        }
                        badge="Queue"
                        badgeTone="info"
                    />
                    <MicroBentoCard
                        label="Expense categories"
                        value={isLoading ? '—' : new Set(queue.map((e) => e.category).filter(Boolean)).size}
                        sublabel="Distinct claim types"
                        badge="Breakdown"
                        badgeTone="neutral"
                    />
                    <MicroBentoCard
                        label="Multi-level items"
                        value={isLoading ? '—' : queue.filter((e) => (e.totalLevels || 1) > 1).length}
                        sublabel="Escalation chain > 1 level"
                        badge={queue.length > 0 ? 'Action needed' : 'Clear'}
                        badgeTone={queue.length > 0 ? 'warning' : 'success'}
                    />
                </div>
            )}

            {error ? (
                <div className="ent-card flex flex-col items-center justify-center gap-3 border-rose-200 px-6 py-12 text-center">
                    <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-50">
                        <AlertCircle size={26} className="text-rose-400" aria-hidden="true" />
                    </div>
                    <h2 className="text-sm font-semibold text-slate-900">Unable to load your queue</h2>
                    <p role="alert" className="max-w-md text-xs font-medium text-slate-500">{error}</p>
                    <button type="button" onClick={load} className="ent-button-primary mt-2">Retry</button>
                </div>
            ) : isLoading ? (
                <div className="ent-card overflow-hidden">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th>Expense</th>
                                <th>Employee</th>
                                <th>Level</th>
                                <th className="text-right">Amount</th>
                                <th>Date</th>
                                <th className="text-center">Decision</th>
                            </tr>
                        </thead>
                        <tbody>
                            <TableRowSkeleton rows={4} columns={6} />
                        </tbody>
                    </table>
                </div>
            ) : queue.length === 0 ? (
                <EmptyState
                    icon={CheckCircle2}
                    title="No expenses awaiting your approval"
                    description="When an expense reaches your approval level it will show up here."
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container">
                        <table className="ent-table">
                            <caption className="sr-only">Expenses awaiting your approval</caption>
                            <thead>
                                <tr>
                                    <th>Expense</th>
                                    <th>Employee</th>
                                    <th>Level</th>
                                    <th className="text-right">Amount</th>
                                    <th>Date</th>
                                    <th className="text-center">Decision</th>
                                </tr>
                            </thead>
                            <tbody>
                                {queue.map(expense => (
                                    <tr key={expense.id}>
                                        <td>
                                            <Link href={`/expenses/${expense.id}`} className="font-semibold text-[#0f172a] hover:text-[#1d4ed8]">
                                                {expense.title}
                                            </Link>
                                            <div className="mt-0.5 flex items-center gap-2">
                                                <ExpenseStatusBadge status={expense.status} />
                                                <span className="text-[11.5px] font-medium text-[#64748b]">{expense.category}</span>
                                            </div>
                                        </td>
                                        <td>
                                            <div className="text-[13px] font-medium text-[#334155]">
                                                {expense.employee ? `${expense.employee.firstName} ${expense.employee.lastName}` : '—'}
                                            </div>
                                            <div className="text-[11.5px] text-[#64748b]">
                                                {expense.employee?.department?.name || expense.employee?.employeeId || ''}
                                            </div>
                                        </td>
                                        <td>
                                            <span className="ent-badge ent-badge-warning inline-flex items-center gap-1.5">
                                                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                                                {expense.approvalLevel} / {expense.totalLevels}
                                            </span>
                                        </td>
                                        <td className="text-right font-mono font-semibold tabular-nums text-[#0f172a]">
                                            {formatCurrency(expense.amount, expense.currency)}
                                        </td>
                                        <td className="text-slate-500">{formatDate(expense.expenseDate)}</td>
                                        <td>
                                            <div className="flex flex-wrap items-center justify-center gap-1">
                                                <Link
                                                    href={`/expenses/${expense.id}`}
                                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] transition-colors hover:bg-slate-100 hover:text-[#0f172a]"
                                                    aria-label={`View ${expense.title}`}
                                                >
                                                    <Eye size={14} aria-hidden="true" />
                                                </Link>
                                                <button
                                                    type="button"
                                                    onClick={() => setActionTarget({ expense, action: 'reject' })}
                                                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[#be123c] transition-colors hover:bg-[#fdecec]"
                                                    aria-label={`Reject ${expense.title}`}
                                                >
                                                    <XCircle size={14} aria-hidden="true" />
                                                    <span className="text-[11.5px] font-medium">Reject</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setActionTarget({ expense, action: 'approve' })}
                                                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[#15803d] transition-colors hover:bg-[#e6f7ee]"
                                                    aria-label={`Approve ${expense.title}`}
                                                >
                                                    <CheckCircle2 size={14} aria-hidden="true" />
                                                    <span className="text-[11.5px] font-medium">Approve</span>
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            <ExpenseActionDialog
                expense={actionTarget?.expense || null}
                action={actionTarget?.action || null}
                onClose={() => setActionTarget(null)}
                onSuccess={() => load()}
            />
        </div>
    );
}

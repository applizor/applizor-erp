'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowLeft, Calendar, CheckCircle2, Receipt, User, XCircle } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Skeleton } from '@/components/ui/Skeleton';
import { usePermission } from '@/hooks/usePermission';
import { expensesApi, Expense } from '@/lib/api/expenses';
import { formatCurrency, formatDate } from '@/lib/format';
import { ExpenseStatusBadge } from '@/components/expenses/ExpenseStatusBadge';
import { ExpenseApprovalTimeline } from '@/components/expenses/ExpenseApprovalTimeline';
import { ExpenseActionDialog, ExpenseAction } from '@/components/expenses/ExpenseActionDialog';

export default function ExpenseDetailPage({ params }: { params: { id: string } }) {
    const { can } = usePermission();
    const canRead = can('Expense', 'read');

    const [expense, setExpense] = useState<Expense | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');
    const [canAct, setCanAct] = useState(false);
    const [action, setAction] = useState<ExpenseAction | null>(null);

    const checkActionable = useCallback(async (target: Expense) => {
        if (target.status !== 'pending' && target.status !== 'under_review') {
            setCanAct(false);
            return;
        }
        // Config-less expense: no approval rows → Expense.update holders act.
        if (target.approvals.length === 0) {
            setCanAct(can('Expense', 'update'));
            return;
        }
        // Level-based: only the caller's active level step is actionable. The
        // pending-approvals endpoint is the authoritative source for that.
        try {
            const queue = await expensesApi.getPendingApprovals();
            setCanAct(queue.some(item => item.id === target.id));
        } catch {
            setCanAct(false);
        }
    }, [can]);

    const load = useCallback(async () => {
        try {
            setIsLoading(true);
            setError('');
            const data = await expensesApi.getById(params.id);
            setExpense(data);
            await checkActionable(data);
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to load expense');
        } finally {
            setIsLoading(false);
        }
    }, [params.id, checkActionable]);

    useEffect(() => {
        if (!canRead) return;
        load();
    }, [canRead, load]);

    if (!canRead) return <AccessDenied />;

    if (isLoading) {
        return (
            <div className="space-y-4">
                <div className="ent-card space-y-3 p-5">
                    <Skeleton className="h-5 w-1/3" />
                    <Skeleton className="h-4 w-1/2" />
                    <Skeleton className="h-24 w-full" />
                </div>
                <div className="ent-card space-y-3 p-5">
                    <Skeleton className="h-4 w-1/4" />
                    <Skeleton className="h-16 w-full" />
                </div>
            </div>
        );
    }

    if (error || !expense) {
        return (
            <div className="ent-card flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-50">
                    <AlertCircle size={26} className="text-rose-400" aria-hidden="true" />
                </div>
                <h2 className="text-sm font-black uppercase tracking-widest text-slate-900">Expense unavailable</h2>
                <p role="alert" className="max-w-md text-xs font-medium text-slate-500">{error || 'Expense not found'}</p>
                <div className="mt-2 flex gap-2">
                    <button type="button" onClick={load} className="ent-button-secondary">Retry</button>
                    <Link href="/expenses" className="ent-button-primary">Back to expenses</Link>
                </div>
            </div>
        );
    }

    const isOpenStatus = expense.status === 'pending' || expense.status === 'under_review';

    return (
        <div className="space-y-4">
            <PageHeader
                title={expense.title}
                subtitle={`${expense.category} · Submitted ${formatDate(expense.createdAt)}`}
                icon={Receipt}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Link href="/expenses" className="ent-button-secondary inline-flex items-center gap-2">
                            <ArrowLeft size={14} aria-hidden="true" />
                            Back
                        </Link>
                        {canAct && isOpenStatus && (
                            <>
                                <button
                                    type="button"
                                    className="ent-button-danger inline-flex items-center gap-2"
                                    onClick={() => setAction('reject')}
                                >
                                    <XCircle size={14} aria-hidden="true" />
                                    Reject
                                </button>
                                <button
                                    type="button"
                                    className="ent-button-primary inline-flex items-center gap-2"
                                    onClick={() => setAction('approve')}
                                >
                                    <CheckCircle2 size={14} aria-hidden="true" />
                                    Approve
                                </button>
                            </>
                        )}
                    </div>
                }
            />

            {expense.status === 'rejected' && expense.rejectionReason && (
                <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3">
                    <p className="text-[10px] font-black uppercase tracking-widest text-rose-500">Rejected</p>
                    <p className="mt-1 text-xs font-bold text-rose-700">{expense.rejectionReason}</p>
                </div>
            )}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="space-y-4 lg:col-span-2">
                    <div className="ent-card p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                            <div>
                                <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Claim amount</p>
                                <p className="mt-1 text-2xl font-black tabular-nums tracking-tight text-slate-900">
                                    {formatCurrency(expense.amount, expense.currency)}
                                </p>
                            </div>
                            <ExpenseStatusBadge status={expense.status} />
                        </div>
                        <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div>
                                <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">Employee</dt>
                                <dd className="mt-0.5 flex items-center gap-1.5 text-xs font-bold text-slate-900">
                                    <User size={12} className="text-slate-400" aria-hidden="true" />
                                    {expense.employee ? `${expense.employee.firstName} ${expense.employee.lastName}` : '—'}
                                    {expense.employee?.employeeId ? <span className="text-[9px] font-bold uppercase text-slate-400">({expense.employee.employeeId})</span> : null}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">Department</dt>
                                <dd className="mt-0.5 text-xs font-bold text-slate-900">{expense.employee?.department?.name || '—'}</dd>
                            </div>
                            <div>
                                <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">Category</dt>
                                <dd className="mt-0.5 text-xs font-bold text-slate-900">{expense.category}</dd>
                            </div>
                            <div>
                                <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">Expense date</dt>
                                <dd className="mt-0.5 flex items-center gap-1.5 text-xs font-bold text-slate-900">
                                    <Calendar size={12} className="text-slate-400" aria-hidden="true" />
                                    {formatDate(expense.expenseDate)}
                                </dd>
                            </div>
                        </dl>
                        {expense.description && (
                            <div className="mt-4 border-t border-slate-100 pt-4">
                                <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Description</p>
                                <p className="mt-1 whitespace-pre-wrap text-xs font-medium text-slate-600">{expense.description}</p>
                            </div>
                        )}
                        {expense.receiptUrl && (
                            <div className="mt-4 border-t border-slate-100 pt-4">
                                <a
                                    href={expense.receiptUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[10px] font-black uppercase tracking-widest text-primary-600 hover:text-primary-700"
                                >
                                    View receipt ↗
                                </a>
                            </div>
                        )}
                    </div>
                </div>

                <div className="ent-card p-5">
                    <h2 className="mb-4 text-xs font-black uppercase tracking-widest text-slate-900">Approval workflow</h2>
                    <ExpenseApprovalTimeline
                        approvals={expense.approvals}
                        currentLevel={expense.currentLevel}
                        totalLevels={expense.totalLevels}
                    />
                </div>
            </div>

            <ExpenseActionDialog
                expense={expense}
                action={action}
                onClose={() => setAction(null)}
                onSuccess={updated => {
                    // The action response carries approvals but not the employee relation; keep it.
                    setExpense(prev => (prev ? { ...prev, ...updated } : updated));
                    checkActionable(updated);
                }}
            />
        </div>
    );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Eye, Plus, Receipt, RefreshCw } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { CustomSelect } from '@/components/ui/CustomSelect';
import AccessDenied from '@/components/AccessDenied';
import { expensesApi, Expense, ExpenseStatus } from '@/lib/api/expenses';
import { usePermission } from '@/hooks/usePermission';
import { formatCurrency, formatDate } from '@/lib/format';
import { ExpenseStatusBadge } from '@/components/expenses/ExpenseStatusBadge';
import { ExpenseListSkeleton } from '@/components/expenses/ExpenseListSkeleton';
import { ExpenseEmptyState } from '@/components/expenses/ExpenseEmptyState';

const STATUS_OPTIONS = [
    { label: 'All statuses', value: '' },
    { label: 'Pending', value: 'pending' },
    { label: 'Under review', value: 'under_review' },
    { label: 'Approved', value: 'approved' },
    { label: 'Rejected', value: 'rejected' },
    { label: 'Paid', value: 'paid' },
];

export default function ExpensesPage() {
    const { can } = usePermission();
    const canRead = can('Expense', 'read');

    const [expenses, setExpenses] = useState<Expense[]>([]);
    const [status, setStatus] = useState<ExpenseStatus | ''>('');
    const [category, setCategory] = useState('');
    const [debouncedCategory, setDebouncedCategory] = useState('');
    const [isLoading, setIsLoading] = useState(true);
    const [isFetching, setIsFetching] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        const timeout = setTimeout(() => setDebouncedCategory(category.trim()), 400);
        return () => clearTimeout(timeout);
    }, [category]);

    const load = useCallback(async () => {
        try {
            setError('');
            setIsFetching(true);
            const data = await expensesApi.getAll({
                status: status || undefined,
                category: debouncedCategory || undefined,
            });
            setExpenses(Array.isArray(data) ? data : []);
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to load expenses');
        } finally {
            setIsLoading(false);
            setIsFetching(false);
        }
    }, [status, debouncedCategory]);

    useEffect(() => {
        if (!canRead) return;
        setIsLoading(true);
        load();
    }, [canRead, load]);

    if (!canRead) return <AccessDenied />;

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="Expenses"
                subtitle="Submissions, approvals, and reimbursement status"
                icon={Receipt}
                actions={
                    <Link href="/expenses/new" className="btn-primary gap-2 whitespace-nowrap">
                        <Plus size={14} aria-hidden="true" />
                        Submit expense
                    </Link>
                }
            />

            {!error && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <MicroBentoCard
                        label="Total claims"
                        value={isLoading ? '—' : expenses.length}
                        sublabel="Filtered expense submissions"
                        highlight
                        visual="bars"
                    />
                    <MicroBentoCard
                        label="Total claimed"
                        value={
                            isLoading
                                ? '—'
                                : formatCurrency(
                                      expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0),
                                      expenses[0]?.currency
                                  )
                        }
                        sublabel={
                            new Set(expenses.map((e) => e.currency).filter(Boolean)).size > 1
                                ? 'Mixed currencies'
                                : 'Aggregate claim amount'
                        }
                        badge="Claims"
                        badgeTone="info"
                    />
                    <MicroBentoCard
                        label="Pending review"
                        value={
                            isLoading
                                ? '—'
                                : expenses.filter((e) => e.status === 'pending' || e.status === 'under_review').length
                        }
                        sublabel="In multi-level approval flow"
                        badge="Active"
                        badgeTone="warning"
                    />
                    <MicroBentoCard
                        label="Approved & paid"
                        value={
                            isLoading
                                ? '—'
                                : expenses.filter((e) => e.status === 'approved' || e.status === 'paid').length
                        }
                        sublabel="Cleared reimbursements"
                        badgeTone="success"
                        badge={
                            expenses.length > 0
                                ? `${Math.round(
                                      (expenses.filter((e) => e.status === 'approved' || e.status === 'paid').length /
                                          expenses.length) *
                                          100
                                  )}%`
                                : '0%'
                        }
                        visual="ring"
                        progress={
                            expenses.length > 0
                                ? (expenses.filter((e) => e.status === 'approved' || e.status === 'paid').length /
                                      expenses.length) *
                                  100
                                : 0
                        }
                    />
                </div>
            )}

            <div className="ent-card flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center">
                <div className="flex-1">
                    <label htmlFor="expense-category-filter" className="sr-only">
                        Filter by category
                    </label>
                    <input
                        id="expense-category-filter"
                        type="text"
                        className="ent-input h-9"
                        placeholder="Filter by category…"
                        value={category}
                        onChange={e => setCategory(e.target.value)}
                    />
                </div>
                <div className="sm:w-56">
                    <CustomSelect
                        options={STATUS_OPTIONS}
                        value={status}
                        onChange={value => setStatus(value as ExpenseStatus | '')}
                        searchable={false}
                        className="w-full"
                        ariaLabel="Filter by status"
                    />
                </div>
                <button type="button" onClick={load} className="btn-secondary h-9 gap-2 whitespace-nowrap" disabled={isFetching}>
                    <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} aria-hidden="true" />
                    Refresh
                </button>
            </div>

            {error ? (
                <div className="ent-card flex flex-col items-center justify-center gap-3 border-[#be123c]/20 px-6 py-12 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#fdecec]">
                        <AlertCircle size={22} className="text-[#be123c]" aria-hidden="true" />
                    </div>
                    <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Unable to load expenses</h2>
                    <p className="max-w-md text-[12.5px] text-[#64748b]" role="alert">{error}</p>
                    <button type="button" onClick={load} className="btn-primary mt-2 whitespace-nowrap">Retry</button>
                </div>
            ) : isLoading ? (
                <div className="ent-card overflow-hidden">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th>Expense</th>
                                <th>Employee</th>
                                <th>Category</th>
                                <th>Date</th>
                                <th className="text-right">Amount</th>
                                <th>Status</th>
                                <th className="text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            <ExpenseListSkeleton rows={6} columns={7} />
                        </tbody>
                    </table>
                </div>
            ) : expenses.length === 0 ? (
                <ExpenseEmptyState
                    action={
                        <Link href="/expenses/new" className="btn-primary gap-2 whitespace-nowrap">
                            <Plus size={14} aria-hidden="true" />
                            Submit expense
                        </Link>
                    }
                    description={status || debouncedCategory ? 'No expenses match the current filters.' : undefined}
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container">
                        <table className="ent-table">
                            <caption className="sr-only">Expense submissions</caption>
                            <thead>
                                <tr>
                                    <th>Expense</th>
                                    <th>Employee</th>
                                    <th>Category</th>
                                    <th>Date</th>
                                    <th className="text-right">Amount</th>
                                    <th>Status</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {expenses.map(expense => (
                                    <tr key={expense.id}>
                                        <td>
                                            <Link href={`/expenses/${expense.id}`} className="font-semibold text-[#0f172a] hover:text-[#1d4ed8]">
                                                {expense.title}
                                            </Link>
                                            <div className="text-[11.5px] text-[#64748b] tabular-nums">
                                                Level {expense.currentLevel} of {expense.totalLevels}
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
                                        <td className="text-[#475569]">{expense.category}</td>
                                        <td className="text-[#64748b] tabular-nums">{formatDate(expense.expenseDate)}</td>
                                        <td className="text-right font-mono font-semibold tabular-nums text-[#0f172a]">
                                            {formatCurrency(expense.amount, expense.currency)}
                                        </td>
                                        <td>
                                            <ExpenseStatusBadge status={expense.status} />
                                        </td>
                                        <td className="text-right">
                                            <Link
                                                href={`/expenses/${expense.id}`}
                                                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] transition-colors hover:bg-slate-100 hover:text-[#0f172a]"
                                                aria-label={`View ${expense.title}`}
                                                title="View expense"
                                            >
                                                <Eye size={14} aria-hidden="true" />
                                            </Link>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
}

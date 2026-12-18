'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Eye, Plus, Receipt, RefreshCw } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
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
        <div className="space-y-4">
            <PageHeader
                title="Expenses"
                subtitle="Submissions, approvals and reimbursement status"
                icon={Receipt}
                actions={
                    <Link href="/expenses/new" className="ent-button-primary inline-flex items-center gap-2">
                        <Plus size={14} aria-hidden="true" />
                        Submit expense
                    </Link>
                }
            />

            <div className="ent-card flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
                <div className="flex-1">
                    <label htmlFor="expense-category-filter" className="sr-only">
                        Filter by category
                    </label>
                    <input
                        id="expense-category-filter"
                        type="text"
                        className="ent-input"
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
                        className="w-full"
                        ariaLabel="Filter by status"
                    />
                </div>
                <button type="button" onClick={load} className="ent-button-secondary inline-flex items-center gap-2" disabled={isFetching}>
                    <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} aria-hidden="true" />
                    Refresh
                </button>
            </div>

            {error ? (
                <div className="ent-card flex flex-col items-center justify-center gap-3 border-rose-200 px-6 py-12 text-center">
                    <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-50">
                        <AlertCircle size={26} className="text-rose-400" aria-hidden="true" />
                    </div>
                    <h2 className="text-sm font-black uppercase tracking-widest text-slate-900">Unable to load expenses</h2>
                    <p className="max-w-md text-xs font-medium text-slate-500" role="alert">{error}</p>
                    <button type="button" onClick={load} className="ent-button-primary mt-2">Retry</button>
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
                                <th className="text-center">Actions</th>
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
                        <Link href="/expenses/new" className="ent-button-primary inline-flex items-center gap-2">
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
                                    <th className="text-center">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {expenses.map(expense => (
                                    <tr key={expense.id}>
                                        <td>
                                            <Link href={`/expenses/${expense.id}`} className="font-bold text-slate-900 hover:text-primary-600">
                                                {expense.title}
                                            </Link>
                                            <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                                                Level {expense.currentLevel} of {expense.totalLevels}
                                            </div>
                                        </td>
                                        <td>
                                            <div className="text-xs font-bold text-slate-700">
                                                {expense.employee ? `${expense.employee.firstName} ${expense.employee.lastName}` : '—'}
                                            </div>
                                            <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                                                {expense.employee?.department?.name || expense.employee?.employeeId || ''}
                                            </div>
                                        </td>
                                        <td className="text-slate-600">{expense.category}</td>
                                        <td className="text-slate-500">{formatDate(expense.expenseDate)}</td>
                                        <td className="text-right font-mono font-bold tabular-nums text-slate-900">
                                            {formatCurrency(expense.amount, expense.currency)}
                                        </td>
                                        <td>
                                            <ExpenseStatusBadge status={expense.status} />
                                        </td>
                                        <td className="text-center">
                                            <Link
                                                href={`/expenses/${expense.id}`}
                                                className="inline-flex rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-50 hover:text-primary-600"
                                                aria-label={`View ${expense.title}`}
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

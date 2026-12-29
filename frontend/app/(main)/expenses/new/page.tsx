'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { ArrowLeft, Receipt } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { usePermission } from '@/hooks/usePermission';
import { useCurrency } from '@/context/CurrencyContext';
import { useToast } from '@/hooks/useToast';
import { expensesApi } from '@/lib/api/expenses';

const expenseSchema = z.object({
    title: z.string().trim().min(1, 'Title is required').max(200, 'Max 200 characters'),
    category: z.string().trim().min(1, 'Category is required').max(100, 'Max 100 characters'),
    amount: z.coerce.number().positive('Amount must be greater than 0'),
    expenseDate: z.string().min(1, 'Expense date is required'),
    description: z.string().max(2000, 'Max 2000 characters').optional(),
    receiptUrl: z.union([z.literal(''), z.string().url('Must be a valid URL')]).optional(),
});

type ExpenseFormValues = z.infer<typeof expenseSchema>;

const CATEGORY_SUGGESTIONS = ['Travel', 'Meals', 'Office', 'Software', 'Equipment', 'Training', 'Other'];

export default function NewExpensePage() {
    const router = useRouter();
    const toast = useToast();
    const { can } = usePermission();
    const { currency } = useCurrency();
    const [submitError, setSubmitError] = useState('');

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<ExpenseFormValues>({
        resolver: zodResolver(expenseSchema),
        defaultValues: {
            title: '',
            category: '',
            amount: undefined,
            expenseDate: new Date().toISOString().split('T')[0],
            description: '',
            receiptUrl: '',
        },
    });

    if (!can('Expense', 'read')) return <AccessDenied />;

    const onSubmit = async (values: ExpenseFormValues) => {
        try {
            setSubmitError('');
            const created = await expensesApi.create({
                title: values.title,
                category: values.category,
                amount: values.amount,
                expenseDate: values.expenseDate,
                description: values.description || undefined,
                receiptUrl: values.receiptUrl || undefined,
                currency: currency || undefined,
            });
            toast.success('Expense submitted');
            router.push(`/expenses/${created.id}`);
        } catch (err: any) {
            setSubmitError(err?.response?.data?.error || 'Failed to submit expense');
        }
    };

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="Submit expense"
                subtitle="Create a new reimbursement claim"
                icon={Receipt}
                actions={
                    <Link href="/expenses" className="btn-secondary gap-2 whitespace-nowrap">
                        <ArrowLeft size={14} aria-hidden="true" />
                        Back to expenses
                    </Link>
                }
            />

            <form onSubmit={handleSubmit(onSubmit)} noValidate className="ent-card max-w-3xl p-6">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="ent-form-group md:col-span-2">
                        <label htmlFor="expense-title" className="ent-label">
                            Title <span className="text-[#be123c]" aria-hidden="true">*</span>
                        </label>
                        <input
                            id="expense-title"
                            type="text"
                            className={`ent-input ${errors.title ? 'ent-input-error' : ''}`}
                            placeholder="e.g. Taxi to client meeting"
                            aria-required="true"
                            aria-invalid={!!errors.title}
                            aria-describedby={errors.title ? 'expense-title-error' : undefined}
                            {...register('title')}
                        />
                        {errors.title && (
                            <p id="expense-title-error" role="alert" className="text-[11.5px] font-medium text-[#be123c]">
                                {errors.title.message}
                            </p>
                        )}
                    </div>

                    <div className="ent-form-group">
                        <label htmlFor="expense-category" className="ent-label">
                            Category <span className="text-[#be123c]" aria-hidden="true">*</span>
                        </label>
                        <input
                            id="expense-category"
                            type="text"
                            list="expense-category-suggestions"
                            className={`ent-input ${errors.category ? 'ent-input-error' : ''}`}
                            placeholder="e.g. Travel"
                            aria-required="true"
                            aria-invalid={!!errors.category}
                            aria-describedby={errors.category ? 'expense-category-error' : undefined}
                            {...register('category')}
                        />
                        <datalist id="expense-category-suggestions">
                            {CATEGORY_SUGGESTIONS.map(c => (
                                <option key={c} value={c} />
                            ))}
                        </datalist>
                        {errors.category && (
                            <p id="expense-category-error" role="alert" className="text-[11.5px] font-medium text-[#be123c]">
                                {errors.category.message}
                            </p>
                        )}
                    </div>

                    <div className="ent-form-group">
                        <label htmlFor="expense-date" className="ent-label">
                            Expense date <span className="text-[#be123c]" aria-hidden="true">*</span>
                        </label>
                        <input
                            id="expense-date"
                            type="date"
                            className={`ent-input tabular-nums ${errors.expenseDate ? 'ent-input-error' : ''}`}
                            aria-required="true"
                            aria-invalid={!!errors.expenseDate}
                            aria-describedby={errors.expenseDate ? 'expense-date-error' : undefined}
                            {...register('expenseDate')}
                        />
                        {errors.expenseDate && (
                            <p id="expense-date-error" role="alert" className="text-[11.5px] font-medium text-[#be123c]">
                                {errors.expenseDate.message}
                            </p>
                        )}
                    </div>

                    <div className="ent-form-group">
                        <label htmlFor="expense-amount" className="ent-label">
                            Amount ({currency}) <span className="text-[#be123c]" aria-hidden="true">*</span>
                        </label>
                        <input
                            id="expense-amount"
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            className={`ent-input text-right tabular-nums ${errors.amount ? 'ent-input-error' : ''}`}
                            placeholder="0.00"
                            aria-required="true"
                            aria-invalid={!!errors.amount}
                            aria-describedby={errors.amount ? 'expense-amount-error' : undefined}
                            {...register('amount', { valueAsNumber: true })}
                        />
                        {errors.amount && (
                            <p id="expense-amount-error" role="alert" className="text-[11.5px] font-medium text-[#be123c]">
                                {errors.amount.message}
                            </p>
                        )}
                    </div>

                    <div className="ent-form-group">
                        <label htmlFor="expense-receipt" className="ent-label">Receipt URL</label>
                        <input
                            id="expense-receipt"
                            type="url"
                            className={`ent-input ${errors.receiptUrl ? 'ent-input-error' : ''}`}
                            placeholder="https://…"
                            aria-invalid={!!errors.receiptUrl}
                            aria-describedby={errors.receiptUrl ? 'expense-receipt-error' : 'expense-receipt-help'}
                            {...register('receiptUrl')}
                        />
                        {errors.receiptUrl ? (
                            <p id="expense-receipt-error" role="alert" className="text-[11.5px] font-medium text-[#be123c]">
                                {errors.receiptUrl.message}
                            </p>
                        ) : (
                            <p id="expense-receipt-help" className="text-[11.5px] text-[#64748b]">
                                Optional link to the scanned bill or receipt.
                            </p>
                        )}
                    </div>

                    <div className="ent-form-group md:col-span-2">
                        <label htmlFor="expense-description" className="ent-label">Description</label>
                        <textarea
                            id="expense-description"
                            className={`ent-textarea min-h-[96px] ${errors.description ? 'ent-input-error' : ''}`}
                            placeholder="What was this spend for?"
                            aria-invalid={!!errors.description}
                            aria-describedby={errors.description ? 'expense-description-error' : undefined}
                            {...register('description')}
                        />
                        {errors.description && (
                            <p id="expense-description-error" role="alert" className="text-[11.5px] font-medium text-[#be123c]">
                                {errors.description.message}
                            </p>
                        )}
                    </div>
                </div>

                {submitError && (
                    <div role="alert" className="mt-4 rounded-xl border border-[#be123c]/20 bg-[#fdecec] px-4 py-2.5 text-[12.5px] font-medium text-[#be123c]">
                        {submitError}
                    </div>
                )}

                <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-slate-900/[0.06] pt-4">
                    <Link href="/expenses" className="btn-secondary whitespace-nowrap">Cancel</Link>
                    <button type="submit" className="btn-primary whitespace-nowrap" disabled={isSubmitting}>
                        {isSubmitting ? 'Submitting…' : 'Submit expense'}
                    </button>
                </div>
            </form>
        </div>
    );
}

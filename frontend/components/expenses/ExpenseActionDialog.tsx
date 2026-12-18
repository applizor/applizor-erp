'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { expensesApi, Expense } from '@/lib/api/expenses';
import { useToast } from '@/hooks/useToast';
import { formatCurrency } from '@/lib/format';

export type ExpenseAction = 'approve' | 'reject';

interface ExpenseActionDialogProps {
    expense: Expense | null;
    action: ExpenseAction | null;
    onClose: () => void;
    /** Called with the updated expense so the caller can reflect the new status. */
    onSuccess: (expense: Expense) => void;
}

/**
 * Approve / reject confirmation with comments (and a required reason on reject).
 * The backend enforces the active approver; errors from `{ error }` surface inline.
 */
export function ExpenseActionDialog({ expense, action, onClose, onSuccess }: ExpenseActionDialogProps) {
    const toast = useToast();
    const [comments, setComments] = useState('');
    const [rejectionReason, setRejectionReason] = useState('');
    const [error, setError] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);

    const isOpen = !!expense && !!action;
    const isReject = action === 'reject';

    useEffect(() => {
        if (isOpen) {
            setComments('');
            setRejectionReason('');
            setError('');
            setIsSubmitting(false);
        }
    }, [isOpen, expense?.id, action]);

    const handleSubmit = async () => {
        if (!expense || !action) return;
        if (isReject && rejectionReason.trim().length < 3) {
            setError('A rejection reason is required (at least 3 characters).');
            return;
        }
        try {
            setIsSubmitting(true);
            setError('');
            const response = await expensesApi.takeAction(expense.id, {
                action,
                comments: comments.trim() || undefined,
                rejectionReason: isReject ? rejectionReason.trim() : undefined,
            });
            toast.success(response.message || `Expense ${isReject ? 'rejected' : 'approved'}`);
            onSuccess(response.expense);
            onClose();
        } catch (err: any) {
            setError(err?.response?.data?.error || `Failed to ${isReject ? 'reject' : 'approve'} expense`);
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title={isReject ? 'Reject expense' : 'Approve expense'}
            maxWidth="md"
        >
            {expense && (
                <div className="space-y-4">
                    <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3">
                        <p className="text-xs font-black text-slate-900">{expense.title}</p>
                        <p className="mt-0.5 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                            {expense.employee?.firstName} {expense.employee?.lastName} · Level {expense.currentLevel} of {expense.totalLevels}
                        </p>
                        <p className="mt-1 text-sm font-black text-slate-900">{formatCurrency(expense.amount, expense.currency)}</p>
                    </div>

                    <div className="flex items-start gap-2 rounded-md border border-slate-200 bg-white px-3 py-2">
                        {isReject ? (
                            <XCircle size={14} className="mt-0.5 shrink-0 text-rose-500" aria-hidden="true" />
                        ) : (
                            <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-500" aria-hidden="true" />
                        )}
                        <p className="text-[11px] font-medium text-slate-500">
                            {isReject
                                ? 'Rejecting stops the workflow for this expense. The reason is shown to the submitter.'
                                : 'Approving moves the expense to the next level, or to approved when this is the final level.'}
                        </p>
                    </div>

                    {isReject && (
                        <div className="space-y-1">
                            <label htmlFor="expense-rejection-reason" className="ent-label">
                                Rejection reason <span className="text-rose-500" aria-hidden="true">*</span>
                            </label>
                            <input
                                id="expense-rejection-reason"
                                type="text"
                                className={`ent-input ${error && rejectionReason.trim().length < 3 ? 'ent-input-error' : ''}`}
                                value={rejectionReason}
                                maxLength={500}
                                onChange={e => setRejectionReason(e.target.value)}
                                placeholder="e.g. Missing bill"
                                aria-required="true"
                                aria-invalid={!!error && rejectionReason.trim().length < 3}
                                aria-describedby={error ? 'expense-action-error' : undefined}
                            />
                        </div>
                    )}

                    <div className="space-y-1">
                        <label htmlFor="expense-action-comments" className="ent-label">
                            Comments {isReject ? '(optional)' : '(optional)'}
                        </label>
                        <textarea
                            id="expense-action-comments"
                            className="ent-input min-h-[80px]"
                            value={comments}
                            maxLength={1000}
                            onChange={e => setComments(e.target.value)}
                            placeholder={isReject ? 'Extra context for the submitter…' : 'Looks fine…'}
                        />
                    </div>

                    {error && (
                        <div id="expense-action-error" role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
                            {error}
                        </div>
                    )}

                    <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
                        <button type="button" onClick={onClose} className="ent-button-secondary" disabled={isSubmitting}>
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={handleSubmit}
                            disabled={isSubmitting}
                            className={isReject ? 'ent-button-danger' : 'ent-button-primary'}
                        >
                            {isSubmitting ? 'Submitting…' : isReject ? 'Reject expense' : 'Approve expense'}
                        </button>
                    </div>
                </div>
            )}
        </Dialog>
    );
}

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
                    <div className="ent-hero-tint rounded-xl p-4">
                        <p className="text-[13.5px] font-semibold text-[#0f172a]">{expense.title}</p>
                        <p className="mt-0.5 text-[12px] text-[#64748b]">
                            {expense.employee?.firstName} {expense.employee?.lastName} · Level {expense.currentLevel} of {expense.totalLevels}
                        </p>
                        <p className="mt-2 text-[16px] font-semibold text-[#0f172a] font-mono tabular-nums">
                            {formatCurrency(expense.amount, expense.currency)}
                        </p>
                    </div>

                    <div className="flex items-start gap-3 rounded-xl bg-[#f8fafc] px-3.5 py-3">
                        <span
                            className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                                isReject ? 'bg-[#fdecec] text-[#be123c]' : 'bg-[#e6f7ee] text-[#15803d]'
                            }`}
                            aria-hidden="true"
                        >
                            {isReject ? <XCircle size={14} /> : <CheckCircle2 size={14} />}
                        </span>
                        <p className="text-[12px] text-[#475569] leading-relaxed">
                            {isReject
                                ? 'Rejecting stops the workflow for this expense. The reason is shown to the submitter.'
                                : 'Approving moves the expense to the next level, or to approved when this is the final level.'}
                        </p>
                    </div>

                    {isReject && (
                        <div className="ent-form-group">
                            <label htmlFor="expense-rejection-reason" className="ent-label">
                                Rejection reason <span className="text-[#be123c]" aria-hidden="true">*</span>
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

                    <div className="ent-form-group">
                        <label htmlFor="expense-action-comments" className="ent-label">
                            Comments (optional)
                        </label>
                        <textarea
                            id="expense-action-comments"
                            className="ent-textarea min-h-[84px]"
                            value={comments}
                            maxLength={1000}
                            onChange={e => setComments(e.target.value)}
                            placeholder={isReject ? 'Extra context for the submitter…' : 'Looks fine…'}
                        />
                    </div>

                    {error && (
                        <div id="expense-action-error" role="alert" className="rounded-xl bg-[#fdecec] px-3.5 py-2.5 text-[12px] font-medium text-[#be123c]">
                            {error}
                        </div>
                    )}

                    <div className="flex flex-wrap justify-end gap-2 border-t border-slate-900/[0.06] pt-4">
                        <button type="button" onClick={onClose} className="btn-secondary whitespace-nowrap" disabled={isSubmitting}>
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={handleSubmit}
                            disabled={isSubmitting}
                            className={`${isReject ? 'ent-button-danger' : 'btn-primary'} whitespace-nowrap`}
                        >
                            {isSubmitting ? 'Submitting…' : isReject ? 'Reject expense' : 'Approve expense'}
                        </button>
                    </div>
                </div>
            )}
        </Dialog>
    );
}

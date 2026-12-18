'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
    AlertCircle, ArrowLeft, BookOpen, CheckCircle2, FileMinus, Pencil, Receipt, Trash2,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Skeleton } from '@/components/ui/Skeleton';
import { usePermission } from '@/hooks/usePermission';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import { accountingApi, CreditNote, CreditNoteInput } from '@/lib/api/accounting';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format';
import { CreditNoteStatusBadge } from '@/components/accounting/CreditNoteStatusBadge';
import { CreditNoteForm } from '@/components/accounting/CreditNoteForm';

export default function CreditNoteDetailPage({
    params,
    searchParams,
}: {
    params: { id: string };
    searchParams: { edit?: string };
}) {
    const router = useRouter();
    const toast = useToast();
    const { confirm } = useConfirm();
    const { can } = usePermission();
    const canRead = can('Accounting', 'read');
    const canUpdate = can('Accounting', 'update');
    const canDelete = can('Accounting', 'delete');

    const [note, setNote] = useState<CreditNote | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');
    const [isEditing, setIsEditing] = useState(searchParams.edit === '1');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState('');
    const [appliedBanner, setAppliedBanner] = useState('');

    const load = useCallback(async () => {
        try {
            setIsLoading(true);
            setError('');
            const data = await accountingApi.getCreditNote(params.id);
            setNote(data);
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to load credit note');
        } finally {
            setIsLoading(false);
        }
    }, [params.id]);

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
            </div>
        );
    }

    if (error || !note) {
        return (
            <div className="ent-card flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-50">
                    <AlertCircle size={26} className="text-rose-400" aria-hidden="true" />
                </div>
                <h2 className="text-sm font-black uppercase tracking-widest text-slate-900">Credit note unavailable</h2>
                <p role="alert" className="max-w-md text-xs font-medium text-slate-500">{error || 'Credit note not found'}</p>
                <div className="mt-2 flex gap-2">
                    <button type="button" onClick={load} className="ent-button-secondary">Retry</button>
                    <Link href="/accounting/credit-notes" className="ent-button-primary">Back to credit notes</Link>
                </div>
            </div>
        );
    }

    const isDraft = note.status === 'draft';

    const handleUpdate = async (payload: CreditNoteInput) => {
        try {
            setIsSubmitting(true);
            setSubmitError('');
            const updated = await accountingApi.updateCreditNote(note.id, payload);
            setNote(updated);
            setIsEditing(false);
            toast.success('Credit note updated');
        } catch (err: any) {
            setSubmitError(err?.response?.data?.error || 'Failed to update credit note');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleApply = async () => {
        const target = note.invoice ? ` to ${note.invoice.invoiceNumber}` : '';
        const ok = await confirm({
            title: 'Apply credit note',
            message: `Apply ${note.creditNoteNumber} of ${formatCurrency(note.totalAmount, note.currency)}${target}? This posts a journal entry and cannot be undone.`,
            type: 'warning',
            confirmText: 'Apply',
        });
        if (!ok) return;
        try {
            const applied = await accountingApi.applyCreditNote(note.id);
            setAppliedBanner(
                `Applied ${applied.creditNoteNumber}${applied.journalEntry ? ` · journal ${applied.journalEntry.reference}` : ''}. Invoice balances were refreshed.`
            );
            toast.success('Credit note applied');
            // Refresh so the linked invoice summary shows the new paid amount/status.
            await load();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to apply credit note');
        }
    };

    const handleDelete = async () => {
        const ok = await confirm({
            title: 'Delete credit note',
            message: `Delete ${note.creditNoteNumber}? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;
        try {
            await accountingApi.deleteCreditNote(note.id);
            toast.success('Credit note deleted successfully');
            router.push('/accounting/credit-notes');
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to delete credit note');
        }
    };

    return (
        <div className="space-y-4">
            <PageHeader
                title={note.creditNoteNumber}
                subtitle={`${note.client?.name || 'Credit note'} · ${formatDate(note.creditNoteDate)}`}
                icon={FileMinus}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Link href="/accounting/credit-notes" className="ent-button-secondary inline-flex items-center gap-2">
                            <ArrowLeft size={14} aria-hidden="true" />
                            Back
                        </Link>
                        {isDraft && canUpdate && !isEditing && (
                            <button type="button" onClick={() => setIsEditing(true)} className="ent-button-secondary inline-flex items-center gap-2">
                                <Pencil size={14} aria-hidden="true" />
                                Edit
                            </button>
                        )}
                        {isDraft && canDelete && !isEditing && (
                            <button type="button" onClick={handleDelete} className="ent-button-danger inline-flex items-center gap-2">
                                <Trash2 size={14} aria-hidden="true" />
                                Delete
                            </button>
                        )}
                        {isDraft && canUpdate && !isEditing && (
                            <button type="button" onClick={handleApply} className="ent-button-primary inline-flex items-center gap-2">
                                <CheckCircle2 size={14} aria-hidden="true" />
                                Apply
                            </button>
                        )}
                    </div>
                }
            />

            {appliedBanner && (
                <div role="status" className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-700">
                    <CheckCircle2 size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                    {appliedBanner}
                </div>
            )}

            {submitError && (
                <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-700">
                    {submitError}
                </div>
            )}

            {isEditing && isDraft ? (
                <CreditNoteForm
                    initialData={note}
                    onSubmit={handleUpdate}
                    isSubmitting={isSubmitting}
                    submitLabel="Save changes"
                    onCancel={() => { setIsEditing(false); setSubmitError(''); }}
                />
            ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                    <div className="space-y-4 lg:col-span-2">
                        <div className="ent-card p-5">
                            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                                <div>
                                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Credit note total</p>
                                    <p className="mt-1 text-2xl font-black tabular-nums tracking-tight text-slate-900">
                                        {formatCurrency(note.totalAmount, note.currency)}
                                    </p>
                                </div>
                                <CreditNoteStatusBadge status={note.status} />
                            </div>
                            <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <div>
                                    <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">Client</dt>
                                    <dd className="mt-0.5 text-xs font-bold text-slate-900">
                                        {note.client?.name || '—'}
                                        {note.client?.gstin ? <span className="ml-2 text-[9px] font-bold uppercase text-slate-400">{note.client.gstin}</span> : null}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">Invoice</dt>
                                    <dd className="mt-0.5 text-xs font-bold text-slate-900">
                                        {note.invoice ? (
                                            <Link href={`/invoices/${note.invoice.id}`} className="hover:text-primary-600">
                                                {note.invoice.invoiceNumber}
                                            </Link>
                                        ) : 'Not linked'}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">Credit note date</dt>
                                    <dd className="mt-0.5 text-xs font-bold text-slate-900">{formatDate(note.creditNoteDate)}</dd>
                                </div>
                                <div>
                                    <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">Reason</dt>
                                    <dd className="mt-0.5 text-xs font-bold text-slate-900">{note.reason}</dd>
                                </div>
                            </dl>
                            {note.notes && (
                                <div className="mt-4 border-t border-slate-100 pt-4">
                                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Notes</p>
                                    <p className="mt-1 whitespace-pre-wrap text-xs font-medium text-slate-600">{note.notes}</p>
                                </div>
                            )}
                        </div>

                        <div className="ent-card overflow-hidden">
                            <div className="border-b border-slate-100 px-5 py-3">
                                <h2 className="text-xs font-black uppercase tracking-widest text-slate-900">Tax breakup</h2>
                            </div>
                            <table className="ent-table">
                                <caption className="sr-only">Credit note tax breakup</caption>
                                <thead>
                                    <tr>
                                        <th>Tax</th>
                                        <th className="text-right">Amount</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {note.taxBreakup && note.taxBreakup.length > 0 ? (
                                        note.taxBreakup.map((row, index) => (
                                            <tr key={`${row.name}-${index}`}>
                                                <td className="font-bold text-slate-700">{row.name}</td>
                                                <td className="text-right font-mono font-bold tabular-nums text-slate-900">
                                                    {formatCurrency(row.amount, note.currency)}
                                                </td>
                                            </tr>
                                        ))
                                    ) : (
                                        <tr>
                                            <td colSpan={2} className="py-6 text-center text-xs font-bold uppercase tracking-widest text-slate-400">
                                                No tax breakup recorded
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                                <tfoot>
                                    <tr>
                                        <td className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-slate-500">Taxable</td>
                                        <td className="px-4 py-2 text-right font-mono font-bold tabular-nums text-slate-700">{formatCurrency(note.amount, note.currency)}</td>
                                    </tr>
                                    <tr>
                                        <td className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-slate-500">Total tax</td>
                                        <td className="px-4 py-2 text-right font-mono font-bold tabular-nums text-slate-700">{formatCurrency(note.taxAmount, note.currency)}</td>
                                    </tr>
                                    <tr>
                                        <td className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-slate-900">Total</td>
                                        <td className="px-4 py-2 text-right font-mono font-black tabular-nums text-slate-900">{formatCurrency(note.totalAmount, note.currency)}</td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>
                    </div>

                    <div className="space-y-4">
                        {note.invoice && (
                            <div className="ent-card p-5">
                                <h2 className="mb-3 flex items-center gap-2 text-xs font-black uppercase tracking-widest text-slate-900">
                                    <Receipt size={14} className="text-slate-400" aria-hidden="true" />
                                    Invoice balance
                                </h2>
                                <dl className="space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Invoice</dt>
                                        <dd className="text-xs font-black text-slate-900">{note.invoice.invoiceNumber}</dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Total</dt>
                                        <dd className="text-xs font-mono font-bold tabular-nums text-slate-900">{formatCurrency(note.invoice.total, note.currency)}</dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Paid</dt>
                                        <dd className="text-xs font-mono font-bold tabular-nums text-emerald-700">{formatCurrency(note.invoice.paidAmount, note.currency)}</dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                                        <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Outstanding</dt>
                                        <dd className="text-xs font-mono font-black tabular-nums text-slate-900">
                                            {formatCurrency(Number(note.invoice.total) - Number(note.invoice.paidAmount), note.currency)}
                                        </dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Status</dt>
                                        <dd className="ent-badge ent-badge-neutral">{note.invoice.status}</dd>
                                    </div>
                                </dl>
                            </div>
                        )}

                        <div className="ent-card p-5">
                            <h2 className="mb-3 flex items-center gap-2 text-xs font-black uppercase tracking-widest text-slate-900">
                                <BookOpen size={14} className="text-slate-400" aria-hidden="true" />
                                Journal entry
                            </h2>
                            {note.journalEntry ? (
                                <div className="space-y-1">
                                    <p className="text-xs font-black text-slate-900">{note.journalEntry.reference}</p>
                                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                        {note.journalEntry.status} · {formatDate(note.journalEntry.date)}
                                    </p>
                                    <Link href="/accounting/journal" className="mt-2 inline-block text-[10px] font-black uppercase tracking-widest text-primary-600 hover:text-primary-700">
                                        Open journal →
                                    </Link>
                                </div>
                            ) : (
                                <p className="text-xs font-medium text-slate-400">
                                    Posted automatically when the credit note is applied.
                                </p>
                            )}
                            {note.appliedAt && (
                                <div className="mt-3 border-t border-slate-100 pt-3">
                                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Applied</p>
                                    <p className="mt-0.5 text-xs font-bold text-slate-700">{formatDateTime(note.appliedAt)}</p>
                                    <p className="mt-0.5 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                        Applied amount: {formatCurrency(note.appliedAmount, note.currency)}
                                    </p>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

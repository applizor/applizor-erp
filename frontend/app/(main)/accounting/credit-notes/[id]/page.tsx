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
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#fdecec]">
                    <AlertCircle size={22} className="text-[#be123c]" aria-hidden="true" />
                </div>
                <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Credit note unavailable</h2>
                <p role="alert" className="max-w-md text-[12.5px] text-[#64748b]">{error || 'Credit note not found'}</p>
                <div className="mt-2 flex gap-2">
                    <button type="button" onClick={load} className="btn-secondary whitespace-nowrap">Retry</button>
                    <Link href="/accounting/credit-notes" className="btn-primary whitespace-nowrap">Back to credit notes</Link>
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
        <div className="space-y-4 pb-8">
            <PageHeader
                title={note.creditNoteNumber}
                subtitle={`${note.client?.name || 'Credit note'} · ${formatDate(note.creditNoteDate)}`}
                icon={FileMinus}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Link href="/accounting/credit-notes" className="btn-secondary gap-2 whitespace-nowrap">
                            <ArrowLeft size={14} aria-hidden="true" />
                            Back
                        </Link>
                        {isDraft && canUpdate && !isEditing && (
                            <button type="button" onClick={() => setIsEditing(true)} className="btn-secondary gap-2 whitespace-nowrap">
                                <Pencil size={14} aria-hidden="true" />
                                Edit
                            </button>
                        )}
                        {isDraft && canDelete && !isEditing && (
                            <button type="button" onClick={handleDelete} className="ent-button-danger gap-2 whitespace-nowrap">
                                <Trash2 size={14} aria-hidden="true" />
                                Delete
                            </button>
                        )}
                        {isDraft && canUpdate && !isEditing && (
                            <button type="button" onClick={handleApply} className="btn-primary gap-2 whitespace-nowrap">
                                <CheckCircle2 size={14} aria-hidden="true" />
                                Apply
                            </button>
                        )}
                    </div>
                }
            />

            {appliedBanner && (
                <div role="status" className="flex items-start gap-2.5 rounded-xl border border-[#16a34a]/20 bg-[#e6f7ee] px-4 py-3 text-[12.5px] font-medium text-[#15803d]">
                    <CheckCircle2 size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                    {appliedBanner}
                </div>
            )}

            {submitError && (
                <div role="alert" className="rounded-xl border border-[#be123c]/20 bg-[#fdecec] px-4 py-3 text-[12.5px] font-medium text-[#be123c]">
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
                        <div className="ent-card p-5 space-y-4">
                            <div className="ent-hero-tint rounded-xl border border-white p-4 flex flex-wrap items-center justify-between gap-3">
                                <div>
                                    <p className="text-[12px] font-medium text-[#64748b]">Credit note total</p>
                                    <p className="mt-0.5 text-[24px] font-semibold tabular-nums tracking-[-0.025em] text-[#0f172a]">
                                        {formatCurrency(note.totalAmount, note.currency)}
                                    </p>
                                </div>
                                <CreditNoteStatusBadge status={note.status} />
                            </div>
                            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <div>
                                    <dt className="text-[11.5px] font-medium text-[#64748b]">Client</dt>
                                    <dd className="mt-0.5 text-[13px] font-medium text-[#0f172a]">
                                        {note.client?.name || '—'}
                                        {note.client?.gstin ? <span className="ml-2 text-[11.5px] font-mono text-[#64748b]">{note.client.gstin}</span> : null}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="text-[11.5px] font-medium text-[#64748b]">Invoice</dt>
                                    <dd className="mt-0.5 text-[13px] font-medium text-[#0f172a]">
                                        {note.invoice ? (
                                            <Link href={`/invoices/${note.invoice.id}`} className="text-[#1d4ed8] hover:underline">
                                                {note.invoice.invoiceNumber}
                                            </Link>
                                        ) : 'Not linked'}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="text-[11.5px] font-medium text-[#64748b]">Credit note date</dt>
                                    <dd className="mt-0.5 text-[13px] font-medium text-[#0f172a] tabular-nums">{formatDate(note.creditNoteDate)}</dd>
                                </div>
                                <div>
                                    <dt className="text-[11.5px] font-medium text-[#64748b]">Reason</dt>
                                    <dd className="mt-0.5 text-[13px] font-medium text-[#0f172a]">{note.reason}</dd>
                                </div>
                            </dl>
                            {note.notes && (
                                <div className="border-t border-slate-900/[0.06] pt-4">
                                    <p className="text-[11.5px] font-medium text-[#64748b]">Notes</p>
                                    <p className="mt-1 whitespace-pre-wrap text-[13px] text-[#334155]">{note.notes}</p>
                                </div>
                            )}
                        </div>

                        <div className="ent-card overflow-hidden">
                            <div className="border-b border-slate-900/[0.06] px-5 py-3.5">
                                <h2 className="text-[13.5px] font-semibold text-[#0f172a]">Tax breakup</h2>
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
                                                <td className="font-medium text-[#334155]">{row.name}</td>
                                                <td className="text-right font-mono font-medium tabular-nums text-[#0f172a]">
                                                    {formatCurrency(row.amount, note.currency)}
                                                </td>
                                            </tr>
                                        ))
                                    ) : (
                                        <tr>
                                            <td colSpan={2} className="py-6 text-center text-[12.5px] text-[#64748b]">
                                                No tax breakup recorded
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                                <tfoot className="bg-[#f8fafc] border-t border-slate-900/[0.08]">
                                    <tr>
                                        <td className="px-4 py-2 text-[12px] font-medium text-[#64748b]">Taxable</td>
                                        <td className="px-4 py-2 text-right font-mono font-medium tabular-nums text-[#334155]">{formatCurrency(note.amount, note.currency)}</td>
                                    </tr>
                                    <tr>
                                        <td className="px-4 py-2 text-[12px] font-medium text-[#64748b]">Total tax</td>
                                        <td className="px-4 py-2 text-right font-mono font-medium tabular-nums text-[#334155]">{formatCurrency(note.taxAmount, note.currency)}</td>
                                    </tr>
                                    <tr className="border-t border-slate-900/[0.06]">
                                        <td className="px-4 py-2.5 text-[13px] font-semibold text-[#0f172a]">Total</td>
                                        <td className="px-4 py-2.5 text-right font-mono text-[14px] font-semibold tabular-nums text-[#0f172a]">{formatCurrency(note.totalAmount, note.currency)}</td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>
                    </div>

                    <div className="space-y-4">
                        {note.invoice && (
                            <div className="ent-card p-5">
                                <h2 className="mb-3 flex items-center gap-2 text-[13.5px] font-semibold text-[#0f172a]">
                                    <span className="w-7 h-7 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                        <Receipt size={13} aria-hidden="true" />
                                    </span>
                                    Invoice balance
                                </h2>
                                <dl className="space-y-2.5 text-[12.5px]">
                                    <div className="flex items-center justify-between gap-2">
                                        <dt className="text-[#64748b]">Invoice</dt>
                                        <dd className="font-semibold text-[#0f172a]">{note.invoice.invoiceNumber}</dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <dt className="text-[#64748b]">Total</dt>
                                        <dd className="font-mono font-medium tabular-nums text-[#0f172a]">{formatCurrency(note.invoice.total, note.currency)}</dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <dt className="text-[#64748b]">Paid</dt>
                                        <dd className="font-mono font-medium tabular-nums text-[#15803d]">{formatCurrency(note.invoice.paidAmount, note.currency)}</dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 border-t border-slate-900/[0.06] pt-2.5">
                                        <dt className="text-[#64748b]">Outstanding</dt>
                                        <dd className="font-mono font-semibold tabular-nums text-[#0f172a]">
                                            {formatCurrency(Number(note.invoice.total) - Number(note.invoice.paidAmount), note.currency)}
                                        </dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <dt className="text-[#64748b]">Status</dt>
                                        <dd className="ent-badge ent-badge-neutral capitalize">{note.invoice.status}</dd>
                                    </div>
                                </dl>
                            </div>
                        )}

                        <div className="ent-card p-5">
                            <h2 className="mb-3 flex items-center gap-2 text-[13.5px] font-semibold text-[#0f172a]">
                                <span className="w-7 h-7 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center shrink-0">
                                    <BookOpen size={13} aria-hidden="true" />
                                </span>
                                Journal entry
                            </h2>
                            {note.journalEntry ? (
                                <div className="space-y-1">
                                    <p className="text-[13px] font-semibold text-[#0f172a]">{note.journalEntry.reference}</p>
                                    <p className="text-[12px] text-[#64748b] capitalize">
                                        {note.journalEntry.status} · {formatDate(note.journalEntry.date)}
                                    </p>
                                    <Link href="/accounting/journal" className="mt-2 inline-block text-[12px] font-medium text-[#1d4ed8] hover:underline">
                                        Open journal →
                                    </Link>
                                </div>
                            ) : (
                                <p className="text-[12.5px] text-[#64748b]">
                                    Posted automatically when the credit note is applied.
                                </p>
                            )}
                            {note.appliedAt && (
                                <div className="mt-3 border-t border-slate-900/[0.06] pt-3">
                                    <p className="text-[11.5px] font-medium text-[#64748b]">Applied</p>
                                    <p className="mt-0.5 text-[12.5px] font-medium text-[#334155] tabular-nums">{formatDateTime(note.appliedAt)}</p>
                                    <p className="mt-0.5 text-[11.5px] text-[#64748b] tabular-nums">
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

'use client';

import { useEffect, useMemo, useState } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { AlertTriangle, Info, Plus, Trash2 } from 'lucide-react';
import { CreditNote, CreditNoteInput } from '@/lib/api/accounting';
import { invoicesApi } from '@/lib/api/invoices';
import { clientsApi } from '@/lib/api/clients';
import { useCurrency } from '@/context/CurrencyContext';
import { CurrencySelect } from '@/components/ui/CurrencySelect';
import { formatCurrency } from '@/lib/format';

const taxRowSchema = z.object({
    name: z.string().trim().min(1, 'Tax name required'),
    amount: z.number({ invalid_type_error: 'Amount required' }).min(0, 'Min 0'),
});

const creditNoteSchema = z.object({
    invoiceId: z.string(),
    clientId: z.string(),
    creditNoteDate: z.string().min(1, 'Credit note date is required'),
    reason: z.string().trim().min(1, 'Reason is required').max(500, 'Max 500 characters'),
    amount: z.number({ invalid_type_error: 'Amount is required' }).positive('Amount must be greater than 0'),
    taxAmount: z.number({ invalid_type_error: 'Tax amount is required' }).min(0, 'Min 0'),
    taxBreakup: z.array(taxRowSchema),
    currency: z.string().length(3, '3-letter currency code'),
    notes: z.string().max(2000, 'Max 2000 characters'),
}).superRefine((values, ctx) => {
    // Backend rule: only enforced when a tax breakup is provided (invoice-level
    // tax without breakup is classified to the default output tax account).
    if (values.taxBreakup.length === 0) return;
    const sum = values.taxBreakup.reduce((acc, row) => acc + (Number(row.amount) || 0), 0);
    if (Math.abs(sum - values.taxAmount) > 0.01) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['taxAmount'],
            message: `Tax rows add up to ${sum.toFixed(2)} but tax amount is ${values.taxAmount.toFixed(2)}.`,
        });
    }
});

export type CreditNoteFormValues = z.infer<typeof creditNoteSchema>;

interface InvoiceOption {
    id: string;
    invoiceNumber: string;
    total: number | string;
    paidAmount: number | string;
    status: string;
    client?: { id: string; name: string } | null;
}

interface ClientOption {
    id: string;
    name: string;
}

interface CreditNoteFormProps {
    initialData?: CreditNote;
    onSubmit: (payload: CreditNoteInput) => Promise<void>;
    isSubmitting?: boolean;
    submitLabel?: string;
    onCancel: () => void;
}

const PICKER_STATUSES = ['sent', 'partial', 'paid'];

export function CreditNoteForm({ initialData, onSubmit, isSubmitting, submitLabel, onCancel }: CreditNoteFormProps) {
    const { currency } = useCurrency();
    const [invoices, setInvoices] = useState<InvoiceOption[]>([]);
    const [invoiceTotal, setInvoiceTotal] = useState(0);
    const [clients, setClients] = useState<ClientOption[]>([]);
    const [pickerError, setPickerError] = useState('');

    const {
        register,
        control,
        handleSubmit,
        watch,
        setValue,
        formState: { errors },
    } = useForm<CreditNoteFormValues>({
        resolver: zodResolver(creditNoteSchema),
        defaultValues: {
            invoiceId: initialData?.invoiceId || '',
            clientId: initialData?.clientId || '',
            creditNoteDate: initialData?.creditNoteDate?.slice(0, 10) || new Date().toISOString().split('T')[0],
            reason: initialData?.reason || '',
            amount: initialData ? Number(initialData.amount) : undefined as unknown as number,
            taxAmount: initialData ? Number(initialData.taxAmount) : 0,
            taxBreakup: initialData?.taxBreakup?.map(row => ({ name: row.name, amount: Number(row.amount) })) || [],
            currency: initialData?.currency || currency || 'INR',
            notes: initialData?.notes || '',
        },
    });

    const { fields: taxFields, append: appendTax, remove: removeTax } = useFieldArray({ control, name: 'taxBreakup' });

    const watchedInvoiceId = watch('invoiceId');
    const watchedAmount = watch('amount');
    const watchedTaxAmount = watch('taxAmount');
    const watchedTaxRows = watch('taxBreakup');

    useEffect(() => {
        let active = true;
        (async () => {
            try {
                const data = await invoicesApi.getAll({ limit: 100 });
                if (!active) return;
                const rows: InvoiceOption[] = Array.isArray(data?.invoices) ? data.invoices : [];
                setInvoices(rows.filter(inv => PICKER_STATUSES.includes(inv.status)));
                setInvoiceTotal(Number(data?.pagination?.total ?? rows.length));
            } catch {
                if (active) setPickerError('Invoice list could not be loaded. You can still enter amounts manually.');
            }
        })();
        (async () => {
            try {
                const data = await clientsApi.getAll({ limit: 100 });
                if (active) setClients(Array.isArray(data?.clients) ? data.clients : []);
            } catch {
                // Client picker is optional (invoice sets the client on the backend).
            }
        })();
        return () => { active = false; };
    }, []);

    // Invoice picker options: eligible invoices + the linked invoice of the note
    // being edited when it is not in the first page of results.
    const invoiceOptions = useMemo(() => {
        if (initialData?.invoice && !invoices.some(inv => inv.id === initialData.invoice!.id)) {
            return [
                {
                    id: initialData.invoice.id,
                    invoiceNumber: initialData.invoice.invoiceNumber,
                    total: initialData.invoice.total,
                    paidAmount: initialData.invoice.paidAmount,
                    status: initialData.invoice.status,
                    client: initialData.client ? { id: initialData.client.id, name: initialData.client.name } : null,
                },
                ...invoices,
            ];
        }
        return invoices;
    }, [invoices, initialData]);

    const selectedInvoice = invoiceOptions.find(inv => inv.id === watchedInvoiceId);
    const outstanding = selectedInvoice
        ? Number(selectedInvoice.total) - Number(selectedInvoice.paidAmount)
        : null;

    // Auto-fill the client from the picked invoice (backend does the same default).
    useEffect(() => {
        if (selectedInvoice?.client?.id) {
            setValue('clientId', selectedInvoice.client.id);
        }
    }, [selectedInvoice?.id, selectedInvoice?.client?.id, setValue]);

    const totalAmount = (Number(watchedAmount) || 0) + (Number(watchedTaxAmount) || 0);
    const taxRowsSum = (watchedTaxRows || []).reduce((acc, row) => acc + (Number(row?.amount) || 0), 0);
    const taxSumMismatch = Math.abs(taxRowsSum - (Number(watchedTaxAmount) || 0)) > 0.01;
    const exceedsOutstanding = outstanding !== null && totalAmount > outstanding + 0.0001;

    const submit = handleSubmit(async values => {
        const payload: CreditNoteInput = {
            creditNoteDate: values.creditNoteDate,
            reason: values.reason,
            amount: values.amount,
            taxAmount: values.taxAmount,
            taxBreakup: values.taxBreakup.length > 0 ? values.taxBreakup : undefined,
            currency: values.currency,
            notes: values.notes || undefined,
        };
        if (values.invoiceId) payload.invoiceId = values.invoiceId;
        else if (values.clientId) payload.clientId = values.clientId;
        await onSubmit(payload);
    });

    const selectedClient = clients.find(c => c.id === watch('clientId'));

    return (
        <form onSubmit={submit} noValidate className="space-y-4">
            <section className="ent-card p-5">
                <h2 className="mb-4 text-xs font-black uppercase tracking-widest text-slate-900">Document</h2>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="ent-form-group md:col-span-2">
                        <label htmlFor="credit-note-invoice" className="ent-label">Invoice (optional)</label>
                        <select id="credit-note-invoice" className="ent-input" {...register('invoiceId')}>
                            <option value="">No invoice (standalone credit note)</option>
                            {invoiceOptions.map(inv => (
                                <option key={inv.id} value={inv.id}>
                                    {inv.invoiceNumber} · {inv.client?.name || 'Client'} · outstanding {formatCurrency(Number(inv.total) - Number(inv.paidAmount))}
                                </option>
                            ))}
                        </select>
                        <p className="text-[10px] font-medium text-slate-400">
                            Only sent, partial or paid invoices can receive a credit note.
                            {invoiceTotal > invoiceOptions.length ? ` Showing ${invoiceOptions.length} of ${invoiceTotal} invoices.` : ''}
                        </p>
                        {pickerError && (
                            <p role="alert" className="text-[10px] font-bold text-amber-600">{pickerError}</p>
                        )}
                    </div>

                    {!watchedInvoiceId && (
                        <div className="ent-form-group">
                            <label htmlFor="credit-note-client" className="ent-label">Client (optional)</label>
                            <select id="credit-note-client" className="ent-input" {...register('clientId')}>
                                <option value="">Select client…</option>
                                {clients.map(client => (
                                    <option key={client.id} value={client.id}>{client.name}</option>
                                ))}
                            </select>
                        </div>
                    )}

                    <div className="ent-form-group">
                        <label htmlFor="credit-note-date" className="ent-label">
                            Credit note date <span className="text-rose-500" aria-hidden="true">*</span>
                        </label>
                        <input
                            id="credit-note-date"
                            type="date"
                            className={`ent-input ${errors.creditNoteDate ? 'ent-input-error' : ''}`}
                            aria-required="true"
                            aria-invalid={!!errors.creditNoteDate}
                            aria-describedby={errors.creditNoteDate ? 'credit-note-date-error' : undefined}
                            {...register('creditNoteDate')}
                        />
                        {errors.creditNoteDate && (
                            <p id="credit-note-date-error" role="alert" className="text-[10px] font-bold text-rose-600">{errors.creditNoteDate.message}</p>
                        )}
                    </div>

                    <div className="ent-form-group">
                        <label htmlFor="credit-note-currency" className="ent-label">Currency</label>
                        <Controller
                            control={control}
                            name="currency"
                            render={({ field }) => (
                                <CurrencySelect value={field.value} onChange={field.onChange} />
                            )}
                        />
                    </div>

                    <div className="ent-form-group md:col-span-2">
                        <label htmlFor="credit-note-reason" className="ent-label">
                            Reason <span className="text-rose-500" aria-hidden="true">*</span>
                        </label>
                        <input
                            id="credit-note-reason"
                            type="text"
                            className={`ent-input ${errors.reason ? 'ent-input-error' : ''}`}
                            placeholder="e.g. Returned goods"
                            maxLength={500}
                            aria-required="true"
                            aria-invalid={!!errors.reason}
                            aria-describedby={errors.reason ? 'credit-note-reason-error' : undefined}
                            {...register('reason')}
                        />
                        {errors.reason && (
                            <p id="credit-note-reason-error" role="alert" className="text-[10px] font-bold text-rose-600">{errors.reason.message}</p>
                        )}
                    </div>
                </div>
            </section>

            <section className="ent-card p-5">
                <h2 className="mb-4 text-xs font-black uppercase tracking-widest text-slate-900">Amounts</h2>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="ent-form-group">
                        <label htmlFor="credit-note-amount" className="ent-label">
                            Taxable amount <span className="text-rose-500" aria-hidden="true">*</span>
                        </label>
                        <input
                            id="credit-note-amount"
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            className={`ent-input text-right tabular-nums ${errors.amount ? 'ent-input-error' : ''}`}
                            aria-required="true"
                            aria-invalid={!!errors.amount}
                            aria-describedby={errors.amount ? 'credit-note-amount-error' : undefined}
                            {...register('amount', { valueAsNumber: true })}
                        />
                        {errors.amount && (
                            <p id="credit-note-amount-error" role="alert" className="text-[10px] font-bold text-rose-600">{errors.amount.message}</p>
                        )}
                    </div>

                    <div className="ent-form-group">
                        <label htmlFor="credit-note-tax-amount" className="ent-label">
                            Total tax <span className="text-rose-500" aria-hidden="true">*</span>
                        </label>
                        <input
                            id="credit-note-tax-amount"
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            className={`ent-input text-right tabular-nums ${errors.taxAmount ? 'ent-input-error' : ''}`}
                            aria-required="true"
                            aria-invalid={!!errors.taxAmount}
                            aria-describedby={errors.taxAmount ? 'credit-note-tax-amount-error' : 'credit-note-tax-amount-help'}
                            {...register('taxAmount', { valueAsNumber: true })}
                        />
                        {errors.taxAmount ? (
                            <p id="credit-note-tax-amount-error" role="alert" className="text-[10px] font-bold text-rose-600">{errors.taxAmount.message}</p>
                        ) : (
                            <p id="credit-note-tax-amount-help" className="text-[10px] font-medium text-slate-400">
                                Must equal the sum of the tax rows below.
                            </p>
                        )}
                    </div>
                </div>

                <div className="mt-4">
                    <div className="mb-2 flex items-center justify-between">
                        <p className="ent-label mb-0">Tax breakup</p>
                        <button
                            type="button"
                            onClick={() => appendTax({ name: '', amount: 0 })}
                            className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-primary-600 hover:text-primary-700"
                        >
                            <Plus size={12} aria-hidden="true" /> Add tax row
                        </button>
                    </div>
                    {taxFields.length === 0 ? (
                        <p className="rounded-md border border-dashed border-slate-200 bg-slate-50/50 px-3 py-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                            No tax rows. Tax amount must then be 0.
                        </p>
                    ) : (
                        <div className="space-y-2">
                            {taxFields.map((field, index) => (
                                <div key={field.id} className="flex items-start gap-2">
                                    <div className="flex-1">
                                        <label htmlFor={`tax-name-${index}`} className="sr-only">Tax name {index + 1}</label>
                                        <input
                                            id={`tax-name-${index}`}
                                            type="text"
                                            list="credit-note-tax-names"
                                            className={`ent-input ${errors.taxBreakup?.[index]?.name ? 'ent-input-error' : ''}`}
                                            placeholder="CGST"
                                            aria-invalid={!!errors.taxBreakup?.[index]?.name}
                                            {...register(`taxBreakup.${index}.name`)}
                                        />
                                        {errors.taxBreakup?.[index]?.name && (
                                            <p role="alert" className="text-[10px] font-bold text-rose-600">{errors.taxBreakup[index]?.name?.message}</p>
                                        )}
                                    </div>
                                    <div className="w-40">
                                        <label htmlFor={`tax-amount-${index}`} className="sr-only">Tax amount {index + 1}</label>
                                        <input
                                            id={`tax-amount-${index}`}
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            inputMode="decimal"
                                            className={`ent-input text-right tabular-nums ${errors.taxBreakup?.[index]?.amount ? 'ent-input-error' : ''}`}
                                            placeholder="0.00"
                                            aria-invalid={!!errors.taxBreakup?.[index]?.amount}
                                            {...register(`taxBreakup.${index}.amount`, { valueAsNumber: true })}
                                        />
                                        {errors.taxBreakup?.[index]?.amount && (
                                            <p role="alert" className="text-[10px] font-bold text-rose-600">{errors.taxBreakup[index]?.amount?.message}</p>
                                        )}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => removeTax(index)}
                                        className="rounded-md p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                                        aria-label={`Remove tax row ${index + 1}`}
                                    >
                                        <Trash2 size={14} aria-hidden="true" />
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                    <datalist id="credit-note-tax-names">
                        {['CGST', 'SGST', 'IGST', 'CESS'].map(name => <option key={name} value={name} />)}
                    </datalist>
                    {taxFields.length > 0 && taxSumMismatch && (
                        <p role="status" className="mt-2 text-[10px] font-bold text-amber-600">
                            Tax rows add up to {taxRowsSum.toFixed(2)} — adjust to match the tax amount ({Number(watchedTaxAmount || 0).toFixed(2)}).
                        </p>
                    )}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50/60 px-4 py-3">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Computed total (read-only)</span>
                    <span className="text-sm font-black tabular-nums text-slate-900">{formatCurrency(totalAmount)}</span>
                </div>

                {selectedInvoice && outstanding !== null && (
                    <div className={`mt-3 flex items-start gap-2 rounded-md border px-3 py-2 ${exceedsOutstanding ? 'border-rose-200 bg-rose-50' : 'border-sky-200 bg-sky-50'}`}>
                        {exceedsOutstanding ? (
                            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-rose-500" aria-hidden="true" />
                        ) : (
                            <Info size={14} className="mt-0.5 shrink-0 text-sky-500" aria-hidden="true" />
                        )}
                        <p className={`text-[11px] font-bold ${exceedsOutstanding ? 'text-rose-700' : 'text-sky-700'}`} role={exceedsOutstanding ? 'alert' : undefined}>
                            {selectedInvoice.invoiceNumber} outstanding: {formatCurrency(outstanding)}.
                            {exceedsOutstanding
                                ? ' The credit note total exceeds the outstanding balance.'
                                : ' The credit note total fits within the outstanding balance.'}
                        </p>
                    </div>
                )}
            </section>

            <section className="ent-card p-5">
                <h2 className="mb-4 text-xs font-black uppercase tracking-widest text-slate-900">Notes</h2>
                <div className="ent-form-group">
                    <label htmlFor="credit-note-notes" className="ent-label">Internal notes</label>
                    <textarea
                        id="credit-note-notes"
                        className={`ent-input min-h-[80px] ${errors.notes ? 'ent-input-error' : ''}`}
                        maxLength={2000}
                        aria-invalid={!!errors.notes}
                        aria-describedby={errors.notes ? 'credit-note-notes-error' : undefined}
                        {...register('notes')}
                    />
                    {errors.notes && (
                        <p id="credit-note-notes-error" role="alert" className="text-[10px] font-bold text-rose-600">{errors.notes.message}</p>
                    )}
                </div>
                {selectedClient && !watchedInvoiceId && (
                    <p className="mt-2 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                        Client: {selectedClient.name}
                    </p>
                )}
            </section>

            <div className="flex flex-wrap justify-end gap-2">
                <button type="button" onClick={onCancel} className="ent-button-secondary" disabled={isSubmitting}>Cancel</button>
                <button type="submit" className="ent-button-primary" disabled={isSubmitting || exceedsOutstanding}>
                    {isSubmitting ? 'Saving…' : submitLabel || (initialData ? 'Save changes' : 'Create credit note')}
                </button>
            </div>
        </form>
    );
}

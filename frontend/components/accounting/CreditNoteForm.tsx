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
import { CustomSelect } from '@/components/ui/CustomSelect';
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
                <h2 className="mb-4 text-[14px] font-semibold text-[#0f172a]">Document details</h2>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="ent-form-group md:col-span-2">
                        <Controller
                            control={control}
                            name="invoiceId"
                            render={({ field }) => (
                                <CustomSelect
                                    label="Invoice (optional)"
                                    options={[
                                        { label: 'No invoice (standalone credit note)', value: '' },
                                        ...invoiceOptions.map(inv => ({
                                            label: `${inv.invoiceNumber} · ${inv.client?.name || 'Client'}`,
                                            value: inv.id,
                                            description: `Outstanding ${formatCurrency(Number(inv.total) - Number(inv.paidAmount))}`,
                                        })),
                                    ]}
                                    value={field.value}
                                    onChange={field.onChange}
                                    ariaLabel="Invoice"
                                />
                            )}
                        />
                        <p className="text-[11.5px] text-[#64748b]">
                            Only sent, partial, or paid invoices can receive a credit note.
                            {invoiceTotal > invoiceOptions.length ? ` Showing ${invoiceOptions.length} of ${invoiceTotal} invoices.` : ''}
                        </p>
                        {pickerError && (
                            <p role="alert" className="text-[12px] font-medium text-[#c2410c]">{pickerError}</p>
                        )}
                    </div>

                    {!watchedInvoiceId && (
                        <div className="ent-form-group">
                            <Controller
                                control={control}
                                name="clientId"
                                render={({ field }) => (
                                    <CustomSelect
                                        label="Client (optional)"
                                        options={[
                                            { label: 'Select client…', value: '' },
                                            ...clients.map(client => ({ label: client.name, value: client.id })),
                                        ]}
                                        value={field.value}
                                        onChange={field.onChange}
                                        ariaLabel="Client"
                                    />
                                )}
                            />
                        </div>
                    )}

                    <div className="ent-form-group">
                        <label htmlFor="credit-note-date" className="ent-label">
                            Credit note date <span className="text-[#be123c]" aria-hidden="true">*</span>
                        </label>
                        <input
                            id="credit-note-date"
                            type="date"
                            className={`ent-input tabular-nums ${errors.creditNoteDate ? 'ent-input-error' : ''}`}
                            aria-required="true"
                            aria-invalid={!!errors.creditNoteDate}
                            aria-describedby={errors.creditNoteDate ? 'credit-note-date-error' : undefined}
                            {...register('creditNoteDate')}
                        />
                        {errors.creditNoteDate && (
                            <p id="credit-note-date-error" role="alert" className="text-[11.5px] font-medium text-[#be123c]">{errors.creditNoteDate.message}</p>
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
                            Reason <span className="text-[#be123c]" aria-hidden="true">*</span>
                        </label>
                        <input
                            id="credit-note-reason"
                            type="text"
                            className={`ent-input ${errors.reason ? 'ent-input-error' : ''}`}
                            placeholder="e.g. Returned goods or rate correction"
                            maxLength={500}
                            aria-required="true"
                            aria-invalid={!!errors.reason}
                            aria-describedby={errors.reason ? 'credit-note-reason-error' : undefined}
                            {...register('reason')}
                        />
                        {errors.reason && (
                            <p id="credit-note-reason-error" role="alert" className="text-[11.5px] font-medium text-[#be123c]">{errors.reason.message}</p>
                        )}
                    </div>
                </div>
            </section>

            <section className="ent-card p-5">
                <h2 className="mb-4 text-[14px] font-semibold text-[#0f172a]">Amounts &amp; taxes</h2>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="ent-form-group">
                        <label htmlFor="credit-note-amount" className="ent-label">
                            Taxable amount <span className="text-[#be123c]" aria-hidden="true">*</span>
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
                            <p id="credit-note-amount-error" role="alert" className="text-[11.5px] font-medium text-[#be123c]">{errors.amount.message}</p>
                        )}
                    </div>

                    <div className="ent-form-group">
                        <label htmlFor="credit-note-tax-amount" className="ent-label">
                            Total tax <span className="text-[#be123c]" aria-hidden="true">*</span>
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
                            <p id="credit-note-tax-amount-error" role="alert" className="text-[11.5px] font-medium text-[#be123c]">{errors.taxAmount.message}</p>
                        ) : (
                            <p id="credit-note-tax-amount-help" className="text-[11.5px] text-[#64748b]">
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
                            className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                        >
                            <Plus size={12} aria-hidden="true" /> Add tax row
                        </button>
                    </div>
                    {taxFields.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-slate-900/[0.12] bg-white/50 px-4 py-3 text-[12px] text-[#64748b]">
                            No tax rows added. Total tax should remain 0 unless a tax breakup is provided.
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
                                            <p role="alert" className="text-[11.5px] font-medium text-[#be123c]">{errors.taxBreakup[index]?.name?.message}</p>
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
                                            <p role="alert" className="text-[11.5px] font-medium text-[#be123c]">{errors.taxBreakup[index]?.amount?.message}</p>
                                        )}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => removeTax(index)}
                                        className="w-9 h-9 rounded-lg text-[#64748b] transition-colors hover:bg-[#fdecec] hover:text-[#be123c] inline-flex items-center justify-center shrink-0"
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
                        <p role="status" className="mt-2 text-[12px] font-medium text-[#c2410c]">
                            Tax rows add up to {taxRowsSum.toFixed(2)} — adjust to match total tax ({Number(watchedTaxAmount || 0).toFixed(2)}).
                        </p>
                    )}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl ent-hero-tint border border-white px-4 py-3.5">
                    <span className="text-[12.5px] font-medium text-[#475569]">Total credit amount</span>
                    <span className="text-[18px] font-semibold tabular-nums text-[#0f172a]">{formatCurrency(totalAmount)}</span>
                </div>

                {selectedInvoice && outstanding !== null && (
                    <div className={`mt-3 flex items-start gap-2 rounded-xl border px-4 py-2.5 ${exceedsOutstanding ? 'border-[#be123c]/20 bg-[#fdecec]' : 'border-[#1d4ed8]/15 bg-[#e8f2ff]'}`}>
                        {exceedsOutstanding ? (
                            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-[#be123c]" aria-hidden="true" />
                        ) : (
                            <Info size={14} className="mt-0.5 shrink-0 text-[#1d4ed8]" aria-hidden="true" />
                        )}
                        <p className={`text-[12px] font-medium ${exceedsOutstanding ? 'text-[#be123c]' : 'text-[#1d4ed8]'}`} role={exceedsOutstanding ? 'alert' : undefined}>
                            {selectedInvoice.invoiceNumber} outstanding: {formatCurrency(outstanding)}.
                            {exceedsOutstanding
                                ? ' The credit note total exceeds the outstanding balance.'
                                : ' The credit note total fits within the outstanding balance.'}
                        </p>
                    </div>
                )}
            </section>

            <section className="ent-card p-5">
                <h2 className="mb-3 text-[14px] font-semibold text-[#0f172a]">Notes</h2>
                <div className="ent-form-group">
                    <label htmlFor="credit-note-notes" className="ent-label">Internal notes</label>
                    <textarea
                        id="credit-note-notes"
                        className={`ent-textarea min-h-[84px] ${errors.notes ? 'ent-input-error' : ''}`}
                        maxLength={2000}
                        aria-invalid={!!errors.notes}
                        aria-describedby={errors.notes ? 'credit-note-notes-error' : undefined}
                        {...register('notes')}
                    />
                    {errors.notes && (
                        <p id="credit-note-notes-error" role="alert" className="text-[11.5px] font-medium text-[#be123c]">{errors.notes.message}</p>
                    )}
                </div>
                {selectedClient && !watchedInvoiceId && (
                    <p className="mt-2 text-[12px] text-[#64748b]">
                        Client: {selectedClient.name}
                    </p>
                )}
            </section>

            <div className="flex flex-wrap justify-end gap-2">
                <button type="button" onClick={onCancel} className="btn-secondary whitespace-nowrap" disabled={isSubmitting}>Cancel</button>
                <button type="submit" className="btn-primary whitespace-nowrap" disabled={isSubmitting || exceedsOutstanding}>
                    {isSubmitting ? 'Saving…' : submitLabel || (initialData ? 'Save changes' : 'Create credit note')}
                </button>
            </div>
        </form>
    );
}

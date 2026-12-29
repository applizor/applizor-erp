'use client';

import { useState, useEffect } from 'react';
import { useForm, useFieldArray, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Plus, Trash2, Calculator, Calendar, DollarSign, User, ShieldCheck, FileType, FileCode2 } from 'lucide-react';
import { useCurrency } from '@/context/CurrencyContext';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MultiSelect } from '@/components/ui/MultiSelect';
import api from '@/lib/api';
import { currencyLabel } from '@/lib/format';

const itemSchema = z.object({
    description: z.string().min(1, 'Description required'),
    quantity: z.number().min(0.01, 'Min 0.01'),
    unit: z.string().optional(),
    rate: z.number().min(0, 'Min 0'),
    taxRateIds: z.array(z.string()).default([]),
    hsnSacCode: z.string().optional(),
    discount: z.number().min(0).max(100).default(0),
});

const invoiceSchema = z.object({
    type: z.enum(['invoice', 'quotation', 'proforma']),
    clientId: z.string().min(1, 'Client selection required'),
    projectId: z.string().optional(),
    invoiceDate: z.string(),
    dueDate: z.string(),
    currency: z.string(),
    notes: z.string().optional(),
    terms: z.string().optional(),
    items: z.array(itemSchema).min(1, 'At least one line item required'),
    discount: z.number().min(0).default(0),
    isRecurring: z.boolean().default(false),
    recurringInterval: z.string().optional(),
    recurringStartDate: z.string().optional(),
    recurringEndDate: z.string().optional(),
    includeBankDetails: z.boolean().default(true),
    customPaymentUrl: z.string().optional(),
    isTaxInclusive: z.boolean().default(false),
});

type InvoiceFormValues = z.infer<typeof invoiceSchema>;

interface InvoiceFormProps {
    initialData?: any;
    clients: any[];
    onSubmit: (data: InvoiceFormValues) => void;
    loading?: boolean;
}

export function InvoiceForm({ initialData, clients, onSubmit, loading }: InvoiceFormProps) {
    const { currency: globalCurrency, formatCurrency } = useCurrency();

    const [projects, setProjects] = useState<any[]>([]);
    const [loadingProjects, setLoadingProjects] = useState(false);
    const [exchangeRate, setExchangeRate] = useState(initialData?.exchangeRate || 1.0);
    const [loadingExchangeRate, setLoadingExchangeRate] = useState(false);

    const {
        register,
        control,
        handleSubmit,
        watch,
        setValue,
        formState: { errors },
    } = useForm<InvoiceFormValues>({
        resolver: zodResolver(invoiceSchema),
        defaultValues: initialData ? {
            ...initialData,
            customPaymentUrl: initialData.customPaymentUrl || '',
            isTaxInclusive: initialData.isTaxInclusive || false,
        } : {
            type: 'invoice',
            clientId: '',
            projectId: '',
            invoiceDate: new Date().toISOString().split('T')[0],
            dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
            currency: globalCurrency || 'USD',
            items: [{ description: '', quantity: 1, rate: 0, taxRateIds: [], discount: 0, hsnSacCode: '' }],
            discount: 0,
            includeBankDetails: true,
            customPaymentUrl: '',
            isTaxInclusive: false,
        },
    });

    const watchCurrency = watch('currency') || globalCurrency || 'USD';

    const formatInvoiceCurrency = (amount: number | string | null | undefined) => {
        if (amount === null || amount === undefined || amount === '') return `${watchCurrency} 0.00`;
        const num = Number(amount);
        if (isNaN(num)) return `${watchCurrency} 0.00`;

        return new Intl.NumberFormat(watchCurrency === 'INR' ? 'en-IN' : 'en-US', {
            style: 'currency',
            currency: watchCurrency,
            minimumFractionDigits: 2
        }).format(num);
    };

    useEffect(() => {
        if (!globalCurrency) return;
        if (watchCurrency === globalCurrency) {
            setExchangeRate(1.0);
            return;
        }

        setLoadingExchangeRate(true);
        api.post('/currencies/convert', {
            amount: 1,
            from: watchCurrency,
            to: globalCurrency
        })
        .then(res => {
            if (res.data?.rate) {
                setExchangeRate(Number(res.data.rate));
            }
        })
        .catch(err => {
            console.error('Failed to resolve dynamic exchange rate:', err);
            setExchangeRate(1.0);
        })
        .finally(() => setLoadingExchangeRate(false));
    }, [watchCurrency, globalCurrency]);

    const handleFormSubmit = (values: InvoiceFormValues) => {
        const calculatedBaseCurrencyAmount = totals.total * exchangeRate;
        onSubmit({
            ...values,
            exchangeRate,
            baseCurrencyAmount: calculatedBaseCurrencyAmount
        } as any);
    };

    const watchClientId = watch('clientId');

    useEffect(() => {
        if (watchClientId) {
            setLoadingProjects(true);
            const client = clients.find(c => c.id === watchClientId);
            if (client?.currency) setValue('currency', client.currency);
            else if (globalCurrency) setValue('currency', globalCurrency);

            api.get('/projects', { params: { clientId: watchClientId } })
                .then(res => {
                    const data = res.data;
                    const projectList = Array.isArray(data) ? data : (data.projects || []);
                    setProjects(projectList);
                })
                .catch(err => console.error('Failed to fetch projects', err))
                .finally(() => setLoadingProjects(false));
        } else {
            setProjects([]);
        }
    }, [watchClientId, clients, globalCurrency, setValue]);

    const [taxRates, setTaxRates] = useState<any[]>([]);
    const [unitTypes, setUnitTypes] = useState<any[]>([]);
    const [services, setServices] = useState<any[]>([]);

    useEffect(() => {
        const fetchSettings = async () => {
            try {
                const [taxesRes, unitsRes, servicesRes] = await Promise.all([
                    api.get('/settings/taxes'),
                    api.get('/settings/units'),
                    api.get('/services')
                ]);

                setTaxRates(taxesRes.data);
                setUnitTypes(unitsRes.data);
                setServices(servicesRes.data || []);
            } catch (error) {
                console.error('Failed to fetch invoice settings', error);
            }
        };
        fetchSettings();
    }, []);

    const { fields, append, remove } = useFieldArray({
        control,
        name: 'items',
    });

    const watchItems = watch('items');
    const watchDiscount = watch('discount');
    const watchType = watch('type');
    const watchIsTaxInclusive = watch('isTaxInclusive') || false;

    const calculateTotals = () => {
        let subtotal = 0;
        let totalTax = 0;
        let totalItemDiscount = 0;
        const taxBreakdown: Record<string, number> = {};

        watchItems.forEach((item: any) => {
            const quantity = Number(item.quantity || 0);
            const rate = Number(item.rate || 0);
            const grossAmount = quantity * rate;
            const discountPercentage = Number(item.discount || 0);
            const discountAmount = grossAmount * (discountPercentage / 100);
            const netInclusive = grossAmount - discountAmount;

            let totalTaxPercent = 0;
            (item.taxRateIds || []).forEach((taxId: string) => {
                const taxConfig = taxRates.find(t => t.id === taxId);
                if (taxConfig) totalTaxPercent += Number(taxConfig.percentage || 0);
            });

            let taxableAmount = 0;
            let itemTax = 0;
            let baseGross = 0;
            let baseDiscount = 0;

            if (watchIsTaxInclusive && totalTaxPercent > 0) {
                taxableAmount = netInclusive / (1 + totalTaxPercent / 100);
                itemTax = netInclusive - taxableAmount;
                baseGross = grossAmount / (1 + totalTaxPercent / 100);
                baseDiscount = baseGross * (discountPercentage / 100);

                (item.taxRateIds || []).forEach((taxId: string) => {
                    const taxConfig = taxRates.find(t => t.id === taxId);
                    if (taxConfig) {
                        const taxAmount = taxableAmount * (Number(taxConfig.percentage) / 100);
                        const key = `${taxConfig.name} @${Number(taxConfig.percentage)}%`;
                        taxBreakdown[key] = (taxBreakdown[key] || 0) + taxAmount;
                    }
                });
            } else {
                taxableAmount = grossAmount - discountAmount;
                baseGross = grossAmount;
                baseDiscount = discountAmount;

                (item.taxRateIds || []).forEach((taxId: string) => {
                    const taxConfig = taxRates.find(t => t.id === taxId);
                    if (taxConfig) {
                        const taxAmount = taxableAmount * (Number(taxConfig.percentage) / 100);
                        itemTax += taxAmount;
                        const key = `${taxConfig.name} @${Number(taxConfig.percentage)}%`;
                        taxBreakdown[key] = (taxBreakdown[key] || 0) + taxAmount;
                    }
                });
            }

            subtotal += baseGross;
            totalTax += itemTax;
            totalItemDiscount += baseDiscount;
        });

        const total = watchIsTaxInclusive
            ? (subtotal - totalItemDiscount + totalTax - (watchDiscount || 0))
            : (subtotal + totalTax - totalItemDiscount - (watchDiscount || 0));
        return { subtotal, totalTax, totalItemDiscount, total, taxBreakdown };
    };

    const totals = calculateTotals();

    return (
        <form onSubmit={handleSubmit(handleFormSubmit)} className="space-y-6">
            {/* Primary Configuration Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {/* Document & Client */}
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label flex items-center gap-1.5">
                            <FileType className="w-3.5 h-3.5 text-[#64748b]" aria-hidden="true" />
                            Document type
                        </label>
                        <Controller
                            name="type"
                            control={control}
                            render={({ field }) => (
                                <CustomSelect
                                    options={[
                                        { label: 'Tax invoice', value: 'invoice' },
                                        { label: 'Quotation', value: 'quotation' },
                                        { label: 'Proforma invoice', value: 'proforma' }
                                    ]}
                                    value={field.value}
                                    onChange={field.onChange}
                                    searchable={false}
                                    className="w-full"
                                    ariaLabel="Document type"
                                />
                            )}
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label flex items-center gap-1.5">
                            <User className="w-3.5 h-3.5 text-[#64748b]" aria-hidden="true" />
                            Client
                        </label>
                        <Controller
                            name="clientId"
                            control={control}
                            render={({ field }) => (
                                <CustomSelect
                                    options={clients.map(client => ({
                                        label: `${client.name}${client.email ? ` (${client.email})` : ''}`,
                                        value: client.id,
                                        description: client.companyName
                                    }))}
                                    value={field.value}
                                    onChange={field.onChange}
                                    placeholder="Select a client…"
                                    error={errors.clientId?.message}
                                    className="w-full"
                                    ariaLabel="Client"
                                />
                            )}
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label flex items-center gap-1.5">
                            <FileCode2 className="w-3.5 h-3.5 text-[#64748b]" aria-hidden="true" />
                            Project (optional)
                        </label>
                        <Controller
                            name="projectId"
                            control={control}
                            render={({ field }) => (
                                <CustomSelect
                                    options={projects.map(p => ({ label: p.name, value: p.id }))}
                                    value={field.value}
                                    onChange={field.onChange}
                                    placeholder="No specific project"
                                    disabled={!watchClientId || loadingProjects}
                                    className="w-full"
                                    ariaLabel="Project"
                                />
                            )}
                        />
                    </div>
                </div>

                {/* Dates */}
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label htmlFor="invoice-issue-date" className="ent-label flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-[#64748b]" aria-hidden="true" />
                            Issue date
                        </label>
                        <input
                            id="invoice-issue-date"
                            type="date"
                            {...register('invoiceDate')}
                            className="ent-input tabular-nums"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label htmlFor="invoice-due-date" className="ent-label flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-[#64748b]" aria-hidden="true" />
                            Due date
                        </label>
                        <input
                            id="invoice-due-date"
                            type="date"
                            {...register('dueDate')}
                            className="ent-input tabular-nums"
                        />
                    </div>
                </div>

                {/* Currency & Schedule */}
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label flex items-center gap-1.5">
                            <DollarSign className="w-3.5 h-3.5 text-[#64748b]" aria-hidden="true" />
                            Currency
                        </label>
                        <Controller
                            name="currency"
                            control={control}
                            render={({ field }) => (
                                <CustomSelect
                                    options={[
                                        { label: currencyLabel('INR'), value: 'INR' },
                                        { label: 'USD ($)', value: 'USD' },
                                        { label: 'EUR (€)', value: 'EUR' },
                                        { label: 'GBP (£)', value: 'GBP' },
                                        { label: 'AED (د.إ)', value: 'AED' }
                                    ]}
                                    value={field.value}
                                    onChange={field.onChange}
                                    className="w-full"
                                    ariaLabel="Currency"
                                />
                            )}
                        />
                    </div>

                    <label
                        htmlFor="includeBankDetails"
                        className="flex items-center gap-2.5 bg-white/70 border border-slate-900/[0.08] rounded-xl px-3.5 py-2.5 cursor-pointer select-none hover:bg-white transition-colors"
                    >
                        <input
                            type="checkbox"
                            id="includeBankDetails"
                            {...register('includeBankDetails')}
                            className="w-4 h-4 rounded border-slate-300 text-[#111827] focus:ring-slate-900/20 cursor-pointer"
                        />
                        <span className="text-[12.5px] font-medium text-[#334155]">
                            Include bank details on invoice
                        </span>
                    </label>

                    {watchType === 'invoice' && (
                        <div className="p-3.5 bg-white/70 rounded-xl border border-slate-900/[0.08] flex flex-col gap-2.5">
                            <label htmlFor="isRecurring" className="flex items-center gap-2.5 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    id="isRecurring"
                                    {...register('isRecurring')}
                                    className="w-4 h-4 rounded border-slate-300 text-[#111827] focus:ring-slate-900/20 cursor-pointer"
                                />
                                <span className="text-[12.5px] font-medium text-[#0f172a]">
                                    Recurring invoice schedule
                                </span>
                            </label>

                            {watch('isRecurring') && (
                                <div className="space-y-2.5 pt-1">
                                    <Controller
                                        name="recurringInterval"
                                        control={control}
                                        render={({ field }) => (
                                            <CustomSelect
                                                options={[
                                                    { label: 'Monthly', value: 'monthly' },
                                                    { label: 'Weekly', value: 'weekly' },
                                                    { label: 'Quarterly', value: 'quarterly' },
                                                    { label: 'Yearly', value: 'yearly' }
                                                ]}
                                                value={field.value}
                                                onChange={field.onChange}
                                                searchable={false}
                                                className="w-full"
                                                ariaLabel="Recurring interval"
                                            />
                                        )}
                                    />
                                    <div className="grid grid-cols-2 gap-2">
                                        <div>
                                            <label htmlFor="recurring-start" className="ent-label mb-1">Start date</label>
                                            <input
                                                id="recurring-start"
                                                type="date"
                                                {...register('recurringStartDate')}
                                                className="ent-input h-9 text-[12px] tabular-nums"
                                            />
                                        </div>
                                        <div>
                                            <label htmlFor="recurring-end" className="ent-label mb-1">End date (opt.)</label>
                                            <input
                                                id="recurring-end"
                                                type="date"
                                                {...register('recurringEndDate')}
                                                className="ent-input h-9 text-[12px] tabular-nums"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* Line Items Table */}
            <div className="ent-card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex flex-wrap justify-between items-center gap-3">
                    <div className="flex items-center gap-2.5">
                        <span className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                            <Calculator size={15} aria-hidden="true" />
                        </span>
                        <h3 className="text-[14px] font-semibold text-[#0f172a]">Line items</h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                        <label className="inline-flex items-center gap-2 text-[12px] font-medium text-[#334155] cursor-pointer select-none px-3 h-8 bg-white/90 hover:bg-white rounded-full border border-slate-900/[0.08] transition-colors">
                            <input
                                type="checkbox"
                                {...register('isTaxInclusive')}
                                className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20 w-3.5 h-3.5 cursor-pointer"
                            />
                            <span>Tax inclusive</span>
                        </label>
                        <button
                            type="button"
                            onClick={() => append({ description: '', quantity: 1, rate: 0, taxRateIds: [], discount: 0, hsnSacCode: '' })}
                            className="btn-secondary h-8 px-3.5 text-[12px] gap-1.5 whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" /> Add item
                        </button>
                    </div>
                </div>

                <div className="ent-table-container">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th className="text-left min-w-[200px]">Description</th>
                                <th className="text-left w-24">UoM</th>
                                <th className="text-center w-24">Qty</th>
                                <th className="text-right w-28">
                                    Rate {watchIsTaxInclusive && <span className="text-[10.5px] text-[#15803d] font-medium">(incl. tax)</span>}
                                </th>
                                <th className="text-center w-24">Disc %</th>
                                <th className="text-center w-28">HSN/SAC</th>
                                <th className="text-left w-36">Taxes</th>
                                <th className="text-right w-32">Amount</th>
                                <th className="w-12"></th>
                            </tr>
                        </thead>
                        <tbody>
                            {fields.map((field, index) => (
                                <tr key={field.id} className="group">
                                    <td>
                                        <input
                                            {...register(`items.${index}.description`)}
                                            list={`services-list-${index}`}
                                            placeholder="Item or service description…"
                                            className="ent-input h-9 text-[12.5px]"
                                        />
                                        <datalist id={`services-list-${index}`}>
                                            {services.map((s: any) => (
                                                <option key={s.id} value={s.name}>
                                                    {s.category} - {s.description || ''}
                                                </option>
                                            ))}
                                        </datalist>
                                        {errors.items?.[index]?.description && (
                                            <span className="text-[11px] font-medium text-[#be123c] block mt-1">{errors.items[index]?.description?.message}</span>
                                        )}
                                    </td>
                                    <td>
                                        <Controller
                                            name={`items.${index}.unit`}
                                            control={control}
                                            render={({ field }) => (
                                                <CustomSelect
                                                    options={unitTypes.map(u => ({ label: `${u.name} (${u.symbol})`, value: u.symbol }))}
                                                    value={field.value}
                                                    onChange={field.onChange}
                                                    placeholder="—"
                                                    className="w-full"
                                                    align="right"
                                                    ariaLabel={`Unit for item ${index + 1}`}
                                                />
                                            )}
                                        />
                                    </td>
                                    <td>
                                        <input
                                            type="number"
                                            step="any"
                                            {...register(`items.${index}.quantity`, { valueAsNumber: true })}
                                            className="ent-input h-9 text-center tabular-nums"
                                        />
                                    </td>
                                    <td>
                                        <input
                                            type="number"
                                            step="any"
                                            {...register(`items.${index}.rate`, { valueAsNumber: true })}
                                            className="ent-input h-9 text-right tabular-nums"
                                        />
                                    </td>
                                    <td>
                                        <input
                                            type="number"
                                            step="any"
                                            {...register(`items.${index}.discount`, { valueAsNumber: true })}
                                            className="ent-input h-9 text-center text-[#be123c] tabular-nums"
                                            placeholder="0"
                                        />
                                    </td>
                                    <td>
                                        <input
                                            type="text"
                                            {...register(`items.${index}.hsnSacCode`)}
                                            className="ent-input h-9 text-center font-mono text-[12px]"
                                            placeholder="Code"
                                        />
                                    </td>
                                    <td>
                                        <Controller
                                            name={`items.${index}.taxRateIds`}
                                            control={control}
                                            render={({ field }) => (
                                                <MultiSelect
                                                    options={taxRates.map(t => ({
                                                        label: `${t.name} (${Number(t.percentage)}%)`,
                                                        value: t.id,
                                                        description: `Rate: ${Number(t.percentage)}%`
                                                    }))}
                                                    value={field.value || []}
                                                    onChange={field.onChange}
                                                    placeholder="0%"
                                                    className="w-full"
                                                    align="right"
                                                />
                                            )}
                                        />
                                    </td>
                                    <td className="text-right text-[13px] font-semibold text-[#0f172a] tabular-nums">
                                        {formatInvoiceCurrency(((watchItems[index]?.quantity || 0) * (watchItems[index]?.rate || 0)) * (1 - (watchItems[index]?.discount || 0) / 100))}
                                    </td>
                                    <td className="text-center">
                                        {fields.length > 1 && (
                                            <button
                                                type="button"
                                                onClick={() => remove(index)}
                                                className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors opacity-60 group-hover:opacity-100"
                                                aria-label={`Remove line item ${index + 1}`}
                                            >
                                                <Trash2 size={14} aria-hidden="true" />
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                {/* Notes & Terms */}
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label htmlFor="invoice-payment-url" className="ent-label">
                            Payment link (optional)
                        </label>
                        <input
                            id="invoice-payment-url"
                            type="text"
                            {...register('customPaymentUrl')}
                            className="ent-input"
                            placeholder="https://pay.example.com/your-payment-link"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label htmlFor="invoice-notes" className="ent-label">
                            Notes
                        </label>
                        <textarea
                            id="invoice-notes"
                            {...register('notes')}
                            rows={3}
                            className="ent-textarea min-h-[96px]"
                            placeholder="Notes or instructions visible to the client…"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label htmlFor="invoice-terms" className="ent-label">
                            Terms &amp; conditions
                        </label>
                        <textarea
                            id="invoice-terms"
                            {...register('terms')}
                            rows={3}
                            className="ent-textarea min-h-[96px]"
                            placeholder="Payment terms, late fees, or statutory conditions…"
                        />
                    </div>
                </div>

                {/* Totals Summary Card */}
                <div className="ent-card ent-hero-tint p-6 flex flex-col justify-between gap-5">
                    <div className="space-y-2.5 border-b border-slate-900/[0.08] pb-5 tabular-nums">
                        <div className="flex justify-between items-center text-[13px]">
                            <span className="text-[#475569]">
                                {watchIsTaxInclusive ? 'Subtotal (taxable)' : 'Subtotal'}
                            </span>
                            <span className="font-semibold text-[#0f172a]">{formatInvoiceCurrency(totals.subtotal)}</span>
                        </div>
                        <div className="flex justify-between items-center text-[13px]">
                            <span className="text-[#475569]">Item discounts</span>
                            <span className="font-semibold text-[#be123c]">-{formatInvoiceCurrency(totals.totalItemDiscount)}</span>
                        </div>
                        <div className="flex justify-between items-center text-[13px]">
                            <span className="text-[#475569]">Total tax</span>
                            <span className="font-semibold text-[#15803d]">+{formatInvoiceCurrency(totals.totalTax)}</span>
                        </div>
                        {Object.keys(totals.taxBreakdown).length > 0 && (
                            <div className="bg-[#e6f7ee]/65 rounded-xl px-3 py-2 space-y-1">
                                {Object.entries(totals.taxBreakdown).map(([name, amount]) => (
                                    <div key={name} className="flex justify-between text-[11.5px] font-medium text-[#15803d]">
                                        <span>{name}</span>
                                        <span>{formatInvoiceCurrency(amount)}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                        <div className="flex justify-between items-center gap-4 pt-1">
                            <label htmlFor="invoice-additional-discount" className="text-[13px] text-[#475569]">
                                Additional discount
                            </label>
                            <div className="w-28 relative">
                                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[12px] text-[#64748b]">-</span>
                                <input
                                    id="invoice-additional-discount"
                                    type="number"
                                    {...register('discount', { valueAsNumber: true })}
                                    className="ent-input h-8 pl-5 pr-2.5 text-right text-[12.5px] font-semibold text-[#be123c] tabular-nums"
                                />
                            </div>
                        </div>
                    </div>

                    <div className="space-y-3">
                        <div className="flex flex-wrap justify-between items-end gap-3">
                            <div>
                                <p className="text-[12px] font-medium text-[#64748b]">Total amount</p>
                                <h2 className="text-[28px] font-semibold tracking-[-0.025em] text-[#0f172a] tabular-nums leading-tight mt-0.5">
                                    {formatInvoiceCurrency(totals.total)}
                                </h2>
                            </div>
                            <span className="ent-badge ent-badge-neutral">
                                Billed in {watchCurrency}
                            </span>
                        </div>
                        {watchCurrency !== globalCurrency && (
                            <div className="rounded-xl bg-white/75 border border-white px-3.5 py-2.5 text-[12px] text-[#475569] space-y-0.5">
                                <p className="tabular-nums">
                                    {loadingExchangeRate
                                        ? 'Checking exchange rate…'
                                        : `Exchange rate: 1 ${watchCurrency} = ${exchangeRate} ${globalCurrency}`}
                                </p>
                                <p className="tabular-nums">
                                    Base currency equivalent:{' '}
                                    <span className="font-semibold text-[#15803d]">
                                        {formatCurrency(totals.total * exchangeRate)}
                                    </span>
                                </p>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Form Actions */}
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-900/[0.06]">
                <button
                    type="button"
                    onClick={() => window.history.back()}
                    className="btn-secondary whitespace-nowrap"
                >
                    Cancel
                </button>
                <button
                    type="submit"
                    disabled={loading}
                    className="btn-primary gap-2 whitespace-nowrap"
                >
                    {loading ? <LoadingSpinner size="sm" /> : (
                        <>
                            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                            {initialData
                                ? `Save ${watchType === 'quotation' ? 'quotation' : watchType === 'proforma' ? 'proforma' : 'invoice'}`
                                : `Create ${watchType === 'quotation' ? 'quotation' : watchType === 'proforma' ? 'proforma' : 'invoice'}`}
                        </>
                    )}
                </button>
            </div>
        </form>
    );
}

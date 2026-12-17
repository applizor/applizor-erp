'use client';

import { useState, useEffect } from 'react';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Plus, Trash2, Calculator, Info, Calendar, DollarSign, User, ShieldCheck, FileType, FileCode2 } from 'lucide-react';
import { useCurrency } from '@/context/CurrencyContext';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CurrencySelect } from '@/components/ui/CurrencySelect';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { Controller } from 'react-hook-form';
import api from '@/lib/api';
import { useTheme } from '@/context/ThemeContext';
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
    projectId: z.string().optional(), // Optional Project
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
    const { theme } = useTheme();
    const isGlass = theme !== 'default';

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

    // Format local invoice currency helper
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

    // Load dynamic exchange rates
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

    // Fetch Projects when Client Changes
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

    // Fetch Tax Rates and Units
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
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {/* Meta Configuration */}
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-1.5 mb-2">
                            <FileType className="w-3 h-3" />
                            Protocol Type
                        </label>
                        <Controller
                            name="type"
                            control={control}
                            render={({ field }) => (
                                <CustomSelect
                                    options={[
                                        { label: 'Standard Tax Invoice', value: 'invoice' },
                                        { label: 'Commercial Quotation', value: 'quotation' },
                                        { label: 'Proforma Memorandum', value: 'proforma' }
                                    ]}
                                    value={field.value}
                                    onChange={field.onChange}
                                    className="w-full"
                                />
                            )}
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-1.5 mb-2">
                            <User className="w-3 h-3" />
                            Consignee Entity
                        </label>
                        <Controller
                            name="clientId"
                            control={control}
                            render={({ field }) => (
                                <CustomSelect
                                    options={clients.map(client => ({
                                        label: `${client.name} ${client.email ? `(${client.email})` : ''}`,
                                        value: client.id,
                                        description: client.companyName
                                    }))}
                                    value={field.value}
                                    onChange={field.onChange}
                                    placeholder="Select Target Entity..."
                                    error={errors.clientId?.message}
                                    className="w-full"
                                />
                            )}
                        />
                        {errors.clientId && <p className="mt-1 text-[9px] font-black text-rose-500 uppercase tracking-tight">{errors.clientId.message}</p>}
                    </div>

                    {/* Optional Project Selection */}
                    <div className="ent-form-group">
                        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-1.5 mb-2">
                            <FileCode2 className="w-3 h-3" /> {/* Using FileCode2 for Project icon */}
                            Project Reference (Optional)
                        </label>
                        <Controller
                            name="projectId"
                            control={control}
                            render={({ field }) => (
                                <CustomSelect
                                    options={projects.map(p => ({ label: p.name, value: p.id }))}
                                    value={field.value}
                                    onChange={field.onChange}
                                    placeholder="-- No Specific Project --"
                                    disabled={!watchClientId || loadingProjects}
                                    className="w-full"
                                />
                            )}
                        />
                    </div>
                </div>

                {/* Temporal Parameters */}
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-1.5 mb-2">
                            <Calendar className="w-3 h-3" />
                            Origination Date
                        </label>
                        <input
                            type="date"
                            {...register('invoiceDate')}
                            className="ent-input w-full font-bold text-xs"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-1.5 mb-2">
                            <Calendar className="w-3 h-3" />
                            Maturity Deadline
                        </label>
                        <input
                            type="date"
                            {...register('dueDate')}
                            className="ent-input w-full font-bold text-xs"
                        />
                    </div>
                </div>

                {/* Financial Context */}
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-1.5 mb-2">
                            <DollarSign className="w-3 h-3" />
                            Currency Base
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
                                />
                            )}
                        />
                    </div>

                    <div className="ent-form-group">
                        <div className="flex items-center gap-2 mt-6">
                            <input
                                type="checkbox"
                                id="includeBankDetails"
                                {...register('includeBankDetails')}
                                className="w-4 h-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500 cursor-pointer"
                            />
                            <label htmlFor="includeBankDetails" className="text-[10px] font-black text-gray-500 uppercase tracking-widest cursor-pointer select-none">
                                Include Bank Details
                            </label>
                        </div>
                    </div>

                    {/* Automation Logic */}
                    {watchType === 'invoice' && (
                        <div className="p-3 bg-primary-50/50 rounded-lg border border-primary-100/50 flex flex-col gap-2">
                            <div className="flex items-center gap-2">
                                <input
                                    type="checkbox"
                                    id="isRecurring"
                                    {...register('isRecurring')}
                                    className="w-4 h-4 rounded border-primary-300 text-primary-600 focus:ring-primary-500 cursor-pointer"
                                />
                                <label htmlFor="isRecurring" className="text-[10px] font-black text-primary-900 uppercase tracking-widest cursor-pointer">
                                    Enable Automated Cycle
                                </label>
                            </div>

                            {watch('isRecurring') && (
                                <div className="space-y-2 animate-in fade-in slide-in-from-top-1 duration-200">
                                    <Controller
                                        name="recurringInterval"
                                        control={control}
                                        render={({ field }) => (
                                            <CustomSelect
                                                options={[
                                                    { label: 'Monthly Cycle', value: 'monthly' },
                                                    { label: 'Weekly Cycle', value: 'weekly' },
                                                    { label: 'Quarterly Cycle', value: 'quarterly' },
                                                    { label: 'Yearly Cycle', value: 'yearly' }
                                                ]}
                                                value={field.value}
                                                onChange={field.onChange}
                                                className="w-full"
                                            />
                                        )}
                                    />
                                    <div className="grid grid-cols-2 gap-2">
                                        <div>
                                            <label className="text-[9px] font-black text-primary-900 uppercase tracking-widest block mb-1">Start Date</label>
                                            <input
                                                type="date"
                                                {...register('recurringStartDate')}
                                                className="w-full bg-white border-primary-200 rounded py-1 px-2 text-[10px] font-bold text-gray-700 outline-none focus:ring-0 shadow-sm"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-[9px] font-black text-primary-900 uppercase tracking-widest block mb-1">End Date (Opt)</label>
                                            <input
                                                type="date"
                                                {...register('recurringEndDate')}
                                                className="w-full bg-white border-primary-200 rounded py-1 px-2 text-[10px] font-bold text-gray-700 outline-none focus:ring-0 shadow-sm"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* Line Item Architecture */}
            <div className={`border border-gray-100 rounded-lg overflow-hidden bg-white shadow-sm${isGlass ? ' glass-card' : ''}`}>
                <div className="px-4 py-3 bg-gray-50/50 border-b border-gray-100 flex justify-between items-center">
                    <h3 className="text-[10px] font-black text-gray-500 uppercase tracking-[0.2em] flex items-center gap-2">
                        <Calculator className="w-3.5 h-3.5 text-primary-600" />
                        Line Item Breakdown
                    </h3>
                    <div className="flex items-center gap-3">
                        <label className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-gray-600 cursor-pointer select-none px-2.5 py-1 bg-white hover:bg-gray-100 rounded border border-gray-200 transition-colors">
                            <input
                                type="checkbox"
                                {...register('isTaxInclusive')}
                                className="rounded border-gray-300 text-primary-600 focus:ring-primary-500 w-3.5 h-3.5 cursor-pointer"
                            />
                            <span>Tax Inclusive</span>
                        </label>
                        <button
                            type="button"
                            onClick={() => append({ description: '', quantity: 1, rate: 0, taxRateIds: [], discount: 0, hsnSacCode: '' })}
                            className="text-[10px] font-black text-primary-600 hover:text-primary-700 uppercase tracking-widest flex items-center gap-1 transition-all"
                        >
                            <Plus size={14} /> Append Component
                        </button>
                    </div>
                </div>

                <div className="ent-table-container">
                    <table className={`w-full border-collapse${isGlass ? ' glass-table' : ''}`}>
                        <thead>
                            <tr className="bg-gray-50/30 text-left border-b border-gray-50">
                                <th className="px-4 py-2 text-[9px] font-black text-gray-400 uppercase tracking-[0.1em]">Resource Description</th>
                                <th className="px-4 py-2 text-[9px] font-black text-gray-400 uppercase tracking-[0.1em] w-20">UoM</th>
                                <th className="px-4 py-2 text-[9px] font-black text-gray-400 uppercase tracking-[0.1em] w-24">Units</th>
                                <th className="px-4 py-2 text-[9px] font-black text-gray-400 uppercase tracking-[0.1em] w-28">
                                    Unit Rate {watchIsTaxInclusive && <span className="text-primary-600 font-bold lowercase tracking-normal">(incl. tax)</span>}
                                </th>
                                <th className="px-4 py-2 text-[9px] font-black text-gray-400 uppercase tracking-[0.1em] w-24">Disc %</th>
                                <th className="px-4 py-2 text-[9px] font-black text-gray-400 uppercase tracking-[0.1em] w-24">HSN/SAC</th>
                                <th className="px-4 py-2 text-[9px] font-black text-gray-400 uppercase tracking-[0.1em] w-24">Tax Factor %</th>
                                <th className="px-4 py-2 text-[9px] font-black text-gray-400 uppercase tracking-[0.1em] w-32 text-right">Net Value</th>
                                <th className="px-4 py-2 w-10"></th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                            {fields.map((field, index) => (
                                <tr key={field.id} className="group hover:bg-gray-50 transition-colors">
                                    <td className="px-4 py-2">
                                        <input
                                            {...register(`items.${index}.description`)}
                                            list={`services-list-${index}`}
                                            placeholder="Component or service identifier..."
                                            className="w-full border-none bg-transparent focus:ring-0 text-[11px] font-bold placeholder:text-gray-300 placeholder:italic p-0"
                                        />
                                        <datalist id={`services-list-${index}`}>
                                            {services.map((s: any) => (
                                                <option key={s.id} value={s.name}>
                                                    {s.category} - {s.description || ''}
                                                </option>
                                            ))}
                                        </datalist>
                                        {errors.items?.[index]?.description && (
                                            <span className="text-[8px] font-black text-rose-500 uppercase block leading-none mt-1">{errors.items[index]?.description?.message}</span>
                                        )}
                                    </td>
                                    <td className="px-4 py-2">
                                        <Controller
                                            name={`items.${index}.unit`}
                                            control={control}
                                            render={({ field }) => (
                                                <CustomSelect
                                                    options={unitTypes.map(u => ({ label: `${u.name} (${u.symbol})`, value: u.symbol }))}
                                                    value={field.value}
                                                    onChange={field.onChange}
                                                    placeholder="-"
                                                    className="w-full"
                                                    align="right"
                                                />
                                            )}
                                        />
                                    </td>
                                    <td className="px-4 py-2">
                                        <input
                                            type="number"
                                            step="any"
                                            {...register(`items.${index}.quantity`, { valueAsNumber: true })}
                                            className="w-full bg-gray-50/50 border border-transparent focus:border-gray-200 focus:bg-white rounded px-1.5 py-1 text-[11px] font-black text-gray-900 transition-all text-center"
                                        />
                                    </td>
                                    <td className="px-4 py-2">
                                        <input
                                            type="number"
                                            step="any"
                                            {...register(`items.${index}.rate`, { valueAsNumber: true })}
                                            className="w-full bg-gray-50/50 border border-transparent focus:border-gray-200 focus:bg-white rounded px-1.5 py-1 text-[11px] font-black text-gray-900 transition-all text-right"
                                        />
                                    </td>
                                    <td className="px-4 py-2">
                                        <input
                                            type="number"
                                            step="any"
                                            {...register(`items.${index}.discount`, { valueAsNumber: true })}
                                            className="w-full bg-gray-50/50 border border-transparent focus:border-rose-200 focus:bg-white rounded px-1.5 py-1 text-[11px] font-black text-rose-500 transition-all text-center"
                                            placeholder="0"
                                        />
                                    </td>
                                    <td className="px-4 py-2">
                                        <input
                                            type="text"
                                            {...register(`items.${index}.hsnSacCode`)}
                                            className="w-full bg-gray-50/50 border border-transparent focus:border-gray-200 focus:bg-white rounded px-1.5 py-1 text-[11px] font-black text-gray-900 transition-all text-center"
                                            placeholder="Code"
                                        />
                                    </td>
                                    <td className="px-4 py-2">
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
                                    <td className="px-4 py-2 text-right text-[11px] font-black text-gray-900">
                                        {formatInvoiceCurrency(((watchItems[index]?.quantity || 0) * (watchItems[index]?.rate || 0)) * (1 - (watchItems[index]?.discount || 0) / 100))}
                                    </td>
                                    <td className="px-4 py-2 text-center">
                                        {fields.length > 1 && (
                                            <button
                                                type="button"
                                                onClick={() => remove(index)}
                                                className="text-gray-300 hover:text-rose-500 transition-all opacity-0 group-hover:opacity-100"
                                            >
                                                <Trash2 size={12} />
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                {/* Supplemental Intelligence */}
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-1.5 mb-2">
                            Custom Payment URL
                        </label>
                        <input
                            type="text"
                            {...register('customPaymentUrl')}
                            className="ent-input w-full text-xs font-medium"
                            placeholder="e.g. https://link.cashfree.com/your-custom-link"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-1.5 mb-2">
                            Communication Notes
                        </label>
                        <textarea
                            {...register('notes')}
                            rows={3}
                            className="ent-input w-full text-xs font-medium min-h-[100px]"
                            placeholder="Directives or clarifications for the consignee entity..."
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-1.5 mb-2">
                            Contractual Terms
                        </label>
                        <textarea
                            {...register('terms')}
                            rows={3}
                            className="ent-input w-full text-xs font-medium min-h-[100px]"
                            placeholder="Regulatory or commercial terms governing this transaction..."
                        />
                    </div>
                </div>

                {/* Final Calculation Matrix */}
                <div className="bg-gray-900 text-white p-6 rounded-lg shadow-2xl relative overflow-hidden group">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-primary-600/10 rounded-full blur-3xl -translate-y-12 translate-x-12 group-hover:bg-primary-600/20 transition-all duration-700" />
                    <div className="space-y-3 relative z-10 border-b border-white/5 pb-6">
                        <div className="flex justify-between items-center text-gray-400">
                            <span className="text-[10px] font-black uppercase tracking-widest leading-none">
                                {watchIsTaxInclusive ? 'Subtotal (Taxable)' : 'Gross Subtotal'}
                            </span>
                            <span className="text-xs font-black text-white">{formatInvoiceCurrency(totals.subtotal)}</span>
                        </div>
                        <div className="flex justify-between items-center text-gray-400">
                            <span className="text-[10px] font-black uppercase tracking-widest leading-none">Total Item Discounts</span>
                            <span className="text-xs font-black text-rose-400">-{formatInvoiceCurrency(totals.totalItemDiscount)}</span>
                        </div>
                        <div className="flex justify-between items-center text-gray-400">
                            <span className="text-[10px] font-black uppercase tracking-widest leading-none">Total Tax</span>
                            <span className="text-xs font-black text-emerald-400">+{formatInvoiceCurrency(totals.totalTax)}</span>
                        </div>
                        {Object.entries(totals.taxBreakdown).map(([name, amount]) => (
                            <div key={name} className="flex justify-between text-[10px] items-center text-gray-500 pl-2 border-l border-gray-700/50">
                                <span>{name}</span>
                                <span>{formatInvoiceCurrency(amount)}</span>
                            </div>
                        ))}
                        <div className="flex justify-between items-center gap-4">
                            <span className="text-[10px] font-black uppercase tracking-widest text-gray-400 leading-none">Additional Discount</span>
                            <div className="w-24 flex items-center bg-white/5 rounded px-2 border border-white/10 hover:border-white/20 transition-all">
                                <span className="text-[10px] text-gray-500 mr-1">-</span>
                                <input
                                    type="number"
                                    {...register('discount', { valueAsNumber: true })}
                                    className="bg-transparent border-none focus:ring-0 text-[11px] font-black text-rose-400 text-right w-full p-1"
                                />
                            </div>
                        </div>
                    </div>
                    <div className="pt-6 relative z-10">
                        <div className="flex justify-between items-end">
                            <div>
                                <p className="text-[10px] font-black text-primary-400 uppercase tracking-[0.2em] mb-2 leading-none">Consolidated Valuation</p>
                                <h2 className="text-3xl font-black tracking-tighter text-white">{formatInvoiceCurrency(totals.total)}</h2>
                            </div>
                            <div className="flex flex-col items-end gap-1">
                                <span className="flex items-center gap-1 text-[8px] font-black text-gray-400 uppercase bg-white/5 px-2 py-1 rounded-full border border-white/10">
                                    <ShieldCheck size={10} className="text-primary-500" />
                                    Secure Computation
                                </span>
                                <span className="text-[9px] font-bold text-gray-500">Billed in {watchCurrency}</span>
                            </div>
                        </div>
                        {watchCurrency !== globalCurrency && (
                            <div className="mt-2 text-[10px] text-gray-400 font-medium leading-relaxed border-t border-white/5 pt-2">
                                Exchange rate: 1 {watchCurrency} = {exchangeRate} {globalCurrency}
                                <br />
                                Base currency equivalent: <span className="font-black text-emerald-400">{formatCurrency(totals.total * exchangeRate)}</span>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Execution Controls */}
            <div className="flex justify-end gap-3 pt-6 border-t border-gray-100">
                <button
                    type="button"
                    onClick={() => window.history.back()}
                    className="px-6 py-2 rounded text-[10px] font-black text-gray-500 uppercase tracking-widest hover:bg-gray-100 hover:text-gray-900 transition-all"
                >
                    Discard Draft
                </button>
                <button
                    type="submit"
                    disabled={loading}
                    className="px-10 py-2 rounded bg-primary-600 text-white text-[10px] font-black uppercase tracking-[0.15em] hover:bg-primary-700 shadow-lg shadow-primary-500/20 disabled:opacity-50 transition-all flex items-center gap-2 group"
                >
                    {loading ? <LoadingSpinner size="sm" /> : (
                        <>
                            Commit {watchType === 'quotation' ? 'Quotation' : 'Invoice'}
                            <ShieldCheck className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                        </>
                    )}
                </button>
            </div>
        </form>
    );
}

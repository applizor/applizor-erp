'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useCurrency } from '@/context/CurrencyContext';
import { Plus, Trash2, Calendar, FileText, ArrowLeft, Save, Copy, Clock, DollarSign, Users, Briefcase, Calculator } from 'lucide-react';
import ProductSelector from '@/components/quotations/ProductSelector';
import { quotationsApi } from '@/lib/api/quotations';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { Dialog } from '@/components/ui/Dialog';

import dynamic from 'next/dynamic';
import { currencyLabel, getCurrencySymbol } from '@/lib/format';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-48 w-full animate-pulse rounded-md bg-slate-100" />,
});

export default function EditQuotationPage({ params }: { params: { id: string } }) {
    const router = useRouter();
    const toast = useToast();

    const { can, user } = usePermission();
    const { formatCurrency, currency: globalCurrency } = useCurrency();
    const [saving, setSaving] = useState(false);
    const [loading, setLoading] = useState(true);
    const [leads, setLeads] = useState<any[]>([]);
    const [templates, setTemplates] = useState<any[]>([]);
    const [selectedTemplateId, setSelectedTemplateId] = useState('');
    const [showSaveTemplateDialog, setShowSaveTemplateDialog] = useState(false);
    const [templateFormData, setTemplateFormData] = useState({ name: '', category: '' });
    const [taxRates, setTaxRates] = useState<any[]>([]);
    const [unitTypes, setUnitTypes] = useState<any[]>([]);

    const [clients, setClients] = useState<any[]>([]);
    const [targetType, setTargetType] = useState<'lead' | 'client'>('lead');

    const [formData, setFormData] = useState({
        leadId: '',
        clientId: '',
        title: '',
        description: '',
        validUntil: '',
        paymentTerms: '',
        deliveryTerms: '',
        notes: '',
        currency: globalCurrency,
        reminderFrequency: '',
        maxReminders: 3,
        discount: 0
    });

    // Strict Type Interfaces
    interface QuotationItem {
        description: string;
        quantity: number | string;
        unit: string;
        unitPrice: number | string;
        hsnSacCode?: string;
        taxRateIds: string[];
        discount: number | string;
        total?: number;
    }

    const [isTaxInclusive, setIsTaxInclusive] = useState(false);
    const [items, setItems] = useState<QuotationItem[]>([
        { description: '', quantity: 1, unit: '', unitPrice: 0, hsnSacCode: '', taxRateIds: [], discount: 0 }
    ]);

    useEffect(() => {
        if (user === null) return;

        if (!can('Quotation', 'update')) {
            toast.error('Access denied');
            router.push('/quotations');
            return;
        }

        const loadData = async () => {
            try {
                const [leadsRes, clientsRes, templatesRes, taxesRes, unitsRes, quotationData] = await Promise.all([
                    api.get('/leads'),
                    api.get('/clients?status=active'),
                    api.get('/quotation-templates'),
                    api.get('/settings/taxes'),
                    api.get('/settings/units'),
                    quotationsApi.getById(params.id)
                ]);

                setLeads(leadsRes.data.leads || []);
                setClients(clientsRes.data.clients || []);
                setTemplates(templatesRes.data.templates || []);
                setTaxRates(taxesRes.data || []);
                setUnitTypes(unitsRes.data || []);

                const q = quotationData.quotation;
                if (!q) {
                    toast.error('Quotation not found');
                    router.push('/quotations');
                    return;
                }

                setTargetType(q.clientId ? 'client' : 'lead');
                setIsTaxInclusive(Boolean(q.isTaxInclusive));
                setFormData({
                    leadId: q.leadId || '',
                    clientId: q.clientId || '',
                    title: q.title,
                    description: q.description || '',
                    validUntil: q.validUntil ? new Date(q.validUntil).toISOString().split('T')[0] : '',
                    paymentTerms: q.paymentTerms || '',
                    deliveryTerms: q.deliveryTerms || '',
                    notes: q.notes || '',
                    currency: q.currency || globalCurrency,
                    reminderFrequency: q.reminderFrequency || '',
                    maxReminders: q.maxReminders || 3,
                    discount: Number(q.discount || 0)
                });

                if (q.items && q.items.length > 0) {
                    setItems(q.items.map((item: any) => ({
                        description: item.description,
                        quantity: item.quantity !== undefined && item.quantity !== null ? item.quantity : 1,
                        unit: item.unit || '',
                        unitPrice: item.unitPrice !== undefined && item.unitPrice !== null ? item.unitPrice : 0,
                        hsnSacCode: item.hsnSacCode || '',
                        taxRateIds: item.appliedTaxes ? item.appliedTaxes.map((t: any) => t.taxRateId) : (item.taxRateId ? [item.taxRateId] : []),
                        discount: item.discount !== undefined && item.discount !== null ? item.discount : 0
                    })));
                }

            } catch (error) {
                console.error('Failed to load data', error);
                toast.error('Failed to load quotation data');
            } finally {
                setLoading(false);
            }
        };

        loadData();
    }, [params.id, can, user, router, toast, globalCurrency]);

    const applyTemplate = async (templateId: string) => {
        if (!templateId) return;

        try {
            const response = await api.post(`/quotation-templates/${templateId}/apply`);
            const template = response.data.template;

            setFormData({
                ...formData,
                title: template.title,
                description: template.templateDescription,
                paymentTerms: template.paymentTerms || formData.paymentTerms,
                deliveryTerms: template.deliveryTerms || formData.deliveryTerms,
                notes: template.notes || formData.notes
            });

            if (template.items && Array.isArray(template.items)) {
                setItems(template.items);
            }

            toast.success('Template applied successfully');
        } catch (error: any) {
            toast.error('Failed to apply template');
        }
    };

    const saveAsTemplate = async () => {
        if (!formData.title) {
            toast.error('Please enter a quotation title first');
            return;
        }

        setTemplateFormData({ name: formData.title, category: '' });
        setShowSaveTemplateDialog(true);
    };

    const handleSaveTemplate = async () => {
        if (!templateFormData.name) {
            toast.error('Please enter template name');
            return;
        }

        try {
            await api.post('/quotation-templates', {
                name: templateFormData.name,
                category: templateFormData.category || undefined,
                title: formData.title,
                templateDescription: formData.description,
                paymentTerms: formData.paymentTerms,
                deliveryTerms: formData.deliveryTerms,
                notes: formData.notes,
                items: items
            });

            toast.success('Template saved successfully');
            setShowSaveTemplateDialog(false);
            const templatesRes = await api.get('/quotation-templates');
            setTemplates(templatesRes.data.templates || []);
        } catch (error: any) {
            toast.error('Failed to save template');
        }
    };

    const addItem = () => {
        setItems([...items, { description: '', quantity: 1, unit: '', unitPrice: 0, hsnSacCode: '', taxRateIds: [], discount: 0 }]);
    };

    const removeItem = (index: number) => {
        setItems(items.filter((_, i) => i !== index));
    };

    const updateItem = (index: number, field: string, value: any) => {
        const newItems = [...items];
        newItems[index] = { ...newItems[index], [field]: value };
        setItems(newItems);
    };

    const handleProductSelect = (product: any) => {
        const emptyIndex = items.findIndex(i => i.description === '' && i.unitPrice === 0);

        if (emptyIndex !== -1) {
            const newItems = [...items];
            newItems[emptyIndex] = {
                description: product.name,
                quantity: 1,
                unit: product.unit || '',
                unitPrice: product.price,
                hsnSacCode: product.hsnSacCode || '',
                taxRateIds: product.taxRateIds || [],
                discount: 0
            };
            setItems(newItems);
        } else {
            setItems([...items, {
                description: product.name,
                quantity: 1,
                unit: product.unit || '',
                unitPrice: product.price,
                taxRateIds: product.taxRateIds || [],
                discount: 0
            }]);
        }
        toast.success(`Added ${product.name}`);
    };

    const calculateTotal = () => {
        let subtotal = 0;
        let totalTax = 0;
        let totalDiscount = 0;
        const taxBreakdown: Record<string, number> = {};

        items.forEach(item => {
            const quantity = Number(item.quantity) || 0;
            const unitPrice = Number(item.unitPrice) || 0;
            const grossAmount = quantity * unitPrice;
            const discountPercentage = Number(item.discount) || 0;
            const itemDiscount = grossAmount * (discountPercentage / 100);
            const netInclusive = grossAmount - itemDiscount;

            let totalTaxPercent = 0;
            (item.taxRateIds || []).forEach(taxId => {
                const taxConfig = taxRates.find(t => t.id === taxId);
                if (taxConfig) totalTaxPercent += Number(taxConfig.percentage || 0);
            });

            let taxableAmount = 0;
            let itemTax = 0;
            let baseGross = 0;
            let baseDiscount = 0;

            if (isTaxInclusive && totalTaxPercent > 0) {
                taxableAmount = netInclusive / (1 + totalTaxPercent / 100);
                itemTax = netInclusive - taxableAmount;
                baseGross = grossAmount / (1 + totalTaxPercent / 100);
                baseDiscount = baseGross * (discountPercentage / 100);

                (item.taxRateIds || []).forEach(taxId => {
                    const taxConfig = taxRates.find(t => t.id === taxId);
                    if (taxConfig) {
                        const taxAmount = taxableAmount * (Number(taxConfig.percentage) / 100);
                        const key = `${taxConfig.name} @${Number(taxConfig.percentage)}%`;
                        taxBreakdown[key] = (taxBreakdown[key] || 0) + taxAmount;
                    }
                });
            } else {
                taxableAmount = grossAmount - itemDiscount;
                baseGross = grossAmount;
                baseDiscount = itemDiscount;

                (item.taxRateIds || []).forEach(taxId => {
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
            totalDiscount += baseDiscount;
        });

        const overallDiscount = Number(formData.discount || 0);
        const total = isTaxInclusive
            ? (subtotal - totalDiscount + totalTax - overallDiscount)
            : (subtotal + totalTax - totalDiscount - overallDiscount);

        return {
            subtotal,
            tax: totalTax,
            itemDiscount: totalDiscount,
            overallDiscount,
            total,
            taxBreakdown
        };
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        const validItems = items.filter(item => item.description.trim() !== '' && (Number(item.quantity) || 0) > 0);

        if ((!formData.leadId && !formData.clientId) || !formData.title) {
            toast.error('Please fill all required fields (Client/Lead and Title)');
            return;
        }

        if (validItems.length === 0) {
            toast.error('Please add at least one valid item line');
            return;
        }

        try {
            setSaving(true);
            const payload = { ...formData };
            if (targetType === 'lead') {
                payload.clientId = '';
            } else {
                payload.leadId = '';
            }

            await quotationsApi.update(params.id, {
                ...payload,
                isTaxInclusive,
                discount: Number(formData.discount || 0), // Store ONLY the additional/global discount
                items: validItems.map(item => {
                    const qty = Number(item.quantity) || 0;
                    const price = Number(item.unitPrice) || 0;
                    const disc = Number(item.discount) || 0;
                    return {
                        ...item,
                        quantity: qty,
                        unitPrice: price,
                        discount: disc,
                        total: isTaxInclusive
                            ? (qty * price * (1 - disc / 100))
                            : (qty * price)
                    };
                })
            } as any);
            toast.success('Quotation updated successfully');
            router.push(`/quotations/${params.id}`);
        } catch (error: any) {
            const message = error.response?.data?.error || 'Failed to update quotation';
            toast.error(message);
        } finally {
            setSaving(false);
        }
    };

    const totals = calculateTotal();

    if (loading) {
        return (
            <div className="flex items-center justify-center h-screen">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    return (
        <div className="space-y-5 pb-12">
            <div className="ent-page-header-container !mb-0">
                <div className="flex items-center gap-3 min-w-0">
                    <Link
                        href={`/quotations/${params.id}`}
                        className="w-9 h-9 rounded-lg bg-white/90 border border-white shadow-[var(--shadow-pill)] hover:bg-white flex items-center justify-center transition-colors text-[#475569] hover:text-[#0f172a] shrink-0"
                        title="Back to quotation"
                        aria-label="Back to quotation"
                    >
                        <ArrowLeft size={16} aria-hidden="true" />
                    </Link>
                    <div className="min-w-0">
                        <h1 className="ent-page-title">Edit quotation</h1>
                        <p className="ent-page-subtitle">Update proposal details, pricing, and terms</p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto justify-start lg:justify-end">
                    {templates.length > 0 && (
                        <CustomSelect
                            options={templates.map(t => ({ label: t.name, value: t.id }))}
                            value={selectedTemplateId}
                            onChange={(val) => {
                                setSelectedTemplateId(val);
                                applyTemplate(val);
                            }}
                            placeholder="Load template..."
                            className="min-w-[200px]"
                        />
                    )}
                    <Button
                        type="button"
                        onClick={saveAsTemplate}
                        variant="secondary"
                        icon={Save}
                    >
                        Save as template
                    </Button>
                </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">

                {/* Core Details */}
                <div className="ent-card overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-900/[0.06] flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                            <Briefcase className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <h2 className="text-[14.5px] font-semibold text-[#0f172a]">
                            Proposal details
                        </h2>
                    </div>

                    <div className="p-6 grid grid-cols-1 gap-6 md:grid-cols-2">
                        {/* Left Column */}
                        <div className="space-y-5">
                            <div>
                                <label className="ent-label mb-2">
                                    Target client / lead <span className="text-[#be123c]">*</span>
                                </label>
                                <div className="ent-seg-tabs mb-3">
                                    <button
                                        type="button"
                                        data-active={targetType === 'lead'}
                                        onClick={() => setTargetType('lead')}
                                        className="ent-seg-tab"
                                    >
                                        Lead
                                    </button>
                                    <button
                                        type="button"
                                        data-active={targetType === 'client'}
                                        onClick={() => setTargetType('client')}
                                        className="ent-seg-tab"
                                    >
                                        Existing client
                                    </button>
                                </div>

                                {targetType === 'lead' ? (
                                    <CustomSelect
                                        options={leads.map(lead => ({
                                            label: `${lead.name} ${lead.company ? `- ${lead.company}` : ''}`,
                                            value: lead.id,
                                            description: lead.email
                                        }))}
                                        value={formData.leadId}
                                        onChange={(val) => setFormData({ ...formData, leadId: val, clientId: '' })}
                                        placeholder="Search leads..."
                                        className="w-full"
                                    />
                                ) : (
                                    <CustomSelect
                                        options={clients.map(client => ({
                                            label: `${client.name} ${client.companyName ? `- ${client.companyName}` : ''}`,
                                            value: client.id,
                                            description: client.email
                                        }))}
                                        value={formData.clientId}
                                        onChange={(val) => setFormData({ ...formData, clientId: val, leadId: '' })}
                                        placeholder="Search clients..."
                                        className="w-full"
                                    />
                                )}
                            </div>

                            <div className="ent-form-group">
                                <label className="ent-label">
                                    Proposal title <span className="text-[#be123c]">*</span>
                                </label>
                                <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                                        <FileText className="h-4 w-4 text-[#94a3b8]" aria-hidden="true" />
                                    </div>
                                    <input
                                        type="text"
                                        required
                                        value={formData.title}
                                        onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                                        className="ent-input pl-10 w-full font-medium"
                                        placeholder="e.g. Enterprise Software License Agreement"
                                    />
                                </div>
                            </div>
                        </div>

                        {/* Right Column */}
                        <div className="space-y-5">
                            <div className="flex flex-col sm:flex-row gap-4">
                                <div className="flex-1 ent-form-group">
                                    <label className="ent-label">
                                        Valid until <span className="text-[#be123c]">*</span>
                                    </label>
                                    <div className="relative">
                                        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                                            <Calendar className="h-4 w-4 text-[#94a3b8]" aria-hidden="true" />
                                        </div>
                                        <input
                                            type="date"
                                            required
                                            value={formData.validUntil}
                                            onChange={(e) => setFormData({ ...formData, validUntil: e.target.value })}
                                            className="ent-input pl-10 w-full tabular-nums"
                                        />
                                    </div>
                                </div>
                                <div className="sm:w-1/3 ent-form-group">
                                    <label className="ent-label">
                                        Currency
                                    </label>
                                    <CustomSelect
                                        options={[
                                            { label: currencyLabel('INR'), value: 'INR' },
                                            { label: 'USD ($)', value: 'USD' },
                                            { label: 'EUR (€)', value: 'EUR' },
                                            { label: 'GBP (£)', value: 'GBP' }
                                        ]}
                                        value={formData.currency}
                                        onChange={(val) => setFormData({ ...formData, currency: val })}
                                        className="w-full"
                                    />
                                </div>
                            </div>

                            {/* Auto Follow Up */}
                            <div className="rounded-xl bg-[#fff2e5]/65 border border-white p-4 shadow-[var(--shadow-sm)]">
                                <div className="flex items-center justify-between mb-2.5">
                                    <label className="text-[12px] font-semibold text-[#c2410c] flex items-center gap-1.5">
                                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                                        Auto follow-up
                                    </label>
                                    <span className="ent-badge ent-badge-warning">Beta</span>
                                </div>
                                <div className="flex gap-2.5">
                                    <CustomSelect
                                        options={[
                                            { label: 'Disabled', value: '' },
                                            { label: 'Daily', value: 'DAILY' },
                                            { label: 'Every 3 days', value: '3_DAYS' },
                                            { label: 'Weekly', value: 'WEEKLY' }
                                        ]}
                                        value={formData.reminderFrequency}
                                        onChange={(val) => setFormData({ ...formData, reminderFrequency: val })}
                                        className="w-full"
                                    />
                                    {formData.reminderFrequency && (
                                        <input
                                            type="number"
                                            min="1"
                                            max="10"
                                            value={formData.maxReminders}
                                            onChange={(e) => setFormData({ ...formData, maxReminders: parseInt(e.target.value) })}
                                            className="ent-input w-20 text-center tabular-nums"
                                            title="Max reminders"
                                        />
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Full Width Desc */}
                        <div className="md:col-span-2 ent-form-group">
                            <label className="ent-label mb-1.5">
                                Scope of work / Introduction
                            </label>
                            <RichTextEditor
                                value={formData.description}
                                onChange={(value) => setFormData({ ...formData, description: value })}
                                placeholder="Executive summary of the proposal scope..."
                            />
                        </div>
                    </div>
                </div>

                {/* Line Items */}
                <div className="ent-card overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-900/[0.06] flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                                <Calculator className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <h2 className="text-[14.5px] font-semibold text-[#0f172a]">
                                Line items
                            </h2>
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5">
                            <label className="inline-flex items-center gap-2 bg-white/90 px-3 h-9 rounded-lg border border-slate-900/[0.08] cursor-pointer select-none hover:bg-white transition-colors">
                                <input
                                    type="checkbox"
                                    checked={isTaxInclusive}
                                    onChange={(e) => setIsTaxInclusive(e.target.checked)}
                                    className="w-3.5 h-3.5 text-[#111827] rounded border-slate-300 focus:ring-slate-900/20 cursor-pointer"
                                />
                                <span className="text-[12px] font-medium text-[#334155]">Tax inclusive</span>
                            </label>
                            <ProductSelector onSelect={handleProductSelect} />
                            <Button
                                type="button"
                                onClick={addItem}
                                variant="secondary"
                                icon={Plus}
                                size="sm"
                            >
                                Add item
                            </Button>
                        </div>
                    </div>

                    <div className="overflow-x-auto hidden md:block">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left w-3/12">Description</th>
                                    <th className="text-center w-1/12">Qty</th>
                                    <th className="text-center w-1/12">UoM</th>
                                    <th className="text-right w-1/12">
                                        Unit price {isTaxInclusive && <span className="text-[10.5px] text-[#15803d] font-medium">(incl. tax)</span>}
                                    </th>
                                    <th className="text-center w-1/12">HSN/SAC</th>
                                    <th className="text-center w-1/12">Disc %</th>
                                    <th className="text-right w-2/12">Tax rule</th>
                                    <th className="text-right w-2/12">Amount</th>
                                    <th className="w-10"></th>
                                </tr>
                            </thead>
                            <tbody>
                                {items.map((item, index) => (
                                    <tr key={index} className="group">
                                        <td>
                                            <input
                                                type="text"
                                                value={item.description}
                                                onChange={(e) => updateItem(index, 'description', e.target.value)}
                                                className="ent-input"
                                                placeholder="Item description"
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                step="any"
                                                value={item.quantity}
                                                onChange={(e) => updateItem(index, 'quantity', e.target.value)}
                                                className="ent-input text-center tabular-nums"
                                                min="0"
                                            />
                                        </td>
                                        <td>
                                            <CustomSelect
                                                options={unitTypes.map(u => ({ label: `${u.name} (${u.symbol})`, value: u.symbol }))}
                                                value={item.unit}
                                                onChange={(val) => updateItem(index, 'unit', val)}
                                                placeholder="—"
                                                className="w-full"
                                                align="right"
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                step="any"
                                                value={item.unitPrice}
                                                onChange={(e) => updateItem(index, 'unitPrice', e.target.value)}
                                                className="ent-input text-right font-mono tabular-nums"
                                                min="0"
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="text"
                                                value={item.hsnSacCode}
                                                onChange={(e) => updateItem(index, 'hsnSacCode', e.target.value)}
                                                className="ent-input text-center"
                                                placeholder="HSN/SAC"
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                step="any"
                                                value={item.discount}
                                                onChange={(e) => updateItem(index, 'discount', e.target.value)}
                                                className="ent-input text-center text-[#be123c] font-medium tabular-nums"
                                                min="0"
                                                max="100"
                                            />
                                        </td>
                                        <td>
                                            <MultiSelect
                                                options={taxRates.map(t => ({
                                                    label: `${t.name} (${Number(t.percentage)}%)`,
                                                    value: t.id,
                                                    description: `Rate: ${Number(t.percentage)}%`
                                                }))}
                                                value={item.taxRateIds || []}
                                                onChange={(val) => updateItem(index, 'taxRateIds', val)}
                                                placeholder="0%"
                                                className="w-full"
                                                align="right"
                                            />
                                        </td>
                                        <td className="text-right font-semibold text-[#0f172a] tabular-nums">
                                            {formatCurrency(((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)) * (1 - (Number(item.discount) || 0) / 100))}
                                        </td>
                                        <td className="text-center">
                                            {items.length > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() => removeItem(index)}
                                                    aria-label={`Remove item ${index + 1}`}
                                                    className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors opacity-70 group-hover:opacity-100"
                                                >
                                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile card layout (< md): same editable line items as the table */}
                    <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Line items">
                        {items.map((item, index) => (
                            <li key={index} className="p-4 space-y-3">
                                <div className="flex items-center justify-between">
                                    <span className="text-[12px] font-medium text-[#64748b]">Item {index + 1}</span>
                                    {items.length > 1 && (
                                        <button
                                            type="button"
                                            onClick={() => removeItem(index)}
                                            aria-label={`Remove item ${index + 1}`}
                                            className="p-1.5 text-[#be123c] hover:bg-[#fdecec] rounded-full"
                                        >
                                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                                        </button>
                                    )}
                                </div>
                                <div>
                                    <label htmlFor={`m-item-desc-${index}`} className="ent-label">Description</label>
                                    <input
                                        id={`m-item-desc-${index}`}
                                        type="text"
                                        value={item.description}
                                        onChange={(e) => updateItem(index, 'description', e.target.value)}
                                        className="ent-input w-full"
                                        placeholder="Item description"
                                    />
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label htmlFor={`m-item-qty-${index}`} className="ent-label">Qty</label>
                                        <input
                                            id={`m-item-qty-${index}`}
                                            type="number"
                                            step="any"
                                            value={item.quantity}
                                            onChange={(e) => updateItem(index, 'quantity', e.target.value)}
                                            className="ent-input w-full text-center tabular-nums"
                                            min="0"
                                        />
                                    </div>
                                    <div>
                                        <span className="ent-label">UoM</span>
                                        <CustomSelect
                                            options={unitTypes.map(u => ({ label: `${u.name} (${u.symbol})`, value: u.symbol }))}
                                            value={item.unit}
                                            onChange={(val) => updateItem(index, 'unit', val)}
                                            placeholder="—"
                                            className="w-full"
                                        />
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label htmlFor={`m-item-price-${index}`} className="ent-label">
                                            Unit price {isTaxInclusive && <span className="text-[#15803d]">(incl. tax)</span>}
                                        </label>
                                        <input
                                            id={`m-item-price-${index}`}
                                            type="number"
                                            step="any"
                                            value={item.unitPrice}
                                            onChange={(e) => updateItem(index, 'unitPrice', e.target.value)}
                                            className="ent-input w-full text-right font-mono tabular-nums"
                                            min="0"
                                        />
                                    </div>
                                    <div>
                                        <label htmlFor={`m-item-hsn-${index}`} className="ent-label">HSN/SAC</label>
                                        <input
                                            id={`m-item-hsn-${index}`}
                                            type="text"
                                            value={item.hsnSacCode}
                                            onChange={(e) => updateItem(index, 'hsnSacCode', e.target.value)}
                                            className="ent-input w-full"
                                            placeholder="HSN/SAC"
                                        />
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label htmlFor={`m-item-disc-${index}`} className="ent-label">Disc %</label>
                                        <input
                                            id={`m-item-disc-${index}`}
                                            type="number"
                                            step="any"
                                            value={item.discount}
                                            onChange={(e) => updateItem(index, 'discount', e.target.value)}
                                            className="ent-input w-full text-center text-[#be123c] font-medium tabular-nums"
                                            min="0"
                                            max="100"
                                        />
                                    </div>
                                    <div>
                                        <span className="ent-label">Tax rule</span>
                                        <MultiSelect
                                            options={taxRates.map(t => ({
                                                label: `${t.name} (${Number(t.percentage)}%)`,
                                                value: t.id,
                                                description: `Rate: ${Number(t.percentage)}%`
                                            }))}
                                            value={item.taxRateIds || []}
                                            onChange={(val) => updateItem(index, 'taxRateIds', val)}
                                            placeholder="0%"
                                            className="w-full"
                                        />
                                    </div>
                                </div>
                                <div className="flex items-center justify-between pt-2 border-t border-slate-900/[0.06]">
                                    <span className="text-[12px] font-medium text-[#64748b]">Amount</span>
                                    <span className="text-[13.5px] font-semibold text-[#0f172a] tabular-nums">
                                        {formatCurrency(((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)) * (1 - (Number(item.discount) || 0) / 100))}
                                    </span>
                                </div>
                            </li>
                        ))}
                    </ul>

                    <div className="border-t border-slate-900/[0.06] p-6 flex justify-end">
                        <div className="w-full md:w-1/3 ent-hero-tint rounded-xl border border-white p-5 space-y-2.5 shadow-[var(--shadow-sm)]">
                            <div className="flex justify-between text-[12.5px] text-[#475569]">
                                <span>{isTaxInclusive ? 'Subtotal (taxable)' : 'Subtotal'}</span>
                                <span className="font-semibold text-[#0f172a] tabular-nums">{formatCurrency(totals.subtotal)}</span>
                            </div>
                            <div className="flex justify-between text-[12.5px] text-[#475569]">
                                <span>Total tax</span>
                                <span className="font-semibold text-[#15803d] tabular-nums">{formatCurrency(totals.tax)}</span>
                            </div>

                            {/* Detailed Tax Breakdown */}
                            {Object.entries(totals.taxBreakdown).length > 0 && (
                                <div className="px-3 py-2 bg-[#e6f7ee]/60 rounded-xl space-y-1">
                                    {Object.entries(totals.taxBreakdown).map(([name, amount]) => (
                                        <div key={name} className="flex justify-between text-[11.5px] font-medium text-[#15803d] tabular-nums">
                                            <span>{name}</span>
                                            <span>{formatCurrency(amount)}</span>
                                        </div>
                                    ))}
                                </div>
                            )}

                            <div className="flex justify-between items-center text-[12.5px] text-[#475569]">
                                <span>Item discounts</span>
                                <span className="font-semibold text-[#be123c] tabular-nums">-{formatCurrency(totals.itemDiscount)}</span>
                            </div>
                            <div className="flex justify-between items-center text-[12.5px] text-[#475569]">
                                <span>Additional discount</span>
                                <div className="flex items-center gap-1.5">
                                    <span className="text-[#64748b] text-[12px]">{getCurrencySymbol(formData.currency)}</span>
                                    <input
                                        type="number"
                                        value={formData.discount}
                                        onChange={(e) => setFormData({ ...formData, discount: parseFloat(e.target.value) || 0 })}
                                        className="ent-input w-24 text-right text-[#be123c] font-semibold tabular-nums py-1 px-2"
                                    />
                                </div>
                            </div>
                            <div className="pt-3 border-t border-slate-900/[0.08] flex justify-between items-baseline">
                                <span className="text-[13px] font-semibold text-[#0f172a]">Total value</span>
                                <span className="text-[20px] font-semibold text-[#0f172a] tracking-[-0.025em] tabular-nums">{formatCurrency(totals.total)}</span>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Terms & Conditions */}
                <div className="ent-card overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-900/[0.06] flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-[#eef2f6] text-[#475569] flex items-center justify-center shrink-0">
                            <FileText className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <h2 className="text-[14.5px] font-semibold text-[#0f172a]">
                            Terms &amp; conditions
                        </h2>
                    </div>
                    <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="ent-form-group">
                            <label className="ent-label">
                                Payment terms
                            </label>
                            <textarea
                                value={formData.paymentTerms}
                                onChange={(e) => setFormData({ ...formData, paymentTerms: e.target.value })}
                                className="ent-textarea w-full"
                                rows={4}
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">
                                Delivery terms
                            </label>
                            <textarea
                                value={formData.deliveryTerms}
                                onChange={(e) => setFormData({ ...formData, deliveryTerms: e.target.value })}
                                className="ent-textarea w-full"
                                rows={4}
                            />
                        </div>

                        <div className="md:col-span-2 ent-form-group">
                            <label className="ent-label">
                                Internal notes (not visible to client)
                            </label>
                            <textarea
                                value={formData.notes}
                                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                                className="ent-textarea w-full"
                                rows={2}
                                placeholder="Add private notes related to this quotation..."
                            />
                            <p className="text-[11.5px] text-[#64748b] mt-1">These notes are internal and hidden from the client PDF.</p>
                        </div>
                    </div>
                </div>

                {/* Footer */}
                <div className="flex justify-end gap-2.5 pt-2">
                    <Button
                        type="button"
                        variant="secondary"
                        onClick={() => router.back()}
                    >
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        disabled={saving}
                        isLoading={saving}
                        variant="primary"
                        icon={Save}
                    >
                        Save changes
                    </Button>
                </div>
            </form>

            {/* Save Template Dialog */}
            <Dialog
                isOpen={showSaveTemplateDialog}
                onClose={() => setShowSaveTemplateDialog(false)}
                title="Save as template"
                subtitle="Reuse this quotation structure for future proposals"
                maxWidth="md"
            >
                <div className="space-y-4">
                    <div className="flex items-start gap-3.5">
                        <div className="w-10 h-10 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                            <Copy className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <p className="text-[12.5px] text-[#64748b] leading-relaxed pt-1">
                            Save the title, line items, and terms as a reusable template.
                        </p>
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">
                            Template name <span className="text-[#be123c]">*</span>
                        </label>
                        <input
                            type="text"
                            value={templateFormData.name}
                            onChange={(e) => setTemplateFormData({ ...templateFormData, name: e.target.value })}
                            className="ent-input w-full"
                            placeholder="e.g. Website Development Standard"
                            autoFocus
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">
                            Category (optional)
                        </label>
                        <input
                            type="text"
                            value={templateFormData.category}
                            onChange={(e) => setTemplateFormData({ ...templateFormData, category: e.target.value })}
                            className="ent-input w-full"
                            placeholder="e.g. Software Services"
                        />
                    </div>
                </div>
                <div className="mt-6 pt-4 border-t border-slate-900/[0.06] flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                    <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setShowSaveTemplateDialog(false)}
                        className="w-full sm:w-auto whitespace-nowrap"
                    >
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        onClick={handleSaveTemplate}
                        className="w-full sm:w-auto whitespace-nowrap"
                    >
                        Save template
                    </Button>
                </div>
            </Dialog>
        </div>
    );
}

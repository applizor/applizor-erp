'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useCurrency } from '@/context/CurrencyContext';
import { Plus, Trash2, Calendar, FileText, ArrowLeft, Info, Save, Copy, Clock, DollarSign, Users, Briefcase, Calculator, Percent, Tag, X } from 'lucide-react';
import ProductSelector from '@/components/quotations/ProductSelector';
import { quotationsApi } from '@/lib/api/quotations';
import { dealsApi } from '@/lib/api/deals';
import type { DealDetail } from '@/lib/api/deals';
import AccessDenied from '@/components/AccessDenied';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MultiSelect } from '@/components/ui/MultiSelect';

import SaveTemplateDialog from '@/components/quotations/SaveTemplateDialog';

import dynamic from 'next/dynamic';
import { currencyLabel, getCurrencySymbol } from '@/lib/format';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-48 w-full animate-pulse rounded-md bg-slate-100" />,
});

export default function CreateQuotationPage() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const dealIdParam = searchParams.get('dealId');
    const toast = useToast();

    const { can, user } = usePermission();
    const { formatCurrency, currency: globalCurrency } = useCurrency();
    const [saving, setSaving] = useState(false);

    // Data Sources
    const [targetType, setTargetType] = useState<'lead' | 'client'>('lead');
    const [leads, setLeads] = useState<any[]>([]);
    const [clients, setClients] = useState<any[]>([]);
    // Deal aane par (`?dealId=`) yahi chip aur create payload ka source hai.
    const [linkedDeal, setLinkedDeal] = useState<DealDetail | null>(null);

    // Components State
    const [templates, setTemplates] = useState<any[]>([]);
    const [selectedTemplateId, setSelectedTemplateId] = useState('');
    const [showSaveTemplateDialog, setShowSaveTemplateDialog] = useState(false);
    const [templateFormData, setTemplateFormData] = useState({ name: '', category: '' });
    const [taxRates, setTaxRates] = useState<any[]>([]);
    const [unitTypes, setUnitTypes] = useState<any[]>([]);

    useEffect(() => {
        // Wait for user to load before checking permissions
        if (user === null) return; // Still loading

        if (!can('Quotation', 'create')) {
            toast.error('Access denied');
            router.push('/quotations');
        }
    }, [can, user, router, toast]);

    const [formData, setFormData] = useState({
        leadId: '',
        clientId: '',
        title: '',
        description: '',
        validUntil: '',
        paymentTerms: 'Payment due within 30 days. \n50% Advance to start work.',
        deliveryTerms: 'Delivery via Email/Cloud Link.',
        notes: 'This quotation is valid for 15 days.',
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
        loadLeads();
        loadClients();
        loadTemplates();
        fetchSettings();
    }, []);

    // D8 preselect: deal fetch karo jab URL me `?dealId=` ho.
    useEffect(() => {
        const dealId = dealIdParam;
        if (!dealId) return;
        let cancelled = false;
        (async () => {
            try {
                const { deal } = await dealsApi.get(dealId);
                if (!cancelled) setLinkedDeal(deal);
            } catch (error: any) {
                if (!cancelled) toast.error(error.response?.data?.error || 'Failed to load deal');
            }
        })();
        return () => { cancelled = true; };
    }, [dealIdParam, toast]);

    // Deal milte hi target preselect: pehle lead, warna client.
    useEffect(() => {
        if (!linkedDeal) return;
        const leadId = linkedDeal.leadId;
        const clientId = linkedDeal.clientId;
        if (leadId) {
            setTargetType('lead');
            setFormData(prev => ({ ...prev, leadId, clientId: '' }));
        } else if (clientId) {
            setTargetType('client');
            setFormData(prev => ({ ...prev, clientId, leadId: '' }));
        }
    }, [linkedDeal]);

    const fetchSettings = async () => {
        try {
            const [taxesRes, unitsRes] = await Promise.all([
                api.get('/settings/taxes'),
                api.get('/settings/units')
            ]);
            setTaxRates(taxesRes.data);
            setUnitTypes(unitsRes.data);
        } catch (error) {
            console.error('Failed to load settings', error);
        }
    };

    const loadLeads = async () => {
        try {
            const response = await api.get('/leads');
            const leadsData = response.data.leads || [];
            // Filter only valid leads if needed
            setLeads(leadsData);
        } catch (error) {
            console.error('Failed to load leads');
        }
    };

    const loadClients = async () => {
        try {
            const response = await api.get('/clients?status=active'); // Assuming query param exists
            setClients(response.data.clients || []);
        } catch (error) {
            console.error('Failed to load clients');
        }
    };

    const loadTemplates = async () => {
        try {
            const response = await api.get('/quotation-templates');
            setTemplates(response.data.templates || []);
        } catch (error) {
            console.error('Failed to load templates');
        }
    };

    const applyTemplate = async (templateId: string) => {
        if (!templateId) return;

        try {
            const response = await api.post(`/quotation-templates/${templateId}/apply`);
            const template = response.data.template;

            // Auto-fill form with template data
            setFormData({
                ...formData,
                title: template.title,
                description: template.templateDescription,
                paymentTerms: template.paymentTerms || formData.paymentTerms,
                deliveryTerms: template.deliveryTerms || formData.deliveryTerms,
                notes: template.notes || formData.notes
            });

            // Auto-fill items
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

        // Open dialog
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
            setTemplateFormData({ name: '', category: '' });
            loadTemplates(); // Refresh template list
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
        // Find the first empty item row or add a new one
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

        // Filter out empty items
        const validItems = items.filter(item => item.description.trim() !== '' && (Number(item.quantity) || 0) > 0);

        if (((targetType === 'lead' && !formData.leadId) || (targetType === 'client' && !formData.clientId)) || !formData.title) {
            toast.error('Please select a Target (Lead/Client) and enter Title');
            return;
        }

        // Clear the ID that isn't selected to be safe
        const cleanFormData = {
            ...formData,
            leadId: targetType === 'lead' ? formData.leadId : undefined,
            clientId: targetType === 'client' ? formData.clientId : undefined,
            dealId: linkedDeal?.id
        };

        if (validItems.length === 0) {
            toast.error('Please add at least one valid item line');
            return;
        }

        try {
            setSaving(true);
            await quotationsApi.create({
                ...cleanFormData,
                isTaxInclusive,
                discount: Number(formData.discount || 0) + totals.itemDiscount, // Store total aggregated discount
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
            toast.success('Quotation created successfully');
            router.push('/quotations');
        } catch (error: any) {
            const message = error.response?.data?.error || 'Failed to create quotation';
            toast.error(message);
        } finally {
            setSaving(false);
        }
    };

    const totals = calculateTotal();

    // Deal ka lead/client paginated list me na ho to option me add karo,
    // warna preselect kiya hua CustomSelect placeholder dikhayega.
    const dealLead = linkedDeal?.lead ?? null;
    const dealClient = linkedDeal?.client ?? null;
    const leadOptions = [
        ...(dealLead && !leads.some(l => l.id === dealLead.id)
            ? [{ label: dealLead.name, value: dealLead.id }]
            : []),
        ...leads.map(lead => ({
            label: `${lead.name} ${lead.company ? `- ${lead.company}` : ''}`,
            value: lead.id,
            description: lead.email
        }))
    ];
    const clientOptions = [
        ...(dealClient && !clients.some(c => c.id === dealClient.id)
            ? [{ label: dealClient.name, value: dealClient.id }]
            : []),
        ...clients.map(client => ({
            label: client.name,
            value: client.id,
            description: client.email || client.companyName
        }))
    ];

    return (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 mb-6">
                <div>
                    <Link
                        href="/quotations"
                        className="inline-flex items-center text-xs font-semibold text-primary-600 hover:text-primary-700 uppercase tracking-wider mb-2"
                    >
                        <ArrowLeft size={12} className="mr-1" />
                        Back to Ledger
                    </Link>
                    <h1 className="text-2xl font-black text-gray-900 tracking-tight uppercase">
                        Draft New Proposal
                    </h1>
                    <p className="text-sm text-gray-500 font-medium">
                        Compose a strategic commercial offer
                    </p>
                </div>

                <div className="flex items-center gap-3">
                    {templates.length > 0 && (
                        <CustomSelect
                            options={templates.map(t => ({ label: t.name, value: t.id }))}
                            value={selectedTemplateId}
                            onChange={(val) => {
                                setSelectedTemplateId(val);
                                applyTemplate(val);
                            }}
                            placeholder="Load Template..."
                            className="min-w-[200px]"
                        />
                    )}
                    <Button
                        type="button"
                        onClick={saveAsTemplate}
                        variant="secondary"
                        icon={Save}
                    >
                        Save as Template
                    </Button>
                </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-6">

                {/* Core Details */}
                <div className="ent-card">
                    <div className="px-6 py-4 border-b border-gray-100 flex items-center gap-3 bg-gray-50/50">
                        <div className="p-2 bg-white rounded-lg border border-gray-200 shadow-sm">
                            <Briefcase className="w-5 h-5 text-primary-600" />
                        </div>
                        <h2 className="text-base font-bold text-gray-900 uppercase tracking-wide">
                            Proposal Logistics
                        </h2>
                    </div>

                    <div className="p-6 grid grid-cols-1 gap-6 md:grid-cols-2">
                        {/* Left Column */}
                        <div className="space-y-6">
                            {linkedDeal && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-md bg-primary-50 border border-primary-100 text-[10px] font-black uppercase tracking-widest text-primary-700">
                                        <Briefcase className="w-3 h-3" aria-hidden="true" />
                                        Deal: {linkedDeal.name}
                                        <button
                                            type="button"
                                            onClick={() => setLinkedDeal(null)}
                                            aria-label={`Remove linked deal ${linkedDeal.name}`}
                                            className="p-1.5 rounded hover:bg-primary-100 text-primary-500 hover:text-primary-700 transition-colors"
                                        >
                                            <X className="w-3 h-3" aria-hidden="true" />
                                        </button>
                                    </span>
                                </div>
                            )}
                            <div>
                                <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-2">
                                    Quotation For <span className="text-red-500">*</span>
                                </label>

                                {/* Target Toggle */}
                                <div className="flex bg-gray-100 p-1 rounded-md mb-3 w-fit">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setTargetType('lead');
                                            setFormData({ ...formData, clientId: '' });
                                        }}
                                        className={`px-4 py-1.5 text-xs font-bold uppercase tracking-wide rounded ${targetType === 'lead'
                                            ? 'bg-white text-primary-700 shadow-sm'
                                            : 'text-gray-500 hover:text-gray-700'
                                            }`}
                                    >
                                        Lead / Prospect
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setTargetType('client');
                                            setFormData({ ...formData, leadId: '' });
                                        }}
                                        className={`px-4 py-1.5 text-xs font-bold uppercase tracking-wide rounded ${targetType === 'client'
                                            ? 'bg-white text-primary-700 shadow-sm'
                                            : 'text-gray-500 hover:text-gray-700'
                                            }`}
                                    >
                                        Existing Client
                                    </button>
                                </div>

                                {targetType === 'lead' ? (
                                    <CustomSelect
                                        options={leadOptions}
                                        value={formData.leadId}
                                        onChange={(val) => setFormData({ ...formData, leadId: val })}
                                        placeholder="Select Lead..."
                                        className="w-full"
                                    />
                                ) : (
                                    <CustomSelect
                                        options={clientOptions}
                                        value={formData.clientId}
                                        onChange={(val) => setFormData({ ...formData, clientId: val })}
                                        placeholder="Select Business Client..."
                                        className="w-full"
                                    />
                                )}
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                    Proposal Title <span className="text-red-500">*</span>
                                </label>
                                <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                                        <FileText className="h-4 w-4 text-gray-400" />
                                    </div>
                                    <input
                                        type="text"
                                        required
                                        value={formData.title}
                                        onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                                        className="ent-input pl-10 w-full font-semibold"
                                        placeholder="e.g., Enterprise Licensed Software Agreement"
                                    />
                                </div>
                            </div>
                        </div>

                        {/* Right Column */}
                        <div className="space-y-6">
                            <div className="flex gap-4">
                                <div className="flex-1">
                                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                        Validity Expiry <span className="text-red-500">*</span>
                                    </label>
                                    <div className="relative">
                                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                                            <Calendar className="h-4 w-4 text-gray-400" />
                                        </div>
                                        <input
                                            type="date"
                                            required
                                            value={formData.validUntil}
                                            onChange={(e) => setFormData({ ...formData, validUntil: e.target.value })}
                                            className="ent-input pl-10 w-full"
                                        />
                                    </div>
                                </div>
                                <div className="w-1/3">
                                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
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
                            <div className="bg-amber-50 rounded-lg border border-amber-100 p-3">
                                <div className="flex items-center justify-between mb-2">
                                    <label className="text-xs font-bold text-amber-800 uppercase tracking-wider flex items-center">
                                        <Clock className="w-3.5 h-3.5 mr-1.5" />
                                        Auto-Follow Up
                                    </label>
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 bg-amber-100 text-amber-700 rounded border border-amber-200 uppercase">Beta</span>
                                </div>
                                <div className="flex gap-3">
                                    <CustomSelect
                                        options={[
                                            { label: 'Disabled', value: '' },
                                            { label: 'Daily', value: 'DAILY' },
                                            { label: 'Every 3 Days', value: '3_DAYS' },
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
                                            className="block w-20 rounded-md border-amber-200 bg-white shadow-sm focus:border-amber-500 focus:ring-amber-500 sm:text-xs py-1.5"
                                            title="Max Reminders"
                                        />
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Full Width Desc */}
                        <div className="md:col-span-2">
                            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                Scope of Work / Introduction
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
                <div className="ent-card">
                    <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
                        <div className="flex items-center gap-3">
                            <div className="p-2 bg-white rounded-lg border border-gray-200 shadow-sm">
                                <Calculator className="w-5 h-5 text-emerald-600" />
                            </div>
                            <h2 className="text-base font-bold text-gray-900 uppercase tracking-wide">
                                Commercials
                            </h2>
                        </div>
                        <div className="flex items-center space-x-3">
                            <label className="flex items-center gap-2 text-xs font-bold text-gray-700 cursor-pointer select-none px-3 py-1.5 bg-white hover:bg-gray-100 rounded-md border border-gray-200 transition-colors">
                                <input
                                    type="checkbox"
                                    checked={isTaxInclusive}
                                    onChange={(e) => setIsTaxInclusive(e.target.checked)}
                                    className="rounded border-gray-300 text-primary-600 focus:ring-primary-500 w-4 h-4 cursor-pointer"
                                />
                                <span className="uppercase text-[10px] font-black tracking-wider text-gray-600">Tax Inclusive</span>
                            </label>
                            <ProductSelector onSelect={handleProductSelect} />
                            <Button
                                type="button"
                                onClick={addItem}
                                variant="secondary"
                                icon={Plus}
                                className="text-xs"
                            >
                                Add Manual Item
                            </Button>
                        </div>
                    </div>

                    <div className="ent-table-container hidden md:block">
                        <table className="min-w-full divide-y divide-gray-100">
                            <thead className="bg-gray-50/50">
                                <tr>
                                    <th className="px-6 py-3 text-left text-xs font-black text-gray-500 uppercase tracking-wider w-3/12">Description</th>
                                    <th className="px-4 py-3 text-center text-xs font-black text-gray-500 uppercase tracking-wider w-1/12">Qty</th>
                                    <th className="px-4 py-3 text-center text-xs font-black text-gray-500 uppercase tracking-wider w-1/12">UoM</th>
                                    <th className="px-4 py-3 text-right text-xs font-black text-gray-500 uppercase tracking-wider w-1/12">
                                        Unit Price {isTaxInclusive && <span className="text-primary-600 font-bold lowercase tracking-normal">(incl. tax)</span>}
                                    </th>
                                    <th className="px-4 py-3 text-center text-xs font-black text-gray-500 uppercase tracking-wider w-1/12">HSN/SAC</th>
                                    <th className="px-4 py-3 text-center text-xs font-black text-gray-500 uppercase tracking-wider w-1/12">Disc %</th>
                                    <th className="px-4 py-3 text-right text-xs font-black text-gray-500 uppercase tracking-wider w-2/12">Tax Rule</th>
                                    <th className="px-4 py-3 text-right text-xs font-black text-gray-500 uppercase tracking-wider w-2/12">Net Amount</th>
                                    <th className="px-4 py-3 w-1/12"></th>
                                </tr>
                            </thead>
                            <tbody className="bg-white divide-y divide-gray-50">
                                {items.map((item, index) => (
                                    <tr key={index} className="group hover:bg-gray-50/30 transition-colors">
                                        <td className="px-6 py-2">
                                            <input
                                                type="text"
                                                value={item.description}
                                                onChange={(e) => updateItem(index, 'description', e.target.value)}
                                                className="block w-full border-0 border-b border-transparent bg-transparent focus:border-primary-500 focus:ring-0 text-sm font-medium placeholder-gray-300 transition-colors"
                                                placeholder="Item description"
                                            />
                                        </td>
                                        <td className="px-4 py-2">
                                            <input
                                                type="number"
                                                step="any"
                                                value={item.quantity}
                                                onChange={(e) => updateItem(index, 'quantity', e.target.value)}
                                                className="block w-full border-0 border-b border-transparent bg-transparent focus:border-primary-500 focus:ring-0 text-sm text-center"
                                                min="0"
                                            />
                                        </td>
                                        <td className="px-4 py-2">
                                            <CustomSelect
                                                options={unitTypes.map(u => ({ label: `${u.name} (${u.symbol})`, value: u.symbol }))}
                                                value={item.unit}
                                                onChange={(val) => updateItem(index, 'unit', val)}
                                                placeholder="-"
                                                className="w-full"
                                                align="right"
                                            />
                                        </td>
                                        <td className="px-4 py-2">
                                            <input
                                                type="number"
                                                step="any"
                                                value={item.unitPrice}
                                                onChange={(e) => updateItem(index, 'unitPrice', e.target.value)}
                                                className="block w-full border-0 border-b border-transparent bg-transparent focus:border-primary-500 focus:ring-0 text-sm text-right font-mono"
                                                min="0"
                                            />
                                        </td>
                                        <td className="px-4 py-2">
                                            <input
                                                type="text"
                                                value={item.hsnSacCode}
                                                onChange={(e) => updateItem(index, 'hsnSacCode', e.target.value)}
                                                className="block w-full border-0 border-b border-transparent bg-transparent focus:border-primary-500 focus:ring-0 text-sm text-center"
                                                placeholder="HSN/SAC"
                                            />
                                        </td>
                                        <td className="px-4 py-2">
                                            <input
                                                type="number"
                                                step="any"
                                                value={item.discount}
                                                onChange={(e) => updateItem(index, 'discount', e.target.value)}
                                                className="block w-full border-0 border-b border-transparent bg-transparent focus:border-rose-500 focus:ring-0 text-sm text-center text-rose-500 font-bold"
                                                min="0"
                                                max="100"
                                            />
                                        </td>
                                        <td className="px-4 py-2">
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
                                        <td className="px-4 py-2 text-right text-sm font-bold text-gray-900 tracking-tight">
                                            {formatCurrency(((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)) * (1 - (Number(item.discount) || 0) / 100))}
                                        </td>
                                        <td className="px-4 py-2 text-center">
                                            {items.length > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() => removeItem(index)}
                                                    className="text-gray-300 hover:text-red-500 transition-colors opacity-0 group-hover:opacity-100"
                                                >
                                                    <Trash2 className="w-4 h-4" />
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile card layout (< md): same editable line items as the table */}
                    <ul className="md:hidden divide-y divide-gray-100 bg-white" aria-label="Line items">
                        {items.map((item, index) => (
                            <li key={index} className="p-4 space-y-3">
                                <div className="flex items-center justify-between">
                                    <span className="text-[9px] font-black uppercase tracking-widest text-gray-500">Item {index + 1}</span>
                                    {items.length > 1 && (
                                        <button
                                            type="button"
                                            onClick={() => removeItem(index)}
                                            aria-label={`Remove item ${index + 1}`}
                                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md"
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
                                            className="ent-input w-full text-center"
                                            min="0"
                                        />
                                    </div>
                                    <div>
                                        <span className="ent-label">UoM</span>
                                        <CustomSelect
                                            options={unitTypes.map(u => ({ label: `${u.name} (${u.symbol})`, value: u.symbol }))}
                                            value={item.unit}
                                            onChange={(val) => updateItem(index, 'unit', val)}
                                            placeholder="-"
                                            className="w-full"
                                        />
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label htmlFor={`m-item-price-${index}`} className="ent-label">
                                            Unit Price {isTaxInclusive && <span className="text-primary-600 lowercase tracking-normal">(incl. tax)</span>}
                                        </label>
                                        <input
                                            id={`m-item-price-${index}`}
                                            type="number"
                                            step="any"
                                            value={item.unitPrice}
                                            onChange={(e) => updateItem(index, 'unitPrice', e.target.value)}
                                            className="ent-input w-full text-right font-mono"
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
                                            className="ent-input w-full text-center text-rose-600 font-bold"
                                            min="0"
                                            max="100"
                                        />
                                    </div>
                                    <div>
                                        <span className="ent-label">Tax Rule</span>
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
                                <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                                    <span className="text-[9px] font-black uppercase tracking-widest text-gray-500">Net Amount</span>
                                    <span className="text-sm font-bold text-gray-900 tabular-nums">
                                        {formatCurrency(((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)) * (1 - (Number(item.discount) || 0) / 100))}
                                    </span>
                                </div>
                            </li>
                        ))}
                    </ul>

                    <div className="bg-gray-50/50 border-t border-gray-100 p-6">
                        <div className="flex justify-end">
                            <div className="w-full md:w-1/3 space-y-3">
                                <div className="flex justify-between text-xs font-bold text-gray-500 uppercase tracking-wide">
                                    <span>{isTaxInclusive ? 'Subtotal (Taxable)' : 'Subtotal'}</span>
                                    <span>{formatCurrency(totals.subtotal)}</span>
                                </div>
                                <div className="flex justify-between text-xs font-bold text-gray-500 uppercase tracking-wide">
                                    <span>Total Tax</span>
                                    <span>{formatCurrency(totals.tax)}</span>
                                </div>

                                {/* Detailed Tax Breakdown */}
                                {Object.entries(totals.taxBreakdown).map(([name, amount]) => (
                                    <div key={name} className="flex justify-between text-[10px] items-center text-gray-400 pl-2 border-l-2 border-slate-200">
                                        <span>{name}</span>
                                        <span>{formatCurrency(amount)}</span>
                                    </div>
                                ))}

                                <div className="flex justify-between items-center text-xs font-bold text-gray-500 uppercase tracking-wide">
                                    <span>Item Discounts</span>
                                    <span className="text-rose-500">-{formatCurrency(totals.itemDiscount)}</span>
                                </div>
                                <div className="flex justify-between items-center text-xs font-bold text-gray-500 uppercase tracking-wide">
                                    <span>Overall Discount</span>
                                    <div className="flex items-center gap-2">
                                        <span className="text-gray-400 font-normal">{getCurrencySymbol(formData.currency)}</span>
                                        <input
                                            type="number"
                                            value={formData.discount}
                                            onChange={(e) => setFormData({ ...formData, discount: parseFloat(e.target.value) || 0 })}
                                            className="w-24 text-right bg-white border border-gray-200 rounded px-1.5 py-0.5 text-rose-500 font-bold outline-none focus:border-rose-500"
                                        />
                                    </div>
                                </div>
                                <div className="pt-4 border-t border-gray-200 flex justify-between items-center">
                                    <span className="text-sm font-black text-gray-900 uppercase tracking-wide">Total Value</span>
                                    <span className="text-xl font-black text-primary-700 tracking-tight">{formatCurrency(totals.total)}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Terms & Conditions */}
                <div className="ent-card">
                    <div className="px-6 py-4 border-b border-gray-100 flex items-center gap-3 bg-gray-50/50">
                        <div className="p-2 bg-white rounded-lg border border-gray-200 shadow-sm">
                            <FileText className="w-5 h-5 text-primary-600" />
                        </div>
                        <h2 className="text-base font-bold text-gray-900 uppercase tracking-wide">
                            Terms & Conditions
                        </h2>
                    </div>
                    <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-8">
                        <div>
                            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                Payment Terms
                            </label>
                            <textarea
                                value={formData.paymentTerms}
                                onChange={(e) => setFormData({ ...formData, paymentTerms: e.target.value })}
                                className="ent-input w-full py-2"
                                rows={4}
                            />
                        </div>

                        <div>
                            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                Delivery / Fulfillment Terms
                            </label>
                            <textarea
                                value={formData.deliveryTerms}
                                onChange={(e) => setFormData({ ...formData, deliveryTerms: e.target.value })}
                                className="ent-input w-full py-2"
                                rows={4}
                            />
                        </div>

                        <div className="md:col-span-2">
                            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                Confidential Notes (Internal Only)
                            </label>
                            <textarea
                                value={formData.notes}
                                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                                className="ent-input w-full py-2 bg-yellow-50 focus:bg-white transition-colors"
                                rows={2}
                                placeholder="Additional private notes related to this proposal..."
                            />
                            <p className="text-[10px] text-gray-400 mt-1 font-medium">* These notes are not visible to the client on the generated PDF.</p>
                        </div>
                    </div>
                </div>

                {/* Footer */}
                <div className="flex justify-end gap-3 pt-4">
                    <Button
                        type="button"
                        variant="secondary"
                        onClick={() => router.back()}
                        icon={Trash2}
                    >
                        Discard Draft
                    </Button>
                    <Button
                        type="submit"
                        disabled={saving}
                        isLoading={saving}
                        variant="primary"
                        icon={Save}
                    >
                        Create Proposal
                    </Button>
                </div>
            </form>

            {/* Save Template Dialog */}
            <SaveTemplateDialog
                isOpen={showSaveTemplateDialog}
                onClose={() => setShowSaveTemplateDialog(false)}
                onSave={handleSaveTemplate}
                templateName={templateFormData.name}
                setTemplateName={(name) => setTemplateFormData({ ...templateFormData, name })}
                templateCategory={templateFormData.category}
                setTemplateCategory={(cat) => setTemplateFormData({ ...templateFormData, category: cat })}
            />
        </div>
    );
}

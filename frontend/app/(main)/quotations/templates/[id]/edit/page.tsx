'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useCurrency } from '@/context/CurrencyContext';
import { Plus, Trash2, Save, ArrowLeft, Calculator, FileText, LayoutTemplate, Briefcase } from 'lucide-react';
import ProductSelector from '@/components/quotations/ProductSelector';
import { Button } from '@/components/ui/Button';
import PageHeader from '@/components/ui/PageHeader';
import Link from 'next/link';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MultiSelect } from '@/components/ui/MultiSelect';

import dynamic from 'next/dynamic';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-48 w-full animate-pulse rounded-md bg-slate-100" />,
});

export default function EditQuotationTemplatePage({ params }: { params: { id: string } }) {
    const router = useRouter();
    const toast = useToast();
    const { formatCurrency, currency: globalCurrency } = useCurrency();
    const [saving, setSaving] = useState(false);
    const [loading, setLoading] = useState(true);

    // Settings Data
    const [taxRates, setTaxRates] = useState<any[]>([]);
    const [unitTypes, setUnitTypes] = useState<any[]>([]);

    const [formData, setFormData] = useState({
        name: '',
        category: '',
        title: '',
        description: '', // templateDescription
        paymentTerms: '',
        deliveryTerms: '',
        notes: '',
    });

    // Enhanced Item Interface
    interface TemplateItem {
        description: string;
        quantity: number;
        unit: string;
        unitPrice: number;
        hsnSacCode: string;
        taxRateIds: string[];
        discount: number;
        tax?: number; // Legacy support
    }

    const [items, setItems] = useState<TemplateItem[]>([
        { description: '', quantity: 1, unit: '', unitPrice: 0, hsnSacCode: '', taxRateIds: [], discount: 0 }
    ]);

    useEffect(() => {
        fetchSettings();
    }, []);

    useEffect(() => {
        if (params.id) {
            loadTemplate(params.id);
        }
    }, [params.id]);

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

    const loadTemplate = async (id: string) => {
        try {
            const res = await api.get(`/quotation-templates/${id}`);
            const t = res.data.template;

            setFormData({
                name: t.name,
                category: t.category || '',
                title: t.title,
                description: t.templateDescription || '',
                paymentTerms: t.paymentTerms || '',
                deliveryTerms: t.deliveryTerms || '',
                notes: t.notes || ''
            });

            if (t.items && t.items.length > 0) {
                // Map legacy items to new structure if needed
                const mappedItems = t.items.map((item: any) => ({
                    description: item.description,
                    quantity: item.quantity,
                    unitPrice: item.unitPrice,
                    unit: item.unit || '',
                    hsnSacCode: item.hsnSacCode || '',
                    discount: item.discount || 0,
                    // If taxRateIds exists use it, otherwise try to map legacy 'tax' field if possible, or default to empty
                    taxRateIds: item.taxRateIds || [],
                    // Keep legacy tax for reference if needed, though we won't use it for calc if taxRateIds are present
                    tax: item.tax
                }));
                setItems(mappedItems);
            }
        } catch (error) {
            toast.error('Failed to load template');
            router.push('/quotations/templates');
        } finally {
            setLoading(false);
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
        const newItem: TemplateItem = {
            description: product.name,
            quantity: 1,
            unit: product.unit || '',
            unitPrice: product.price,
            hsnSacCode: product.hsnSacCode || '',
            taxRateIds: product.taxRateIds || [],
            discount: 0
        };

        if (emptyIndex !== -1) {
            const newItems = [...items];
            newItems[emptyIndex] = newItem;
            setItems(newItems);
        } else {
            setItems([...items, newItem]);
        }
        toast.success(`Added ${product.name}`);
    };

    const calculateTotal = () => {
        let subtotal = 0;
        let totalTax = 0;
        let totalDiscount = 0;

        items.forEach(item => {
            const itemSubtotal = item.quantity * item.unitPrice;
            const itemDiscount = (itemSubtotal * (item.discount || 0)) / 100;
            const taxableAmount = itemSubtotal - itemDiscount;

            let itemTax = 0;
            if (item.taxRateIds && item.taxRateIds.length > 0) {
                (item.taxRateIds || []).forEach(taxId => {
                    const taxConfig = taxRates.find(t => t.id === taxId);
                    if (taxConfig) {
                        const taxAmount = taxableAmount * (Number(taxConfig.percentage) / 100);
                        itemTax += taxAmount;
                    }
                });
            } else if (item.tax) {
                // Fallback for legacy items without taxRateIds but with tax %
                itemTax = (taxableAmount * item.tax) / 100;
            }

            subtotal += itemSubtotal;
            totalTax += itemTax;
            totalDiscount += itemDiscount;
        });

        return {
            subtotal,
            tax: totalTax,
            discount: totalDiscount,
            total: subtotal + totalTax - totalDiscount
        };
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        const validItems = items.filter(item => item.description.trim() !== '' && item.quantity > 0);

        if (!formData.name || !formData.title) {
            toast.error('Please fill required fields (Name and Proposal Title)');
            return;
        }

        if (validItems.length === 0) {
            toast.error('Please add at least one valid item line');
            return;
        }

        try {
            setSaving(true);
            await api.put(`/quotation-templates/${params.id}`, {
                name: formData.name,
                category: formData.category,
                title: formData.title,
                templateDescription: formData.description,
                paymentTerms: formData.paymentTerms,
                deliveryTerms: formData.deliveryTerms,
                notes: formData.notes,
                items: validItems
            });
            toast.success('Template updated successfully');
            router.push('/quotations/templates');
        } catch (error: any) {
            const message = error.response?.data?.error || 'Failed to update template';
            toast.error(message);
        } finally {
            setSaving(false);
        }
    };

    const totals = calculateTotal();

    if (loading) return (
        <div className="flex justify-center items-center h-96">
            <LoadingSpinner size="lg" />
        </div>
    );

    return (
        <div className="space-y-5 pb-12">
            <PageHeader
                title="Edit quotation template"
                subtitle="Modify reusable proposal structure"
                icon={LayoutTemplate}
                actions={
                    <div className="flex items-center gap-2">
                        <Link
                            href="/quotations/templates"
                            className="btn-secondary gap-1.5 whitespace-nowrap"
                        >
                            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                            Cancel
                        </Link>
                        <button
                            type="button"
                            onClick={handleSubmit}
                            disabled={saving}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Save className="w-3.5 h-3.5" aria-hidden="true" />
                            {saving ? 'Saving…' : 'Update template'}
                        </button>
                    </div>
                }
            />

            <form onSubmit={handleSubmit} className="space-y-5">

                {/* Meta Data */}
                <div className="ent-card overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-900/[0.06] flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                            <Briefcase className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <h2 className="text-[14.5px] font-semibold text-[#0f172a]">
                            Template details
                        </h2>
                    </div>
                    <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="ent-form-group">
                            <label className="ent-label">Template name <span className="text-[#be123c]">*</span></label>
                            <input
                                type="text"
                                required
                                value={formData.name}
                                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                className="ent-input font-medium"
                                placeholder="e.g. Web Development Standard"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Category</label>
                            <input
                                type="text"
                                value={formData.category}
                                onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                                className="ent-input"
                                placeholder="e.g. Software / Marketing"
                            />
                        </div>
                    </div>
                </div>

                {/* Content */}
                <div className="ent-card overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-900/[0.06] flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center shrink-0">
                            <FileText className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <h2 className="text-[14.5px] font-semibold text-[#0f172a]">
                            Proposal content
                        </h2>
                    </div>
                    <div className="p-6 space-y-5">
                        <div className="ent-form-group">
                            <label className="ent-label">Default proposal title <span className="text-[#be123c]">*</span></label>
                            <input
                                type="text"
                                required
                                value={formData.title}
                                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                                className="ent-input w-full md:w-1/2"
                                placeholder="e.g. Project proposal for..."
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label mb-1.5 block">Scope of work / Introduction</label>
                            <RichTextEditor
                                value={formData.description}
                                onChange={(val) => setFormData(prev => prev.description === val ? prev : { ...prev, description: val })}
                                placeholder="Executive summary, scope details..."
                                className="min-h-[200px]"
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
                        <div className="flex flex-wrap items-center gap-3">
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

                    <div className="overflow-x-auto">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left w-4/12">Description</th>
                                    <th className="text-center w-1/12">Qty</th>
                                    <th className="text-center w-1/12">UoM</th>
                                    <th className="text-right w-2/12">Unit price</th>
                                    <th className="text-center w-1/12">HSN/SAC</th>
                                    <th className="text-right w-2/12">Tax rule</th>
                                    <th className="text-right w-1/12">Amount</th>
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
                                                value={item.quantity}
                                                onChange={(e) => updateItem(index, 'quantity', parseFloat(e.target.value))}
                                                className="ent-input text-center tabular-nums"
                                                min="1"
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
                                                value={item.unitPrice}
                                                onChange={(e) => updateItem(index, 'unitPrice', parseFloat(e.target.value))}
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
                                                placeholder="HSN"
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
                                            {formatCurrency((item.quantity * item.unitPrice))}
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

                    <div className="border-t border-slate-900/[0.06] p-6 flex justify-end">
                        <div className="w-full md:w-1/3 ent-hero-tint rounded-xl border border-white p-5 space-y-2.5 shadow-[var(--shadow-sm)]">
                            <div className="flex justify-between text-[12.5px] text-[#475569]">
                                <span>Subtotal</span>
                                <span className="font-semibold text-[#0f172a] tabular-nums">{formatCurrency(totals.subtotal)}</span>
                            </div>
                            <div className="flex justify-between text-[12.5px] text-[#475569]">
                                <span>Total tax</span>
                                <span className="font-semibold text-[#15803d] tabular-nums">{formatCurrency(totals.tax)}</span>
                            </div>
                            {totals.discount > 0 && (
                                <>
                                    <div className="flex justify-between text-[12.5px] text-[#be123c]">
                                        <span>Item discounts</span>
                                        <span className="font-semibold tabular-nums">-{formatCurrency(totals.discount)}</span>
                                    </div>
                                    <div className="flex justify-between text-[12.5px] font-semibold text-[#0f172a] border-t border-dashed border-slate-900/[0.12] pt-2">
                                        <span>Taxable amount</span>
                                        <span className="tabular-nums">{formatCurrency(totals.subtotal - totals.discount)}</span>
                                    </div>
                                </>
                            )}
                            <div className="pt-3 border-t border-slate-900/[0.08] flex justify-between items-baseline">
                                <span className="text-[13px] font-semibold text-[#0f172a]">Total value</span>
                                <span className="text-[20px] font-semibold text-[#0f172a] tracking-[-0.025em] tabular-nums">{formatCurrency(totals.total)}</span>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Terms */}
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
                        <div>
                            <label className="ent-label block mb-2">Payment terms</label>
                            <RichTextEditor
                                value={formData.paymentTerms}
                                onChange={(val) => setFormData(prev => prev.paymentTerms === val ? prev : { ...prev, paymentTerms: val })}
                                className="min-h-[150px]"
                            />
                        </div>
                        <div>
                            <label className="ent-label block mb-2">Delivery terms</label>
                            <RichTextEditor
                                value={formData.deliveryTerms}
                                onChange={(val) => setFormData(prev => prev.deliveryTerms === val ? prev : { ...prev, deliveryTerms: val })}
                                className="min-h-[150px]"
                            />
                        </div>
                        <div className="md:col-span-2">
                            <label className="ent-label block mb-2">Internal notes</label>
                            <RichTextEditor
                                value={formData.notes}
                                onChange={(val) => setFormData(prev => prev.notes === val ? prev : { ...prev, notes: val })}
                                className="min-h-[100px]"
                            />
                        </div>
                    </div>
                </div>

            </form>
        </div>
    );
}

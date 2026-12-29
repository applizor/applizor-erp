'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@/hooks/useToast';
import { useRouter } from 'next/navigation';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ArrowLeft, Save, Plus, Trash2, Calculator, GripVertical } from 'lucide-react';
import Link from 'next/link';
import api from '@/lib/api';
import { CustomSelect } from '@/components/ui/CustomSelect';
import PageHeader from '@/components/ui/PageHeader';
import { useCurrency } from '@/context/CurrencyContext';

// Formula evaluation utility
const evaluateFormula = (formula: string, context: Record<string, number>): number => {
    try {
        let expression = formula;
        Object.keys(context).forEach(key => {
            const regex = new RegExp(`\\b${key}\\b`, 'g');
            expression = expression.replace(regex, String(context[key]));
        });
        if (!/^[\d+\-*/().\s]+$/.test(expression)) return 0;
        // eslint-disable-next-line no-new-func
        return new Function(`return ${expression}`)();
    } catch (e) {
        return 0;
    }
};

export default function EditSalaryTemplatePage({ params }: { params: { id: string } }) {
    const { id } = params;
    const toast = useToast();
    const router = useRouter();
    const { formatCurrency } = useCurrency();
    const [loading, setLoading] = useState(false);
    const [fetching, setFetching] = useState(true);
    const [components, setComponents] = useState<any[]>([]);

    const [name, setName] = useState('');
    const [description, setDescription] = useState('');

    // Structure State
    const [templateComponents, setTemplateComponents] = useState<any[]>([]);

    // Preview Settings
    const [previewCtc, setPreviewCtc] = useState<number>(1200000);
    const [previewBreakdown, setPreviewBreakdown] = useState<Record<string, number>>({});
    const [previewGross, setPreviewGross] = useState<number>(0);
    const [previewNet, setPreviewNet] = useState<number>(0);

    useEffect(() => {
        Promise.all([loadComponents(), loadTemplate()]);
    }, []);

    // Real-time calculation
    useEffect(() => {
        if (components.length > 0) calculatePreview();
    }, [templateComponents, previewCtc, components]);

    const loadComponents = async () => {
        try {
            const res = await api.get('/payroll/components');
            setComponents(res.data);
        } catch (error) {
            toast.error('Failed to load components');
        }
    };

    const loadTemplate = async () => {
        try {
            setFetching(true);
            const res = await api.get(`/payroll/templates/${id}`);
            const data = res.data;
            setName(data.name);
            setDescription(data.description || '');

            // Map components
            setTemplateComponents(data.components.map((tc: any) => ({
                componentId: tc.componentId,
                calculationType: tc.calculationType,
                value: tc.value,
                formula: tc.formula,
                tempId: tc.id || Date.now() + Math.random()
            })));

        } catch (error) {
            console.error('Load Error:', error);
            toast.error('Failed to load template details');
            router.push('/payroll/templates');
        } finally {
            setFetching(false);
        }
    };

    const addComponent = () => {
        setTemplateComponents([
            ...templateComponents,
            {
                componentId: '',
                calculationType: 'flat',
                value: 0,
                formula: '',
                tempId: Date.now()
            }
        ]);
    };

    const removeComponent = (index: number) => {
        const newComps = [...templateComponents];
        newComps.splice(index, 1);
        setTemplateComponents(newComps);
    };

    const updateComponent = (index: number, field: string, value: any) => {
        const newComps = [...templateComponents];
        newComps[index] = { ...newComps[index], [field]: value };
        setTemplateComponents(newComps);
    };

    const calculatePreview = () => {
        if (!previewCtc) return;

        const monthlyGross = Math.floor(previewCtc / 12);
        const context: Record<string, number> = {
            CTC: previewCtc,
            GROSS: monthlyGross,
            BASIC: 0
        };
        const breakdown: Record<string, number> = {};

        // 1. First Pass
        templateComponents.forEach(tc => {
            const compName = components.find(c => c.id === tc.componentId)?.name || '';
            let val = 0;

            if (tc.calculationType === 'flat') val = Number(tc.value);
            else if (tc.calculationType === 'percentage') val = (monthlyGross * Number(tc.value)) / 100;
            else if (tc.calculationType === 'formula') val = 0;

            breakdown[tc.tempId] = val;

            if (compName.toUpperCase().includes('BASIC')) context['BASIC'] = val;
            context[compName.toUpperCase().replace(/\s/g, '_')] = val;
        });

        // 2. Second Pass (Formulas)
        templateComponents.forEach(tc => {
            if (tc.calculationType === 'formula') {
                const val = evaluateFormula(tc.formula || '0', context);
                breakdown[tc.tempId] = val;

                const compName = components.find(c => c.id === tc.componentId)?.name || '';
                context[compName.toUpperCase().replace(/\s/g, '_')] = val;
                if (compName.toUpperCase().includes('BASIC')) context['BASIC'] = val;
            }
        });

        // Summation
        let totalDeductions = 0;
        let totalEarnings = 0;

        templateComponents.forEach(tc => {
            const comp = components.find(c => c.id === tc.componentId);
            const val = breakdown[tc.tempId] || 0;
            if (comp?.type === 'deduction') totalDeductions += val;
            else totalEarnings += val;
        });

        setPreviewBreakdown(breakdown);
        setPreviewGross(totalEarnings);
        setPreviewNet(totalEarnings - totalDeductions);
    };

    const handleSave = async () => {
        if (!name) return toast.error('Template Name is required');
        if (templateComponents.length === 0) return toast.error('Add at least one component');

        try {
            setLoading(true);
            await api.put(`/payroll/templates/${id}`, {
                name,
                description,
                components: templateComponents.map(tc => ({
                    componentId: tc.componentId,
                    calculationType: tc.calculationType,
                    value: Number(tc.value),
                    formula: tc.formula
                }))
            });

            toast.success('Template updated successfully');
            router.push('/payroll/templates');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to update template');
        } finally {
            setLoading(false);
        }
    };

    if (fetching) return (
        <div className="ent-card py-16 flex flex-col items-center justify-center">
            <LoadingSpinner size="lg" />
            <p className="mt-3 text-[12.5px] font-medium text-[#64748b]">Loading salary template…</p>
        </div>
    );

    return (
        <div className="space-y-5 pb-8">
            <PageHeader
                title="Edit salary template"
                subtitle="Modify component formulas and preview monthly pay"
                icon={Calculator}
                actions={
                    <div className="flex flex-wrap items-center gap-2.5">
                        <div className="ent-badge ent-badge-success tabular-nums">
                            Est. net pay: {formatCurrency(previewNet)}
                        </div>
                        <Link href="/payroll/templates" className="btn-secondary gap-1.5 whitespace-nowrap">
                            <ArrowLeft size={14} aria-hidden="true" /> Back
                        </Link>
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={loading}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            {loading ? <LoadingSpinner size="sm" /> : <Save size={14} aria-hidden="true" />}
                            Update template
                        </button>
                    </div>
                }
            />

            <div className="grid grid-cols-12 gap-5 items-start">
                {/* Left: Configuration */}
                <div className="col-span-12 lg:col-span-8 flex flex-col gap-5">
                    {/* Meta Info */}
                    <div className="ent-card p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="ent-form-group">
                            <label className="ent-label">Template name</label>
                            <input
                                type="text"
                                className="ent-input font-medium"
                                placeholder="e.g. Senior management structure"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Description</label>
                            <input
                                type="text"
                                className="ent-input"
                                placeholder="e.g. Applicable for Grade A employees"
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                            />
                        </div>
                    </div>

                    {/* Component Builder */}
                    <div className="ent-card overflow-hidden">
                        <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex justify-between items-center">
                            <div className="flex items-center gap-2.5">
                                <div className="w-7 h-7 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center" aria-hidden="true">
                                    <GripVertical size={14} />
                                </div>
                                <h3 className="text-[13.5px] font-semibold text-[#0f172a]">Components sequence</h3>
                            </div>
                            <button
                                type="button"
                                onClick={addComponent}
                                className="btn-secondary h-8 px-3 text-[12px] gap-1 whitespace-nowrap"
                            >
                                <Plus size={13} aria-hidden="true" /> Add component
                            </button>
                        </div>

                        <div className="p-4 space-y-3">
                            {templateComponents.length === 0 ? (
                                <div className="py-12 flex flex-col items-center justify-center text-[#64748b] gap-2">
                                    <div className="w-12 h-12 rounded-full bg-[#eef2f6] flex items-center justify-center">
                                        <Plus size={20} aria-hidden="true" />
                                    </div>
                                    <p className="text-[12.5px]">Start adding salary components</p>
                                </div>
                            ) : (
                                templateComponents.map((tc, index) => {
                                    const selectedComp = components.find(c => c.id === tc.componentId);
                                    const isDeduction = selectedComp?.type === 'deduction';

                                    return (
                                        <div key={tc.tempId} className="flex flex-col md:flex-row gap-3 items-start md:items-end p-3.5 bg-[#f8fafc] hover:bg-white rounded-xl border border-slate-900/[0.06] transition-colors group">
                                            <div className="w-7 h-7 rounded-full bg-white border border-slate-900/[0.08] flex items-center justify-center text-[#475569] font-semibold text-[11.5px] shrink-0 md:mb-1 tabular-nums">
                                                {index + 1}
                                            </div>

                                            {/* Component Select */}
                                            <div className="flex-1 min-w-[180px] w-full">
                                                <CustomSelect
                                                    label="Component"
                                                    options={components.map(c => ({
                                                        label: c.name,
                                                        value: c.id,
                                                        icon: c.type === 'deduction' ? <div className="w-2 h-2 rounded-full bg-[#e11d48]" /> : <div className="w-2 h-2 rounded-full bg-[#16a34a]" />
                                                    }))}
                                                    value={tc.componentId}
                                                    onChange={(val) => updateComponent(index, 'componentId', val)}
                                                    placeholder="Select component"
                                                />
                                            </div>

                                            {/* Calculation Logic */}
                                            <div className="flex flex-col sm:flex-row gap-3 flex-[2] w-full">
                                                <div className="w-full sm:w-[155px]">
                                                    <CustomSelect
                                                        label="Calculation"
                                                        options={[
                                                            { label: 'Flat amount', value: 'flat' },
                                                            { label: '% of gross', value: 'percentage' },
                                                            { label: 'Custom formula', value: 'formula' },
                                                        ]}
                                                        value={tc.calculationType}
                                                        onChange={(val) => updateComponent(index, 'calculationType', val)}
                                                        searchable={false}
                                                    />
                                                </div>

                                                <div className="flex-1 ent-form-group">
                                                    <label className="ent-label">
                                                        {tc.calculationType === 'formula' ? 'Expression' : (tc.calculationType === 'percentage' ? 'Percentage' : 'Value')}
                                                    </label>
                                                    {tc.calculationType === 'formula' ? (
                                                        <input
                                                            type="text"
                                                            className="ent-input font-mono text-[12.5px] text-[#1d4ed8] h-9"
                                                            placeholder="GROSS * 0.5"
                                                            value={tc.formula || ''}
                                                            onChange={(e) => updateComponent(index, 'formula', e.target.value)}
                                                        />
                                                    ) : (
                                                        <div className="relative">
                                                            <input
                                                                type="number"
                                                                className="ent-input h-9 pr-8 tabular-nums"
                                                                placeholder="0.00"
                                                                value={tc.value}
                                                                onChange={(e) => updateComponent(index, 'value', e.target.value)}
                                                            />
                                                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748b] text-[12px] font-medium">
                                                                {tc.calculationType === 'percentage' ? '%' : ''}
                                                            </span>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            {/* Preview Value */}
                                            <div className="md:w-[120px] md:text-right md:pb-1">
                                                <div className={`text-[13px] font-semibold font-mono tabular-nums ${isDeduction ? 'text-[#be123c]' : 'text-[#15803d]'}`}>
                                                    {isDeduction ? '-' : '+'}{formatCurrency(previewBreakdown[tc.tempId] || 0)}
                                                </div>
                                                <div className="text-[11px] text-[#64748b]">Est. monthly</div>
                                            </div>

                                            {/* Delete */}
                                            <button
                                                type="button"
                                                onClick={() => removeComponent(index)}
                                                className="w-8 h-8 rounded-lg text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors shrink-0 md:mb-0.5"
                                                aria-label="Remove component"
                                            >
                                                <Trash2 size={15} />
                                            </button>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>

                {/* Right: Live Preview */}
                <div className="col-span-12 lg:col-span-4">
                    <div className="ent-card ent-hero-tint p-6 flex flex-col gap-5">
                        <div className="flex items-center gap-2.5 border-b border-slate-900/[0.06] pb-3.5">
                            <div className="w-8 h-8 rounded-full bg-white/90 text-[#0f172a] flex items-center justify-center shadow-[var(--shadow-pill)]" aria-hidden="true">
                                <Calculator size={15} />
                            </div>
                            <h3 className="text-[14px] font-semibold text-[#0f172a]">Live preview</h3>
                        </div>

                        {/* Simulator Input */}
                        <div className="ent-form-group">
                            <label htmlFor="preview-ctc-edit" className="ent-label">Test annual CTC</label>
                            <input
                                id="preview-ctc-edit"
                                type="number"
                                value={previewCtc}
                                onChange={(e) => setPreviewCtc(Number(e.target.value))}
                                className="ent-input font-mono font-semibold text-[16px] tabular-nums"
                            />
                            <div className="text-right mt-1 text-[11.5px] text-[#64748b] font-mono tabular-nums">
                                Monthly gross: {formatCurrency(Math.floor(previewCtc / 12))}
                            </div>
                        </div>

                        {/* Breakdown */}
                        <div className="space-y-1 max-h-[260px] overflow-y-auto pr-1 custom-scrollbar">
                            {templateComponents.length > 0 ? (
                                templateComponents.map(tc => {
                                    const comp = components.find(c => c.id === tc.componentId);
                                    const val = previewBreakdown[tc.tempId] || 0;
                                    if (!comp) return null;

                                    return (
                                        <div key={tc.tempId} className="flex justify-between items-center py-2 border-b border-slate-900/[0.05] last:border-b-0">
                                            <span className="text-[12.5px] font-medium text-[#334155]">{comp.name}</span>
                                            <span className={`text-[12.5px] font-mono font-semibold tabular-nums ${comp.type === 'deduction' ? 'text-[#be123c]' : 'text-[#15803d]'}`}>
                                                {formatCurrency(val)}
                                            </span>
                                        </div>
                                    );
                                })
                            ) : (
                                <div className="text-center text-[#64748b] text-[12.5px] py-8">
                                    Add components to preview breakdown
                                </div>
                            )}
                        </div>

                        {/* Summary Footer */}
                        <div className="rounded-xl bg-white/85 p-4 space-y-2 shadow-[var(--shadow-sm)]">
                            <div className="flex justify-between items-center">
                                <span className="text-[12px] text-[#64748b]">Total earnings</span>
                                <span className="text-[13px] font-semibold font-mono text-[#15803d] tabular-nums">{formatCurrency(previewGross)}</span>
                            </div>
                            <div className="flex justify-between items-center">
                                <span className="text-[12px] text-[#64748b]">Total deductions</span>
                                <span className="text-[13px] font-semibold font-mono text-[#be123c] tabular-nums">{formatCurrency(previewGross - previewNet)}</span>
                            </div>
                            <div className="border-t border-slate-900/[0.06] pt-2.5 flex justify-between items-center mt-1">
                                <span className="text-[13px] font-semibold text-[#0f172a]">Net pay</span>
                                <span className="text-[18px] font-semibold text-[#0f172a] font-mono tabular-nums">{formatCurrency(previewNet)}</span>
                            </div>
                        </div>

                        {/* Formula Guide */}
                        <div className="rounded-xl bg-white/65 px-3.5 py-2.5 text-[11.5px] text-[#64748b] leading-relaxed">
                            <p className="font-medium text-[#334155] mb-0.5">Formula variables</p>
                            CTC, GROSS, BASIC, HRA (use uppercase component names)
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

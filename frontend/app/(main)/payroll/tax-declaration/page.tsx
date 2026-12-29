'use client';

import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import PageHeader from '@/components/ui/PageHeader';
import { useToast } from '@/hooks/useToast';
import { useFiscalYear } from '@/hooks/useFiscalYear';
import api from '@/lib/api';
import { FileText, Save, Plus, Trash2, CheckCircle } from 'lucide-react';

export default function TaxDeclarationPage() {
    const toast = useToast();
    const { fiscalYear, loading: fiscalYearLoading } = useFiscalYear();
    const [loading, setLoading] = useState(true);
    const [regime, setRegime] = useState<'old' | 'new'>('new');
    const [investments, setInvestments] = useState<any[]>([]);
    const [declaration, setDeclaration] = useState<any>(null);

    useEffect(() => {
        // Wait for the company fiscal config so the declaration is looked up for
        // the real current financial year (April-March, calendar, GB 6 April…).
        if (fiscalYearLoading) return;
        let cancelled = false;

        const loadData = async () => {
            try {
                // Get current user's employee ID (assuming stored in user object or fetched via session)
                const user = await api.get('/auth/me').then(res => res.data);
                if (!user.employeeId) return toast.error('Employee profile not found');

                const res = await api.get(`/payroll/declarations/${user.employeeId}`);
                const current = res.data.find((d: any) => d.financialYear === fiscalYear.label);

                if (current && !cancelled) {
                    setDeclaration(current);
                    setRegime(current.regime);
                    setInvestments(current.investments);
                }
            } catch (error) {
                console.error('Load error:', error);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        loadData();

        return () => {
            cancelled = true;
        };
    }, [fiscalYearLoading, fiscalYear.label, toast]);

    const addInvestment = () => {
        setInvestments([...investments, { section: '80C', componentName: '', declaredAmount: 0 }]);
    };

    const removeInvestment = (index: number) => {
        setInvestments(investments.filter((_, i) => i !== index));
    };

    const handleSave = async () => {
        try {
            const user = await api.get('/auth/me').then(res => res.data);
            await api.post('/payroll/declarations/submit', {
                employeeId: user.employeeId,
                financialYear: fiscalYear.label,
                regime,
                investments
            });
            toast.success('Tax Declaration Submitted Successfully');
        } catch (error) {
            toast.error('Submission failed');
        }
    };

    return (
        <div className="space-y-5">
            <PageHeader
                title="Tax planning"
                subtitle={`${fiscalYear.displayLabel} · Investment declaration`}
                icon={FileText}
                actions={
                    <Button onClick={handleSave} className="whitespace-nowrap">
                        <Save size={14} className="mr-1.5" aria-hidden="true" /> Submit declaration
                    </Button>
                }
            />

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
                {/* Regime Selection */}
                <div className="ent-card p-5 space-y-3.5">
                    <h2 className="text-[14px] font-semibold text-[#0f172a]">
                        Tax regime selection
                    </h2>
                    <div className="space-y-3">
                        <button
                            type="button"
                            onClick={() => setRegime('new')}
                            className={`w-full text-left p-4 rounded-xl transition-all ${
                                regime === 'new'
                                    ? 'ent-hero-tint ring-2 ring-[#111827] shadow-[var(--shadow-sm)]'
                                    : 'bg-[#f8fafc] hover:bg-white'
                            }`}
                        >
                            <div className="flex justify-between items-center gap-2">
                                <span className="text-[13.5px] font-semibold text-[#0f172a]">New tax regime</span>
                                {regime === 'new' && <CheckCircle className="text-[#111827]" size={16} aria-hidden="true" />}
                            </div>
                            <p className="text-[12px] text-[#64748b] mt-1 leading-relaxed">
                                Lower tax rates, with standard deduction and no chapter VI-A exemptions.
                            </p>
                        </button>

                        <button
                            type="button"
                            onClick={() => setRegime('old')}
                            className={`w-full text-left p-4 rounded-xl transition-all ${
                                regime === 'old'
                                    ? 'ent-hero-tint ring-2 ring-[#111827] shadow-[var(--shadow-sm)]'
                                    : 'bg-[#f8fafc] hover:bg-white'
                            }`}
                        >
                            <div className="flex justify-between items-center gap-2">
                                <span className="text-[13.5px] font-semibold text-[#0f172a]">Old tax regime</span>
                                {regime === 'old' && <CheckCircle className="text-[#111827]" size={16} aria-hidden="true" />}
                            </div>
                            <p className="text-[12px] text-[#64748b] mt-1 leading-relaxed">
                                Standard slab rates, allowing 80C, 80D, and HRA deductions.
                            </p>
                        </button>
                    </div>
                </div>

                {/* Investment List */}
                <div className="lg:col-span-2">
                    <div className="ent-card overflow-hidden">
                        <div className="px-5 py-4 border-b border-slate-900/[0.06] flex flex-wrap items-center justify-between gap-3">
                            <h2 className="text-[14px] font-semibold text-[#0f172a]">Deductions &amp; investment proofs</h2>
                            <Button variant="secondary" size="sm" onClick={addInvestment}>
                                <Plus size={13} className="mr-1" aria-hidden="true" /> Add item
                            </Button>
                        </div>

                        <div className="ent-table-container">
                            <table className="ent-table w-full text-left">
                                <thead>
                                    <tr>
                                        <th>Section</th>
                                        <th>Description</th>
                                        <th>Declared amount</th>
                                        <th className="text-center">Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {investments.map((inv, index) => (
                                        <tr key={index}>
                                            <td className="w-36">
                                                <CustomSelect
                                                    options={[
                                                        { label: '80C', value: '80C' },
                                                        { label: '80D', value: '80D' },
                                                        { label: 'HRA', value: 'HRA' },
                                                        { label: 'Others', value: 'Others' },
                                                    ]}
                                                    value={inv.section}
                                                    onChange={(val) => {
                                                        const newInv = [...investments];
                                                        newInv[index].section = val;
                                                        setInvestments(newInv);
                                                    }}
                                                    searchable={false}
                                                    ariaLabel="Tax section"
                                                />
                                            </td>
                                            <td>
                                                <input
                                                    type="text"
                                                    value={inv.componentName}
                                                    onChange={(e) => {
                                                        const newInv = [...investments];
                                                        newInv[index].componentName = e.target.value;
                                                        setInvestments(newInv);
                                                    }}
                                                    placeholder="e.g. PPF, LIC, House rent"
                                                    className="ent-input w-full h-9"
                                                />
                                            </td>
                                            <td className="w-40">
                                                <input
                                                    type="number"
                                                    value={inv.declaredAmount}
                                                    onChange={(e) => {
                                                        const newInv = [...investments];
                                                        newInv[index].declaredAmount = Number(e.target.value);
                                                        setInvestments(newInv);
                                                    }}
                                                    className="ent-input w-full h-9 font-mono font-medium tabular-nums"
                                                />
                                            </td>
                                            <td className="text-center">
                                                <button
                                                    type="button"
                                                    onClick={() => removeInvestment(index)}
                                                    className="w-8 h-8 rounded-lg text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors"
                                                    aria-label="Remove investment item"
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {investments.length === 0 && (
                                <div className="py-12 text-center">
                                    <p className="text-[12.5px] text-[#64748b]">
                                        {loading ? 'Loading declarations…' : 'No investments declared yet'}
                                    </p>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

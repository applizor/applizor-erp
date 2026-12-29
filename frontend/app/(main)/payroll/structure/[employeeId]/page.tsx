'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { payrollApi, SalaryComponent } from '@/lib/api/payroll';
import { employeesApi } from '@/lib/api/hrms';
import PageHeader from '@/components/ui/PageHeader';
import { DollarSign, Calculator, Save, ArrowLeft, Calendar, Sparkles } from 'lucide-react';

import Link from 'next/link';
import { useCurrency } from '@/context/CurrencyContext';
import { getCurrencySymbol } from '@/lib/format';

export default function SalaryStructurePage({ params }: { params: { employeeId: string } }) {
    const toast = useToast();
    const { currency } = useCurrency();
    const router = useRouter();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [employee, setEmployee] = useState<any>(null);
    const [components, setComponents] = useState<SalaryComponent[]>([]);

    const [ctc, setCtc] = useState<number>(0);
    const [monthlySalary, setMonthlySalary] = useState<number>(0);
    const [breakdown, setBreakdown] = useState<Record<string, number>>({});

    useEffect(() => {
        loadData();
    }, []);

    const autoCalculateComponents = (monthlyVal: number, compList: SalaryComponent[] = components) => {
        if (!monthlyVal || monthlyVal <= 0) return;

        const basic = Math.round(monthlyVal * 0.50);
        const hra = Math.round(basic * 0.50);

        const basicComp = compList.find(c => c.name.toUpperCase().includes('BASIC'));
        const hraComp = compList.find(c => c.name.toUpperCase().includes('HRA'));
        const specialComp = compList.find(c => c.name.toUpperCase().includes('SPECIAL'));

        const newBreakdown: Record<string, number> = {};
        compList.forEach(c => newBreakdown[c.id] = 0);

        let allocated = 0;
        if (basicComp) {
            newBreakdown[basicComp.id] = basic;
            allocated += basic;
        }
        if (hraComp) {
            newBreakdown[hraComp.id] = hra;
            allocated += hra;
        }
        if (specialComp) {
            const balance = monthlyVal - allocated;
            newBreakdown[specialComp.id] = balance > 0 ? balance : 0;
        }

        setBreakdown(newBreakdown);
    };

    const loadData = async () => {
        try {
            const [emp, comps, struct] = await Promise.all([
                employeesApi.getById(params.employeeId),
                payrollApi.getComponents(),
                payrollApi.getStructure(params.employeeId).catch(() => null)
            ]);

            setEmployee(emp);
            setComponents(comps);

            if (struct && Number(struct.ctc) > 0) {
                const ctcVal = Number(struct.ctc);
                setCtc(ctcVal);
                setMonthlySalary(Math.round(ctcVal / 12));
                const mapping: any = {};
                struct.components.forEach((c: any) => mapping[c.componentId] = Number(c.monthlyAmount));
                setBreakdown(mapping);
            }
        } catch (error) {
            console.error('Load error:', error);
            toast.error('Sync failed');
        } finally {
            setLoading(false);
        }
    };

    const handleMonthlyChange = (val: number) => {
        setMonthlySalary(val);
        const newCtc = val * 12;
        setCtc(newCtc);
        autoCalculateComponents(val);
    };

    const handleCtcChange = (val: number) => {
        setCtc(val);
        const newMonthly = Math.round(val / 12);
        setMonthlySalary(newMonthly);
        autoCalculateComponents(newMonthly);
    };

    const handleManualAutoAllocate = () => {
        const val = monthlySalary || (ctc ? Math.round(ctc / 12) : 0);
        if (!val) {
            toast.error('Please enter a valid Monthly Salary or CTC amount first');
            return;
        }
        autoCalculateComponents(val);
        toast.success('Strategy auto-calculated (Basic 50%, HRA 50% of Basic, Special Allowance balance)');
    };

    const handleSave = async () => {
        try {
            setSaving(true);
            let gross = 0;
            let deductions = 0;

            const componentList = Object.entries(breakdown).map(([compId, amount]) => {
                const comp = components.find(c => c.id === compId);
                if (comp) {
                    if (comp.type === 'earning') gross += amount;
                    if (comp.type === 'deduction') deductions += amount;
                }
                return { componentId: compId, amount };
            });

            await payrollApi.saveStructure(params.employeeId, {
                ctc: ctc || monthlySalary * 12,
                netSalary: gross - deductions,
                components: componentList
            });

            toast.success('Salary structure saved');
            router.push('/payroll/structure');
        } catch (error) {
            toast.error('Failed to save configuration');
        } finally {
            setSaving(false);
        }
    };

    if (loading) return (
        <div className="ent-card py-16 flex flex-col items-center justify-center">
            <LoadingSpinner size="lg" />
            <p className="mt-3 text-[12.5px] font-medium text-[#64748b]">Loading salary structure…</p>
        </div>
    );

    return (
        <div className="max-w-4xl mx-auto space-y-5">
            <PageHeader
                title="Salary structure"
                subtitle={employee ? `Configure pay breakdown for ${employee.firstName} ${employee.lastName}` : 'Configure employee pay breakdown'}
                icon={Calculator}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="ent-badge ent-badge-success">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#16a34a]" aria-hidden="true" />
                            Active session
                        </span>
                        <Link href="/payroll/structure" className="btn-secondary gap-1.5 whitespace-nowrap">
                            <ArrowLeft size={14} aria-hidden="true" /> Back
                        </Link>
                    </div>
                }
            />

            <div className="ent-card p-6 md:p-8 space-y-8">
                {/* Dual Input Section: Monthly Salary & Annual CTC */}
                <div className="ent-hero-tint p-6 rounded-xl space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#0f172a]">
                            <Sparkles size={15} className="text-[#c2410c]" aria-hidden="true" />
                            Compensation calculator &amp; auto-allocation
                        </div>
                        <span className="text-[12px] text-[#64748b]">
                            Enter monthly gross or annual CTC
                        </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                        {/* Monthly Salary Input */}
                        <div className="md:col-span-5 ent-form-group">
                            <label htmlFor="monthly-gross-input" className="ent-label flex items-center gap-1.5">
                                <Calendar size={12} className="text-[#1d4ed8]" aria-hidden="true" /> Monthly gross salary
                            </label>
                            <div className="relative">
                                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b] font-medium text-[11.5px]">{getCurrencySymbol(currency)}/mo</span>
                                <input
                                    id="monthly-gross-input"
                                    type="number"
                                    value={monthlySalary || ''}
                                    onChange={(e) => handleMonthlyChange(Number(e.target.value))}
                                    className="ent-input w-full pl-14 h-11 text-[16px] font-semibold tabular-nums"
                                    placeholder="e.g. 12000"
                                />
                            </div>
                        </div>

                        {/* Annual CTC Input */}
                        <div className="md:col-span-4 ent-form-group">
                            <label htmlFor="annual-ctc-input" className="ent-label flex items-center gap-1.5">
                                <DollarSign size={12} className="text-[#15803d]" aria-hidden="true" /> Annual CTC
                            </label>
                            <div className="relative">
                                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b] font-medium text-[11.5px]">{getCurrencySymbol(currency)}/yr</span>
                                <input
                                    id="annual-ctc-input"
                                    type="number"
                                    value={ctc || ''}
                                    onChange={(e) => handleCtcChange(Number(e.target.value))}
                                    className="ent-input w-full pl-14 h-11 text-[16px] font-semibold tabular-nums"
                                    placeholder="e.g. 144000"
                                />
                            </div>
                        </div>

                        {/* Auto Allocate Button */}
                        <div className="md:col-span-3">
                            <button
                                type="button"
                                onClick={handleManualAutoAllocate}
                                className="btn-primary w-full h-11 gap-2 whitespace-nowrap"
                            >
                                <Calculator size={14} aria-hidden="true" /> Auto-allocate
                            </button>
                        </div>
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-10">
                    <div className="space-y-4">
                        <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-900/[0.06]">
                            <div className="w-2.5 h-2.5 rounded-full bg-[#16a34a]" aria-hidden="true" />
                            <h3 className="text-[13.5px] font-semibold text-[#0f172a]">Earning components</h3>
                        </div>
                        <div className="space-y-4">
                            {components.filter(c => c.type === 'earning').map(comp => (
                                <div key={comp.id} className="ent-form-group">
                                    <label className="ent-label">{comp.name}</label>
                                    <input
                                        type="number"
                                        value={breakdown[comp.id] || 0}
                                        onChange={(e) => setBreakdown({ ...breakdown, [comp.id]: Number(e.target.value) })}
                                        className="ent-input w-full font-mono tabular-nums"
                                    />
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="space-y-4">
                        <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-900/[0.06]">
                            <div className="w-2.5 h-2.5 rounded-full bg-[#e11d48]" aria-hidden="true" />
                            <h3 className="text-[13.5px] font-semibold text-[#0f172a]">Deduction components</h3>
                        </div>
                        <div className="space-y-4">
                            {components.filter(c => c.type === 'deduction').map(comp => (
                                <div key={comp.id} className="ent-form-group">
                                    <label className="ent-label">{comp.name}</label>
                                    <input
                                        type="number"
                                        value={breakdown[comp.id] || 0}
                                        onChange={(e) => setBreakdown({ ...breakdown, [comp.id]: Number(e.target.value) })}
                                        className="ent-input w-full font-mono tabular-nums"
                                    />
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                <div className="ent-hero-tint rounded-xl p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
                    <div className="flex flex-wrap gap-8 md:gap-12">
                        <div>
                            <p className="text-[12px] font-medium text-[#64748b]">Gross salary (monthly)</p>
                            <p className="text-[22px] font-semibold text-[#0f172a] tracking-[-0.025em] font-mono tabular-nums mt-0.5">
                                {new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Object.entries(breakdown).reduce((sum, [id, val]) => {
                                    const c = components.find(x => x.id === id);
                                    return c?.type === 'earning' ? sum + val : sum;
                                }, 0))}
                            </p>
                        </div>
                        <div>
                            <p className="text-[12px] font-medium text-[#64748b]">Net take-home</p>
                            <p className="text-[22px] font-semibold text-[#15803d] tracking-[-0.025em] font-mono tabular-nums mt-0.5">
                                {new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Object.entries(breakdown).reduce((sum, [id, val]) => {
                                    const c = components.find(x => x.id === id);
                                    return c?.type === 'earning' ? sum + val : sum - val;
                                }, 0))}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={saving}
                        className="btn-primary h-11 px-7 gap-2 whitespace-nowrap"
                    >
                        {saving ? (
                            <>
                                <LoadingSpinner size="sm" />
                                <span>Saving…</span>
                            </>
                        ) : (
                            <>
                                <Save size={15} aria-hidden="true" />
                                <span>Save structure</span>
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}

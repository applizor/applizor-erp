'use client';

import { useState, useMemo } from 'react';
import { Plus, Trash2, AlertCircle } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { getCurrencySymbol } from '@/lib/format';

const INR = getCurrencySymbol('INR');

export interface PTSlab {
    min: number;
    max: number;
    amount: number;
    exceptionMonth?: number;
    exceptionAmount?: number;
}

interface PTSlabsConfigProps {
    slabs: PTSlab[] | Record<string, PTSlab[]>;
    onChange: (slabs: Record<string, PTSlab[]>) => void;
    enabled: boolean;
}

const SUPPORTED_STATES = [
    'Maharashtra',
    'Madhya Pradesh',
    'Karnataka',
    'Gujarat',
    'Tamil Nadu',
    'West Bengal',
    'Telangana',
    'Andhra Pradesh',
    'Delhi',
    'Other'
];

export default function PTSlabsConfig({ slabs, onChange, enabled }: PTSlabsConfigProps) {
    const [activeState, setActiveState] = useState<string>('Maharashtra');

    // Normalize input to object
    const slabMap: Record<string, PTSlab[]> = useMemo(() => {
        if (Array.isArray(slabs)) {
            return { 'Maharashtra': slabs };
        }
        return slabs || {};
    }, [slabs]);

    const activeSlabs = slabMap[activeState] || [];

    const updateMap = (state: string, newSlabs: PTSlab[]) => {
        const newMap = { ...slabMap, [state]: newSlabs };
        onChange(newMap);
    };

    const addSlab = () => {
        const newSlab: PTSlab = { min: 0, max: 0, amount: 200 };
        // Suggest min based on last max
        if (activeSlabs.length > 0) {
            const lastSlab = activeSlabs[activeSlabs.length - 1];
            newSlab.min = lastSlab.max + 1;
            newSlab.max = 999999999;
        }
        updateMap(activeState, [...activeSlabs, newSlab]);
    };

    const removeSlab = (index: number) => {
        const newSlabs = [...activeSlabs];
        newSlabs.splice(index, 1);
        updateMap(activeState, newSlabs);
    };

    const updateSlab = (index: number, field: keyof PTSlab, value: number) => {
        const newSlabs = [...activeSlabs];
        newSlabs[index] = { ...newSlabs[index], [field]: value };
        updateMap(activeState, newSlabs);
    };

    if (!enabled) return null;

    return (
        <div className="ent-card p-6 md:col-span-2 space-y-5 animate-fade-in">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/[0.06] pb-4">
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center font-semibold text-[12px] shrink-0">
                        PT
                    </div>
                    <div>
                        <h3 className="text-[14px] font-semibold text-[#0f172a]">Professional tax slabs</h3>
                        <p className="text-[12px] text-[#64748b] mt-0.5">State-specific deduction rules</p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={addSlab}
                    className="btn-secondary h-8 px-3.5 text-[12px] gap-1.5 whitespace-nowrap"
                >
                    <Plus size={13} aria-hidden="true" /> Add range
                </button>
            </div>

            {/* State Tabs */}
            <div className="overflow-x-auto no-scrollbar pb-1">
                <div className="ent-seg-tabs" role="tablist" aria-label="States">
                    {SUPPORTED_STATES.map(state => {
                        const hasRule = (slabMap[state] || []).length > 0;
                        return (
                            <button
                                key={state}
                                type="button"
                                role="tab"
                                aria-selected={activeState === state}
                                data-active={activeState === state ? 'true' : 'false'}
                                onClick={() => setActiveState(state)}
                                className="ent-seg-tab inline-flex items-center gap-1.5"
                            >
                                <span>{state}</span>
                                {hasRule && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#16a34a]" aria-label="Configured" />
                                )}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="ent-card overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="ent-table w-full">
                        <thead>
                            <tr>
                                <th className="w-[20%] text-left">Min salary ({INR})</th>
                                <th className="w-[20%] text-left">Max salary ({INR})</th>
                                <th className="w-[15%] text-left">Amount ({INR})</th>
                                <th className="w-[18%] text-left">Exception month</th>
                                <th className="w-[17%] text-left">Exception amount ({INR})</th>
                                <th className="w-[10%] text-center">Action</th>
                            </tr>
                        </thead>
                        <tbody>
                            {activeSlabs.length === 0 ? (
                                <tr>
                                    <td colSpan={6} className="text-center py-8 text-[12.5px] text-[#64748b]">
                                        No slabs defined for <span className="font-semibold text-[#0f172a]">{activeState}</span>.
                                    </td>
                                </tr>
                            ) : (
                                activeSlabs.map((slab, index) => (
                                    <tr key={index}>
                                        <td>
                                            <input
                                                type="number"
                                                value={slab.min}
                                                onChange={(e) => updateSlab(index, 'min', parseFloat(e.target.value))}
                                                className="ent-input w-full h-9 tabular-nums"
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                value={slab.max}
                                                onChange={(e) => updateSlab(index, 'max', parseFloat(e.target.value))}
                                                className="ent-input w-full h-9 tabular-nums"
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                value={slab.amount}
                                                onChange={(e) => updateSlab(index, 'amount', parseFloat(e.target.value))}
                                                className="ent-input w-full h-9 tabular-nums"
                                            />
                                        </td>
                                        <td>
                                            <CustomSelect
                                                options={[
                                                    { label: 'None', value: '' },
                                                    { label: 'February (2)', value: '2' },
                                                    { label: 'March (3)', value: '3' },
                                                ]}
                                                value={slab.exceptionMonth ? String(slab.exceptionMonth) : ''}
                                                onChange={(val) => updateSlab(index, 'exceptionMonth', val ? parseInt(val, 10) : 0)}
                                                searchable={false}
                                                ariaLabel="Exception month"
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                value={slab.exceptionAmount || 0}
                                                disabled={!slab.exceptionMonth}
                                                onChange={(e) => updateSlab(index, 'exceptionAmount', parseFloat(e.target.value))}
                                                className="ent-input w-full h-9 tabular-nums"
                                            />
                                        </td>
                                        <td className="text-center">
                                            <button
                                                type="button"
                                                onClick={() => removeSlab(index)}
                                                className="w-8 h-8 rounded-lg text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors"
                                                aria-label="Remove slab"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            <div className="flex items-start gap-2.5 p-3.5 bg-[#e8f2ff] rounded-xl text-[12.5px] text-[#1d4ed8]">
                <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                <p className="leading-relaxed">
                    <strong>Logic for {activeState}:</strong> If an employee&apos;s <strong>Gross salary</strong> falls between Min and Max, the configured amount is deducted.
                </p>
            </div>
        </div>
    );
}

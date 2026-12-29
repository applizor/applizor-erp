'use client';

import { Plus, Trash2, AlertCircle } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';

export interface SlabRow {
    min: number;
    max: number | string; // Can be a number or 'Infinity' or ''
    amount?: number;
    rate?: number;
}

interface SlabBracketEditorProps {
    value: SlabRow[] | any;
    onChange: (value: any[]) => void;
    ruleType: string; // 'slab' is expected, but we show this component when selected
    valueType: 'amount' | 'rate'; // Whether the output value is amount or rate
}

export default function SlabBracketEditor({ value, onChange, ruleType, valueType }: SlabBracketEditorProps) {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    // Normalize incoming legacy data (from -> min, to -> max, tax -> amount)
    const slabs: SlabRow[] = (Array.isArray(value) ? value : []).map((row: any) => {
        const min = row.min !== undefined ? row.min : (row.from !== undefined ? row.from : 0);
        let max = row.max !== undefined ? row.max : (row.to !== undefined ? row.to : 'Infinity');
        if (max === 999999 || max === 999999999 || max === 'Infinity') {
            max = 'Infinity';
        } else {
            max = Number(max);
        }
        const amount = row.amount !== undefined ? Number(row.amount) : (row.tax !== undefined ? Number(row.tax) : 0);
        const rate = row.rate !== undefined ? Number(row.rate) : 0;
        return { min, max, amount, rate };
    });

    const propagateChange = (updatedSlabs: SlabRow[]) => {
        const mapped = updatedSlabs.map(row => {
            const maxVal = row.max === 'Infinity' ? 999999999 : Number(row.max);
            return {
                min: Number(row.min),
                max: maxVal,
                amount: Number(row.amount ?? 0),
                rate: Number(row.rate ?? 0),
                from: Number(row.min),
                to: maxVal,
                tax: Number(row.amount ?? 0)
            };
        });
        onChange(mapped);
    };

    const handleAddRow = () => {
        const newRow: SlabRow = { min: 0, max: 'Infinity' };
        if (valueType === 'rate') {
            newRow.rate = 0;
            newRow.amount = 0;
        } else {
            newRow.amount = 0;
            newRow.rate = 0;
        }

        // If there are existing rows, set the new row's min to the last row's max + 1
        if (slabs.length > 0) {
            const lastRow = slabs[slabs.length - 1];
            const lastMax = Number(lastRow.max);
            if (!isNaN(lastMax) && isFinite(lastMax)) {
                newRow.min = lastMax + 1;
            }
        }
        
        propagateChange([...slabs, newRow]);
    };

    const handleRemoveRow = (index: number) => {
        const updated = [...slabs];
        updated.splice(index, 1);
        propagateChange(updated);
    };

    const handleFieldChange = (index: number, field: keyof SlabRow, val: any) => {
        const updated = [...slabs];
        const row = { ...updated[index] };

        if (field === 'min') {
            row.min = val === '' ? 0 : parseFloat(val) || 0;
        } else if (field === 'max') {
            if (val === '' || val === 'Infinity') {
                row.max = 'Infinity';
            } else {
                row.max = parseFloat(val) || 0;
            }
        } else if (field === 'amount') {
            row.amount = val === '' ? 0 : parseFloat(val) || 0;
        } else if (field === 'rate') {
            row.rate = val === '' ? 0 : parseFloat(val) || 0;
        }

        updated[index] = row;
        propagateChange(updated);
    };

    if (ruleType !== 'slab') return null;

    return (
        <div className={`rounded-xl border p-4 space-y-4 ${isGlass ? 'glass-panel' : 'bg-white/60 border-white shadow-[var(--shadow-sm)]'}`}>
            <div className="flex items-center justify-between gap-3">
                <div>
                    <h4 className="text-[13.5px] font-semibold text-[#0f172a]">Slab bracket editor</h4>
                    <p className="text-[11.5px] text-[#64748b] mt-0.5">Define continuous ranges and matching rates or amounts</p>
                </div>
                <button
                    type="button"
                    onClick={handleAddRow}
                    className="btn-primary h-8 px-3 text-[12px] gap-1.5"
                >
                    <Plus size={12} /> Add bracket
                </button>
            </div>

            <div className={`overflow-x-auto rounded-xl border ${isGlass ? 'glass-table border-[color:var(--glass-border-soft)]' : 'border-white bg-white/80'}`}>
                <table className="ent-table w-full text-left">
                    <thead>
                        <tr>
                            <th className="w-[30%]">Salary from</th>
                            <th className="w-[30%]">Salary to</th>
                            <th className="w-[25%]">
                                {valueType === 'rate' ? 'Rate (%)' : 'Deduction amount'}
                            </th>
                            <th className="w-[15%] text-center">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {slabs.length === 0 ? (
                            <tr>
                                <td colSpan={4} className="text-center py-8 text-[12.5px] text-[#64748b]">
                                    No brackets defined yet. Click Add bracket to start.
                                </td>
                            </tr>
                        ) : (
                            slabs.map((row, index) => (
                                <tr key={index}>
                                    <td className="px-3 py-2">
                                        <div className="relative">
                                            <input
                                                type="number"
                                                required
                                                min={0}
                                                className="ent-input w-full h-9"
                                                value={row.min}
                                                onChange={(e) => handleFieldChange(index, 'min', e.target.value)}
                                                placeholder="0"
                                            />
                                        </div>
                                    </td>
                                    <td className="px-3 py-2">
                                        <div className="flex items-center gap-2">
                                            <input
                                                type={row.max === 'Infinity' ? 'text' : 'number'}
                                                required
                                                className="ent-input w-full h-9"
                                                value={row.max === 'Infinity' ? 'Above limit / Infinity' : row.max}
                                                disabled={row.max === 'Infinity'}
                                                onChange={(e) => handleFieldChange(index, 'max', e.target.value)}
                                                placeholder="Infinity"
                                            />
                                            {row.max !== 'Infinity' ? (
                                                <button
                                                    type="button"
                                                    onClick={() => handleFieldChange(index, 'max', 'Infinity')}
                                                    className="px-2.5 py-1 text-[10.5px] font-medium text-[#475569] hover:text-[#0f172a] bg-[#eef2f6] rounded-lg whitespace-nowrap"
                                                >
                                                    Infinity
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => handleFieldChange(index, 'max', row.min + 10000)}
                                                    className="px-2.5 py-1 text-[10.5px] font-medium text-[#1d4ed8] hover:opacity-80 bg-[#e8f2ff] rounded-lg whitespace-nowrap"
                                                >
                                                    Numeric
                                                </button>
                                            )}
                                        </div>
                                    </td>
                                    <td className="px-3 py-2">
                                        {valueType === 'rate' ? (
                                            <input
                                                type="number"
                                                step="0.01"
                                                required
                                                min={0}
                                                max={100}
                                                className="ent-input w-full h-9"
                                                value={row.rate ?? 0}
                                                onChange={(e) => handleFieldChange(index, 'rate', e.target.value)}
                                                placeholder="e.g. 5"
                                            />
                                        ) : (
                                            <input
                                                type="number"
                                                required
                                                min={0}
                                                className="ent-input w-full h-9"
                                                value={row.amount ?? 0}
                                                onChange={(e) => handleFieldChange(index, 'amount', e.target.value)}
                                                placeholder="e.g. 200"
                                            />
                                        )}
                                    </td>
                                    <td className="px-3 py-2 text-center">
                                        <button
                                            type="button"
                                            onClick={() => handleRemoveRow(index)}
                                            className="p-1.5 text-[#64748b] hover:text-[#be123c] transition-colors rounded-full hover:bg-[#fdecec]"
                                            title="Delete row"
                                        >
                                            <Trash2 size={13} />
                                        </button>
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>

            <div className={`flex items-start gap-2.5 p-3 rounded-xl border ${isGlass ? 'bg-[color:var(--glass-input-bg)] border-[color:var(--glass-border-soft)]' : 'bg-[#e8f2ff]/70 border-white'}`}>
                <AlertCircle size={14} className={`mt-0.5 flex-shrink-0 ${isGlass ? 'text-[color:var(--glass-accent)]' : 'text-[#1d4ed8]'}`} />
                <p className={`text-[11.5px] leading-relaxed ${isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-[#1e3a8a]'}`}>
                    Ensure range bounds do not overlap. The final range should end at Infinity to catch all higher values.
                </p>
            </div>
        </div>
    );
}

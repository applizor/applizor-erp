'use client';

import { useState, useEffect } from 'react';
import { useToast } from '@/hooks/useToast';
import { Plus, Trash2, Loader2, Box, Scale } from 'lucide-react';
import api from '@/lib/api';

interface UnitType {
    id: string;
    name: string;
    symbol: string;
    isActive: boolean;
}

export default function UnitConfiguration() {
    const [units, setUnits] = useState<UnitType[]>([]);
    const [loading, setLoading] = useState(true);
    const [creating, setCreating] = useState(false);
    const toast = useToast();

    // New Unit Form State
    const [newName, setNewName] = useState('');
    const [newSymbol, setNewSymbol] = useState('');

    useEffect(() => {
        fetchUnits();
    }, []);

    const fetchUnits = async () => {
        try {
            const res = await api.get('/settings/units');
            setUnits(res.data);
        } catch (error) {
            console.error(error);
            toast.error('Failed to load units');
        } finally {
            setLoading(false);
        }
    };

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        setCreating(true);
        try {
            const res = await api.post('/settings/units', {
                name: newName,
                symbol: newSymbol
            });
            setUnits([res.data, ...units]);
            setNewName('');
            setNewSymbol('');
            toast.success('Unit type added');
        } catch (error) {
            console.error(error);
            toast.error('Failed to add unit type');
        } finally {
            setCreating(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!confirm('Are you sure you want to delete this unit type?')) return;
        try {
            await api.delete(`/settings/units/${id}`);
            setUnits(units.filter(u => u.id !== id));
            toast.success('Unit type deleted');
        } catch (error) {
            console.error(error);
            toast.error('Failed to delete unit type');
        }
    };

    if (loading) return <div className="p-10 text-center"><Loader2 className="animate-spin mx-auto text-slate-400" /></div>;

    return (
        <div className="space-y-5">
            <div className="ent-card p-6">
                <div className="flex items-center gap-3 mb-4">
                    <span className="w-9 h-9 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                        <Scale size={16} />
                    </span>
                    <h3 className="text-[15px] font-semibold text-[#0f172a]">
                        New measurement unit
                    </h3>
                </div>
                <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
                    <div className="ent-form-group md:col-span-2">
                        <label className="ent-label">Unit name</label>
                        <input
                            type="text"
                            placeholder="e.g. Kilogram, Hour, Box"
                            value={newName}
                            onChange={e => setNewName(e.target.value)}
                            required
                            className="ent-input"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">Symbol</label>
                        <input
                            type="text"
                            placeholder="e.g. kg, hr, box"
                            value={newSymbol}
                            onChange={e => setNewSymbol(e.target.value)}
                            required
                            className="ent-input"
                        />
                    </div>
                    <div className="ent-form-group">
                        <button
                            type="submit"
                            disabled={creating}
                            className="btn-primary w-full gap-2 whitespace-nowrap"
                        >
                            {creating ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                            Add unit
                        </button>
                    </div>
                </form>

                {/* Suggestions Section */}
                <div className="mt-5 pt-5 border-t border-slate-900/[0.06]">
                    <p className="text-[12px] font-medium text-[#64748b] mb-3">Quick presets</p>
                    <div className="flex flex-wrap gap-2">
                        {[
                            { name: 'Service', symbol: 'srv' },
                            { name: 'Hours', symbol: 'hr' },
                            { name: 'Month', symbol: 'mo' },
                            { name: 'Year', symbol: 'yr' },
                            { name: 'Quantity', symbol: 'qty' },
                            { name: 'Each', symbol: 'ea' },
                            { name: 'Numbers', symbol: 'nos' }
                        ].map((sug) => (
                            <button
                                key={sug.symbol}
                                type="button"
                                onClick={() => {
                                    setNewName(sug.name);
                                    setNewSymbol(sug.symbol);
                                }}
                                className="px-3.5 py-1.5 bg-slate-50/80 border border-slate-900/[0.08] rounded-lg text-[12px] font-medium text-[#334155] hover:bg-white hover:border-[#111827] hover:text-[#0f172a] transition-colors cursor-pointer whitespace-nowrap"
                            >
                                {sug.name} ({sug.symbol})
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            <div className="ent-card overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th className="text-left">Name</th>
                                <th className="text-left">Symbol</th>
                                <th className="text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {units.length === 0 ? (
                                <tr>
                                    <td colSpan={3} className="text-center py-8 text-[13px] text-[#64748b]">No units configured.</td>
                                </tr>
                            ) : (
                                units.map(unit => (
                                    <tr key={unit.id}>
                                        <td className="font-medium text-[#0f172a]">{unit.name}</td>
                                        <td>
                                            <span className="ent-badge ent-badge-neutral font-mono">{unit.symbol}</span>
                                        </td>
                                        <td className="text-right">
                                            <button
                                                onClick={() => handleDelete(unit.id)}
                                                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                title="Delete unit"
                                                aria-label={`Delete ${unit.name}`}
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
        </div>
    );
}

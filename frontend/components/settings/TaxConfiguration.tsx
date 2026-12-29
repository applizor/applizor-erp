'use client';

import { useState, useEffect } from 'react';
import { useToast } from '@/hooks/useToast';
import { Plus, Trash2, Loader2, Percent } from 'lucide-react';
import api from '@/lib/api';

interface TaxRate {
    id: string;
    name: string;
    percentage: number;
    description: string;
    isActive: boolean;
}

export default function TaxConfiguration() {
    const [taxes, setTaxes] = useState<TaxRate[]>([]);
    const [loading, setLoading] = useState(true);
    const [creating, setCreating] = useState(false);
    const toast = useToast();

    // New Tax Form State
    const [newName, setNewName] = useState('');
    const [newPercentage, setNewPercentage] = useState('');
    const [newDescription, setNewDescription] = useState('');

    useEffect(() => {
        fetchTaxes();
    }, []);

    const fetchTaxes = async () => {
        try {
            const res = await api.get('/settings/taxes');
            setTaxes(res.data);
        } catch (error) {
            console.error(error);
            toast.error('Failed to load tax rates');
        } finally {
            setLoading(false);
        }
    };

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        setCreating(true);
        try {
            const res = await api.post('/settings/taxes', {
                name: newName,
                percentage: parseFloat(newPercentage),
                description: newDescription
            });
            setTaxes([res.data, ...taxes]);
            setNewName('');
            setNewPercentage('');
            setNewDescription('');
            toast.success('Tax rate added');
        } catch (error) {
            console.error(error);
            toast.error('Failed to add tax rate');
        } finally {
            setCreating(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!confirm('Are you sure you want to delete this tax rate?')) return;
        try {
            await api.delete(`/settings/taxes/${id}`);
            setTaxes(taxes.filter(t => t.id !== id));
            toast.success('Tax rate deleted');
        } catch (error) {
            console.error(error);
            toast.error('Failed to delete tax rate');
        }
    };

    if (loading) return <div className="p-10 text-center"><Loader2 className="animate-spin mx-auto text-slate-400" /></div>;

    return (
        <div className="space-y-5">
            <div className="ent-card p-6">
                <div className="flex items-center gap-3 mb-4">
                    <span className="w-9 h-9 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                        <Percent size={16} />
                    </span>
                    <h3 className="text-[15px] font-semibold text-[#0f172a]">
                        New tax rate
                    </h3>
                </div>
                <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
                    <div className="ent-form-group">
                        <label className="ent-label">Name</label>
                        <input
                            type="text"
                            placeholder="e.g. GST 18%"
                            value={newName}
                            onChange={e => setNewName(e.target.value)}
                            required
                            className="ent-input"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">Rate (%)</label>
                        <input
                            type="number"
                            step="0.01"
                            placeholder="18.00"
                            value={newPercentage}
                            onChange={e => setNewPercentage(e.target.value)}
                            required
                            className="ent-input"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">Description</label>
                        <input
                            type="text"
                            placeholder="Optional"
                            value={newDescription}
                            onChange={e => setNewDescription(e.target.value)}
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
                            Add tax
                        </button>
                    </div>
                </form>

                {/* Suggestions Section */}
                <div className="mt-5 pt-5 border-t border-slate-900/[0.06]">
                    <p className="text-[12px] font-medium text-[#64748b] mb-3">Quick presets</p>
                    <div className="flex flex-wrap gap-2">
                        {[
                            { name: 'GST 18%', percentage: '18', description: 'Standard GST Rate' },
                            { name: 'GST 12%', percentage: '12', description: 'Reduced GST Rate' },
                            { name: 'GST 5%', percentage: '5', description: 'Essential GST Rate' },
                            { name: 'GST 28%', percentage: '28', description: 'Luxury GST Rate' },
                            { name: 'VAT 15%', percentage: '15', description: 'Standard VAT' },
                            { name: 'No Tax', percentage: '0', description: 'Exempt' }
                        ].map((sug) => (
                            <button
                                key={sug.name}
                                type="button"
                                onClick={() => {
                                    setNewName(sug.name);
                                    setNewPercentage(sug.percentage);
                                    setNewDescription(sug.description);
                                }}
                                className="px-3.5 py-1.5 bg-slate-50/80 border border-slate-900/[0.08] rounded-lg text-[12px] font-medium text-[#334155] hover:bg-white hover:border-[#111827] hover:text-[#0f172a] transition-colors cursor-pointer whitespace-nowrap"
                            >
                                {sug.name}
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
                                <th className="text-right">Rate</th>
                                <th className="text-left">Description</th>
                                <th className="text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {taxes.length === 0 ? (
                                <tr>
                                    <td colSpan={4} className="text-center py-8 text-[13px] text-[#64748b]">No tax rates configured.</td>
                                </tr>
                            ) : (
                                taxes.map(tax => (
                                    <tr key={tax.id}>
                                        <td className="font-medium text-[#0f172a]">{tax.name}</td>
                                        <td className="font-semibold text-[#0f172a] text-right tabular-nums">{Number(tax.percentage).toFixed(2)}%</td>
                                        <td className="text-[#64748b]">{tax.description || '—'}</td>
                                        <td className="text-right">
                                            <button
                                                onClick={() => handleDelete(tax.id)}
                                                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                title="Delete tax rate"
                                                aria-label={`Delete ${tax.name}`}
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

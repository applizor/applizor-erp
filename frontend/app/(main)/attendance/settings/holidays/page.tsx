'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { Calendar as CalendarIcon, Plus, Trash2, Edit2 } from 'lucide-react';
import { useConfirm } from '@/context/ConfirmationContext';
import { formatDate } from '@/lib/format';
import { Dialog } from '@/components/ui/Dialog';

interface Holiday {
    id: string;
    name: string;
    date: string;
    isRecurring: boolean;
}

export default function HolidaysPage() {
    const [holidays, setHolidays] = useState<Holiday[]>([]);
    const { confirm } = useConfirm();
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingHoliday, setEditingHoliday] = useState<Holiday | null>(null);
    const [formData, setFormData] = useState({
        name: '',
        date: new Date().toISOString().split('T')[0],
        isRecurring: false
    });

    const currentYear = new Date().getFullYear();

    useEffect(() => {
        loadHolidays();
    }, []);

    const loadHolidays = async () => {
        try {
            setLoading(true);
            const res = await api.get(`/attendance/holidays?year=${currentYear}`);
            setHolidays(res.data);
        } catch (error) {
            console.error('Failed to load holidays:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            if (editingHoliday) {
                await api.put(`/attendance/holidays/${editingHoliday.id}`, formData);
            } else {
                await api.post('/attendance/holidays', formData);
            }
            setIsModalOpen(false);
            setEditingHoliday(null);
            setFormData({ name: '', date: '', isRecurring: false });
            loadHolidays();
        } catch (error) {
            console.error('Failed to save holiday:', error);
        }
    };

    return (
        <div className="space-y-6 max-w-4xl mx-auto">
            <div className="flex flex-wrap justify-between items-center gap-4">
                <div>
                    <h1 className="ent-page-title">Holiday calendar {currentYear}</h1>
                    <p className="ent-page-subtitle">Manage public and company holidays</p>
                </div>
                <button
                    type="button"
                    onClick={() => { setEditingHoliday(null); setFormData({ name: '', date: '', isRecurring: false }); setIsModalOpen(true); }}
                    className="btn-primary gap-1.5"
                >
                    <Plus size={15} aria-hidden="true" />
                    Add holiday
                </button>
            </div>

            <div className="ent-card overflow-hidden">
                <ul className="divide-y divide-slate-900/[0.06]">
                    {holidays.length === 0 ? (
                        <li className="px-6 py-10 text-center text-sm text-[#64748b]">No holidays added for this year.</li>
                    ) : (
                        holidays.map((holiday) => (
                            <li key={holiday.id} className="px-5 py-4 hover:bg-white/70 flex justify-between items-center transition-colors">
                                <div className="flex items-center gap-3.5 min-w-0">
                                    <div className="shrink-0 h-9 w-9 rounded-lg bg-[#e8f2ff] flex items-center justify-center text-[#1d4ed8]">
                                        <CalendarIcon size={17} aria-hidden="true" />
                                    </div>
                                    <div className="min-w-0">
                                        <div className="text-[13.5px] font-semibold text-[#0f172a] truncate">{holiday.name}</div>
                                        <div className="text-[12px] text-[#64748b] flex items-center gap-2 mt-0.5">
                                            <span>{formatDate(holiday.date, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
                                            {holiday.isRecurring && <span className="ent-badge ent-badge-neutral">Recurring</span>}
                                        </div>
                                    </div>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <button
                                        onClick={() => {
                                            setEditingHoliday(holiday);
                                            setFormData({
                                                name: holiday.name,
                                                date: new Date(holiday.date).toISOString().split('T')[0],
                                                isRecurring: holiday.isRecurring
                                            });
                                            setIsModalOpen(true);
                                        }}
                                        className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors"
                                        title="Edit holiday"
                                        aria-label={`Edit ${holiday.name}`}
                                    >
                                        <Edit2 size={15} />
                                    </button>
                                    <button
                                        onClick={async () => {
                                            if (await confirm({ message: 'Delete holiday?', type: 'danger' })) {
                                                await api.delete(`/attendance/holidays/${holiday.id}`);
                                                loadHolidays();
                                            }
                                        }}
                                        className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors"
                                        title="Delete holiday"
                                        aria-label={`Delete ${holiday.name}`}
                                    >
                                        <Trash2 size={15} />
                                    </button>
                                </div>
                            </li>
                        ))
                    )}
                </ul>
            </div>

            <Dialog
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title={editingHoliday ? 'Edit Holiday' : 'Add New Holiday'}
                maxWidth="md"
            >
                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div>
                                <label htmlFor="holiday-name" className="ent-label">Name</label>
                                <input
                                    id="holiday-name"
                                    type="text"
                                    required
                                    value={formData.name}
                                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                    className="ent-input w-full"
                                />
                            </div>
                            <div>
                                <label htmlFor="holiday-date" className="ent-label">Date</label>
                                <input
                                    id="holiday-date"
                                    type="date"
                                    required
                                    value={formData.date}
                                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                                    className="ent-input w-full"
                                />
                            </div>
                            <div className="flex items-center gap-2">
                                <input
                                    type="checkbox"
                                    id="recurring"
                                    checked={formData.isRecurring}
                                    onChange={(e) => setFormData({ ...formData, isRecurring: e.target.checked })}
                                    className="h-4 w-4 text-[#111827] focus:ring-slate-900/20 border-slate-300 rounded"
                                />
                                <label htmlFor="recurring" className="text-[12.5px] font-medium text-[#334155] cursor-pointer">
                                    Repeat yearly
                                </label>
                            </div>
                            <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                                <button
                                    type="button"
                                    onClick={() => setIsModalOpen(false)}
                                    className="btn-secondary"
                                >
                                    Cancel
                                </button>
                                <button type="submit" className="btn-primary">
                                    Save
                                </button>
                            </div>
                        </form>
            </Dialog>
        </div>
    );
}

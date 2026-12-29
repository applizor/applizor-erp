'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import { Flag, Calendar, CheckCircle, Plus, ArrowRight, LayoutList, Kanban } from 'lucide-react';
import { CurrencySelect } from '@/components/ui/CurrencySelect';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Dialog } from '@/components/ui/Dialog';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { formatDate, formatDateTime } from '@/lib/format';
import { useCurrency } from '@/context/CurrencyContext';

export default function ProjectMilestones({ params }: { params: { id: string } }) {
    const { formatCurrency } = useCurrency();
    const toast = useToast();
    // We'll need the project object here, but for now let's fetch it or pass it. 
    // Wait, the hook needs the 'project' object. This page fetches project milestones, but maybe not the full project settings?
    // Let's modify the fetch to get full project or rely on layout context if available. 
    // For now, let's assume we can fetch project settings or use a lightweight fetch.

    // Actually, looking at fetchMilestones, it calls `/projects/${params.id}` which returns the project object including milestones.
    // So we can use that state.
    const [project, setProject] = useState<any>(null); // Rename milestones state or add project state
    const [milestones, setMilestones] = useState<any[]>([]);

    const [loading, setLoading] = useState(true);
    const [viewMode, setViewMode] = useState<'timeline' | 'list'>('timeline');
    const [showModal, setShowModal] = useState(false);
    const [billingId, setBillingId] = useState<string | null>(null);
    const [newMilestone, setNewMilestone] = useState({ title: '', dueDate: '', amount: '', currency: 'INR' });

    useEffect(() => {
        fetchMilestones();
    }, []);

    const fetchMilestones = async () => {
        try {
            const res = await api.get(`/projects/${params.id}`);
            setProject(res.data);
            if (res.data.milestones) {
                setMilestones(res.data.milestones);
            }
        } catch (error) {
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    // Derived permission check using the state
    const { can } = useProjectPermissions(project);

    const handleCreate = async () => {
        try {
            await api.post(`/projects/${params.id}/milestones`, newMilestone);
            toast.success('Milestone Created');
            setShowModal(false);
            fetchMilestones();
        } catch (error) {
            toast.error('Failed to create milestone');
        }
    };

    // Milestone → Invoice (H1): backend bill action invoice banata hai aur
    // milestone par invoiceId set karta hai; response shape par depend nahi, refetch.
    const handleBill = async (milestone: any) => {
        if (billingId) return;
        setBillingId(milestone.id);
        try {
            await api.post(`/projects/${params.id}/milestones/${milestone.id}/bill`);
            toast.success('Milestone billed');
            fetchMilestones();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to bill milestone');
        } finally {
            setBillingId(null);
        }
    };

    const renderBillingAction = (m: any) => {
        if (m.invoiceId) {
            return (
                <Link
                    href={`/invoices/${m.invoiceId}`}
                    className="ent-badge ent-badge-success hover:opacity-90 transition-opacity no-underline whitespace-nowrap"
                >
                    View invoice
                </Link>
            );
        }
        if (!can('milestones', 'edit')) return null;
        return (
            <button
                type="button"
                onClick={() => handleBill(m)}
                disabled={billingId === m.id}
                className="btn-secondary !py-1 !px-3 text-xs whitespace-nowrap"
            >
                {billingId === m.id ? 'Billing...' : 'Bill'}
            </button>
        );
    };

    // --- Gantt Logic ---
    const timelineDates = useMemo(() => {
        if (milestones.length === 0) return { start: null, end: null, months: [] };
        // Find min and max dates
        const dates = milestones.map((m: any) => new Date(m.dueDate || new Date()).getTime());
        const minDate = new Date(Math.min(...dates));
        const maxDate = new Date(Math.max(...dates));

        // Pad 1 month before and after
        minDate.setMonth(minDate.getMonth() - 1);
        maxDate.setMonth(maxDate.getMonth() + 2);

        const months: Date[] = [];
        let current = new Date(minDate);
        while (current <= maxDate) {
            months.push(new Date(current));
            current.setMonth(current.getMonth() + 1);
        }
        return { start: minDate, end: maxDate, months };
    }, [milestones]);

    const getPosition = (dateStr: string) => {
        if (!dateStr || !timelineDates.start) return 0;
        const date = new Date(dateStr).getTime();
        const start = timelineDates.start.getTime();
        const end = timelineDates.end!.getTime();
        const totalDuration = end - start;
        const position = date - start;
        return (position / totalDuration) * 100;
    };

    if (loading) return <div className="p-12"><LoadingSpinner /></div>;

    return (
        <div className="space-y-5 pb-12">
            {/* Toolbar */}
            <div className="ent-card p-3 sm:px-4 flex flex-wrap justify-between items-center gap-3">
                <div className="ent-seg-tabs" role="group" aria-label="Milestone view">
                    <button
                        type="button"
                        data-active={viewMode === 'timeline'}
                        onClick={() => setViewMode('timeline')}
                        className="ent-seg-tab inline-flex items-center gap-1.5"
                    >
                        <Kanban size={13} aria-hidden="true" /> Timeline
                    </button>
                    <button
                        type="button"
                        data-active={viewMode === 'list'}
                        onClick={() => setViewMode('list')}
                        className="ent-seg-tab inline-flex items-center gap-1.5"
                    >
                        <LayoutList size={13} aria-hidden="true" /> List
                    </button>
                </div>
                {can('milestones', 'create') && (
                    <button
                        type="button"
                        onClick={() => setShowModal(true)}
                        className="btn-primary gap-1.5 whitespace-nowrap"
                    >
                        <Plus size={14} aria-hidden="true" /> Add milestone
                    </button>
                )}
            </div>

            {/* View: Timeline (Gantt) */}
            {
                viewMode === 'timeline' && (
                    <div className="ent-card p-0 overflow-hidden">
                        <div className="p-4 sm:px-5 border-b border-slate-900/[0.06] flex flex-wrap justify-between items-center gap-3">
                            <h3 className="text-sm font-semibold text-slate-900">Project schedule</h3>
                            <div className="flex gap-4">
                                <div className="flex items-center gap-1.5">
                                    <div className="w-2 h-2 rounded-full bg-emerald-600" aria-hidden="true" />
                                    <span className="text-xs font-medium text-slate-500">Completed</span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <div className="w-2 h-2 rounded-full bg-slate-300" aria-hidden="true" />
                                    <span className="text-xs font-medium text-slate-500">Pending</span>
                                </div>
                            </div>
                        </div>

                        <div className="overflow-x-auto">
                            <div className="min-w-[800px] p-6">
                                {/* Months Header */}
                                <div className="flex border-b border-slate-900/[0.06] pb-2 mb-4">
                                    {timelineDates.months?.map((month: Date, idx: number) => (
                                        <div key={idx} className="flex-1 text-xs font-medium text-slate-500 border-l border-slate-200/60 pl-2">
                                            {formatDateTime(month, { month: 'long', year: 'numeric' })}
                                        </div>
                                    ))}
                                </div>

                                {/* Milestones Rows */}
                                <div className="space-y-6 relative">
                                    {/* Grid Lines (Vertical) - Approximate */}
                                    <div className="absolute inset-0 flex pointer-events-none">
                                        {timelineDates.months?.map((_: any, idx: number) => (
                                            <div key={idx} className="flex-1 border-l border-dashed border-slate-200/50 h-full" />
                                        ))}
                                    </div>

                                    {milestones.map((m) => (
                                        <div key={m.id} className="relative h-12 flex items-center group">
                                            {/* Label Line */}
                                            <div
                                                className="absolute h-[1px] bg-slate-200/70 top-1/2 w-full group-hover:bg-slate-300 transition-colors"
                                                style={{ left: 0, right: 0 }}
                                            />

                                            {/* Marker */}
                                            <div
                                                className="absolute top-1/2 -translate-y-1/2 flex flex-col items-center z-10 cursor-pointer"
                                                style={{ left: `${getPosition(m.dueDate)}%` }}
                                            >
                                                <div className={`w-3.5 h-3.5 rotate-45 border-2 transition-all duration-300
                                                ${m.status === 'completed'
                                                        ? 'bg-[#111827] border-[#111827] shadow-sm'
                                                        : 'bg-white border-slate-400 group-hover:border-[#111827]'
                                                    }`}
                                                />
                                                <div className="mt-4 bg-white/[0.96] px-3 py-1.5 rounded-xl shadow-[var(--shadow-modal)] border border-white text-center whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity absolute top-2">
                                                    <p className="text-xs font-semibold text-slate-900">{m.title}</p>
                                                    <p className="text-[11px] text-slate-500 tabular-nums">{formatDate(m.dueDate)}</p>
                                                </div>
                                            </div>

                                            {/* Billing action — tooltip ke bahar rakha hai taaki keyboard se reachable rahe */}
                                            <div className="absolute right-0 top-1/2 -translate-y-1/2 z-20 flex items-center gap-2">
                                                {renderBillingAction(m)}
                                            </div>
                                        </div>
                                    ))}

                                    {milestones.length === 0 && (
                                        <div className="text-center py-12 text-xs text-slate-400">
                                            No milestones to display on timeline.
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                )
            }

            {/* View: Dense List */}
            {
                viewMode === 'list' && (
                    <div className="ent-card overflow-hidden">
                        <div className="overflow-x-auto">
                            <table className="ent-table">
                                <thead>
                                    <tr>
                                        <th className="text-left">Status</th>
                                        <th className="text-left">Milestone</th>
                                        <th className="text-left">Due date</th>
                                        <th className="text-right">Amount</th>
                                        <th className="text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {milestones.map((m) => (
                                        <tr key={m.id} className="group">
                                            <td>
                                                <span className={`ent-badge capitalize ${
                                                    m.status === 'completed'
                                                        ? 'ent-badge-success'
                                                        : m.status === 'overdue'
                                                            ? 'ent-badge-danger'
                                                            : 'ent-badge-neutral'
                                                }`}>
                                                    {m.status}
                                                </span>
                                            </td>
                                            <td>
                                                <p className="text-[13px] font-semibold text-slate-900">{m.title}</p>
                                                <p className="text-xs text-slate-500 truncate max-w-[240px]">{m.description || 'No description'}</p>
                                            </td>
                                            <td>
                                                <div className="flex items-center gap-2 text-xs text-slate-600 tabular-nums">
                                                    <Calendar size={13} className="text-slate-400" aria-hidden="true" />
                                                    {m.dueDate ? formatDate(m.dueDate) : '—'}
                                                </div>
                                            </td>
                                            <td className="text-right">
                                                {m.amount ? (
                                                    <span className="text-xs font-semibold text-slate-900 tabular-nums">{formatCurrency(m.amount)}</span>
                                                ) : (
                                                    <span className="text-xs text-slate-300">—</span>
                                                )}
                                            </td>
                                            <td className="text-right">
                                                <div className="flex items-center justify-end">
                                                    {renderBillingAction(m)}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        {milestones.length === 0 && (
                            <div className="text-center py-10 text-xs text-slate-500">No milestones found.</div>
                        )}
                    </div>
                )
            }

            {/* Create Modal */}
            <Dialog
                isOpen={showModal}
                onClose={() => setShowModal(false)}
                title="New milestone"
                maxWidth="md"
            >
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">Title</label>
                        <input
                            type="text"
                            className="ent-input"
                            value={newMilestone.title}
                            onChange={e => setNewMilestone({ ...newMilestone, title: e.target.value })}
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">Due date</label>
                        <input
                            type="date"
                            className="ent-input"
                            value={newMilestone.dueDate}
                            onChange={e => setNewMilestone({ ...newMilestone, dueDate: e.target.value })}
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">Billable amount (optional)</label>
                        <div className="flex gap-2">
                            <CurrencySelect
                                value={newMilestone.currency}
                                onChange={(val) => setNewMilestone({ ...newMilestone, currency: val })}
                                className="w-24"
                            />
                            <input
                                type="number"
                                className="ent-input flex-1 tabular-nums"
                                value={newMilestone.amount}
                                onChange={e => setNewMilestone({ ...newMilestone, amount: e.target.value })}
                            />
                        </div>
                    </div>
                </div>
                <div className="flex justify-end gap-2 mt-6">
                    <button type="button" onClick={() => setShowModal(false)} className="btn-secondary">Cancel</button>
                    <button type="button" onClick={handleCreate} className="btn-primary whitespace-nowrap">Create milestone</button>
                </div>
            </Dialog>
        </div>
    );
}

'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useEffect, useState } from 'react';
import { Shift } from '@/lib/api/hrms';
import api from '@/lib/api';
import { usePermission } from '@/hooks/usePermission';
import { useConfirm } from '@/context/ConfirmationContext';
import { PermissionGuard } from '@/components/PermissionGuard';
import AccessDenied from '@/components/AccessDenied';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard, InfoGrid, InfoField } from '@/components/ui/DetailBentoPrimitives';
import { Plus, Trash2, Clock, Users, Settings2, Activity, Edit2, Coffee } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';

export default function ShiftsPage() {
    const toast = useToast();
    const { confirm: _confirm } = useConfirm();
    const { can, user } = usePermission();
    const [shifts, setShifts] = useState<Shift[]>([]);
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [isEditing, setIsEditing] = useState(false);

    const [currentShift, setCurrentShift] = useState<Partial<Shift>>({
        name: '',
        startTime: '09:00',
        endTime: '18:00',
        breakDuration: 60,
        isActive: true,
        isDefault: false,
        workDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
    });

    const daysOfWeek = [
        { id: 'monday', label: 'Mon' },
        { id: 'tuesday', label: 'Tue' },
        { id: 'wednesday', label: 'Wed' },
        { id: 'thursday', label: 'Thu' },
        { id: 'friday', label: 'Fri' },
        { id: 'saturday', label: 'Sat' },
        { id: 'sunday', label: 'Sun' },
    ];

    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        loadShifts();
    }, []);

    const loadShifts = async () => {
        try {
            setLoading(true);
            const response = await api.get('/shifts');
            setShifts(response.data);
        } catch (error) {
            console.error('Failed to load shifts:', error);
            setError('Failed to load shifts. Please try refreshing.');
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        try {
            if (isEditing && currentShift.id) {
                await api.put(`/shifts/${currentShift.id}`, currentShift);
                toast.success('Shift updated');
            } else {
                await api.post('/shifts', currentShift);
                toast.success('Shift created');
            }
            setShowModal(false);
            resetForm();
            loadShifts();
        } catch (error: any) {
            console.error('Save error:', error);
            const msg = error.response?.data?.error || 'Failed to save shift';
            setError(msg);
            toast.error(msg);
        }
    };

    const handleDelete = async (id: string) => {
        if (!await _confirm({ message: 'Are you sure you want to delete this shift? This action cannot be undone.', type: 'danger' })) return;
        try {
            await api.delete(`/shifts/${id}`);
            loadShifts();
            toast.success('Shift deleted');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete shift');
        }
    };

    const resetForm = () => {
        setCurrentShift({
            name: '',
            startTime: '09:00',
            endTime: '18:00',
            breakDuration: 60,
            isActive: true,
            isDefault: false,
            workDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
        });
        setIsEditing(false);
        setError(null);
    };

    const handleEdit = (shift: Shift) => {
        setCurrentShift(shift);
        setIsEditing(true);
        setShowModal(true);
    };

    if (user && !can('Shift', 'read')) {
        return <AccessDenied />;
    }

    if (loading) return <LoadingSpinner />;

    const activeShiftCount = shifts.filter((s) => s.isActive).length;
    const assignedMembers = shifts.reduce((sum, s) => sum + (s._count?.employees || 0), 0);
    const defaultShift = shifts.find((s) => s.isDefault);
    const avgBreakMins = shifts.length > 0 ? Math.round(shifts.reduce((sum, s) => sum + (s.breakDuration || 0), 0) / shifts.length) : 0;
    const activeShiftPct = shifts.length > 0 ? Math.round((activeShiftCount / shifts.length) * 100) : 0;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Shifts"
                subtitle="Work schedules, break windows, and working days"
                icon={Clock}
                actions={
                    <PermissionGuard module="Shift" action="create">
                        <button
                            onClick={() => { resetForm(); setShowModal(true); }}
                            className="btn-primary h-9 gap-1.5 shrink-0 whitespace-nowrap"
                        >
                            <Plus size={14} /> New shift
                        </button>
                    </PermissionGuard>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Configured shifts"
                    value={shifts.length}
                    sublabel={defaultShift ? `Default: ${defaultShift.name}` : 'No default shift set'}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Active schedules"
                    value={activeShiftCount}
                    sublabel={`${activeShiftPct}% operational`}
                    visual="ring"
                    progress={activeShiftPct}
                    highlight
                />
                <MicroBentoCard
                    label="Assigned members"
                    value={assignedMembers}
                    sublabel="Employees mapped to shifts"
                />
                <MicroBentoCard
                    label="Average break"
                    value={`${avgBreakMins}m`}
                    sublabel="Break window per shift"
                />
            </div>

            {error && (
                <div className="rounded-xl bg-[#fdecec] px-4 py-3 text-[12.5px] font-medium text-[#be123c] flex items-center gap-2" role="alert">
                    <Activity className="w-4 h-4 shrink-0" />
                    {error}
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {shifts.map((shift) => (
                    <div key={shift.id} className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4 group">
                        <div className="space-y-4">
                            <div className="flex justify-between items-start gap-3">
                                <div className="flex flex-wrap items-center gap-2 min-w-0">
                                    <h3 className="text-[15px] font-semibold text-[#0f172a]">{shift.name}</h3>
                                    {shift.isDefault && (
                                        <span className="ent-badge ent-badge-lavender">Default</span>
                                    )}
                                    <span className={`ent-badge ${shift.isActive ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                        {shift.isActive ? 'Active' : 'Archived'}
                                    </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                    <PermissionGuard module="Shift" action="update">
                                        <button
                                            onClick={() => handleEdit(shift)}
                                            title="Edit shift"
                                            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-white transition-colors"
                                        >
                                            <Edit2 className="w-3.5 h-3.5" />
                                        </button>
                                    </PermissionGuard>
                                    <PermissionGuard module="Shift" action="delete">
                                        <button
                                            onClick={() => handleDelete(shift.id)}
                                            title="Delete shift"
                                            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                        >
                                            <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                    </PermissionGuard>
                                </div>
                            </div>

                            <InfoGrid columns={2}>
                                <InfoField
                                    label="Timing"
                                    icon={<Clock size={11} />}
                                    value={`${shift.startTime} – ${shift.endTime}`}
                                    valueClassName="tabular-nums text-[15px]"
                                />
                                <InfoField
                                    label="Break window"
                                    icon={<Coffee size={11} />}
                                    value={`${shift.breakDuration} mins`}
                                    valueClassName="tabular-nums text-[15px]"
                                />
                            </InfoGrid>

                            {/* Pill workdays */}
                            <div className="flex flex-wrap gap-1.5">
                                {daysOfWeek.map((day) => {
                                    const active = shift.workDays?.includes(day.id);
                                    return (
                                        <span
                                            key={day.id}
                                            className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                                                active
                                                    ? 'bg-[#111827] text-white'
                                                    : 'bg-[#f1f5f9] text-[#94a3b8]'
                                            }`}
                                        >
                                            {day.label}
                                        </span>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="pt-3 border-t border-slate-900/[0.06] flex items-center justify-between text-[12px] text-[#64748b]">
                            <span className="flex items-center gap-1.5 tabular-nums">
                                <Users className="w-3.5 h-3.5" />
                                {shift._count?.employees || 0} members assigned
                            </span>
                            <span className="font-mono text-[11px] text-[#94a3b8]">#{shift.id.slice(0, 8)}</span>
                        </div>
                    </div>
                ))}

                {shifts.length === 0 && (
                    <div className="col-span-full ent-card py-16 text-center flex flex-col items-center">
                        <Settings2 className="w-10 h-10 text-[#cbd5e1] mb-3" />
                        <h4 className="text-[14px] font-semibold text-[#0f172a]">No shifts defined yet</h4>
                        <p className="text-[12.5px] text-[#64748b] mt-1 max-w-xs">
                            Create your first work shift (such as General Shift) to start scheduling.
                        </p>
                    </div>
                )}
            </div>

            <Dialog
                isOpen={showModal}
                onClose={() => setShowModal(false)}
                title={isEditing ? 'Edit shift' : 'New shift'}
                maxWidth="md"
            >
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">Shift name</label>
                        <input
                            type="text"
                            required
                            placeholder="e.g. Morning Shift"
                            value={currentShift.name}
                            onChange={(e) => setCurrentShift({ ...currentShift, name: e.target.value })}
                            className="ent-input h-10"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3.5">
                        <div className="ent-form-group">
                            <label className="ent-label">Start time</label>
                            <input
                                type="time"
                                required
                                value={currentShift.startTime}
                                onChange={(e) => setCurrentShift({ ...currentShift, startTime: e.target.value })}
                                className="ent-input h-10"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">End time</label>
                            <input
                                type="time"
                                required
                                value={currentShift.endTime}
                                onChange={(e) => setCurrentShift({ ...currentShift, endTime: e.target.value })}
                                className="ent-input h-10"
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3.5 items-end">
                        <div className="ent-form-group">
                            <label className="ent-label">Break (mins)</label>
                            <input
                                type="number"
                                min="0"
                                value={currentShift.breakDuration}
                                onChange={(e) => setCurrentShift({ ...currentShift, breakDuration: parseInt(e.target.value) || 0 })}
                                className="ent-input h-10"
                            />
                        </div>
                        <div className="flex flex-col gap-2 pb-1">
                            <label className="flex items-center gap-2 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={currentShift.isActive}
                                    onChange={(e) => setCurrentShift({ ...currentShift, isActive: e.target.checked })}
                                    className="h-4 w-4 border-slate-300 text-[#111827] rounded"
                                />
                                <span className="text-[12.5px] font-medium text-[#334155]">Active</span>
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={currentShift.isDefault || false}
                                    onChange={(e) => setCurrentShift({ ...currentShift, isDefault: e.target.checked })}
                                    className="h-4 w-4 border-slate-300 text-[#111827] rounded"
                                />
                                <span className="text-[12.5px] font-medium text-[#334155]">Default shift</span>
                            </label>
                        </div>
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Working days</label>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                            {daysOfWeek.map((day) => {
                                const selected = currentShift.workDays?.includes(day.id);
                                return (
                                    <button
                                        type="button"
                                        key={day.id}
                                        onClick={() => {
                                            const current = currentShift.workDays || [];
                                            const updated = current.includes(day.id)
                                                ? current.filter((d) => d !== day.id)
                                                : [...current, day.id];
                                            setCurrentShift({ ...currentShift, workDays: updated });
                                        }}
                                        className={`px-3 py-1 rounded-lg text-[12px] font-medium transition-colors ${
                                            selected
                                                ? 'bg-[#111827] text-white'
                                                : 'bg-[#f1f5f9] text-[#475569] hover:bg-[#e2e8f0]'
                                        }`}
                                    >
                                        {day.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                        <button type="button" onClick={() => setShowModal(false)} className="btn-secondary">
                            Cancel
                        </button>
                        <button type="submit" className="btn-primary">
                            {isEditing ? 'Save changes' : 'Create shift'}
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}

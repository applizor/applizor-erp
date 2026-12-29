'use client';

import { useEffect, useState } from 'react';
import { Plus, Edit, Trash2, Briefcase, Users } from 'lucide-react';
import { departmentsApi, positionsApi, Position, Department } from '@/lib/api/hrms';
import { useToast } from '@/hooks/useToast';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';

export default function PositionsPage() {
    const toast = useToast();
    const [positions, setPositions] = useState<Position[]>([]);
    const [departments, setDepartments] = useState<Department[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [showModal, setShowModal] = useState(false);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
    const [currentPosition, setCurrentPosition] = useState<Partial<Position>>({
        title: '',
        departmentId: '',
        description: '',
        isActive: true
    });
    const [isEditing, setIsEditing] = useState(false);
    const [filterDept, setFilterDept] = useState('');

    useEffect(() => {
        loadData();
    }, [filterDept]);

    const loadData = async () => {
        try {
            setLoading(true);
            const [posData, deptData] = await Promise.all([
                positionsApi.getAll(filterDept || undefined),
                departmentsApi.getAll()
            ]);
            setPositions(posData);
            setDepartments(deptData);
        } catch (error) {
            console.error('Failed to load data:', error);
            toast.error('Failed to load roles');
        } finally {
            setLoading(false);
        }
    };

    const handleEdit = (pos: Position) => {
        setCurrentPosition(pos);
        setIsEditing(true);
        setShowModal(true);
    };

    const handleDelete = async () => {
        if (!showDeleteConfirm) return;
        try {
            await positionsApi.delete(showDeleteConfirm);
            toast.success('Role deleted');
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Delete failed');
        } finally {
            setShowDeleteConfirm(null);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSaving(true);
            if (isEditing && currentPosition.id) {
                await positionsApi.update(currentPosition.id, currentPosition);
                toast.success('Role updated');
            } else {
                await positionsApi.create(currentPosition);
                toast.success('Role created');
            }
            setShowModal(false);
            resetForm();
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Save failed');
        } finally {
            setSaving(false);
        }
    };

    const resetForm = () => {
        setCurrentPosition({ title: '', departmentId: '', description: '', isActive: true });
        setIsEditing(false);
    };

    const activeCount = positions.filter((p) => p.isActive).length;
    const assignedMembers = positions.reduce((sum, p) => sum + (p._count?.employees || 0), 0);
    const activeRate = positions.length > 0 ? Math.round((activeCount / positions.length) * 100) : 0;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Job roles"
                subtitle={`${activeCount} active roles across departments`}
                icon={Briefcase}
                actions={
                    <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
                        <div className="min-w-[180px]">
                            <CustomSelect
                                value={filterDept}
                                onChange={(val) => setFilterDept(val)}
                                options={[
                                    { label: 'All departments', value: '' },
                                    ...departments.map(dept => ({ label: dept.name, value: dept.id }))
                                ]}
                                placeholder="All departments"
                            />
                        </div>
                        <button
                            onClick={() => { resetForm(); setShowModal(true); }}
                            className="btn-primary h-9 gap-1.5 shrink-0 whitespace-nowrap"
                        >
                            <Plus size={14} /> New role
                        </button>
                    </div>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Total job roles"
                    value={positions.length}
                    sublabel={`Across ${departments.length} departments`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Active roles"
                    value={activeCount}
                    sublabel={`${activeRate}% active definitions`}
                    visual="ring"
                    progress={activeRate}
                    highlight
                />
                <MicroBentoCard
                    label="Assigned members"
                    value={assignedMembers}
                    sublabel="Employees holding defined roles"
                />
                <MicroBentoCard
                    label="Departments"
                    value={departments.length}
                    sublabel={filterDept ? 'Filtered by department' : 'All departments shown'}
                />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {loading ? (
                    Array(6).fill(0).map((_, i) => (
                        <div key={i} className="ent-card p-5 h-40 shimmer" />
                    ))
                ) : positions.length === 0 ? (
                    <div className="col-span-full ent-card py-16 flex flex-col items-center text-center">
                        <div className="w-11 h-11 rounded-full bg-[#f1f5f9] flex items-center justify-center mb-3">
                            <Briefcase className="w-5 h-5 text-[#64748b]" />
                        </div>
                        <p className="text-[14px] font-semibold text-[#0f172a]">No roles found</p>
                        <p className="text-[12.5px] text-[#64748b] mt-1">Create roles to define responsibilities within departments.</p>
                    </div>
                ) : (
                    positions.map((pos) => (
                        <div key={pos.id} className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4 group">
                            <div className="space-y-3">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                            <Briefcase size={15} />
                                        </div>
                                        <div className="min-w-0">
                                            <h3 className="text-[15px] font-semibold text-[#0f172a] truncate">
                                                {pos.title}
                                            </h3>
                                            {pos.department?.name && (
                                                <span className="text-[12px] text-[#64748b] truncate block">
                                                    {pos.department.name}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <span className={`ent-badge shrink-0 ${pos.isActive ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                        {pos.isActive ? 'Active' : 'Inactive'}
                                    </span>
                                </div>

                                <p className="text-[12.5px] text-[#64748b] line-clamp-2 min-h-[34px] leading-relaxed">
                                    {pos.description?.trim() || 'No description added yet.'}
                                </p>
                            </div>

                            <div className="flex items-center justify-between pt-3 border-t border-slate-900/[0.06]">
                                <span className="ent-badge ent-badge-neutral tabular-nums gap-1">
                                    <Users size={11} /> {pos._count?.employees || 0} {pos._count?.employees === 1 ? 'member' : 'members'}
                                </span>

                                <div className="flex items-center gap-1">
                                    <button
                                        onClick={() => handleEdit(pos)}
                                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-white transition-colors"
                                        title="Edit role"
                                        aria-label={`Edit ${pos.title}`}
                                    >
                                        <Edit size={14} />
                                    </button>
                                    <button
                                        onClick={() => setShowDeleteConfirm(pos.id)}
                                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                        title="Delete role"
                                        aria-label={`Delete ${pos.title}`}
                                    >
                                        <Trash2 size={14} />
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))
                )}
            </div>

            <Dialog
                isOpen={showModal}
                onClose={() => setShowModal(false)}
                title={isEditing ? 'Edit role' : 'New role'}
                maxWidth="md"
            >
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">
                            Department <span className="text-[#e11d48]">*</span>
                        </label>
                        <CustomSelect
                            value={currentPosition.departmentId}
                            onChange={(val) => setCurrentPosition({ ...currentPosition, departmentId: val })}
                            options={[
                                { label: 'Select department…', value: '' },
                                ...departments.map(dept => ({ label: dept.name, value: dept.id }))
                            ]}
                            placeholder="Select department…"
                            className="w-full"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">
                            Role title <span className="text-[#e11d48]">*</span>
                        </label>
                        <input
                            type="text"
                            required
                            placeholder="e.g. Lead Architect"
                            value={currentPosition.title}
                            onChange={(e) => setCurrentPosition({ ...currentPosition, title: e.target.value })}
                            className="ent-input h-10"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Description</label>
                        <textarea
                            value={currentPosition.description || ''}
                            onChange={(e) => setCurrentPosition({ ...currentPosition, description: e.target.value })}
                            rows={3}
                            placeholder="Key responsibilities and role scope…"
                            className="ent-textarea resize-none"
                        />
                    </div>

                    {isEditing && (
                        <label className="flex items-center gap-2.5 pt-2 border-t border-slate-900/[0.06] cursor-pointer">
                            <input
                                id="isActive"
                                type="checkbox"
                                checked={currentPosition.isActive}
                                onChange={(e) => setCurrentPosition({ ...currentPosition, isActive: e.target.checked })}
                                className="h-4 w-4 text-[#111827] border-slate-300 rounded"
                            />
                            <span className="text-[12.5px] font-medium text-[#334155]">
                                Active role
                            </span>
                        </label>
                    )}

                    <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                        <button
                            type="button"
                            onClick={() => setShowModal(false)}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={saving}
                            className="btn-primary"
                        >
                            {saving ? 'Saving…' : (isEditing ? 'Save changes' : 'Create role')}
                        </button>
                    </div>
                </form>
            </Dialog>

            <ConfirmDialog
                isOpen={!!showDeleteConfirm}
                onClose={() => setShowDeleteConfirm(null)}
                onConfirm={handleDelete}
                title="Delete role"
                message="Are you sure you want to delete this role? Current team members may need to be reassigned."
                type="danger"
                confirmText="Delete role"
            />
        </div>
    );
}

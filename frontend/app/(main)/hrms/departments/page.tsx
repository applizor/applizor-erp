'use client';

import { useEffect, useState } from 'react';
import { Plus, Edit, Trash2, Building2, Users, Briefcase } from 'lucide-react';
import { departmentsApi, Department } from '@/lib/api/hrms';
import { useToast } from '@/hooks/useToast';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';

export default function DepartmentsPage() {
    const toast = useToast();
    const [departments, setDepartments] = useState<Department[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [showModal, setShowModal] = useState(false);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
    const [currentDept, setCurrentDept] = useState<Partial<Department>>({
        name: '',
        description: '',
        isActive: true,
    });
    const [isEditing, setIsEditing] = useState(false);

    useEffect(() => {
        loadDepartments();
    }, []);

    const loadDepartments = async () => {
        try {
            setLoading(true);
            const data = await departmentsApi.getAll();
            setDepartments(data);
        } catch (error) {
            console.error('Failed to load departments:', error);
            toast.error('Failed to load departments');
        } finally {
            setLoading(false);
        }
    };

    const handleEdit = (dept: Department) => {
        setCurrentDept(dept);
        setIsEditing(true);
        setShowModal(true);
    };

    const handleDelete = async () => {
        if (!showDeleteConfirm) return;
        try {
            await departmentsApi.delete(showDeleteConfirm);
            toast.success('Department deleted');
            loadDepartments();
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
            if (isEditing && currentDept.id) {
                await departmentsApi.update(currentDept.id, currentDept);
                toast.success('Department updated');
            } else {
                await departmentsApi.create(currentDept);
                toast.success('Department created');
            }
            setShowModal(false);
            resetForm();
            loadDepartments();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Save failed');
        } finally {
            setSaving(false);
        }
    };

    const resetForm = () => {
        setCurrentDept({ name: '', description: '', isActive: true });
        setIsEditing(false);
    };

    const activeCount = departments.filter((d) => d.isActive).length;
    const totalAssignedMembers = departments.reduce((sum, d) => sum + (d._count?.employees || 0), 0);
    const totalDeptRoles = departments.reduce((sum, d) => sum + (d._count?.positions || 0), 0);
    const activeRate = departments.length > 0 ? Math.round((activeCount / departments.length) * 100) : 0;
    const maxEmployees = Math.max(...departments.map((d) => d._count?.employees || 0), 1);

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Departments"
                subtitle={`${activeCount} active departments · organizational structure and roles`}
                icon={Building2}
                actions={
                    <button
                        onClick={() => { resetForm(); setShowModal(true); }}
                        className="btn-primary h-9 gap-1.5 shrink-0 whitespace-nowrap"
                    >
                        <Plus size={14} /> New department
                    </button>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Total departments"
                    value={departments.length}
                    sublabel={`${departments.length - activeCount} inactive`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Active divisions"
                    value={activeCount}
                    sublabel={`${activeRate}% active coverage`}
                    visual="ring"
                    progress={activeRate}
                    highlight
                />
                <MicroBentoCard
                    label="Assigned members"
                    value={totalAssignedMembers}
                    sublabel="Total headcount across departments"
                    visual="progress"
                    progress={departments.length > 0 ? Math.min(100, Math.round((totalAssignedMembers / Math.max(maxEmployees * departments.length, 1)) * 100)) : 0}
                />
                <MicroBentoCard
                    label="Defined roles"
                    value={totalDeptRoles}
                    sublabel="Positions mapped to departments"
                />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {loading ? (
                    Array(6).fill(0).map((_, i) => (
                        <div key={i} className="ent-card p-5 h-40 shimmer" />
                    ))
                ) : departments.length === 0 ? (
                    <div className="col-span-full ent-card py-16 flex flex-col items-center text-center">
                        <div className="w-11 h-11 rounded-full bg-[#f1f5f9] flex items-center justify-center mb-3">
                            <Building2 className="w-5 h-5 text-[#64748b]" />
                        </div>
                        <p className="text-[14px] font-semibold text-[#0f172a]">No departments yet</p>
                        <p className="text-[12.5px] text-[#64748b] mt-1">Create departments to organize employees and positions.</p>
                    </div>
                ) : (
                    departments.map((dept) => {
                        const empCount = dept._count?.employees || 0;
                        const roleCount = dept._count?.positions || 0;
                        const share = empCount > 0 ? Math.max(10, Math.round((empCount / maxEmployees) * 100)) : 0;

                        return (
                            <div key={dept.id} className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4 group">
                                <div className="space-y-3">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="w-9 h-9 rounded-xl bg-[#f1f5f9] text-[#111827] flex items-center justify-center shrink-0">
                                                <Building2 size={16} />
                                            </div>
                                            <div className="min-w-0">
                                                <h3 className="text-[15px] font-semibold text-[#0f172a] truncate">
                                                    {dept.name}
                                                </h3>
                                            </div>
                                        </div>
                                        <span className={`ent-badge shrink-0 ${dept.isActive ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                            {dept.isActive ? 'Active' : 'Inactive'}
                                        </span>
                                    </div>

                                    <p className="text-[12.5px] text-[#64748b] line-clamp-2 min-h-[34px] leading-relaxed">
                                        {dept.description?.trim() || 'No description added yet.'}
                                    </p>

                                    <div className="h-1.5 w-full rounded-full bg-slate-900/[0.06] overflow-hidden">
                                        <div
                                            className="h-full rounded-full bg-[#111827]"
                                            style={{ width: `${share}%` }}
                                        />
                                    </div>
                                </div>

                                <div className="flex items-center justify-between pt-3 border-t border-slate-900/[0.06]">
                                    <div className="flex items-center gap-2">
                                        <span className="ent-badge ent-badge-neutral tabular-nums gap-1">
                                            <Users size={11} /> {empCount}
                                        </span>
                                        <span className="ent-badge ent-badge-info tabular-nums gap-1">
                                            <Briefcase size={11} /> {roleCount} {roleCount === 1 ? 'role' : 'roles'}
                                        </span>
                                    </div>

                                    <div className="flex items-center gap-1">
                                        <button
                                            onClick={() => handleEdit(dept)}
                                            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-white transition-colors"
                                            title="Edit department"
                                            aria-label={`Edit ${dept.name}`}
                                        >
                                            <Edit size={14} />
                                        </button>
                                        <button
                                            onClick={() => setShowDeleteConfirm(dept.id)}
                                            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                            title="Delete department"
                                            aria-label={`Delete ${dept.name}`}
                                        >
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        );
                    })
                )}
            </div>

            <Dialog
                isOpen={showModal}
                onClose={() => setShowModal(false)}
                title={isEditing ? 'Edit department' : 'New department'}
                maxWidth="md"
            >
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">
                            Department name <span className="text-[#e11d48]">*</span>
                        </label>
                        <input
                            type="text"
                            required
                            placeholder="e.g. Engineering"
                            value={currentDept.name || ''}
                            onChange={(e) => setCurrentDept({ ...currentDept, name: e.target.value })}
                            className="ent-input h-10"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Description</label>
                        <textarea
                            value={currentDept.description || ''}
                            onChange={(e) => setCurrentDept({ ...currentDept, description: e.target.value })}
                            rows={3}
                            placeholder="Responsibilities and functional scope…"
                            className="ent-textarea resize-none"
                        />
                    </div>

                    <label className="flex items-center gap-2.5 pt-2 border-t border-slate-900/[0.06] cursor-pointer">
                        <input
                            id="isActive"
                            type="checkbox"
                            checked={currentDept.isActive}
                            onChange={(e) => setCurrentDept({ ...currentDept, isActive: e.target.checked })}
                            className="h-4 w-4 text-[#111827] border-slate-300 rounded"
                        />
                        <span className="text-[12.5px] font-medium text-[#334155]">Active department</span>
                    </label>

                    <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                        <button type="button" onClick={() => setShowModal(false)} className="btn-secondary">
                            Cancel
                        </button>
                        <button type="submit" disabled={saving} className="btn-primary">
                            {saving ? 'Saving…' : (isEditing ? 'Save changes' : 'Create department')}
                        </button>
                    </div>
                </form>
            </Dialog>

            <ConfirmDialog
                isOpen={!!showDeleteConfirm}
                onClose={() => setShowDeleteConfirm(null)}
                onConfirm={handleDelete}
                title="Delete department"
                message="Are you sure you want to delete this department? Assigned positions and employees may be affected."
                type="danger"
                confirmText="Delete department"
            />
        </div>
    );
}

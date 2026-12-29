'use client';

import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import { useState, useEffect } from 'react';
import { leaveTypesApi, LeaveType } from '@/lib/api/attendance';
import { departmentsApi, positionsApi } from '@/lib/api/hrms';
import { Trash2, Pencil, Plus, Info, ShieldAlert, Calendar } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Switch } from '@/components/ui/Switch';
import { EmptyState } from '@/components/ui/EmptyState';
import { TableRowSkeleton } from '@/components/ui/Skeleton';

export default function LeaveTypesPage() {
    const toast = useToast();
    const { confirm } = useConfirm();
    const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
    const [departments, setDepartments] = useState<any[]>([]);
    const [positions, setPositions] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);

    // Tab State for Modal
    const [activeTab, setActiveTab] = useState<'general' | 'entitlement' | 'restrictions' | 'assignment'>('general');

    const [formData, setFormData] = useState<Partial<LeaveType> & {
        departmentIds: string[],
        positionIds: string[],
        noticePeriod: number,
        minDaysForNotice: number,
        minDaysForProof: number,
        includeNonWorkingDays: boolean
    }>({
        name: '', days: 0, isPaid: true, description: '', monthlyLimit: 0,
        maxConsecutiveDays: 0, minServiceDays: 0, sandwichRule: false,
        encashable: false, proofRequired: false, color: '#3B82F6',
        accrualType: 'yearly', accrualRate: 0, maxAccrual: 0,
        departmentIds: [], positionIds: [],
        noticePeriod: 0, minDaysForNotice: 0, minDaysForProof: 0, includeNonWorkingDays: false
    });
    const [isEditing, setIsEditing] = useState(false);

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            const [typesData, deptsData, posData] = await Promise.all([
                leaveTypesApi.getAll(),
                departmentsApi.getAll(),
                positionsApi.getAll()
            ]);
            setLeaveTypes(typesData);
            setDepartments(deptsData);
            setPositions(posData);
        } catch (error) {
            console.error('Failed to load data:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleEdit = (type: LeaveType) => {
        const policy = typeof type.policySettings === 'string'
            ? JSON.parse(type.policySettings)
            : type.policySettings || {};

        setFormData({
            ...type,
            departmentIds: type.departmentIds || [],
            positionIds: type.positionIds || [],
            noticePeriod: policy.noticePeriod || 0,
            minDaysForNotice: policy.minDaysForNotice || 0,
            minDaysForProof: policy.minDaysForProof || 0,
            includeNonWorkingDays: policy.includeNonWorkingDays || false
        });
        setIsEditing(true);
        setActiveTab('general');
        setIsModalOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            const payload = {
                ...formData,
                policySettings: {
                    noticePeriod: formData.noticePeriod,
                    minDaysForNotice: formData.minDaysForNotice,
                    minDaysForProof: formData.minDaysForProof,
                    includeNonWorkingDays: formData.includeNonWorkingDays
                }
            };

            if (isEditing && formData.id) {
                await leaveTypesApi.update(formData.id, payload as any);
                toast.success('Leave policy updated');
            } else {
                await leaveTypesApi.create(payload as any);
                toast.success('Leave policy created');
            }
            setIsModalOpen(false);
            resetForm();
            loadData();
        } catch (error) {
            console.error('Failed to save leave type:', error);
            toast.error('Failed to save leave type');
        }
    };

    const handleDelete = async (id: string) => {
        if (await confirm({ message: 'Are you sure you want to delete this leave type?', type: 'danger' })) {
            try {
                await leaveTypesApi.delete(id);
                toast.success('Leave policy deleted');
                loadData();
            } catch (error) {
                console.error('Failed to delete:', error);
                toast.error('Failed to delete leave policy');
            }
        }
    };

    const resetForm = () => {
        setFormData({
            name: '', days: 0, isPaid: true, description: '', monthlyLimit: 0,
            maxConsecutiveDays: 0, minServiceDays: 0, sandwichRule: false,
            encashable: false, proofRequired: false, color: '#3B82F6',
            accrualType: 'yearly', accrualRate: 0, maxAccrual: 0,
            departmentIds: [], positionIds: [],
            noticePeriod: 0, minDaysForNotice: 0, minDaysForProof: 0, includeNonWorkingDays: false
        });
        setIsEditing(false);
        setActiveTab('general');
    };

    const toggleSelection = (id: string, field: 'departmentIds' | 'positionIds') => {
        setFormData(prev => {
            const current = prev[field] || [];
            if (current.includes(id)) {
                return { ...prev, [field]: current.filter(x => x !== id) };
            } else {
                return { ...prev, [field]: [...current, id] };
            }
        });
    };

    return (
        <div className="space-y-5 pb-12 animate-fade-in">
            <PageHeader
                title="Leave types"
                subtitle="Configure leave entitlements, carry-forward limits, and accrual rules"
                icon={Calendar}
                actions={
                    <button
                        type="button"
                        onClick={() => { resetForm(); setIsModalOpen(true); }}
                        className="btn-primary gap-1.5 whitespace-nowrap"
                    >
                        <Plus size={14} aria-hidden="true" /> Add leave policy
                    </button>
                }
            />

            {!loading && leaveTypes.length === 0 ? (
                <EmptyState
                    icon={Calendar}
                    title="No leave policies yet"
                    description="Create your first leave policy to define annual entitlements, accrual schedules, and eligibility."
                    action={
                        <button
                            type="button"
                            onClick={() => { resetForm(); setIsModalOpen(true); }}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" /> Add leave policy
                        </button>
                    }
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex justify-between items-center gap-3">
                        <h2 className="text-[13.5px] font-semibold text-[#0f172a]">Configured leave policies</h2>
                        {!loading && (
                            <span className="ent-badge ent-badge-neutral tabular-nums">{leaveTypes.length} policies</span>
                        )}
                    </div>
                    <div className="overflow-x-auto">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Leave type</th>
                                    <th className="text-center">Annual allowance</th>
                                    <th className="text-center">Applicability</th>
                                    <th className="text-left">Policy rules</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <TableRowSkeleton rows={5} columns={5} />
                                ) : (
                                    leaveTypes.map((type) => (
                                        <tr key={type.id}>
                                            <td>
                                                <div className="flex items-center gap-3">
                                                    <span
                                                        className="w-3.5 h-3.5 rounded-full ring-2 ring-white shadow-sm shrink-0"
                                                        style={{ backgroundColor: type.color || '#3B82F6' }}
                                                        aria-hidden="true"
                                                    />
                                                    <div className="min-w-0">
                                                        <div className="text-[13px] font-semibold text-[#0f172a]">{type.name}</div>
                                                        <div className="text-[12px] text-[#64748b] truncate max-w-[260px]">
                                                            {type.description || 'No description'}
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="text-center">
                                                <div className="text-[13px] font-semibold text-[#0f172a] tabular-nums">{type.days} days/year</div>
                                                {type.monthlyLimit > 0 && (
                                                    <div className="text-[11px] font-medium text-[#be123c] tabular-nums">Cap: {type.monthlyLimit}/mo</div>
                                                )}
                                            </td>
                                            <td className="text-center">
                                                <div className="flex flex-col gap-1 items-center">
                                                    {(!type.departmentIds || type.departmentIds.length === 0) && (!type.positionIds || type.positionIds.length === 0) ? (
                                                        <span className="ent-badge ent-badge-success">Global scope</span>
                                                    ) : (
                                                        <>
                                                            {type.departmentIds && type.departmentIds.length > 0 && (
                                                                <span className="ent-badge ent-badge-info">
                                                                    {type.departmentIds.length === departments.length ? 'All departments' : `${type.departmentIds.length} departments`}
                                                                </span>
                                                            )}
                                                            {type.positionIds && type.positionIds.length > 0 && (
                                                                <span className="ent-badge ent-badge-lavender">
                                                                    {type.positionIds.length === positions.length ? 'All positions' : `${type.positionIds.length} positions`}
                                                                </span>
                                                            )}
                                                        </>
                                                    )}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="flex flex-wrap gap-1.5">
                                                    {type.sandwichRule && (
                                                        <span className="ent-badge ent-badge-danger">
                                                            <ShieldAlert size={11} aria-hidden="true" /> Sandwich rule
                                                        </span>
                                                    )}
                                                    {type.maxConsecutiveDays > 0 && (
                                                        <span className="ent-badge ent-badge-warning">
                                                            <Calendar size={11} aria-hidden="true" /> Max {type.maxConsecutiveDays} days
                                                        </span>
                                                    )}
                                                    {type.proofRequired && (
                                                        <span className="ent-badge ent-badge-info">
                                                            <Info size={11} aria-hidden="true" /> Proof required
                                                        </span>
                                                    )}
                                                    {!type.sandwichRule && !type.maxConsecutiveDays && !type.proofRequired && (
                                                        <span className="text-[12px] text-[#94a3b8]">None</span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="text-right">
                                                <div className="flex justify-end gap-1">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleEdit(type)}
                                                        className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors"
                                                        title="Edit leave policy"
                                                        aria-label={`Edit ${type.name}`}
                                                    >
                                                        <Pencil size={14} aria-hidden="true" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDelete(type.id)}
                                                        className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors"
                                                        title="Delete leave policy"
                                                        aria-label={`Delete ${type.name}`}
                                                    >
                                                        <Trash2 size={14} aria-hidden="true" />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {isModalOpen && (
                <Dialog
                    isOpen={true}
                    onClose={() => setIsModalOpen(false)}
                    title={isEditing ? 'Edit leave policy' : 'Create leave policy'}
                    subtitle="Configure leave allowances, accrual schedules, and eligibility"
                    icon={<Calendar size={16} />}
                    maxWidth="lg"
                >
                    <div className="ent-seg-tabs w-full grid grid-cols-4 mb-5" role="tablist">
                        {[
                            { id: 'general', label: 'General' },
                            { id: 'entitlement', label: 'Entitlement' },
                            { id: 'restrictions', label: 'Restrictions' },
                            { id: 'assignment', label: 'Eligibility' }
                        ].map(tab => (
                            <button
                                key={tab.id}
                                type="button"
                                role="tab"
                                aria-selected={activeTab === tab.id}
                                data-active={activeTab === tab.id}
                                onClick={() => setActiveTab(tab.id as any)}
                                className="ent-seg-tab text-center"
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    <form onSubmit={handleSubmit}>
                        <div className="space-y-5">
                            {/* General Tab */}
                            {activeTab === 'general' && (
                                <div className="space-y-4">
                                    <div className="ent-form-group">
                                        <label className="ent-label">Policy name *</label>
                                        <input
                                            type="text"
                                            required
                                            value={formData.name}
                                            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                            className="ent-input"
                                            placeholder="e.g. Annual Leave"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label className="ent-label">Badge color</label>
                                        <div className="flex items-center gap-3 p-2 bg-white/75 rounded-lg border border-slate-900/[0.08]">
                                            <input
                                                type="color"
                                                value={formData.color}
                                                onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                                                className="h-7 w-12 rounded cursor-pointer border-none bg-transparent"
                                            />
                                            <span className="text-[12px] font-mono text-[#475569]">{formData.color}</span>
                                        </div>
                                    </div>
                                    <div className="ent-form-group">
                                        <label className="ent-label">Description</label>
                                        <textarea
                                            rows={2}
                                            value={formData.description}
                                            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                                            className="ent-textarea"
                                            placeholder="Standard policy guidelines…"
                                        />
                                    </div>
                                    <div className="flex items-center justify-between p-3.5 bg-white/75 rounded-xl border border-slate-900/[0.08]">
                                        <div>
                                            <span className="text-[13px] font-medium text-[#0f172a] block">Paid leave</span>
                                            <span className="text-[11.5px] text-[#64748b]">Count this leave type as paid absence</span>
                                        </div>
                                        <Switch
                                            checked={Boolean(formData.isPaid)}
                                            onCheckedChange={(checked) => setFormData({ ...formData, isPaid: checked })}
                                            ariaLabel="Paid leave"
                                        />
                                    </div>
                                </div>
                            )}

                            {/* Entitlement Tab */}
                            {activeTab === 'entitlement' && (
                                <div className="space-y-4">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                        <div className="ent-form-group">
                                            <label className="ent-label">Annual allowance *</label>
                                            <div className="relative">
                                                <input
                                                    type="number"
                                                    required
                                                    min="0"
                                                    value={formData.days}
                                                    onChange={(e) => setFormData({ ...formData, days: parseInt(e.target.value) || 0 })}
                                                    className="ent-input pr-12"
                                                />
                                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-[#64748b]">days</span>
                                            </div>
                                        </div>
                                        <div className="ent-form-group">
                                            <label className="ent-label">Monthly limit (cap)</label>
                                            <div className="relative">
                                                <input
                                                    type="number"
                                                    min="0"
                                                    value={formData.monthlyLimit}
                                                    onChange={(e) => setFormData({ ...formData, monthlyLimit: parseInt(e.target.value) || 0 })}
                                                    className="ent-input pr-12"
                                                />
                                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-[#64748b]">days</span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="flex items-center justify-between p-3.5 bg-white/75 rounded-xl border border-slate-900/[0.08]">
                                        <div>
                                            <span className="text-[13px] font-medium text-[#0f172a] block">Leave encashment</span>
                                            <span className="text-[11.5px] text-[#64748b]">Allow unused leave balance to be encashed</span>
                                        </div>
                                        <Switch
                                            checked={Boolean(formData.encashable)}
                                            onCheckedChange={(checked) => setFormData({ ...formData, encashable: checked })}
                                            ariaLabel="Leave encashment"
                                        />
                                    </div>

                                    <div className="pt-2 space-y-4">
                                        <h4 className="text-[12.5px] font-semibold text-[#0f172a]">Accrual schedule</h4>
                                        <div className="ent-form-group">
                                            <CustomSelect
                                                label="Accrual frequency"
                                                searchable={false}
                                                value={formData.accrualType || 'yearly'}
                                                onChange={(val) => setFormData({ ...formData, accrualType: val as any })}
                                                options={[
                                                    { label: 'Yearly lump sum', value: 'yearly' },
                                                    { label: 'Monthly accrual', value: 'monthly' },
                                                    { label: 'Daily accrual', value: 'daily' },
                                                ]}
                                            />
                                        </div>

                                        {formData.accrualType !== 'yearly' && (
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                                <div className="ent-form-group">
                                                    <label className="ent-label">Accrual rate</label>
                                                    <div className="relative">
                                                        <input
                                                            type="number"
                                                            step="0.01"
                                                            min="0"
                                                            value={formData.accrualRate}
                                                            onChange={(e) => setFormData({ ...formData, accrualRate: parseFloat(e.target.value) || 0 })}
                                                            className="ent-input pr-16"
                                                        />
                                                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-[#64748b]">
                                                            {formData.accrualType === 'monthly' ? 'days/mo' : 'days/day'}
                                                        </span>
                                                    </div>
                                                </div>
                                                <div className="ent-form-group">
                                                    <label className="ent-label">Max accrual cap</label>
                                                    <div className="relative">
                                                        <input
                                                            type="number"
                                                            min="0"
                                                            value={formData.maxAccrual}
                                                            onChange={(e) => setFormData({ ...formData, maxAccrual: parseInt(e.target.value) || 0 })}
                                                            className="ent-input pr-12"
                                                        />
                                                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-[#64748b]">max</span>
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* Restrictions Tab */}
                            {activeTab === 'restrictions' && (
                                <div className="space-y-4">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                        <div className="ent-form-group">
                                            <label className="ent-label">Max consecutive days</label>
                                            <input
                                                type="number"
                                                min="0"
                                                value={formData.maxConsecutiveDays}
                                                onChange={(e) => setFormData({ ...formData, maxConsecutiveDays: parseInt(e.target.value) || 0 })}
                                                className="ent-input"
                                                placeholder="0 = Unlimited"
                                            />
                                        </div>
                                        <div className="ent-form-group">
                                            <label className="ent-label">Minimum service (days)</label>
                                            <input
                                                type="number"
                                                min="0"
                                                value={formData.minServiceDays}
                                                onChange={(e) => setFormData({ ...formData, minServiceDays: parseInt(e.target.value) || 0 })}
                                                className="ent-input"
                                                placeholder="Min service days"
                                            />
                                        </div>
                                    </div>

                                    <div className="space-y-2.5">
                                        <div className="flex items-center justify-between p-3.5 bg-slate-50/90 rounded-xl border border-slate-900/[0.06]">
                                            <div>
                                                <span className="text-[13px] font-medium text-[#0f172a] block">Sandwich rule</span>
                                                <span className="text-[11.5px] text-[#64748b]">Count weekends between consecutive leave days</span>
                                            </div>
                                            <Switch
                                                checked={Boolean(formData.sandwichRule)}
                                                onCheckedChange={(checked) => setFormData({ ...formData, sandwichRule: checked })}
                                                ariaLabel="Sandwich rule"
                                            />
                                        </div>

                                        <div className="flex items-center justify-between p-3.5 bg-white/75 rounded-xl border border-slate-900/[0.08]">
                                            <div>
                                                <span className="text-[13px] font-medium text-[#0f172a] block">Require supporting document</span>
                                                <span className="text-[11.5px] text-[#64748b]">Require file attachment when requesting leave</span>
                                            </div>
                                            <Switch
                                                checked={Boolean(formData.proofRequired)}
                                                onCheckedChange={(checked) => setFormData({ ...formData, proofRequired: checked })}
                                                ariaLabel="Require supporting document"
                                            />
                                        </div>
                                    </div>

                                    <div className="pt-3 border-t border-slate-900/[0.06] space-y-4">
                                        <h4 className="text-[12.5px] font-semibold text-[#0f172a]">Advance notice rules</h4>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            <div className="ent-form-group">
                                                <label className="ent-label">Advance notice (days)</label>
                                                <input
                                                    type="number"
                                                    min="0"
                                                    value={formData.noticePeriod}
                                                    onChange={(e) => setFormData({ ...formData, noticePeriod: parseInt(e.target.value) || 0 })}
                                                    className="ent-input"
                                                />
                                            </div>
                                            <div className="ent-form-group">
                                                <label className="ent-label">Require notice if days &gt;</label>
                                                <input
                                                    type="number"
                                                    min="0"
                                                    value={formData.minDaysForNotice}
                                                    onChange={(e) => setFormData({ ...formData, minDaysForNotice: parseInt(e.target.value) || 0 })}
                                                    className="ent-input"
                                                />
                                            </div>
                                        </div>

                                        <div className="flex items-center justify-between p-3.5 bg-white/75 rounded-xl border border-slate-900/[0.08]">
                                            <div>
                                                <span className="text-[13px] font-medium text-[#0f172a] block">Include non-working days</span>
                                                <span className="text-[11.5px] text-[#64748b]">Count holidays and weekends as part of leave duration</span>
                                            </div>
                                            <Switch
                                                checked={Boolean(formData.includeNonWorkingDays)}
                                                onCheckedChange={(checked) => setFormData({ ...formData, includeNonWorkingDays: checked })}
                                                ariaLabel="Include non-working days"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* Assignment Tab */}
                            {activeTab === 'assignment' && (
                                <div className="space-y-5">
                                    <div className="ent-form-group">
                                        <label className="ent-label">Eligible departments</label>
                                        <p className="text-[11.5px] text-[#64748b] mb-2">Leave unselected to apply to all departments</p>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto p-3 bg-white/75 rounded-xl border border-slate-900/[0.08]">
                                            {departments.map(dept => (
                                                <label key={dept.id} className="flex items-center gap-2 p-2 rounded-lg hover:bg-white transition-colors cursor-pointer">
                                                    <input
                                                        type="checkbox"
                                                        checked={formData.departmentIds?.includes(dept.id)}
                                                        onChange={() => toggleSelection(dept.id, 'departmentIds')}
                                                        className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20"
                                                    />
                                                    <span className="text-[12.5px] font-medium text-[#334155]">{dept.name}</span>
                                                </label>
                                            ))}
                                        </div>
                                    </div>

                                    <div className="ent-form-group">
                                        <label className="ent-label">Eligible positions</label>
                                        <p className="text-[11.5px] text-[#64748b] mb-2">Leave unselected to apply to all positions</p>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto p-3 bg-white/75 rounded-xl border border-slate-900/[0.08]">
                                            {positions.map(pos => (
                                                <label key={pos.id} className="flex items-center gap-2 p-2 rounded-lg hover:bg-white transition-colors cursor-pointer">
                                                    <input
                                                        type="checkbox"
                                                        checked={formData.positionIds?.includes(pos.id)}
                                                        onChange={() => toggleSelection(pos.id, 'positionIds')}
                                                        className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20"
                                                    />
                                                    <span className="text-[12.5px] font-medium text-[#334155]">{pos.title}</span>
                                                </label>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="pt-5 mt-5 border-t border-slate-900/[0.06] flex items-center justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setIsModalOpen(false)}
                                className="btn-secondary whitespace-nowrap"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                className="btn-primary whitespace-nowrap"
                            >
                                {isEditing ? 'Save changes' : 'Create policy'}
                            </button>
                        </div>
                    </form>
                </Dialog>
            )}
        </div>
    );
}

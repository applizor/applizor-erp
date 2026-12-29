'use client';

import { useEffect, useState } from 'react';
import { leaveTypesApi, LeaveType } from '@/lib/api/attendance';
import { usePermission } from '@/hooks/usePermission';
import { PermissionGuard } from '@/components/PermissionGuard';
import AccessDenied from '@/components/AccessDenied';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useConfirm } from '@/context/ConfirmationContext';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard, InfoGrid, InfoField } from '@/components/ui/DetailBentoPrimitives';
import { Settings, Sliders, Plus, Edit2, Trash2 } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';

export default function LeaveTypesPage() {
    const { can, user } = usePermission();

    if (user && !can('LeaveType', 'read')) {
        return <AccessDenied />;
    }

    return <LeaveTypesContent />;
}

function LeaveTypesContent() {
    const toast = useToast();
    const [types, setTypes] = useState<LeaveType[]>([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [editingType, setEditingType] = useState<LeaveType | null>(null);
    const [saving, setSaving] = useState(false);
    const { confirm } = useConfirm();

    const [formData, setFormData] = useState<Partial<LeaveType> & {
        noticePeriod: number;
        minDaysForNotice: number;
        minDaysForProof: number;
        includeNonWorkingDays: boolean;
    }>({
        name: '',
        days: 12,
        isPaid: true,
        description: '',
        frequency: 'yearly',
        carryForward: true,
        maxCarryForward: 5,
        monthlyLimit: 2,
        maxConsecutiveDays: 10,
        minServiceDays: 0,
        sandwichRule: false,
        encashable: false,
        proofRequired: false,
        color: '#111827',
        accrualType: 'yearly',
        accrualRate: 0,
        maxAccrual: 0,
        quarterlyLimit: 0,
        probationQuota: 0,
        confirmationBonus: 0,
        noticePeriod: 0,
        minDaysForNotice: 0,
        minDaysForProof: 0,
        includeNonWorkingDays: false
    });

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            const data = await leaveTypesApi.getAll();
            setTypes(data);
        } catch (error) {
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    const handleEdit = (type: LeaveType) => {
        const policy = typeof type.policySettings === 'string'
            ? JSON.parse(type.policySettings)
            : type.policySettings || {};

        setEditingType(type);
        setFormData({
            ...type,
            accrualRate: type.accrualRate || 0,
            maxAccrual: type.maxAccrual || 0,
            quarterlyLimit: type.quarterlyLimit || 0,
            probationQuota: type.probationQuota || 0,
            confirmationBonus: type.confirmationBonus || 0,
            noticePeriod: policy.noticePeriod || 0,
            minDaysForNotice: policy.minDaysForNotice || 0,
            minDaysForProof: policy.minDaysForProof || 0,
            includeNonWorkingDays: policy.includeNonWorkingDays || false
        });
        setShowForm(true);
    };

    const handleCreate = () => {
        setEditingType(null);
        setFormData({
            name: '',
            days: 12,
            isPaid: true,
            description: '',
            frequency: 'yearly',
            carryForward: true,
            maxCarryForward: 5,
            monthlyLimit: 2,
            maxConsecutiveDays: 10,
            minServiceDays: 0,
            sandwichRule: false,
            encashable: false,
            proofRequired: false,
            color: '#111827',
            accrualType: 'yearly',
            accrualRate: 0,
            maxAccrual: 0,
            quarterlyLimit: 0,
            probationQuota: 0,
            confirmationBonus: 0,
            noticePeriod: 0,
            minDaysForNotice: 0,
            minDaysForProof: 0,
            includeNonWorkingDays: false
        });
        setShowForm(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSaving(true);
            const payload = {
                ...formData,
                policySettings: {
                    noticePeriod: formData.noticePeriod,
                    minDaysForNotice: formData.minDaysForNotice,
                    minDaysForProof: formData.minDaysForProof,
                    includeNonWorkingDays: formData.includeNonWorkingDays
                }
            };

            if (editingType) {
                await leaveTypesApi.update(editingType.id, payload);
                toast.success('Leave type updated successfully');
            } else {
                await leaveTypesApi.create(payload);
                toast.success('Leave type created successfully');
            }
            setShowForm(false);
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to save');
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!await confirm({ message: 'Are you sure you want to delete this leave type?', type: 'danger' })) return;
        try {
            await leaveTypesApi.delete(id);
            toast.success('Leave type deleted successfully');
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete');
        }
    };

    if (loading) return <LoadingSpinner />;

    const paidCount = types.filter((t) => t.isPaid).length;
    const accruingCount = types.filter((t) => t.accrualType !== 'yearly').length;
    const carryForwardCount = types.filter((t) => t.carryForward).length;
    const paidRate = types.length > 0 ? Math.round((paidCount / types.length) * 100) : 0;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Leave policies"
                subtitle="Configure leave types, accrual schedules, and carry-forward rules"
                icon={Settings}
                actions={
                    <PermissionGuard module="LeaveType" action="create">
                        <button
                            onClick={handleCreate}
                            className="btn-primary h-9 gap-1.5"
                        >
                            <Plus size={14} /> Add leave type
                        </button>
                    </PermissionGuard>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Leave categories"
                    value={types.length}
                    sublabel="Configured entitlement policies"
                    visual="bars"
                />
                <MicroBentoCard
                    label="Paid policies"
                    value={paidCount}
                    sublabel={`${paidRate}% paid time off`}
                    visual="ring"
                    progress={paidRate}
                    highlight
                />
                <MicroBentoCard
                    label="Periodic accrual"
                    value={accruingCount}
                    sublabel="Monthly or daily accrued types"
                    visual="progress"
                    progress={types.length > 0 ? Math.round((accruingCount / types.length) * 100) : 0}
                />
                <MicroBentoCard
                    label="Carry forward"
                    value={carryForwardCount}
                    sublabel="Eligible for annual rollover"
                />
            </div>

            {showForm && (
                <div className="ent-card overflow-hidden animate-fade-in">
                    <div className="px-6 py-4 border-b border-slate-900/[0.06] flex justify-between items-center">
                        <h3 className="text-[15px] font-semibold text-[#0f172a] flex items-center gap-2">
                            {editingType ? <Settings size={16} /> : <Sliders size={16} />}
                            {editingType ? 'Edit leave policy' : 'New leave policy'}
                        </h3>
                    </div>
                    <form onSubmit={handleSubmit} className="p-6 space-y-6">
                        <div className="space-y-4">
                            <h4 className="text-[13px] font-semibold text-[#334155] border-b border-slate-900/[0.06] pb-2">Basic details</h4>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div className="ent-form-group">
                                    <label className="ent-label">Policy name</label>
                                    <input type="text" required value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} className="ent-input h-10" placeholder="e.g. Annual Leave" />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Annual quota (days)</label>
                                    <input type="number" required value={formData.days} onChange={e => setFormData({ ...formData, days: parseInt(e.target.value) })} className="ent-input h-10" />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Accent color</label>
                                    <input type="color" value={formData.color} onChange={e => setFormData({ ...formData, color: e.target.value })} className="block w-full h-10 rounded-xl border border-slate-900/[0.09] bg-white/85 p-1 cursor-pointer" />
                                </div>
                                <div className="md:col-span-3 ent-form-group">
                                    <label className="ent-label">Description</label>
                                    <input type="text" value={formData.description} onChange={e => setFormData({ ...formData, description: e.target.value })} className="ent-input h-10" placeholder="Brief summary of this leave policy…" />
                                </div>
                            </div>
                        </div>

                        <div className="space-y-4">
                            <h4 className="text-[13px] font-semibold text-[#334155] border-b border-slate-900/[0.06] pb-2">Accrual &amp; limits</h4>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div className="ent-form-group">
                                    <label className="ent-label">Accrual schedule</label>
                                    <CustomSelect
                                        value={formData.accrualType}
                                        onChange={(val) => setFormData({ ...formData, accrualType: val as any })}
                                        options={[
                                            { label: 'Yearly (lump sum)', value: 'yearly' },
                                            { label: 'Monthly accrual', value: 'monthly' },
                                            { label: 'Daily accrual', value: 'daily' }
                                        ]}
                                        className="w-full"
                                    />
                                </div>
                                {formData.accrualType !== 'yearly' && (
                                    <>
                                        <div className="ent-form-group">
                                            <label className="ent-label">Accrual rate</label>
                                            <div className="relative">
                                                <input type="number" step="0.01" value={formData.accrualRate} onChange={e => setFormData({ ...formData, accrualRate: parseFloat(e.target.value) })} className="ent-input h-10 pr-14" />
                                                <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-[#64748b] text-[11.5px] font-medium">
                                                    /{formData.accrualType === 'monthly' ? 'mo' : 'day'}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="ent-form-group">
                                            <label className="ent-label">Max accrual cap</label>
                                            <input type="number" value={formData.maxAccrual} onChange={e => setFormData({ ...formData, maxAccrual: parseInt(e.target.value) })} className="ent-input h-10" placeholder="0 = unlimited" />
                                        </div>
                                    </>
                                )}

                                <label className="bg-white/75 p-3.5 rounded-xl border border-slate-900/[0.06] flex items-center gap-3 cursor-pointer hover:bg-white transition-colors">
                                    <input type="checkbox" checked={formData.carryForward} onChange={e => setFormData({ ...formData, carryForward: e.target.checked })} className="h-4 w-4 text-[#111827] border-slate-300 rounded" />
                                    <div>
                                        <span className="text-[12.5px] font-medium text-[#0f172a] block">Allow carry forward</span>
                                        <p className="text-[11px] text-[#64748b]">Transfer unused balance to next year</p>
                                    </div>
                                </label>

                                <div className="ent-form-group">
                                    <label className="ent-label">Max carry forward</label>
                                    <input type="number" disabled={!formData.carryForward} value={formData.maxCarryForward} onChange={e => setFormData({ ...formData, maxCarryForward: parseInt(e.target.value) })} className="ent-input h-10" />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Monthly usage limit</label>
                                    <input type="number" value={formData.monthlyLimit} onChange={e => setFormData({ ...formData, monthlyLimit: parseInt(e.target.value) })} className="ent-input h-10" placeholder="0 = unlimited" />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Consecutive days limit</label>
                                    <input type="number" value={formData.maxConsecutiveDays} onChange={e => setFormData({ ...formData, maxConsecutiveDays: parseInt(e.target.value) })} className="ent-input h-10" placeholder="0 = unlimited" />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Minimum service (days)</label>
                                    <input type="number" value={formData.minServiceDays} onChange={e => setFormData({ ...formData, minServiceDays: parseInt(e.target.value) })} className="ent-input h-10" />
                                </div>

                                <div className="md:col-span-3 pt-4 border-t border-slate-900/[0.06] space-y-3">
                                    <h5 className="text-[12.5px] font-semibold text-[#0f172a]">Probation &amp; confirmation rules</h5>
                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                        <div className="ent-form-group">
                                            <label className="ent-label">Probation quota</label>
                                            <input type="number" step="0.5" value={formData.probationQuota} onChange={e => setFormData({ ...formData, probationQuota: parseFloat(e.target.value) })} className="ent-input h-10" />
                                        </div>
                                        <div className="ent-form-group">
                                            <label className="ent-label">Confirmation bonus</label>
                                            <input type="number" step="0.5" value={formData.confirmationBonus} onChange={e => setFormData({ ...formData, confirmationBonus: parseFloat(e.target.value) })} className="ent-input h-10" />
                                        </div>
                                        <div className="ent-form-group">
                                            <label className="ent-label">Quarterly limit</label>
                                            <input type="number" value={formData.quarterlyLimit} onChange={e => setFormData({ ...formData, quarterlyLimit: parseInt(e.target.value) })} className="ent-input h-10" />
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="space-y-4">
                            <h4 className="text-[13px] font-semibold text-[#334155] border-b border-slate-900/[0.06] pb-2">Policy options</h4>
                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3.5">
                                <label className="flex items-start p-3.5 bg-white/75 rounded-xl border border-slate-900/[0.07] cursor-pointer hover:bg-white transition-colors">
                                    <input type="checkbox" checked={formData.isPaid} onChange={e => setFormData({ ...formData, isPaid: e.target.checked })} className="mt-0.5 h-4 w-4 text-[#111827] border-slate-300 rounded" />
                                    <span className="ml-2.5">
                                        <span className="block text-[12.5px] font-medium text-[#0f172a]">Paid leave</span>
                                        <span className="block text-[11px] text-[#64748b] mt-0.5">Salary is not deducted</span>
                                    </span>
                                </label>
                                <label className="flex items-start p-3.5 bg-white/75 rounded-xl border border-slate-900/[0.07] cursor-pointer hover:bg-white transition-colors">
                                    <input type="checkbox" checked={formData.sandwichRule} onChange={e => setFormData({ ...formData, sandwichRule: e.target.checked })} className="mt-0.5 h-4 w-4 text-[#111827] border-slate-300 rounded" />
                                    <span className="ml-2.5">
                                        <span className="block text-[12.5px] font-medium text-[#0f172a]">Sandwich rule</span>
                                        <span className="block text-[11px] text-[#64748b] mt-0.5">Include intervening off-days</span>
                                    </span>
                                </label>
                                <label className="flex items-start p-3.5 bg-white/75 rounded-xl border border-slate-900/[0.07] cursor-pointer hover:bg-white transition-colors">
                                    <input type="checkbox" checked={formData.encashable} onChange={e => setFormData({ ...formData, encashable: e.target.checked })} className="mt-0.5 h-4 w-4 text-[#111827] border-slate-300 rounded" />
                                    <span className="ml-2.5">
                                        <span className="block text-[12.5px] font-medium text-[#0f172a]">Encashable</span>
                                        <span className="block text-[11px] text-[#64748b] mt-0.5">Pay out unused balance</span>
                                    </span>
                                </label>
                                <label className="flex items-start p-3.5 bg-white/75 rounded-xl border border-slate-900/[0.07] cursor-pointer hover:bg-white transition-colors">
                                    <input type="checkbox" checked={formData.proofRequired} onChange={e => setFormData({ ...formData, proofRequired: e.target.checked })} className="mt-0.5 h-4 w-4 text-[#111827] border-slate-300 rounded" />
                                    <span className="ml-2.5">
                                        <span className="block text-[12.5px] font-medium text-[#0f172a]">Proof required</span>
                                        <span className="block text-[11px] text-[#64748b] mt-0.5">Require supporting upload</span>
                                    </span>
                                </label>
                            </div>
                        </div>

                        <div className="space-y-4">
                            <h4 className="text-[13px] font-semibold text-[#334155] border-b border-slate-900/[0.06] pb-2">Advanced conditions</h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                <div className="space-y-3">
                                    <label className="ent-label">Advance notice policy</label>
                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <span className="text-[11px] text-[#64748b] block mb-1">Min notice (days)</span>
                                            <input type="number" min="0" value={formData.noticePeriod} onChange={e => setFormData({ ...formData, noticePeriod: parseInt(e.target.value) })} className="ent-input h-9" />
                                        </div>
                                        <div>
                                            <span className="text-[11px] text-[#64748b] block mb-1">If duration &gt; days</span>
                                            <input type="number" min="0" value={formData.minDaysForNotice} onChange={e => setFormData({ ...formData, minDaysForNotice: parseInt(e.target.value) })} className="ent-input h-9" />
                                        </div>
                                    </div>
                                    <p className="text-[11px] text-[#64748b]">Example: require 14 days notice if leave duration exceeds 4 days.</p>
                                </div>

                                <div className="space-y-3">
                                    <div className="ent-form-group">
                                        <label className="ent-label">Proof threshold (days)</label>
                                        <input type="number" min="0" value={formData.minDaysForProof} onChange={e => setFormData({ ...formData, minDaysForProof: parseInt(e.target.value) })} className="ent-input h-9 w-32" placeholder="0 = always" />
                                        <p className="text-[11px] text-[#64748b]">Require proof only if leave exceeds this many days (0 = always).</p>
                                    </div>

                                    <label className="flex items-center gap-2.5 pt-2 border-t border-slate-900/[0.06] cursor-pointer">
                                        <input type="checkbox" checked={formData.includeNonWorkingDays} onChange={e => setFormData({ ...formData, includeNonWorkingDays: e.target.checked })} className="h-4 w-4 text-[#111827] border-slate-300 rounded" />
                                        <span className="text-[12.5px] font-medium text-[#0f172a]">
                                            Include non-working days
                                        </span>
                                    </label>
                                </div>
                            </div>
                        </div>

                        <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                            <button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button>
                            <button type="submit" disabled={saving} className="btn-primary gap-2">
                                {saving && <LoadingSpinner size="sm" />}
                                <span>{saving ? 'Saving…' : 'Save policy'}</span>
                            </button>
                        </div>
                    </form>
                </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {types.map(type => (
                    <div key={type.id} className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4 group">
                        <div className="space-y-4">
                            <div className="flex justify-between items-start gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: type.color }} aria-hidden="true" />
                                    <div className="min-w-0">
                                        <h3 className="text-[15px] font-semibold text-[#0f172a] truncate">{type.name}</h3>
                                        <p className="text-[12px] text-[#64748b] mt-0.5 tabular-nums">{type.days} days / {type.frequency}</p>
                                    </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <span className={`ent-badge ${type.isPaid ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                        {type.isPaid ? 'Paid' : 'Unpaid'}
                                    </span>
                                    <span className="ent-badge ent-badge-neutral capitalize">
                                        {type.accrualType}
                                    </span>
                                </div>
                            </div>

                            {type.description && (
                                <p className="text-[12.5px] text-[#475569] line-clamp-2 leading-relaxed">
                                    {type.description}
                                </p>
                            )}

                            <InfoGrid columns={2}>
                                <InfoField
                                    label="Monthly limit"
                                    value={type.monthlyLimit > 0 ? `${type.monthlyLimit}d` : 'Unlimited'}
                                    valueClassName="tabular-nums"
                                />
                                <InfoField
                                    label="Consecutive"
                                    value={type.maxConsecutiveDays > 0 ? `${type.maxConsecutiveDays}d` : 'Unlimited'}
                                    valueClassName="tabular-nums"
                                />
                                {type.accrualType !== 'yearly' && (
                                    <>
                                        <InfoField
                                            label="Accrual"
                                            value={`${type.accrualRate || 0}/${type.accrualType === 'monthly' ? 'mo' : 'd'}`}
                                            valueClassName="tabular-nums"
                                        />
                                        <InfoField
                                            label="Max cap"
                                            value={(type.maxAccrual ?? 0) > 0 ? type.maxAccrual : 'Unlimited'}
                                            valueClassName="tabular-nums"
                                        />
                                    </>
                                )}
                                <InfoField
                                    label="Min service"
                                    value={`${type.minServiceDays}d`}
                                    valueClassName="tabular-nums"
                                />
                                {type.quarterlyLimit ? (
                                    <InfoField
                                        label="Quarterly"
                                        value={`${type.quarterlyLimit}d`}
                                        valueClassName="tabular-nums"
                                    />
                                ) : null}
                                {type.probationQuota ? (
                                    <InfoField
                                        label="Probation quota"
                                        value={`${type.probationQuota} days`}
                                        valueClassName="tabular-nums"
                                    />
                                ) : null}
                            </InfoGrid>

                            <div className="flex flex-wrap gap-1.5">
                                {type.carryForward ? (
                                    <span className="ent-badge ent-badge-info">
                                        Carry forward ({type.maxCarryForward})
                                    </span>
                                ) : null}

                                {type.sandwichRule && (
                                    <span className="ent-badge ent-badge-warning">
                                        Sandwich rule
                                    </span>
                                )}

                                {type.encashable && (
                                    <span className="ent-badge ent-badge-lavender">
                                        Encashable
                                    </span>
                                )}

                                {(() => {
                                    const policy = typeof type.policySettings === 'string'
                                        ? JSON.parse(type.policySettings)
                                        : type.policySettings || {};

                                    return (
                                        <>
                                            {type.proofRequired && (
                                                <span className="ent-badge ent-badge-neutral">
                                                    Proof {policy.minDaysForProof ? `> ${policy.minDaysForProof}d` : 'required'}
                                                </span>
                                            )}

                                            {type.confirmationBonus ? (
                                                <span className="ent-badge ent-badge-success">
                                                    +{type.confirmationBonus}d bonus
                                                </span>
                                            ) : null}

                                            {policy.noticePeriod > 0 && (
                                                <span className="ent-badge ent-badge-warning">
                                                    {policy.noticePeriod}d notice
                                                </span>
                                            )}
                                        </>
                                    );
                                })()}
                            </div>
                        </div>

                        <div className="pt-3 border-t border-slate-900/[0.06] flex items-center justify-between">
                            <span className="text-[11px] font-mono text-[#94a3b8]">#{type.id.toString().slice(0, 6)}</span>
                            <div className="flex items-center gap-1">
                                <PermissionGuard module="LeaveType" action="update">
                                    <button
                                        onClick={() => handleEdit(type)}
                                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-white transition-colors"
                                        title="Edit policy"
                                    >
                                        <Edit2 size={14} />
                                    </button>
                                </PermissionGuard>
                                <PermissionGuard module="LeaveType" action="delete">
                                    <button
                                        onClick={() => handleDelete(type.id)}
                                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                        title="Delete policy"
                                    >
                                        <Trash2 size={14} />
                                    </button>
                                </PermissionGuard>
                            </div>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}

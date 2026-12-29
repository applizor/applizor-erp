'use client';

import { useEffect, useState } from 'react';
import { leavesApi, LeaveType } from '@/lib/api/attendance';
import { Plus, Clock, CheckCircle, AlertCircle, AlertTriangle, Calendar, Info } from 'lucide-react';
import { LeaveBalanceCards } from '@/components/hrms/attendance/LeaveBalanceCards';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { FilePickerButton } from '@/components/ui/FilePickerButton';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Button } from '@/components/ui/Button';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import PageHeader from '@/components/ui/PageHeader';
import { formatDate } from '@/lib/format';

interface LeaveRequest {
    id: string;
    leaveType: { name: string };
    startDate: string;
    endDate: string;
    reason: string;
    status: string;
    days: number;
    category?: string;
}

export default function MyLeavesPage() {
    const toast = useToast();
    const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
    const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
    const [balances, setBalances] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [formData, setFormData] = useState({
        leaveTypeId: '',
        startDate: '',
        endDate: '',
        reason: '',
        durationType: 'multiple' as 'full' | 'multiple' | 'first_half' | 'second_half',
        attachmentPath: '',
        category: ''
    });
    const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
    const [uploading, setUploading] = useState(false);
    const [calculatedDays, setCalculatedDays] = useState<number | null>(null);
    const [calculating, setCalculating] = useState(false);
    const [validationWarnings, setValidationWarnings] = useState<string[]>([]);
    const [proofRequired, setProofRequired] = useState(false);
    const [insufficientBalance, setInsufficientBalance] = useState(false);
    const [lopWarning, setLopWarning] = useState<string | null>(null);

    useEffect(() => {
        if (formData.startDate && formData.endDate && formData.leaveTypeId) {
            checkDays();
        } else {
            setCalculatedDays(null);
        }
    }, [formData.startDate, formData.endDate, formData.leaveTypeId]);

    useEffect(() => {
        validatePolicy();
    }, [formData, calculatedDays, leaveTypes, balances]);

    const validatePolicy = () => {
        const type = leaveTypes.find(t => t.id === formData.leaveTypeId);
        if (!type) {
            setValidationWarnings([]);
            setProofRequired(false);
            setInsufficientBalance(false);
            return;
        }

        const policy = typeof type.policySettings === 'string'
            ? JSON.parse(type.policySettings)
            : type.policySettings || {};

        const warnings: string[] = [];
        let isProofNeeded = false;

        if (calculatedDays && calculatedDays > 0) {
            const balanceRecord = balances.find((b: any) => b.leaveType.id === formData.leaveTypeId);
            if (balanceRecord) {
                if (calculatedDays > balanceRecord.remaining) {
                    const lopDays = calculatedDays - balanceRecord.remaining;
                    setLopWarning(`Insufficient balance (remaining: ${balanceRecord.remaining}). This will result in ${lopDays} LOP days.`);
                } else {
                    setLopWarning(null);
                }
            }
        }
        setInsufficientBalance(false);

        const minDaysProof = policy.minDaysForProof || 0;
        if (type.proofRequired) {
            if (minDaysProof > 0) {
                if (calculatedDays && calculatedDays > minDaysProof) {
                    isProofNeeded = true;
                    warnings.push(`Proof required for leaves longer than ${minDaysProof} days.`);
                }
            } else {
                isProofNeeded = true;
            }
        }
        setProofRequired(isProofNeeded);

        const noticePeriod = policy.noticePeriod || 0;
        const minDaysNotice = policy.minDaysForNotice || 0;

        if (noticePeriod > 0 && formData.startDate) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const start = new Date(formData.startDate);

            if (calculatedDays && calculatedDays > minDaysNotice) {
                const diffTime = start.getTime() - today.getTime();
                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

                if (diffDays < noticePeriod) {
                    warnings.push(`Requires ${noticePeriod} days advance notice.`);
                }
            }
        }

        setValidationWarnings(warnings);
    };

    const checkDays = async () => {
        if (formData.durationType === 'first_half' || formData.durationType === 'second_half') {
            setCalculatedDays(0.5);
            return;
        }
        try {
            setCalculating(true);
            const res = await leavesApi.calculateDays({
                leaveTypeId: formData.leaveTypeId,
                startDate: formData.startDate,
                endDate: formData.endDate
            });
            setCalculatedDays(res.days);
        } catch (error) {
            console.error('Failed to calculate days', error);
            setCalculatedDays(0);
        } finally {
            setCalculating(false);
        }
    };

    const handleFileUpload = async (file: File | null) => {
        setAttachmentFile(file);
        if (!file) {
            setFormData(prev => ({ ...prev, attachmentPath: '' }));
            return;
        }
        try {
            setUploading(true);
            const formDataUpload = new FormData();
            formDataUpload.append('file', file);
            const res = await leavesApi.uploadAttachment(formDataUpload);
            setFormData(prev => ({ ...prev, attachmentPath: res.filePath }));
            toast.success('File uploaded');
        } catch {
            toast.error('Upload failed');
        } finally {
            setUploading(false);
        }
    };

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            const [leavesData, typesData, balancesData] = await Promise.all([
                leavesApi.getMyLeaves(),
                leavesApi.getTypes(),
                leavesApi.getMyBalances().catch(() => [])
            ]);
            setLeaves(leavesData);
            setLeaveTypes(typesData);
            setBalances(balancesData);
            if (typesData.length > 0) {
                setFormData(prev => ({ ...prev, leaveTypeId: typesData[0].id }));
            }
        } catch (error) {
            console.error('Failed to load data:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSubmitting(true);
            await leavesApi.create({
                ...formData,
                endDate: formData.durationType === 'multiple' ? formData.endDate : formData.startDate
            });
            toast.success('Leave request submitted');
            setIsModalOpen(false);
            setAttachmentFile(null);
            setFormData({ ...formData, startDate: '', endDate: '', reason: '', attachmentPath: '', category: '' });
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Submission failed');
        } finally {
            setSubmitting(false);
        }
    };

    const getStatusBadge = (status: string) => {
        switch (status) {
            case 'approved': return 'ent-badge-success';
            case 'rejected': return 'ent-badge-danger';
            default: return 'ent-badge-warning';
        }
    };

    const pendingCount = leaves.filter((l) => l.status === 'pending').length;
    const approvedDays = leaves
        .filter((l) => l.status === 'approved')
        .reduce((sum, l) => sum + (Number(l.days) || 0), 0);
    const totalRemaining = balances.reduce((sum, b: any) => sum + (Number(b.remaining) || 0), 0);
    const totalAllocated = balances.reduce((sum, b: any) => sum + (Number(b.total ?? b.leaveType?.days) || 0), 0);
    const remainingRate = totalAllocated > 0 ? Math.min(100, Math.round((totalRemaining / totalAllocated) * 100)) : 0;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="My leaves"
                subtitle="Track leave balances and manage your time-off requests"
                icon={Clock}
                actions={
                    <Button
                        onClick={() => setIsModalOpen(true)}
                        variant="primary"
                        icon={Plus}
                    >
                        Request leave
                    </Button>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Available balance"
                    value={`${totalRemaining}d`}
                    sublabel={`${totalAllocated} days total quota`}
                    visual="ring"
                    progress={remainingRate}
                    highlight
                />
                <MicroBentoCard
                    label="Pending requests"
                    value={pendingCount}
                    sublabel="Awaiting manager review"
                    badge={pendingCount > 0 ? 'Pending' : undefined}
                    badgeTone="warning"
                />
                <MicroBentoCard
                    label="Approved days"
                    value={`${approvedDays}d`}
                    sublabel={`${leaves.length} total applications`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Leave categories"
                    value={leaveTypes.length}
                    sublabel="Active company policies"
                    visual="progress"
                    progress={leaveTypes.length > 0 ? Math.min(100, Math.round((balances.length / leaveTypes.length) * 100)) : 0}
                />
            </div>

            <LeaveBalanceCards balances={balances} loading={loading} />

            <div className="ent-card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex justify-between items-center">
                    <h3 className="text-[13.5px] font-semibold text-[#0f172a]">Recent applications</h3>
                    {!loading && leaves.length > 0 && (
                        <span className="ent-badge ent-badge-neutral tabular-nums">{leaves.length} total</span>
                    )}
                </div>
                <div className="ent-table-container">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th className="text-left">Leave type</th>
                                <th className="text-left">Dates</th>
                                <th className="text-left">Duration</th>
                                <th className="text-left">Status</th>
                                <th className="text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <>
                                    <TableRowSkeleton columns={5} />
                                    <TableRowSkeleton columns={5} />
                                    <TableRowSkeleton columns={5} />
                                </>
                            ) : leaves.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="px-6 py-12 text-center text-[#64748b]">
                                        <Info className="w-7 h-7 mx-auto mb-2 text-[#cbd5e1]" />
                                        <p className="text-[12.5px] font-medium">No leave requests found</p>
                                    </td>
                                </tr>
                            ) : (
                                leaves.map((leave) => (
                                    <tr key={leave.id} className="group">
                                        <td>
                                            <div className="flex items-center gap-3">
                                                <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${leave.leaveType?.name?.includes('Sick') ? 'bg-[#fdecec] text-[#be123c]' : 'bg-[#e8f2ff] text-[#1d4ed8]'}`}>
                                                    <Calendar size={14} />
                                                </div>
                                                <div>
                                                    <div className="text-[13px] font-medium text-[#0f172a]">{leave.leaveType?.name}</div>
                                                    <div className="text-[11px] text-[#64748b] font-mono">#{leave.id.slice(-8)}</div>
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div className="text-[12.5px] text-[#334155] whitespace-nowrap tabular-nums">
                                                {formatDate(leave.startDate, { month: 'short', day: 'numeric', year: 'numeric' })}
                                                <span className="mx-1.5 text-[#94a3b8]">–</span>
                                                {formatDate(leave.endDate, { month: 'short', day: 'numeric', year: 'numeric' })}
                                            </div>
                                        </td>
                                        <td>
                                            <span className="text-[13px] font-semibold text-[#0f172a] tabular-nums">
                                                {leave.days} {leave.days === 1 ? 'day' : 'days'}
                                            </span>
                                        </td>
                                        <td>
                                            <span className={`ent-badge capitalize ${getStatusBadge(leave.status)}`}>
                                                {leave.status}
                                            </span>
                                        </td>
                                        <td className="text-right">
                                            {leave.status === 'pending' && (
                                                <button className="px-2.5 py-1 rounded-lg text-[11.5px] font-medium text-[#be123c] hover:bg-[#fdecec] transition-colors">
                                                    Cancel
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            <Dialog
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title="Request leave"
                maxWidth="xl"
            >
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div className="ent-form-group">
                            <label className="ent-label">Leave type <span className="text-[#e11d48]">*</span></label>
                            <CustomSelect
                                value={formData.leaveTypeId}
                                onChange={(val) => setFormData({ ...formData, leaveTypeId: val })}
                                options={leaveTypes.map(t => ({ label: t.name, value: t.id }))}
                                placeholder="Select type"
                                className="w-full"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Duration</label>
                            <div className="ent-seg-tabs w-full justify-between">
                                {[
                                    { id: 'full', label: 'Full day' },
                                    { id: 'multiple', label: 'Multi-day' },
                                    { id: 'first_half', label: '1st half' },
                                    { id: 'second_half', label: '2nd half' }
                                ].map(opt => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        data-active={formData.durationType === opt.id ? 'true' : 'false'}
                                        onClick={() => setFormData(prev => ({ ...prev, durationType: opt.id as any }))}
                                        className="ent-seg-tab flex-1 text-center"
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    <div className={`grid ${formData.durationType === 'multiple' ? 'grid-cols-2' : 'grid-cols-1'} gap-3.5`}>
                        <div className="ent-form-group">
                            <label className="ent-label">
                                {formData.durationType === 'multiple' ? 'Start date' : 'Date'}
                            </label>
                            <input
                                type="date"
                                required
                                value={formData.startDate}
                                onChange={(e) => setFormData({ ...formData, startDate: e.target.value })}
                                className="ent-input h-10"
                            />
                        </div>
                        {formData.durationType === 'multiple' && (
                            <div className="ent-form-group">
                                <label className="ent-label">End date</label>
                                <input
                                    type="date"
                                    required
                                    value={formData.endDate}
                                    onChange={(e) => setFormData({ ...formData, endDate: e.target.value })}
                                    className="ent-input h-10"
                                />
                            </div>
                        )}
                    </div>

                    {formData.startDate && (formData.durationType !== 'multiple' || formData.endDate) && (
                        <div className="ent-hero-tint rounded-xl border border-slate-900/[0.06] px-4 py-3 flex justify-between items-center">
                            <span className="text-[12.5px] font-medium text-[#334155]">Calculated duration</span>
                            {calculating ? (
                                <span className="text-[12px] text-[#64748b]">Calculating…</span>
                            ) : (
                                <span className="text-[16px] font-semibold text-[#0f172a] tabular-nums">{calculatedDays ?? 0} days</span>
                            )}
                        </div>
                    )}

                    {(validationWarnings.length > 0 || lopWarning) && (
                        <div className="space-y-2">
                            {validationWarnings.map((warn, i) => (
                                <div key={i} className="bg-[#fff2e5] rounded-xl px-3.5 py-2.5 flex items-center gap-2 text-[#c2410c] text-[12px] font-medium">
                                    <AlertTriangle size={14} className="shrink-0" />
                                    {warn}
                                </div>
                            ))}
                            {lopWarning && (
                                <div className="bg-[#fdecec] rounded-xl px-3.5 py-2.5 flex items-center gap-2 text-[#be123c] text-[12px] font-medium">
                                    <AlertCircle size={14} className="shrink-0" />
                                    {lopWarning}
                                </div>
                            )}
                        </div>
                    )}

                    <div className="ent-form-group">
                        <label className="ent-label">Reason <span className="text-[#e11d48]">*</span></label>
                        <textarea
                            required
                            rows={2}
                            value={formData.reason}
                            onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                            className="ent-textarea resize-none"
                            placeholder="Brief note about your leave request…"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Supporting document {proofRequired && <span className="text-[#e11d48]">*</span>}</label>
                        <div className="flex items-center gap-3">
                            <div className="flex-1">
                                <FilePickerButton
                                    variant="inline"
                                    file={attachmentFile}
                                    fileName={formData.attachmentPath ? 'Uploaded document' : undefined}
                                    onFileSelect={handleFileUpload}
                                    disabled={uploading}
                                    buttonLabel={uploading ? 'Uploading…' : 'Choose file'}
                                    placeholder="No file chosen"
                                />
                            </div>
                            {uploading && <LoadingSpinner size="sm" />}
                            {!uploading && formData.attachmentPath && <CheckCircle size={16} className="text-[#15803d] shrink-0" />}
                        </div>
                    </div>

                    <div className="pt-4 flex items-center justify-end gap-2 border-t border-slate-900/[0.06]">
                        <Button
                            type="button"
                            onClick={() => setIsModalOpen(false)}
                            variant="secondary"
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            disabled={(proofRequired && !formData.attachmentPath) || insufficientBalance || submitting}
                            isLoading={submitting}
                            variant="primary"
                        >
                            Submit request
                        </Button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}

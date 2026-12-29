'use client';

import { useEffect, useMemo, useState } from 'react';
import { leavesApi, leaveTypesApi } from '@/lib/api/attendance';
import { employeesApi, Employee } from '@/lib/api/hrms';
import { Check, X, Clock, Plus, Calendar, XCircle, Info, Search, Filter, Eye, Download } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { useAlert } from '@/context/AlertContext';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard, InfoGrid, InfoField } from '@/components/ui/DetailBentoPrimitives';
import { formatDate } from '@/lib/format';

interface LeaveRequest {
    id: string;
    employee: {
        firstName: string;
        lastName: string;
        department?: { name: string };
    };
    leaveType: { name: string; isPaid?: boolean };
    startDate: string;
    endDate: string;
    reason?: string;
    status: string;
    days: number;
    durationType?: string;
    category?: string;
    lopDays?: number;
    approvedBy?: string;
    approvedAt?: string;
    assignedBy?: string;
    attachmentPath?: string;
    createdAt?: string;
    updatedAt?: string;
}

function statusBadge(status: string): string {
    switch (status) {
        case 'approved':
            return 'ent-badge-success';
        case 'rejected':
            return 'ent-badge-danger';
        default:
            return 'ent-badge-warning';
    }
}

export default function LeaveApprovalsPage() {
    const [requests, setRequests] = useState<LeaveRequest[]>([]);
    const [loading, setLoading] = useState(true);
    const { showAlert } = useAlert();

    const [confirmOpen, setConfirmOpen] = useState(false);
    const [selectedAction, setSelectedAction] = useState<{ id: string, status: 'approved' | 'rejected' | 'pending' } | null>(null);
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const [selectedDeleteId, setSelectedDeleteId] = useState<string | null>(null);
    const [processing, setProcessing] = useState(false);

    const [detailRequest, setDetailRequest] = useState<LeaveRequest | null>(null);
    const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
    const [employees, setEmployees] = useState<Employee[]>([]);
    const [leaveTypes, setLeaveTypes] = useState<any[]>([]);
    const [assignFormData, setAssignFormData] = useState({
        employeeId: '',
        leaveTypeId: '',
        startDate: '',
        endDate: '',
        durationType: 'full' as 'full' | 'multiple' | 'first_half' | 'second_half',
        reason: ''
    });
    const [calculatedDays, setCalculatedDays] = useState(0);
    const [calculating, setCalculating] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('pending');
    const [showFilters, setShowFilters] = useState(false);

    useEffect(() => {
        loadRequests();
        loadMetadata();
    }, []);

    const loadMetadata = async () => {
        try {
            const [empData, typesData] = await Promise.all([
                employeesApi.getAll({ status: 'active' }),
                leaveTypesApi.getAll()
            ]);
            setEmployees(empData);
            setLeaveTypes(typesData);
        } catch (error) {
            console.error('Failed to load metadata:', error);
        }
    };

    useEffect(() => {
        if (assignFormData.startDate && assignFormData.endDate && assignFormData.leaveTypeId && assignFormData.durationType === 'multiple') {
            checkDays();
        } else if (assignFormData.durationType !== 'multiple') {
            setCalculatedDays(assignFormData.durationType === 'full' ? 1 : 0.5);
        }
    }, [assignFormData.startDate, assignFormData.endDate, assignFormData.leaveTypeId, assignFormData.durationType]);

    const checkDays = async () => {
        try {
            setCalculating(true);
            const res = await leavesApi.calculateDays({
                leaveTypeId: assignFormData.leaveTypeId,
                startDate: assignFormData.startDate,
                endDate: assignFormData.endDate
            });
            setCalculatedDays(res.days);
        } catch (error) {
            console.error('Failed to calculate days', error);
            setCalculatedDays(0);
        } finally {
            setCalculating(false);
        }
    };

    const loadRequests = async () => {
        try {
            setLoading(true);
            const data = await leavesApi.getAllLeaves();
            setRequests(data);
        } catch (error) {
            console.error('Failed to load requests:', error);
            showAlert('Failed to load leave requests', 'error');
        } finally {
            setLoading(false);
        }
    };

    const initiateAction = (id: string, status: 'approved' | 'rejected') => {
        setSelectedAction({ id, status });
        setConfirmOpen(true);
    };

    const initiateRevert = (id: string) => {
        setSelectedAction({ id, status: 'pending' });
        setConfirmOpen(true);
    };

    const initiateDelete = (id: string) => {
        setSelectedDeleteId(id);
        setDeleteConfirmOpen(true);
    };

    const handleConfirmAction = async () => {
        if (!selectedAction) return;
        try {
            setProcessing(true);
            await leavesApi.updateStatus(selectedAction.id, selectedAction.status);
            showAlert(`Leave request ${selectedAction.status === 'pending' ? 'reverted to pending' : selectedAction.status} successfully`, 'success');
            loadRequests();
        } catch (error) {
            console.error('Failed to update status:', error);
            showAlert('Failed to update status', 'error');
        } finally {
            setProcessing(false);
            setConfirmOpen(false);
            setSelectedAction(null);
        }
    };

    const handleDeleteConfirm = async () => {
        if (!selectedDeleteId) return;
        try {
            setProcessing(true);
            await leavesApi.deleteLeave(selectedDeleteId);
            showAlert('Leave request deleted successfully', 'success');
            loadRequests();
        } catch (error) {
            console.error('Failed to delete leave:', error);
            showAlert('Failed to delete leave', 'error');
        } finally {
            setProcessing(false);
            setDeleteConfirmOpen(false);
            setSelectedDeleteId(null);
        }
    };

    const handleAssignSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setProcessing(true);
            await leavesApi.create({
                ...assignFormData,
                endDate: assignFormData.durationType === 'multiple' ? assignFormData.endDate : assignFormData.startDate
            });
            showAlert('Leave assigned successfully', 'success');
            setIsAssignModalOpen(false);
            setAssignFormData({
                employeeId: '', leaveTypeId: '', startDate: '', endDate: '',
                durationType: 'full', reason: ''
            });
            loadRequests();
        } catch (error) {
            console.error('Failed to assign leave:', error);
            showAlert('Failed to assign leave', 'error');
        } finally {
            setProcessing(false);
        }
    };

    const filteredRequests = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return requests.filter((req) => {
            if (statusFilter && (req.status || '').toLowerCase() !== statusFilter.toLowerCase()) return false;
            if (!q) return true;
            const name = `${req.employee?.firstName || ''} ${req.employee?.lastName || ''}`.toLowerCase();
            const type = (req.leaveType?.name || '').toLowerCase();
            const reason = (req.reason || '').toLowerCase();
            const dept = (req.employee?.department?.name || '').toLowerCase();
            return name.includes(q) || type.includes(q) || reason.includes(q) || dept.includes(q);
        });
    }, [requests, searchQuery, statusFilter]);

    const pendingCount = requests.filter((r) => r.status === 'pending').length;
    const approvedCount = requests.filter((r) => r.status === 'approved').length;
    const rejectedCount = requests.filter((r) => r.status === 'rejected').length;
    const pendingDays = requests
        .filter((r) => r.status === 'pending')
        .reduce((sum, r) => sum + (Number(r.days) || 0), 0);
    const approvalRate = requests.length > 0 ? Math.round((approvedCount / requests.length) * 100) : 0;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Leave approvals"
                subtitle="Review and process employee leave applications"
                icon={Check}
                actions={
                    <button
                        onClick={() => setIsAssignModalOpen(true)}
                        className="btn-primary h-9 gap-1.5"
                    >
                        <Plus className="w-4 h-4" />
                        Assign leave
                    </button>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Pending review"
                    value={pendingCount}
                    sublabel={`${pendingDays} days awaiting decision`}
                    badge={pendingCount > 0 ? 'Action needed' : undefined}
                    badgeTone="warning"
                    highlight
                />
                <MicroBentoCard
                    label="Approved"
                    value={approvedCount}
                    sublabel={`${approvalRate}% of total requests`}
                    visual="ring"
                    progress={approvalRate}
                />
                <MicroBentoCard
                    label="Rejected"
                    value={rejectedCount}
                    sublabel="Declined applications"
                    visual="bars"
                />
                <MicroBentoCard
                    label="Total requests"
                    value={requests.length}
                    sublabel={`${filteredRequests.length} matching filter`}
                    visual="progress"
                    progress={requests.length > 0 ? Math.round((filteredRequests.length / requests.length) * 100) : 0}
                />
            </div>

            <div className="ent-card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex flex-wrap justify-between items-center gap-3">
                    <h3 className="text-[13.5px] font-semibold text-[#0f172a]">
                        Leave queue <span className="text-[#64748b] font-normal tabular-nums">· {filteredRequests.length} shown</span>
                    </h3>
                    <div className="flex items-center gap-2">
                        <div className="relative">
                            <Search className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b] pointer-events-none" />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Search employee, type, reason…"
                                className="ent-input pl-9 pr-4 h-8.5 w-52 text-[12px]"
                            />
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowFilters((v) => !v)}
                            className={`w-8.5 h-8.5 rounded-lg flex items-center justify-center transition-colors ${showFilters || statusFilter !== 'pending' ? 'bg-[#111827] text-white' : 'bg-[#f1f5f9] text-[#475569] hover:bg-white'}`}
                            title="Filter requests"
                            aria-label="Toggle filters"
                        >
                            <Filter size={14} />
                        </button>
                    </div>
                </div>

                {showFilters && (
                    <div className="px-5 py-3 border-b border-slate-900/[0.06] bg-[#f8fafc]/80 flex flex-wrap items-center gap-3">
                        <div className="min-w-[170px]">
                            <CustomSelect
                                options={[
                                    { value: '', label: 'All statuses' },
                                    { value: 'pending', label: 'Pending' },
                                    { value: 'approved', label: 'Approved' },
                                    { value: 'rejected', label: 'Rejected' },
                                ]}
                                value={statusFilter}
                                onChange={setStatusFilter}
                                placeholder="Status"
                            />
                        </div>
                        {(searchQuery || statusFilter) && (
                            <button
                                type="button"
                                onClick={() => { setSearchQuery(''); setStatusFilter(''); }}
                                className="text-[12px] font-medium text-[#475569] hover:text-[#0f172a]"
                            >
                                Clear filters
                            </button>
                        )}
                    </div>
                )}

                <div className="ent-table-container">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th className="text-left">Employee</th>
                                <th className="text-left">Leave type & dates</th>
                                <th className="text-left">Reason</th>
                                <th className="text-left">Status</th>
                                <th className="text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                [1, 2, 3].map(i => (
                                    <tr key={i} className="animate-pulse">
                                        <td colSpan={5} className="py-4 px-4"><div className="h-4 bg-slate-100 rounded-md" /></td>
                                    </tr>
                                ))
                            ) : filteredRequests.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="px-6 py-12 text-center text-[#64748b]">
                                        <Info className="w-7 h-7 mx-auto mb-2 text-[#cbd5e1]" />
                                        <p className="text-[12.5px] font-medium">
                                            {searchQuery || statusFilter ? 'No matching leave requests' : 'No pending applications'}
                                        </p>
                                    </td>
                                </tr>
                            ) : (
                                filteredRequests.map((req) => (
                                    <tr
                                        key={req.id}
                                        onClick={() => setDetailRequest(req)}
                                        className="group cursor-pointer"
                                    >
                                        <td>
                                            <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-full bg-[#111827] flex items-center justify-center text-white font-semibold text-[11px] shrink-0">
                                                    {req.employee.firstName[0]}{req.employee.lastName[0]}
                                                </div>
                                                <div>
                                                    <div className="text-[13px] font-medium text-[#0f172a]">{req.employee.firstName} {req.employee.lastName}</div>
                                                    <div className="text-[11.5px] text-[#64748b]">{req.employee.department?.name || 'General'}</div>
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div className="text-[13px] font-medium text-[#0f172a]">{req.leaveType?.name}</div>
                                            <div className="text-[11.5px] text-[#64748b] whitespace-nowrap mt-0.5 tabular-nums">
                                                {formatDate(req.startDate, { month: 'short', day: 'numeric' })} – {formatDate(req.endDate, { month: 'short', day: 'numeric' })}
                                                <span className="ml-1.5 font-medium text-[#0f172a]">({req.days}d)</span>
                                            </div>
                                        </td>
                                        <td>
                                            <div className="text-[12px] text-[#475569] line-clamp-2 max-w-[220px]" title={req.reason}>
                                                {req.reason || 'No reason provided'}
                                            </div>
                                        </td>
                                        <td>
                                            <span className={`ent-badge capitalize ${statusBadge(req.status)}`}>
                                                {req.status}
                                            </span>
                                        </td>
                                        <td className="text-right" onClick={(e) => e.stopPropagation()}>
                                            <div className="flex justify-end gap-1">
                                                <button
                                                    onClick={() => setDetailRequest(req)}
                                                    className="w-8 h-8 rounded-lg flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-white transition-colors"
                                                    title="View details"
                                                >
                                                    <Eye size={14} />
                                                </button>
                                                {req.status === 'pending' ? (
                                                    <>
                                                        <button
                                                            onClick={() => initiateAction(req.id, 'approved')}
                                                            className="w-8 h-8 rounded-lg flex items-center justify-center bg-[#e6f7ee] text-[#15803d] hover:bg-[#d1f2e1] transition-colors"
                                                            title="Approve"
                                                        >
                                                            <Check size={14} />
                                                        </button>
                                                        <button
                                                            onClick={() => initiateAction(req.id, 'rejected')}
                                                            className="w-8 h-8 rounded-lg flex items-center justify-center bg-[#fdecec] text-[#be123c] hover:bg-[#fbdada] transition-colors"
                                                            title="Reject"
                                                        >
                                                            <X size={14} />
                                                        </button>
                                                    </>
                                                ) : (
                                                    <>
                                                        <button
                                                            onClick={() => initiateRevert(req.id)}
                                                            className="w-8 h-8 rounded-lg flex items-center justify-center bg-[#fff2e5] text-[#c2410c] hover:bg-[#ffe5cc] transition-colors"
                                                            title="Revert to pending"
                                                        >
                                                            <Clock size={14} />
                                                        </button>
                                                        <button
                                                            onClick={() => initiateDelete(req.id)}
                                                            className="w-8 h-8 rounded-lg flex items-center justify-center bg-[#fdecec] text-[#be123c] hover:bg-[#fbdada] transition-colors"
                                                            title="Delete"
                                                        >
                                                            <XCircle size={14} />
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            <ConfirmDialog
                isOpen={confirmOpen}
                onClose={() => setConfirmOpen(false)}
                onConfirm={handleConfirmAction}
                title={selectedAction?.status === 'approved' ? 'Approve leave request' : selectedAction?.status === 'rejected' ? 'Reject leave request' : 'Revert to pending'}
                message={
                    selectedAction?.status === 'pending'
                        ? 'Are you sure you want to revert this leave request back to pending? The leave balance will be restored if it was previously approved.'
                        : `Are you sure you want to ${selectedAction?.status} this leave request?`
                }
                type={selectedAction?.status === 'approved' ? 'success' : 'warning'}
                confirmText={selectedAction?.status === 'pending' ? 'Revert' : selectedAction?.status === 'approved' ? 'Approve' : 'Reject'}
                isLoading={processing}
            />

            <ConfirmDialog
                isOpen={deleteConfirmOpen}
                onClose={() => setDeleteConfirmOpen(false)}
                onConfirm={handleDeleteConfirm}
                title="Delete leave request"
                message="Are you sure you want to delete this leave request? This action cannot be undone. Leave balance will be restored if the leave was approved."
                type="danger"
                confirmText="Delete"
                isLoading={processing}
            />

            {detailRequest && (
                <Dialog
                    isOpen={true}
                    onClose={() => setDetailRequest(null)}
                    title="Leave application"
                    subtitle={`${detailRequest.employee.firstName} ${detailRequest.employee.lastName}`}
                    maxWidth="lg"
                >
                    <div className="space-y-5">
                        <div className="flex justify-between items-center pb-3.5 border-b border-slate-900/[0.06]">
                            <span className={`ent-badge capitalize ${statusBadge(detailRequest.status)}`}>
                                {detailRequest.status}
                            </span>
                            <span className="text-[12px] text-[#64748b]">
                                Applied {detailRequest.createdAt ? formatDate(detailRequest.createdAt, { month: 'short', day: 'numeric', year: 'numeric' }) : 'N/A'}
                            </span>
                        </div>

                        <InfoGrid columns={2}>
                            <InfoField
                                label="Leave type"
                                value={detailRequest.leaveType.name}
                                hint={detailRequest.leaveType.isPaid !== undefined ? (detailRequest.leaveType.isPaid ? 'Paid leave' : 'Unpaid leave') : undefined}
                            />
                            <InfoField
                                label="Duration"
                                value={`${detailRequest.days} ${detailRequest.days === 1 ? 'day' : 'days'}`}
                                valueClassName="tabular-nums"
                                hint={
                                    detailRequest.durationType === 'first_half' ? 'First half' :
                                    detailRequest.durationType === 'second_half' ? 'Second half' :
                                    detailRequest.durationType === 'half' ? 'Half day' :
                                    detailRequest.durationType === 'multiple' ? 'Multiple days' : 'Full day'
                                }
                            />
                            <InfoField
                                label="Start date"
                                value={formatDate(detailRequest.startDate, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                            />
                            <InfoField
                                label="End date"
                                value={formatDate(detailRequest.endDate, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                            />
                            {detailRequest.category && (
                                <InfoField label="Category" value={detailRequest.category} />
                            )}
                            {detailRequest.lopDays !== undefined && detailRequest.lopDays > 0 && (
                                <InfoField
                                    label="Loss of pay"
                                    value={`${detailRequest.lopDays} days`}
                                    valueClassName="text-[#be123c] tabular-nums"
                                />
                            )}
                            <InfoField
                                label="Reason"
                                className="sm:col-span-2"
                                value={
                                    <span className="font-normal text-[#334155] leading-relaxed">
                                        {detailRequest.reason || 'No reason provided'}
                                    </span>
                                }
                            />
                        </InfoGrid>

                        <div className="pt-4 border-t border-slate-900/[0.06]">
                            <div className="text-[11.5px] font-medium text-[#64748b] mb-2">Audit trail</div>
                            <div className="space-y-1.5 text-[12px]">
                                {detailRequest.assignedBy && (
                                    <div className="flex justify-between">
                                        <span className="text-[#64748b]">Assigned by</span>
                                        <span className="font-medium text-[#0f172a]">{detailRequest.assignedBy}</span>
                                    </div>
                                )}
                                {detailRequest.approvedBy && (
                                    <div className="flex justify-between">
                                        <span className="text-[#64748b]">Approved by</span>
                                        <span className="font-medium text-[#0f172a]">{detailRequest.approvedBy}</span>
                                    </div>
                                )}
                                {detailRequest.approvedAt && (
                                    <div className="flex justify-between">
                                        <span className="text-[#64748b]">Approved at</span>
                                        <span className="font-medium text-[#0f172a]">
                                            {formatDate(detailRequest.approvedAt, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                        </span>
                                    </div>
                                )}
                                {detailRequest.attachmentPath && (
                                    <div className="flex justify-between items-center">
                                        <span className="text-[#64748b]">Attachment</span>
                                        <a
                                            href={detailRequest.attachmentPath}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="font-medium text-[#1d4ed8] hover:underline inline-flex items-center gap-1"
                                        >
                                            <Download size={12} />
                                            View file
                                        </a>
                                    </div>
                                )}
                                {!detailRequest.assignedBy && !detailRequest.approvedBy && !detailRequest.approvedAt && !detailRequest.attachmentPath && (
                                    <p className="text-[12px] text-[#94a3b8]">No audit records available</p>
                                )}
                            </div>
                        </div>

                        <div className="pt-3 border-t border-slate-900/[0.06] flex justify-end">
                            <button
                                onClick={() => setDetailRequest(null)}
                                className="btn-secondary"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </Dialog>
            )}

            <Dialog
                isOpen={isAssignModalOpen}
                onClose={() => setIsAssignModalOpen(false)}
                title="Assign leave"
                subtitle="Manually assign leave to an employee"
                maxWidth="xl"
            >
                <form onSubmit={handleAssignSubmit} className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">Employee <span className="text-[#e11d48]">*</span></label>
                        <CustomSelect
                            value={assignFormData.employeeId}
                            onChange={(val) => setAssignFormData({ ...assignFormData, employeeId: val })}
                            options={[
                                { label: 'Choose an employee…', value: '' },
                                ...employees.map(emp => ({ label: `${emp.firstName} ${emp.lastName} (${emp.employeeId})`, value: emp.id }))
                            ]}
                            placeholder="Choose an employee…"
                            className="w-full"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3.5">
                        <div className="ent-form-group">
                            <label className="ent-label">Leave type <span className="text-[#e11d48]">*</span></label>
                            <CustomSelect
                                value={assignFormData.leaveTypeId}
                                onChange={(val) => setAssignFormData({ ...assignFormData, leaveTypeId: val })}
                                options={[
                                    { label: 'Select type…', value: '' },
                                    ...leaveTypes.map(t => ({ label: t.name, value: t.id }))
                                ]}
                                placeholder="Select type…"
                                className="w-full"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Duration</label>
                            <CustomSelect
                                value={assignFormData.durationType}
                                onChange={(val) => setAssignFormData({ ...assignFormData, durationType: val as any })}
                                options={[
                                    { label: 'Full day', value: 'full' },
                                    { label: 'Multiple days', value: 'multiple' },
                                    { label: 'First half', value: 'first_half' },
                                    { label: 'Second half', value: 'second_half' }
                                ]}
                                className="w-full"
                            />
                        </div>
                    </div>

                    <div className={`grid ${assignFormData.durationType === 'multiple' ? 'grid-cols-2' : 'grid-cols-1'} gap-3.5`}>
                        <div className="ent-form-group">
                            <label className="ent-label">
                                {assignFormData.durationType === 'multiple' ? 'Start date' : 'Date'}
                            </label>
                            <input
                                type="date"
                                required
                                value={assignFormData.startDate}
                                onChange={(e) => setAssignFormData({ ...assignFormData, startDate: e.target.value })}
                                className="ent-input h-10"
                            />
                        </div>
                        {assignFormData.durationType === 'multiple' && (
                            <div className="ent-form-group">
                                <label className="ent-label">End date</label>
                                <input
                                    type="date"
                                    required
                                    value={assignFormData.endDate}
                                    onChange={(e) => setAssignFormData({ ...assignFormData, endDate: e.target.value })}
                                    className="ent-input h-10"
                                />
                            </div>
                        )}
                    </div>

                    {assignFormData.startDate && (
                        <div className="ent-hero-tint rounded-xl border border-slate-900/[0.06] px-4 py-3 flex justify-between items-center">
                            <span className="text-[12.5px] font-medium text-[#334155] inline-flex items-center gap-1.5">
                                <Calendar size={14} /> Calculated duration
                            </span>
                            {calculating ? (
                                <span className="text-[12px] text-[#64748b]">Calculating…</span>
                            ) : (
                                <span className="text-[16px] font-semibold text-[#0f172a] tabular-nums">{calculatedDays} days</span>
                            )}
                        </div>
                    )}

                    <div className="ent-form-group">
                        <label className="ent-label">Note <span className="text-[#e11d48]">*</span></label>
                        <textarea
                            required
                            rows={2}
                            value={assignFormData.reason}
                            onChange={(e) => setAssignFormData({ ...assignFormData, reason: e.target.value })}
                            className="ent-textarea resize-none"
                            placeholder="Reason for manual leave assignment…"
                        />
                    </div>

                    <div className="pt-4 flex items-center justify-end gap-2 border-t border-slate-900/[0.06]">
                        <button
                            type="button"
                            onClick={() => setIsAssignModalOpen(false)}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={processing || calculating}
                            className="btn-primary"
                        >
                            {processing ? 'Assigning…' : 'Assign leave'}
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}

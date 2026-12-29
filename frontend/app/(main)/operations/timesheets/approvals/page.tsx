'use client';

import { useState, useEffect, useCallback } from 'react';
import { format } from 'date-fns';
import api from '@/lib/api';
import {
    CheckCircle2,
    XCircle,
    Clock,
    Filter,
    Eye,
    X,
    AlertCircle,
} from 'lucide-react';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useToast } from '@/hooks/useToast';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { PermissionGuard } from '@/components/PermissionGuard';
import TimesheetDetailModal from '@/components/hrms/timesheets/TimesheetDetailModal';

function statusBadge(status: string) {
    switch (status) {
        case 'approved':
            return <span className="ent-badge ent-badge-success capitalize">Approved</span>;
        case 'rejected':
            return <span className="ent-badge ent-badge-danger capitalize">Rejected</span>;
        case 'submitted':
            return <span className="ent-badge ent-badge-warning capitalize">Submitted</span>;
        case 'draft':
            return <span className="ent-badge ent-badge-neutral capitalize">Draft</span>;
        default:
            return <span className="ent-badge ent-badge-neutral capitalize">{status}</span>;
    }
}

export default function TimesheetApprovals() {
    const toast = useToast();
    const [timesheets, setTimesheets] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [processing, setProcessing] = useState(false);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);

    const [showFilters, setShowFilters] = useState(true);
    const [filterEmployee, setFilterEmployee] = useState('');
    const [filterProject, setFilterProject] = useState('');
    const [filterStartDate, setFilterStartDate] = useState('');
    const [filterEndDate, setFilterEndDate] = useState('');
    const [filterStatus, setFilterStatus] = useState('submitted');

    const [employees, setEmployees] = useState<any[]>([]);
    const [projects, setProjects] = useState<any[]>([]);

    const [showApproveConfirm, setShowApproveConfirm] = useState(false);
    const [showRejectDialog, setShowRejectDialog] = useState(false);
    const [rejectReason, setRejectReason] = useState('');
    const [detailEntry, setDetailEntry] = useState<any | null>(null);

    useEffect(() => {
        fetchFilterOptions();
    }, []);

    const fetchFilterOptions = async () => {
        try {
            const [projRes, empRes] = await Promise.all([
                api.get('/projects'),
                api.get('/employees'),
            ]);
            const projList = Array.isArray(projRes.data)
                ? projRes.data
                : (projRes.data?.data || projRes.data?.projects || []);
            setProjects(projList);
            setEmployees(empRes.data?.employees || empRes.data?.data || empRes.data || []);
        } catch {
            console.error('Failed to load filter options');
        }
    };

    const fetchPendingTimesheets = useCallback(async () => {
        try {
            setLoading(true);
            const params = new URLSearchParams();
            params.set('limit', '200');
            params.set('sort', 'date');
            if (filterStatus) params.set('status', filterStatus);
            if (filterEmployee) params.set('employeeId', filterEmployee);
            if (filterProject) params.set('projectId', filterProject);
            if (filterStartDate) params.set('startDate', filterStartDate);
            if (filterEndDate) params.set('endDate', filterEndDate);

            const res = await api.get(`/timesheets?${params.toString()}`);
            setTimesheets(res.data?.data || res.data || []);
            setSelectedIds([]);
        } catch (error) {
            console.error(error);
            toast.error('Failed to load timesheets');
        } finally {
            setLoading(false);
        }
    }, [filterStatus, filterEmployee, filterProject, filterStartDate, filterEndDate, toast]);

    useEffect(() => {
        fetchPendingTimesheets();
    }, [fetchPendingTimesheets]);

    const hasActiveFilters = !!(
        filterEmployee || filterProject || filterStartDate || filterEndDate || (filterStatus && filterStatus !== 'submitted')
    );

    const clearFilters = () => {
        setFilterEmployee('');
        setFilterProject('');
        setFilterStartDate('');
        setFilterEndDate('');
        setFilterStatus('submitted');
    };

    const actionableSelected = timesheets.filter(
        (t) => selectedIds.includes(t.id) && t.status === 'submitted'
    );
    // Backend enforces Timesheet update permission OR project manager/admin membership
    const canBulkAct = actionableSelected.length > 0;

    const toggleSelect = (id: string) => {
        setSelectedIds((prev) =>
            prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
        );
    };

    const toggleSelectAll = () => {
        const submitted = timesheets.filter((t) => t.status === 'submitted');
        if (selectedIds.length === submitted.length && submitted.length > 0) {
            setSelectedIds([]);
        } else {
            setSelectedIds(submitted.map((t) => t.id));
        }
    };

    const handleApproveConfirm = async () => {
        const ids = actionableSelected.map((t) => t.id);
        if (ids.length === 0) return;
        try {
            setProcessing(true);
            await api.post('/timesheets/approve', { ids });
            toast.success(
                ids.length === 1
                    ? 'Timesheet approved'
                    : `${ids.length} timesheets approved`
            );
            setShowApproveConfirm(false);
            setSelectedIds([]);
            fetchPendingTimesheets();
        } catch (err: any) {
            toast.error(err.response?.data?.error || 'Failed to approve');
        } finally {
            setProcessing(false);
        }
    };

    const handleRejectConfirm = async () => {
        if (!rejectReason.trim()) {
            toast.error('Rejection reason is required');
            return;
        }
        const ids = actionableSelected.map((t) => t.id);
        if (ids.length === 0) return;
        try {
            setProcessing(true);
            await api.post('/timesheets/reject', { ids, reason: rejectReason.trim() });
            toast.success(
                ids.length === 1
                    ? 'Timesheet rejected'
                    : `${ids.length} timesheets rejected`
            );
            setShowRejectDialog(false);
            setRejectReason('');
            setSelectedIds([]);
            fetchPendingTimesheets();
        } catch (err: any) {
            toast.error(err.response?.data?.error || 'Failed to reject');
        } finally {
            setProcessing(false);
        }
    };

    const submittedOnPage = timesheets.filter((t) => t.status === 'submitted');
    const totalHours = timesheets.reduce((acc, t) => acc + Number(t.hours || 0), 0);

    return (
        <PermissionGuard module="Timesheet" action="read">
            <div className="space-y-5 pb-12">
                {/* Mo CRM Page Header */}
                <div className="ent-page-header-container">
                    <div className="flex items-start sm:items-center gap-3.5 w-full min-w-0">
                        <div className="w-10 h-10 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0 shadow-sm">
                            <Clock className="w-5 h-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                            <h1 className="ent-page-title">Timesheet approvals</h1>
                            <p className="ent-page-subtitle">
                                Review and approve submitted team hours
                            </p>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto justify-start lg:justify-end shrink-0">
                        <div className="px-3 py-1.5 rounded-lg bg-amber-50/90 border border-amber-200/70 flex items-center gap-2">
                            <span className="text-xs font-medium text-amber-800">Pending</span>
                            <span className="text-sm font-semibold text-amber-900 tabular-nums">
                                {filterStatus === 'submitted' ? timesheets.length : submittedOnPage.length}
                            </span>
                        </div>
                        <div className="px-3 py-1.5 rounded-lg bg-slate-100/90 border border-slate-200/70 flex items-center gap-2">
                            <span className="text-xs font-medium text-slate-600">Hours</span>
                            <span className="text-sm font-semibold text-slate-900 tabular-nums">{totalHours.toFixed(2)}h</span>
                        </div>
                        <Button
                            variant={showFilters ? 'primary' : 'secondary'}
                            onClick={() => setShowFilters(!showFilters)}
                            className="whitespace-nowrap"
                        >
                            <Filter size={14} className="mr-1.5" aria-hidden="true" /> Filters
                        </Button>
                    </div>
                </div>

                {/* Filters */}
                {showFilters && (
                    <div className="ent-card p-5 space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
                            <div>
                                <label className="ent-label mb-1.5">
                                    Employee
                                </label>
                                <CustomSelect
                                    options={[
                                        { value: '', label: 'All employees' },
                                        ...employees.map((e: any) => ({
                                            value: e.id,
                                            label: `${e.firstName} ${e.lastName}`,
                                        })),
                                    ]}
                                    value={filterEmployee}
                                    onChange={setFilterEmployee}
                                    placeholder="All employees"
                                />
                            </div>
                            <div>
                                <label className="ent-label mb-1.5">
                                    Project
                                </label>
                                <CustomSelect
                                    options={[
                                        { value: '', label: 'All projects' },
                                        ...projects.map((p: any) => ({
                                            value: p.id,
                                            label: p.name,
                                        })),
                                    ]}
                                    value={filterProject}
                                    onChange={setFilterProject}
                                    placeholder="All projects"
                                />
                            </div>
                            <div>
                                <label className="ent-label mb-1.5">
                                    Status
                                </label>
                                <CustomSelect
                                    options={[
                                        { value: 'submitted', label: 'Submitted (pending)' },
                                        { value: '', label: 'All statuses' },
                                        { value: 'approved', label: 'Approved' },
                                        { value: 'rejected', label: 'Rejected' },
                                        { value: 'draft', label: 'Draft' },
                                    ]}
                                    value={filterStatus}
                                    onChange={setFilterStatus}
                                    placeholder="Status"
                                />
                            </div>
                            <div>
                                <label className="ent-label mb-1.5">
                                    Start date
                                </label>
                                <input
                                    type="date"
                                    className="ent-input w-full"
                                    value={filterStartDate}
                                    onChange={(e) => setFilterStartDate(e.target.value)}
                                />
                            </div>
                            <div>
                                <label className="ent-label mb-1.5">
                                    End date
                                </label>
                                <input
                                    type="date"
                                    className="ent-input w-full"
                                    value={filterEndDate}
                                    onChange={(e) => setFilterEndDate(e.target.value)}
                                />
                            </div>
                        </div>
                        {hasActiveFilters && (
                            <button
                                type="button"
                                onClick={clearFilters}
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                            >
                                <X size={13} aria-hidden="true" /> Reset filters
                            </button>
                        )}
                    </div>
                )}

                {/* Bulk actions bar */}
                {selectedIds.length > 0 && (
                    <div className="ent-card ent-hero-tint px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-xs font-medium text-slate-700">
                            {actionableSelected.length} submitted selected
                            {selectedIds.length !== actionableSelected.length && (
                                <span className="text-slate-500 ml-1">
                                    ({selectedIds.length - actionableSelected.length} not actionable)
                                </span>
                            )}
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                            {canBulkAct && (
                                <>
                                    <Button
                                        size="sm"
                                        onClick={() => setShowApproveConfirm(true)}
                                        disabled={processing}
                                        className="!bg-emerald-600 hover:!bg-emerald-700 !border-emerald-600 text-white whitespace-nowrap"
                                    >
                                        <CheckCircle2 size={14} className="mr-1.5" aria-hidden="true" />
                                        Approve ({actionableSelected.length})
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="danger"
                                        onClick={() => setShowRejectDialog(true)}
                                        disabled={processing}
                                        className="whitespace-nowrap"
                                    >
                                        <XCircle size={14} className="mr-1.5" aria-hidden="true" />
                                        Reject ({actionableSelected.length})
                                    </Button>
                                </>
                            )}
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setSelectedIds([])}
                                disabled={processing}
                            >
                                Clear
                            </Button>
                        </div>
                    </div>
                )}

                {/* Table */}
                <div className="ent-card overflow-hidden">
                    <div className="overflow-x-auto hidden md:block">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="w-10">
                                        <input
                                            type="checkbox"
                                            className="rounded border-slate-300 text-[#111827]"
                                            onChange={toggleSelectAll}
                                            checked={
                                                submittedOnPage.length > 0 &&
                                                selectedIds.length === submittedOnPage.length
                                            }
                                            disabled={submittedOnPage.length === 0}
                                            title="Select all submitted"
                                        />
                                    </th>
                                    <th className="text-left">Employee</th>
                                    <th className="text-left">Project &amp; task</th>
                                    <th className="text-left">Date</th>
                                    <th className="text-right">Hours</th>
                                    <th className="text-left">Status</th>
                                    <th className="text-left">Description</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr>
                                        <td colSpan={8} className="px-5 py-16 text-center text-slate-400">
                                            <div className="flex flex-col items-center gap-2">
                                                <LoadingSpinner />
                                                <span className="text-xs font-medium text-slate-500">
                                                    Loading timesheets...
                                                </span>
                                            </div>
                                        </td>
                                    </tr>
                                ) : timesheets.length === 0 ? (
                                    <tr>
                                        <td colSpan={8} className="px-5 py-16 text-center text-slate-400">
                                            <div className="flex flex-col items-center gap-2.5 max-w-sm mx-auto">
                                                <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
                                                    <Clock size={22} aria-hidden="true" />
                                                </div>
                                                <p className="text-sm font-semibold text-slate-700">
                                                    {filterStatus === 'submitted'
                                                        ? 'No timesheets pending approval'
                                                        : 'No timesheets match your filters'}
                                                </p>
                                                <p className="text-xs text-slate-500">
                                                    {filterStatus === 'submitted'
                                                        ? 'When team members submit drafts, they will appear here for review.'
                                                        : 'Try adjusting employee, project, date range, or status.'}
                                                </p>
                                                {hasActiveFilters && (
                                                    <button
                                                        type="button"
                                                        onClick={clearFilters}
                                                        className="btn-secondary mt-2 whitespace-nowrap"
                                                    >
                                                        Reset to pending
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ) : (
                                    timesheets.map((t) => (
                                        <tr key={t.id}>
                                            <td>
                                                <input
                                                    type="checkbox"
                                                    className="rounded border-slate-300 text-[#111827]"
                                                    checked={selectedIds.includes(t.id)}
                                                    onChange={() => toggleSelect(t.id)}
                                                    disabled={t.status !== 'submitted'}
                                                    title={
                                                        t.status !== 'submitted'
                                                            ? 'Only submitted entries can be approved/rejected'
                                                            : undefined
                                                    }
                                                />
                                            </td>
                                            <td>
                                                <div className="flex items-center gap-2.5">
                                                    <div className="w-8 h-8 rounded-full bg-[#111827] flex items-center justify-center text-xs font-semibold text-white shrink-0">
                                                        {(t.employee?.firstName?.[0] || '?').toUpperCase()}
                                                    </div>
                                                    <div className="min-w-0">
                                                        <p className="font-medium text-slate-900 truncate">
                                                            {t.employee?.firstName} {t.employee?.lastName}
                                                        </p>
                                                        {t.employee?.email && (
                                                            <p className="text-[11px] text-slate-500 truncate">
                                                                {t.employee.email}
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>
                                            </td>
                                            <td>
                                                <p className="font-medium text-slate-800 truncate max-w-[180px]" title={t.project?.name}>
                                                    {t.project?.name || '—'}
                                                </p>
                                                <p className="text-xs text-slate-500 truncate max-w-[180px]" title={t.task?.title}>
                                                    {t.task?.title || (t.taskId ? '(Task unavailable)' : 'General work')}
                                                </p>
                                            </td>
                                            <td className="whitespace-nowrap">
                                                <p className="font-medium text-slate-900 tabular-nums">
                                                    {format(new Date(t.date), 'MMM d, yyyy')}
                                                </p>
                                                {(t.startTime || t.endTime) && (
                                                    <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5 tabular-nums">
                                                        <Clock size={10} aria-hidden="true" />
                                                        {t.startTime ? format(new Date(t.startTime), 'h:mm a') : '…'}
                                                        {' – '}
                                                        {t.endTime ? format(new Date(t.endTime), 'h:mm a') : '…'}
                                                    </p>
                                                )}
                                            </td>
                                            <td className="text-right">
                                                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                                                    {Number(t.hours).toFixed(2)}h
                                                </span>
                                            </td>
                                            <td>
                                                {statusBadge(t.status)}
                                                {t.status === 'rejected' && t.rejectionReason && (
                                                    <p
                                                        className="text-[11px] text-rose-600 mt-1 line-clamp-1"
                                                        title={t.rejectionReason}
                                                    >
                                                        {t.rejectionReason}
                                                    </p>
                                                )}
                                            </td>
                                            <td className="text-slate-600 max-w-[160px] truncate" title={t.description}>
                                                {t.description || '—'}
                                            </td>
                                            <td className="text-right">
                                                <button
                                                    type="button"
                                                    onClick={() => setDetailEntry(t)}
                                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                                                    title="View details"
                                                    aria-label="View details"
                                                >
                                                    <Eye size={15} aria-hidden="true" />
                                                </button>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile card layout (< md): same data and actions as the table */}
                    <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Timesheets">
                        {!loading && timesheets.length > 0 && (
                            <li className="flex items-center justify-between gap-3 px-4 py-2.5 bg-slate-50/70">
                                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                                    <input
                                        type="checkbox"
                                        className="rounded border-slate-300 text-[#111827]"
                                        onChange={toggleSelectAll}
                                        checked={
                                            submittedOnPage.length > 0 &&
                                            selectedIds.length === submittedOnPage.length
                                        }
                                        disabled={submittedOnPage.length === 0}
                                    />
                                    Select all submitted
                                </label>
                                <span className="text-xs font-medium text-slate-500 tabular-nums">{submittedOnPage.length} submitted</span>
                            </li>
                        )}
                        {loading ? (
                            <li className="px-5 py-16 text-center">
                                <div className="flex flex-col items-center gap-2">
                                    <LoadingSpinner />
                                    <span className="text-xs font-medium text-slate-500">
                                        Loading timesheets...
                                    </span>
                                </div>
                            </li>
                        ) : timesheets.length === 0 ? (
                            <li className="px-5 py-16 text-center">
                                <div className="flex flex-col items-center gap-2.5 max-w-sm mx-auto">
                                    <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
                                        <Clock size={22} aria-hidden="true" />
                                    </div>
                                    <p className="text-sm font-semibold text-slate-700">
                                        {filterStatus === 'submitted'
                                            ? 'No timesheets pending approval'
                                            : 'No timesheets match your filters'}
                                    </p>
                                    <p className="text-xs text-slate-500">
                                        {filterStatus === 'submitted'
                                            ? 'When team members submit drafts, they will appear here for review.'
                                            : 'Try adjusting employee, project, date range, or status.'}
                                    </p>
                                    {hasActiveFilters && (
                                        <button
                                            type="button"
                                            onClick={clearFilters}
                                            className="btn-secondary mt-2 whitespace-nowrap"
                                        >
                                            Reset to pending
                                        </button>
                                    )}
                                </div>
                            </li>
                        ) : (
                            timesheets.map((t) => (
                                <li key={t.id} className="p-4 space-y-2.5">
                                    <div className="flex items-start justify-between gap-3">
                                        <label className="flex items-center gap-2.5 min-w-0">
                                            <input
                                                type="checkbox"
                                                className="rounded border-slate-300 text-[#111827] shrink-0"
                                                checked={selectedIds.includes(t.id)}
                                                onChange={() => toggleSelect(t.id)}
                                                disabled={t.status !== 'submitted'}
                                                aria-label={`Select timesheet for ${t.employee?.firstName || ''} ${t.employee?.lastName || ''}`}
                                            />
                                            <div className="w-8 h-8 rounded-full bg-[#111827] flex items-center justify-center text-xs font-semibold text-white shrink-0" aria-hidden="true">
                                                {(t.employee?.firstName?.[0] || '?').toUpperCase()}
                                            </div>
                                            <div className="min-w-0">
                                                <p className="font-semibold text-slate-900 truncate text-xs">
                                                    {t.employee?.firstName} {t.employee?.lastName}
                                                </p>
                                                {t.employee?.email && (
                                                    <p className="text-[11px] text-slate-500 truncate">{t.employee.email}</p>
                                                )}
                                            </div>
                                        </label>
                                        <div className="shrink-0 text-right">
                                            {statusBadge(t.status)}
                                        </div>
                                    </div>

                                    <div className="min-w-0">
                                        <p className="font-medium text-slate-800 truncate text-xs">{t.project?.name || '—'}</p>
                                        <p className="text-xs text-slate-500 truncate">{t.task?.title || (t.taskId ? '(Task unavailable)' : 'General work')}</p>
                                    </div>

                                    <dl className="grid grid-cols-2 gap-2">
                                        <div>
                                            <dt className="text-[11px] font-medium text-slate-500">Date</dt>
                                            <dd className="font-medium text-slate-900 text-xs tabular-nums">{format(new Date(t.date), 'MMM d, yyyy')}</dd>
                                            {(t.startTime || t.endTime) && (
                                                <dd className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5 tabular-nums">
                                                    <Clock size={10} aria-hidden="true" />
                                                    {t.startTime ? format(new Date(t.startTime), 'h:mm a') : '…'}
                                                    {' – '}
                                                    {t.endTime ? format(new Date(t.endTime), 'h:mm a') : '…'}
                                                </dd>
                                            )}
                                        </div>
                                        <div>
                                            <dt className="text-[11px] font-medium text-slate-500">Hours</dt>
                                            <dd className="font-mono font-semibold text-slate-900 text-xs tabular-nums">{Number(t.hours).toFixed(2)}h</dd>
                                        </div>
                                    </dl>

                                    {t.description && (
                                        <p className="text-xs text-slate-600 line-clamp-2">{t.description}</p>
                                    )}
                                    {t.status === 'rejected' && t.rejectionReason && (
                                        <p className="text-[11px] text-rose-600 line-clamp-2">{t.rejectionReason}</p>
                                    )}

                                    <div className="flex justify-end pt-1">
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            onClick={() => setDetailEntry(t)}
                                            className="whitespace-nowrap"
                                        >
                                            <Eye size={13} className="mr-1.5" aria-hidden="true" /> View details
                                        </Button>
                                    </div>
                                </li>
                            ))
                        )}
                    </ul>
                </div>

                <ConfirmDialog
                    isOpen={showApproveConfirm}
                    onClose={() => setShowApproveConfirm(false)}
                    onConfirm={handleApproveConfirm}
                    title="Approve timesheets"
                    message={`Approve ${actionableSelected.length} submitted timesheet${actionableSelected.length === 1 ? '' : 's'} (${actionableSelected.reduce((a, t) => a + Number(t.hours), 0).toFixed(2)}h total)? This cannot be easily undone.`}
                    type="success"
                    confirmText="Approve"
                    isLoading={processing}
                />

                <Dialog
                    isOpen={showRejectDialog}
                    onClose={() => {
                        if (!processing) {
                            setShowRejectDialog(false);
                            setRejectReason('');
                        }
                    }}
                    title="Reject timesheets"
                    maxWidth="sm"
                >
                    <div className="space-y-4">
                        <div className="flex items-start gap-2.5 p-3.5 bg-rose-50/75 border border-rose-200/60 rounded-xl">
                            <AlertCircle size={16} className="text-rose-600 mt-0.5 shrink-0" aria-hidden="true" />
                            <p className="text-xs text-rose-700 leading-relaxed">
                                Rejecting {actionableSelected.length} timesheet
                                {actionableSelected.length === 1 ? '' : 's'}. Employees can edit and resubmit drafts after rejection.
                            </p>
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">
                                Rejection reason *
                            </label>
                            <textarea
                                className="ent-textarea w-full min-h-[96px]"
                                placeholder="Explain why these entries are being rejected…"
                                value={rejectReason}
                                onChange={(e) => setRejectReason(e.target.value)}
                                disabled={processing}
                            />
                        </div>
                        <div className="flex justify-end gap-2 pt-2">
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setShowRejectDialog(false);
                                    setRejectReason('');
                                }}
                                disabled={processing}
                            >
                                Cancel
                            </Button>
                            <Button
                                variant="danger"
                                onClick={handleRejectConfirm}
                                disabled={processing || !rejectReason.trim()}
                                className="whitespace-nowrap"
                            >
                                {processing ? <LoadingSpinner size="sm" /> : <XCircle size={14} className="mr-1.5" aria-hidden="true" />}
                                Confirm rejection
                            </Button>
                        </div>
                    </div>
                </Dialog>

                <TimesheetDetailModal
                    isOpen={!!detailEntry}
                    onClose={() => setDetailEntry(null)}
                    entry={detailEntry}
                    onUpdated={fetchPendingTimesheets}
                />
            </div>
        </PermissionGuard>
    );
}

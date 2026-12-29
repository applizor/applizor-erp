'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { Clock, Filter, CheckCircle, XCircle, Pencil, Eye } from 'lucide-react';
import { format } from 'date-fns';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useProjectEvents } from '@/hooks/useProjectEvents';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { usePermission } from '@/hooks/usePermission';
import TimesheetDetailModal from '@/components/hrms/timesheets/TimesheetDetailModal';

export default function ProjectTimesheetPage({ params }: { params: { id: string } }) {
    const { error: showError, success: showSuccess } = useToast();
    const { can, getScope, user } = usePermission();
    const [timesheets, setTimesheets] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [processing, setProcessing] = useState<string | null>(null);
    const [isProjectManager, setIsProjectManager] = useState(false);
    const [detailEntry, setDetailEntry] = useState<any | null>(null);

    // Filters
    const [showFilters, setShowFilters] = useState(false);
    const [filterEmployee, setFilterEmployee] = useState('');
    const [filterStartDate, setFilterStartDate] = useState('');
    const [filterEndDate, setFilterEndDate] = useState('');
    const [filterStatus, setFilterStatus] = useState('');
    const [employees, setEmployees] = useState<any[]>([]);

    useEffect(() => {
        fetchTimesheets();
        fetchEmployees();
    }, [params.id, filterEmployee, filterStartDate, filterEndDate, filterStatus]);

    const fetchEmployees = async () => {
        try {
            const res = await api.get(`/projects/${params.id}`);
            if (res.data && res.data.members) {
                const projectEmployees = res.data.members.map((m: any) => ({
                    id: m.employeeId,
                    firstName: m.employee.firstName,
                    lastName: m.employee.lastName
                }));
                setEmployees(projectEmployees);

                // Check if current user is manager
                const currentUserEmployee = res.data.members.find((m: any) => m.employee?.userId === user?.id);
                if (currentUserEmployee && (currentUserEmployee.role === 'manager' || currentUserEmployee.role === 'admin')) {
                    setIsProjectManager(true);
                }
            }
        } catch (error) {
            console.error('Failed to load project members', error);
        }
    };

    // Shared socket: subscribe with a named handler via the hook so cleanup
    // never wipes TASK_UPDATED listeners registered by other mounted screens.
    useProjectEvents(params.id, {
        TASK_UPDATED: (data: any) => {
            // Refresh if update is in this project
            if (data.projectId === params.id) {
                fetchTimesheets();
            }
        },
    });

    const fetchTimesheets = async () => {
        try {
            setLoading(true);
            let url = `/timesheets?projectId=${params.id}&limit=200&sort=date`;
            if (filterEmployee) url += `&employeeId=${filterEmployee}`;
            if (filterStartDate) url += `&startDate=${filterStartDate}`;
            if (filterEndDate) url += `&endDate=${filterEndDate}`;
            if (filterStatus) url += `&status=${filterStatus}`;

            const res = await api.get(url);
            setTimesheets(res.data?.data || res.data || []);
        } catch (error) {
            console.error(error);
            showError('Failed to load timesheets');
        } finally {
            setLoading(false);
        }
    };

    const handleApprove = async (id: string) => {
        try {
            setProcessing(id);
            await api.post('/timesheets/approve', { ids: [id] });
            showSuccess('Timesheet approved');
            fetchTimesheets();
        } catch (error) {
            showError('Failed to approve timesheet');
        } finally {
            setProcessing(null);
        }
    };

    const handleReject = async (id: string) => {
        const reason = window.prompt('Enter rejection reason:');
        if (!reason) return;

        try {
            setProcessing(id);
            await api.post('/timesheets/reject', { ids: [id], reason });
            showSuccess('Timesheet rejected');
            fetchTimesheets();
        } catch (error) {
            showError('Failed to reject timesheet');
        } finally {
            setProcessing(null);
        }
    };

    const totalHours = timesheets
        .filter(t => t.status === 'approved')
        .reduce((acc, curr) => acc + Number(curr.hours), 0);

    const getStatusBadge = (status: string) => {
        switch (status) {
            case 'approved':
                return <span className="ent-badge ent-badge-success capitalize">Approved</span>;
            case 'rejected':
                return <span className="ent-badge ent-badge-danger capitalize">Rejected</span>;
            case 'submitted':
                return <span className="ent-badge ent-badge-warning capitalize">Submitted</span>;
            case 'pending':
                return <span className="ent-badge ent-badge-warning capitalize">Pending</span>;
            default:
                return <span className="ent-badge ent-badge-neutral capitalize">{status}</span>;
        }
    };

    const canEditEntry = (entry: any) =>
        can('Timesheet', 'update') &&
        (entry.status === 'draft' || entry.status === 'rejected' || getScope('Timesheet', 'update') === 'all');

    return (
        <div className="space-y-5">
            {/* Toolbar & KPI pill */}
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h2 className="text-base font-semibold text-slate-900">Timesheets</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Track and approve logged work hours for this project</p>
                </div>
                <div className="flex items-center gap-3">
                    <div className="ent-card px-4 py-2 flex items-center gap-3">
                        <span className="text-xs font-medium text-slate-500">Approved hours</span>
                        <span className="text-base font-semibold text-slate-900 tabular-nums">{totalHours.toFixed(2)}h</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => setShowFilters(!showFilters)}
                        className={showFilters ? 'btn-primary gap-1.5 whitespace-nowrap' : 'btn-secondary gap-1.5 whitespace-nowrap'}
                    >
                        <Filter size={14} aria-hidden="true" /> Filters
                    </button>
                </div>
            </div>

            {showFilters && (
                <div className="ent-card p-5 grid grid-cols-1 md:grid-cols-4 gap-4">
                    <div>
                        <label className="ent-label mb-1.5">Employee</label>
                        <CustomSelect
                            options={[
                                { value: '', label: 'All employees' },
                                ...employees.map(e => ({ value: e.id, label: `${e.firstName} ${e.lastName}` }))
                            ]}
                            value={filterEmployee}
                            onChange={setFilterEmployee}
                            placeholder="Select employee"
                        />
                    </div>
                    <div>
                        <label className="ent-label mb-1.5">Status</label>
                        <CustomSelect
                            options={[
                                { value: '', label: 'All statuses' },
                                { value: 'draft', label: 'Draft' },
                                { value: 'submitted', label: 'Submitted' },
                                { value: 'approved', label: 'Approved' },
                                { value: 'rejected', label: 'Rejected' },
                            ]}
                            value={filterStatus}
                            onChange={setFilterStatus}
                            placeholder="Filter status"
                        />
                    </div>
                    <div>
                        <label className="ent-label mb-1.5">Start date</label>
                        <input
                            type="date"
                            className="ent-input w-full"
                            value={filterStartDate}
                            onChange={(e) => setFilterStartDate(e.target.value)}
                        />
                    </div>
                    <div>
                        <label className="ent-label mb-1.5">End date</label>
                        <input
                            type="date"
                            className="ent-input w-full"
                            value={filterEndDate}
                            onChange={(e) => setFilterEndDate(e.target.value)}
                        />
                    </div>
                </div>
            )}

            <div className="ent-card overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th>Date &amp; time</th>
                                <th>Employee</th>
                                <th>Task</th>
                                <th>Hours</th>
                                <th>Status</th>
                                <th>Description</th>
                                <th className="text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan={7} className="px-5 py-16 text-center text-slate-400">
                                        <div className="flex flex-col items-center gap-2">
                                            <LoadingSpinner />
                                            <span className="text-xs font-medium">Loading entries...</span>
                                        </div>
                                    </td>
                                </tr>
                            ) : timesheets.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className="px-5 py-16 text-center text-slate-400">
                                        <Clock size={36} className="mx-auto mb-3 opacity-25" aria-hidden="true" />
                                        <p className="text-xs font-medium text-slate-500">No time entries found</p>
                                    </td>
                                </tr>
                            ) : (
                                timesheets.map((entry) => (
                                    <tr key={entry.id}>
                                        <td>
                                            <div className="flex flex-col">
                                                <span className="font-semibold text-slate-900">{format(new Date(entry.date), 'MMM d, yyyy')}</span>
                                                {(entry.startTime || entry.endTime) && (
                                                    <span className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5 tabular-nums">
                                                        <Clock size={11} className="text-slate-400" aria-hidden="true" />
                                                        {entry.startTime ? format(new Date(entry.startTime), 'h:mm a') : '...'} – {entry.endTime ? format(new Date(entry.endTime), 'h:mm a') : '...'}
                                                    </span>
                                                )}
                                            </div>
                                        </td>
                                        <td>
                                            <div className="flex items-center gap-2.5">
                                                <div className="w-8 h-8 rounded-full bg-[#111827] flex items-center justify-center text-[11px] font-semibold text-white shrink-0">
                                                    {entry.employee?.firstName?.[0]}
                                                </div>
                                                <div className="flex flex-col min-w-0">
                                                    <span className="font-medium text-slate-900 truncate">{entry.employee?.firstName} {entry.employee?.lastName}</span>
                                                    <span className="text-[11px] text-slate-400 tabular-nums">#{entry.employee?.id.slice(0, 8)}</span>
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div className="flex flex-col max-w-[220px]">
                                                <span className="font-medium text-slate-700 break-words whitespace-normal line-clamp-2" title={entry.task?.title || undefined}>
                                                    {entry.task?.title || (entry.taskId ? '(Task unavailable)' : 'General work')}
                                                </span>
                                            </div>
                                        </td>
                                        <td>
                                            <span className="ent-badge ent-badge-neutral tabular-nums">
                                                {Number(entry.hours).toFixed(2)}h
                                            </span>
                                        </td>
                                        <td>
                                            {getStatusBadge(entry.status)}
                                            {entry.status === 'rejected' && entry.rejectionReason && (
                                                <p className="text-[11px] text-rose-600 mt-1 line-clamp-1" title={entry.rejectionReason}>
                                                    &ldquo;{entry.rejectionReason}&rdquo;
                                                </p>
                                            )}
                                        </td>
                                        <td className="text-slate-500 max-w-xs truncate" title={entry.description}>
                                            {entry.description || '—'}
                                        </td>
                                        <td className="text-right">
                                            <div className="flex items-center justify-end gap-1.5">
                                                {entry.status === 'submitted' && (can('Timesheet', 'update') || isProjectManager) && (
                                                    <>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleApprove(entry.id)}
                                                            disabled={!!processing}
                                                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center bg-[#e6f7ee] text-[#15803d] hover:bg-emerald-100 transition-colors"
                                                            title="Approve"
                                                        >
                                                            {processing === entry.id ? <LoadingSpinner size="sm" /> : <CheckCircle size={14} />}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleReject(entry.id)}
                                                            disabled={!!processing}
                                                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center bg-[#fdecec] text-[#be123c] hover:bg-rose-100 transition-colors"
                                                            title="Reject"
                                                        >
                                                            <XCircle size={14} />
                                                        </button>
                                                    </>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => setDetailEntry(entry)}
                                                    disabled={!!processing}
                                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                                                    title={canEditEntry(entry) ? 'View / Edit' : 'View details'}
                                                >
                                                    {canEditEntry(entry) ? <Pencil size={14} /> : <Eye size={14} />}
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

            <TimesheetDetailModal
                isOpen={!!detailEntry}
                onClose={() => setDetailEntry(null)}
                entry={detailEntry}
                onUpdated={fetchTimesheets}
            />
        </div>
    );
}

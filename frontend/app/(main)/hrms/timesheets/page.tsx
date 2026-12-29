'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import {
    format,
    startOfMonth,
    endOfMonth,
    eachDayOfInterval,
    isSameMonth,
    isSameDay,
    addMonths,
    subMonths,
} from 'date-fns';
import {
    Calendar as CalendarIcon,
    List,
    Filter,
    Plus,
    Clock,
    Search,
    CheckCircle2,
    XCircle,
    Send,
    CheckSquare,
    Square,
    X,
    AlertCircle,
    ChevronLeft,
    ChevronRight,
} from 'lucide-react';
import api from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { ExportButton } from '@/components/import-export/ExportButton';
import BulkTimeLogModal from '@/components/hrms/timesheets/BulkTimeLogModal';
import TimesheetDetailModal from '@/components/hrms/timesheets/TimesheetDetailModal';
import { PermissionGuard } from '@/components/PermissionGuard';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Badge } from '@/components/ui/Badge';
import { Pagination } from '@/components/ui/Pagination';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';

function statusBadgeVariant(status: string): 'success' | 'destructive' | 'secondary' {
    if (status === 'approved') return 'success';
    if (status === 'rejected') return 'destructive';
    return 'secondary';
}

export default function TimesheetsPage() {
    const { success, error: showError } = useToast();
    const { can, getScope } = usePermission();
    const canSeeBillable = getScope('Timesheet', 'read') === 'all' || getScope('Timesheet', 'update') === 'all';
    const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
    const [timesheets, setTimesheets] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [isLogModalOpen, setIsLogModalOpen] = useState(false);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [isProcessing, setIsProcessing] = useState(false);
    const [page, setPage] = useState(1);
    const [pagination, setPagination] = useState({ total: 0, page: 1, limit: 50, totalPages: 1 });
    const [calendarMonth, setCalendarMonth] = useState(new Date());

    const [detailEntry, setDetailEntry] = useState<any>(null);
    const [showRejectDialog, setShowRejectDialog] = useState(false);
    const [rejectReason, setRejectReason] = useState('');

    const [showFilters, setShowFilters] = useState(false);
    const [filterSearch, setFilterSearch] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [filterProject, setFilterProject] = useState('');
    const [filterEmployee, setFilterEmployee] = useState('');
    const [filterStartDate, setFilterStartDate] = useState('');
    const [filterEndDate, setFilterEndDate] = useState('');
    const [filterStatus, setFilterStatus] = useState('');
    const [projects, setProjects] = useState<any[]>([]);
    const [employees, setEmployees] = useState<any[]>([]);

    useEffect(() => {
        const t = setTimeout(() => setDebouncedSearch(filterSearch.trim()), 300);
        return () => clearTimeout(t);
    }, [filterSearch]);

    useEffect(() => {
        setPage(1);
    }, [filterProject, filterEmployee, filterStartDate, filterEndDate, filterStatus, debouncedSearch]);

    useEffect(() => {
        fetchFilterOptions();
    }, []);

    const fetchFilterOptions = async () => {
        try {
            const [projRes, empRes] = await Promise.all([
                api.get('/projects'),
                api.get('/employees')
            ]);
            const projList = Array.isArray(projRes.data) ? projRes.data : (projRes.data?.data || projRes.data?.projects || []);
            setProjects(projList);
            setEmployees(empRes.data.employees || empRes.data?.data || empRes.data || []);
        } catch {
            console.error('Failed to load filter options');
        }
    };

    const fetchTimesheets = useCallback(async () => {
        try {
            setLoading(true);
            const params = new URLSearchParams();
            params.set('page', String(page));
            params.set('limit', viewMode === 'calendar' ? '500' : '50');
            params.set('sort', 'date');
            if (filterProject) params.set('projectId', filterProject);
            if (filterEmployee) params.set('employeeId', filterEmployee);
            if (filterStartDate) params.set('startDate', filterStartDate);
            if (filterEndDate) params.set('endDate', filterEndDate);
            if (filterStatus) params.set('status', filterStatus);
            if (debouncedSearch) params.set('search', debouncedSearch);

            if (viewMode === 'calendar' && !filterStartDate && !filterEndDate) {
                params.set('startDate', format(startOfMonth(calendarMonth), 'yyyy-MM-dd'));
                params.set('endDate', format(endOfMonth(calendarMonth), 'yyyy-MM-dd'));
            }

            const res = await api.get(`/timesheets?${params.toString()}`);
            setTimesheets(res.data?.data || res.data || []);
            if (res.data?.pagination) {
                setPagination(res.data.pagination);
            } else {
                const list = res.data?.data || res.data || [];
                setPagination({ total: list.length, page: 1, limit: list.length || 50, totalPages: 1 });
            }
        } catch (error) {
            console.error(error);
            showError('Failed to fetch timesheets');
        } finally {
            setLoading(false);
            setSelectedIds([]);
        }
    }, [
        page,
        viewMode,
        filterProject,
        filterEmployee,
        filterStartDate,
        filterEndDate,
        filterStatus,
        debouncedSearch,
        calendarMonth,
        showError,
    ]);

    useEffect(() => {
        fetchTimesheets();
    }, [fetchTimesheets]);

    const handleBulkAction = async (action: 'submit' | 'approve' | 'reject') => {
        if (selectedIds.length === 0) return;
        if (action === 'reject') {
            setShowRejectDialog(true);
            return;
        }
        await executeBulkAction(action);
    };

    const executeBulkAction = async (action: 'submit' | 'approve' | 'reject', reason?: string) => {
        try {
            setIsProcessing(true);
            const endpoint =
                action === 'submit'
                    ? '/timesheets/submit'
                    : action === 'approve'
                      ? '/timesheets/approve'
                      : '/timesheets/reject';

            const payload: any = { ids: selectedIds };
            if (action === 'reject' && reason) payload.reason = reason;

            await api.post(endpoint, payload);
            success(`Timesheets ${action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'submitted'} successfully`);
            fetchTimesheets();
        } catch (err: any) {
            showError(err.response?.data?.error || `Failed to ${action} timesheets`);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleRejectConfirm = () => {
        if (!rejectReason.trim()) {
            showError('Rejection reason is required');
            return;
        }
        executeBulkAction('reject', rejectReason);
        setShowRejectDialog(false);
        setRejectReason('');
    };

    const toggleSelectAll = () => {
        if (selectedIds.length === timesheets.length) setSelectedIds([]);
        else setSelectedIds(timesheets.map(t => t.id));
    };

    const toggleSelect = (id: string) => {
        setSelectedIds(prev => (prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]));
    };

    const totalHours = timesheets.reduce((acc, curr) => acc + Number(curr.hours), 0);

    const hasActiveFilters = !!(
        filterSearch || filterProject || filterEmployee || filterStartDate || filterEndDate || filterStatus
    );

    const clearFilters = () => {
        setFilterSearch('');
        setDebouncedSearch('');
        setFilterProject('');
        setFilterEmployee('');
        setFilterStartDate('');
        setFilterEndDate('');
        setFilterStatus('');
        setPage(1);
    };

    const requestExport = useCallback(
        () => api.get('/timesheets/export', {
            params: {
                ...(filterProject ? { projectId: filterProject } : {}),
                ...(filterEmployee ? { employeeId: filterEmployee } : {}),
                ...(filterStartDate ? { startDate: filterStartDate } : {}),
                ...(filterEndDate ? { endDate: filterEndDate } : {}),
                ...(filterStatus ? { status: filterStatus } : {}),
                ...(debouncedSearch ? { search: debouncedSearch } : {}),
            },
            responseType: 'blob',
        }),
        [filterProject, filterEmployee, filterStartDate, filterEndDate, filterStatus, debouncedSearch]
    );

    const calendarDays = useMemo(() => {
        const start = startOfMonth(calendarMonth);
        const end = endOfMonth(calendarMonth);
        return eachDayOfInterval({ start, end });
    }, [calendarMonth]);

    const hoursByDay = useMemo(() => {
        const map = new Map<string, { hours: number; count: number }>();
        for (const t of timesheets) {
            const key = format(new Date(t.date), 'yyyy-MM-dd');
            const prev = map.get(key) || { hours: 0, count: 0 };
            map.set(key, { hours: prev.hours + Number(t.hours), count: prev.count + 1 });
        }
        return map;
    }, [timesheets]);

    const selectedEntries = timesheets.filter(t => selectedIds.includes(t.id));
    const allDraft = selectedEntries.length > 0 && selectedEntries.every(t => t.status === 'draft');
    const allSubmitted = selectedEntries.length > 0 && selectedEntries.every(t => t.status === 'submitted');

    const approvedCount = timesheets.filter((t) => t.status === 'approved').length;
    const pendingOrDraftCount = timesheets.filter((t) => t.status === 'draft' || t.status === 'submitted').length;
    const approvedPct = timesheets.length > 0 ? Math.round((approvedCount / timesheets.length) * 100) : 0;

    return (
        <PermissionGuard module="Timesheet" action="read">
            <div className="space-y-5 animate-fade-in pb-6">
                <PageHeader
                    title="Timesheets"
                    subtitle="Track and manage logged work hours across projects"
                    icon={Clock}
                    actions={
                        <div className="flex flex-wrap items-center gap-2.5">
                            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/90 border border-slate-900/[0.08] shadow-sm">
                                <span className="text-[11.5px] font-medium text-[#64748b]">
                                    {viewMode === 'list' ? 'Page hours' : 'Period hours'}
                                </span>
                                <span className="text-[14px] font-semibold text-[#0f172a] tabular-nums">{totalHours.toFixed(2)}h</span>
                            </div>

                            {selectedIds.length > 0 ? (
                                <div className="flex items-center gap-2 p-1 bg-white/90 rounded-lg border border-slate-900/[0.08] shadow-sm">
                                    <span className="text-[12px] font-medium px-3 text-[#475569]">
                                        {selectedIds.length} selected
                                    </span>
                                    {allDraft && (
                                        <Button size="sm" onClick={() => handleBulkAction('submit')} disabled={isProcessing}>
                                            <Send size={13} className="mr-1.5" /> Submit
                                        </Button>
                                    )}
                                    {can('Timesheet', 'update') && allSubmitted && (
                                        <>
                                            <Button
                                                size="sm"
                                                onClick={() => handleBulkAction('approve')}
                                                disabled={isProcessing}
                                                className="!bg-[#15803d] !border-[#15803d] hover:!bg-[#166534]"
                                            >
                                                <CheckCircle2 size={13} className="mr-1.5" /> Approve
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="danger"
                                                onClick={() => handleBulkAction('reject')}
                                                disabled={isProcessing}
                                            >
                                                <XCircle size={13} className="mr-1.5" /> Reject
                                            </Button>
                                        </>
                                    )}
                                    <Button variant="ghost" size="sm" onClick={() => setSelectedIds([])} disabled={isProcessing}>
                                        Cancel
                                    </Button>
                                </div>
                            ) : (
                                <div className="flex items-center gap-2">
                                    <ExportButton
                                        label="Export CSV"
                                        filename="timesheets_export.csv"
                                        request={requestExport}
                                    />
                                    <Button onClick={() => setIsLogModalOpen(true)}>
                                        <Plus size={15} className="mr-1.5" /> Log time
                                    </Button>
                                </div>
                            )}
                        </div>
                    }
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <MicroBentoCard
                        label={viewMode === 'list' ? 'Page logged hours' : 'Period hours'}
                        value={`${totalHours.toFixed(1)}h`}
                        sublabel={`${timesheets.length} entries shown (${pagination.total || timesheets.length} total)`}
                        visual="bars"
                        highlight
                    />
                    <MicroBentoCard
                        label="Approved entries"
                        value={approvedCount}
                        sublabel={`${approvedPct}% verified`}
                        visual="ring"
                        progress={approvedPct}
                    />
                    <MicroBentoCard
                        label="Draft & submitted"
                        value={pendingOrDraftCount}
                        sublabel="Awaiting final sign-off"
                        badge={pendingOrDraftCount > 0 ? 'Pending' : undefined}
                        badgeTone="warning"
                    />
                    <MicroBentoCard
                        label="Active projects"
                        value={projects.length}
                        sublabel={`${employees.length} team members tracked`}
                    />
                </div>

                <div className="space-y-3">
                    <div className="ent-card p-3 flex flex-col gap-2 sm:flex-row sm:justify-between sm:items-center">
                        <div className="flex flex-wrap items-center gap-2 flex-1">
                            <div className="relative flex-1 sm:flex-initial">
                                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b] pointer-events-none" size={14} />
                                <input
                                    type="text"
                                    placeholder="Search description, employee, project…"
                                    value={filterSearch}
                                    onChange={(e) => setFilterSearch(e.target.value)}
                                    className="ent-input pl-9 pr-8 h-9 w-full sm:w-72"
                                />
                                {filterSearch && (
                                    <button
                                        onClick={() => setFilterSearch('')}
                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#0f172a]"
                                        aria-label="Clear search"
                                    >
                                        <X size={14} />
                                    </button>
                                )}
                            </div>
                            <Button
                                variant={showFilters ? 'secondary' : 'ghost'}
                                size="sm"
                                onClick={() => setShowFilters(!showFilters)}
                            >
                                <Filter size={13.5} className="mr-1.5" /> Filters
                                {hasActiveFilters && (
                                    <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#111827] px-1 text-[10px] font-semibold text-white">
                                        !
                                    </span>
                                )}
                            </Button>
                            {hasActiveFilters && (
                                <Button variant="ghost" size="sm" onClick={clearFilters}>
                                    Clear
                                </Button>
                            )}
                        </div>
                        <div className="ent-seg-tabs self-end sm:self-auto" role="tablist" aria-label="View mode">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={viewMode === 'list'}
                                data-active={viewMode === 'list' ? 'true' : 'false'}
                                onClick={() => setViewMode('list')}
                                className="ent-seg-tab inline-flex items-center gap-1.5"
                            >
                                <List size={13} /> List
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={viewMode === 'calendar'}
                                data-active={viewMode === 'calendar' ? 'true' : 'false'}
                                onClick={() => setViewMode('calendar')}
                                className="ent-seg-tab inline-flex items-center gap-1.5"
                            >
                                <CalendarIcon size={13} /> Calendar
                            </button>
                        </div>
                    </div>

                    {showFilters && (
                        <div className="ent-card p-4 grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3.5 animate-fade-in">
                            <div className="ent-form-group">
                                <label className="ent-label">Project</label>
                                <CustomSelect
                                    options={[
                                        { value: '', label: 'All projects' },
                                        ...projects.map(p => ({ value: p.id, label: p.name }))
                                    ]}
                                    value={filterProject}
                                    onChange={setFilterProject}
                                    placeholder="Select project"
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Employee</label>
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
                            <div className="ent-form-group">
                                <label className="ent-label">Start date</label>
                                <input
                                    type="date"
                                    className="ent-input h-9"
                                    value={filterStartDate}
                                    onChange={(e) => setFilterStartDate(e.target.value)}
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">End date</label>
                                <input
                                    type="date"
                                    className="ent-input h-9"
                                    value={filterEndDate}
                                    onChange={(e) => setFilterEndDate(e.target.value)}
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Status</label>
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
                        </div>
                    )}
                </div>

                <div className="ent-card overflow-hidden min-h-[400px]">
                    {loading ? (
                        <div className="flex items-center justify-center h-64">
                            <div className="animate-spin rounded-full h-8 w-8 border-2 border-slate-200 border-t-[#111827]" />
                        </div>
                    ) : viewMode === 'calendar' ? (
                        <div className="p-5 space-y-4">
                            <div className="flex items-center justify-between">
                                <Button variant="ghost" size="sm" onClick={() => setCalendarMonth(m => subMonths(m, 1))}>
                                    <ChevronLeft size={16} />
                                </Button>
                                <h3 className="text-[15px] font-semibold text-[#0f172a]">
                                    {format(calendarMonth, 'MMMM yyyy')}
                                </h3>
                                <Button variant="ghost" size="sm" onClick={() => setCalendarMonth(m => addMonths(m, 1))}>
                                    <ChevronRight size={16} />
                                </Button>
                            </div>
                            <div className="grid grid-cols-7 gap-1 text-center text-[11.5px] font-medium text-[#64748b] mb-1">
                                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
                                    <div key={d} className="py-1">{d}</div>
                                ))}
                            </div>
                            <div className="grid grid-cols-7 gap-2">
                                {Array.from({ length: startOfMonth(calendarMonth).getDay() }).map((_, i) => (
                                    <div key={`pad-${i}`} className="min-h-[76px] rounded-xl bg-[#f8fafc]/60" />
                                ))}
                                {calendarDays.map(day => {
                                    const key = format(day, 'yyyy-MM-dd');
                                    const dayData = hoursByDay.get(key);
                                    const isToday = isSameDay(day, new Date());
                                    return (
                                        <button
                                            key={key}
                                            type="button"
                                            onClick={() => {
                                                if (!dayData) return;
                                                setFilterStartDate(key);
                                                setFilterEndDate(key);
                                                setShowFilters(true);
                                                setViewMode('list');
                                            }}
                                            className={`min-h-[76px] rounded-xl border p-2.5 text-left transition-all ${
                                                dayData
                                                    ? 'border-white bg-[#e8f2ff]/70 hover:bg-[#e8f2ff]'
                                                    : 'border-slate-900/[0.05] bg-white/75 hover:bg-white'
                                            } ${isToday ? 'ring-2 ring-[#111827]/25' : ''}`}
                                        >
                                            <div className={`text-[12.5px] font-semibold tabular-nums ${isSameMonth(day, calendarMonth) ? 'text-[#0f172a]' : 'text-[#cbd5e1]'}`}>
                                                {format(day, 'd')}
                                            </div>
                                            {dayData && (
                                                <div className="mt-1.5 space-y-0.5">
                                                    <div className="text-[12px] font-semibold text-[#1d4ed8] tabular-nums">
                                                        {dayData.hours.toFixed(1)}h
                                                    </div>
                                                    <div className="text-[10.5px] text-[#64748b]">
                                                        {dayData.count} {dayData.count === 1 ? 'entry' : 'entries'}
                                                    </div>
                                                </div>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                            {timesheets.length === 0 && (
                                <div className="text-center py-8 text-[#64748b] text-[13px]">
                                    No entries this month. Adjust filters or log time.
                                </div>
                            )}
                        </div>
                    ) : timesheets.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-64 text-[#64748b]">
                            <Clock size={40} className="mb-3 text-[#cbd5e1]" />
                            <p className="text-[14.5px] font-semibold text-[#0f172a]">No timesheets found</p>
                            <p className="text-[12.5px] mt-1">
                                {hasActiveFilters
                                    ? 'Try adjusting your filters or search term.'
                                    : 'Click "Log time" to create your first entry.'}
                            </p>
                            {hasActiveFilters && (
                                <Button variant="secondary" size="sm" className="mt-4" onClick={clearFilters}>
                                    Clear filters
                                </Button>
                            )}
                        </div>
                    ) : (
                        <>
                            <div className="ent-table-container">
                                <table className="ent-table">
                                    <thead>
                                        <tr>
                                            <th className="w-10 text-center">
                                                <button onClick={toggleSelectAll} className="text-[#64748b] hover:text-[#0f172a] transition-colors">
                                                    {selectedIds.length === timesheets.length && timesheets.length > 0
                                                        ? <CheckSquare size={16} />
                                                        : <Square size={16} />}
                                                </button>
                                            </th>
                                            <th className="text-left">Date</th>
                                            <th className="text-left">Employee</th>
                                            <th className="text-left">Project / Task</th>
                                            <th className="text-center">Hours</th>
                                            <th className="text-left">Status / Description</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {timesheets.map((entry) => (
                                            <tr
                                                key={entry.id}
                                                className={`cursor-pointer ${selectedIds.includes(entry.id) ? 'bg-[#e8f2ff]/40' : ''}`}
                                                onClick={() => setDetailEntry(entry)}
                                            >
                                                <td className="text-center" onClick={(e) => e.stopPropagation()}>
                                                    <button
                                                        onClick={() => toggleSelect(entry.id)}
                                                        className={`transition-colors ${selectedIds.includes(entry.id) ? 'text-[#111827]' : 'text-[#94a3b8]'}`}
                                                    >
                                                        {selectedIds.includes(entry.id) ? <CheckSquare size={16} /> : <Square size={16} />}
                                                    </button>
                                                </td>
                                                <td>
                                                    <div className="flex flex-col">
                                                        <span className="font-medium text-[#0f172a]">{format(new Date(entry.date), 'MMM d, yyyy')}</span>
                                                        {(entry.startTime || entry.endTime) ? (
                                                            <span className="text-[11.5px] text-[#64748b] flex items-center gap-1 mt-0.5">
                                                                <Clock size={10} />
                                                                {entry.startTime ? format(new Date(entry.startTime), 'h:mm a') : '…'}
                                                                {' – '}
                                                                {entry.endTime ? format(new Date(entry.endTime), 'h:mm a') : '…'}
                                                            </span>
                                                        ) : entry.createdAt ? (
                                                            <span className="text-[11px] text-[#94a3b8] mt-0.5">
                                                                Logged {format(new Date(entry.createdAt), 'MMM d, h:mm a')}
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                </td>
                                                <td>
                                                    <div className="flex items-center gap-2.5">
                                                        <div className="w-7 h-7 rounded-full bg-[#111827] flex items-center justify-center text-[10.5px] font-semibold text-white shrink-0">
                                                            {entry.employee?.firstName?.[0]}{entry.employee?.lastName?.[0]}
                                                        </div>
                                                        <span className="font-medium text-[#0f172a]">
                                                            {entry.employee?.firstName} {entry.employee?.lastName}
                                                        </span>
                                                    </div>
                                                </td>
                                                <td>
                                                    <div className="flex flex-col max-w-xs">
                                                        <span className="font-medium text-[#0f172a] truncate" title={entry.project?.name}>
                                                            {entry.project?.name || 'No project'}
                                                        </span>
                                                        <span
                                                            className="text-[12px] text-[#64748b] line-clamp-2 break-words"
                                                            title={entry.task?.title || undefined}
                                                        >
                                                            {entry.task?.title
                                                                || (entry.taskId ? '(Task unavailable)' : 'General work')}
                                                        </span>
                                                    </div>
                                                </td>
                                                <td className="text-center">
                                                    <div className="inline-flex flex-col items-center gap-1">
                                                        <span className="ent-badge ent-badge-neutral tabular-nums">
                                                            {Number(entry.hours).toFixed(2)}h
                                                        </span>
                                                        {canSeeBillable && entry.isBillable === false && (
                                                            <span className="text-[10.5px] text-[#64748b]">Non-billable</span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td>
                                                    <div className="flex flex-col gap-1.5">
                                                        <div className="flex items-center gap-2">
                                                            <Badge
                                                                variant={statusBadgeVariant(entry.status)}
                                                                className={`capitalize ${
                                                                    entry.status === 'submitted'
                                                                        ? '!bg-[#fff2e5] !text-[#c2410c]'
                                                                        : ''
                                                                }`}
                                                            >
                                                                {entry.status}
                                                            </Badge>
                                                            {entry.rejectionReason && (
                                                                <span className="text-[11.5px] text-[#be123c] truncate max-w-[160px]" title={entry.rejectionReason}>
                                                                    — {entry.rejectionReason}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="text-[#64748b] text-[12px] max-w-xs truncate" title={entry.description || undefined}>
                                                            {entry.description || '—'}
                                                        </div>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            {pagination.totalPages > 1 && (
                                <Pagination
                                    page={pagination.page}
                                    pageSize={pagination.limit}
                                    total={pagination.total}
                                    onPageChange={setPage}
                                />
                            )}
                        </>
                    )}
                </div>
            </div>

            <BulkTimeLogModal
                open={isLogModalOpen}
                onClose={() => {
                    setIsLogModalOpen(false);
                    fetchTimesheets();
                }}
            />

            <TimesheetDetailModal
                isOpen={!!detailEntry}
                onClose={() => setDetailEntry(null)}
                entry={detailEntry}
                onUpdated={() => {
                    setDetailEntry(null);
                    fetchTimesheets();
                }}
            />

            <Dialog
                isOpen={showRejectDialog}
                onClose={() => { setShowRejectDialog(false); setRejectReason(''); }}
                title="Reject timesheets"
                maxWidth="sm"
            >
                <div className="space-y-4">
                    <div className="flex items-start gap-2.5 p-3.5 bg-[#fdecec] rounded-xl text-[#be123c]">
                        <AlertCircle size={16} className="mt-0.5 shrink-0" />
                        <p className="text-[12.5px]">
                            You are about to reject <strong>{selectedIds.length}</strong> timesheet(s). Please provide a reason.
                        </p>
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">
                            Rejection reason <span className="text-[#e11d48]">*</span>
                        </label>
                        <textarea
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="Enter the reason for rejection…"
                            className="ent-textarea resize-none"
                            rows={4}
                            autoFocus
                        />
                    </div>
                    <div className="flex justify-end gap-2 pt-3 border-t border-slate-900/[0.06]">
                        <Button variant="secondary" onClick={() => { setShowRejectDialog(false); setRejectReason(''); }}>
                            Cancel
                        </Button>
                        <Button
                            variant="danger"
                            onClick={handleRejectConfirm}
                            disabled={!rejectReason.trim() || isProcessing}
                            isLoading={isProcessing}
                        >
                            <XCircle size={14} className="mr-1.5" /> Reject timesheets
                        </Button>
                    </div>
                </div>
            </Dialog>
        </PermissionGuard>
    );
}

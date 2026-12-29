'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

import { useEffect, useState } from 'react';
import { attendanceApi, Attendance } from '@/lib/api/attendance';
import { auth } from '@/lib/auth';
import { usePermission } from '@/hooks/usePermission';
import { ImportDialog } from '@/components/import-export/ImportDialog';
import PageHeader from '@/components/ui/PageHeader';
import api from '@/lib/api';

import { MapPin, Search, Calendar, Clock, User, Activity, LogOut, ChevronRight, LayoutGrid, Upload } from 'lucide-react';
import { formatDate, formatTime } from '@/lib/format';

function statusBadgeClass(status?: string): string {
    switch (status) {
        case 'present':
            return 'ent-badge-success';
        case 'late':
            return 'ent-badge-warning';
        default:
            return 'ent-badge-danger';
    }
}

function formatStatusLabel(status?: string): string {
    if (!status) return 'Unknown';
    return status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();
}

export default function AttendancePage() {
    const toast = useToast();
    const { can } = usePermission();
    const user = auth.getUser() as any;
    const isAdmin = user?.role === 'admin' || user?.role === 'hr_manager';
    const [activeTab, setActiveTab] = useState('my-attendance');
    const [showImport, setShowImport] = useState(false);

    const [todayStatus, setTodayStatus] = useState<any>(null);
    const [myHistory, setMyHistory] = useState<Attendance[]>([]);
    const [loading, setLoading] = useState(false);
    const [geoLoading, setGeoLoading] = useState(false);

    const [adminLogs, setAdminLogs] = useState<any[]>([]);
    const [filters, setFilters] = useState({ date: '', employeeName: '' });

    useEffect(() => {
        if (activeTab === 'my-attendance') {
            loadMyData();
        } else if (activeTab === 'admin-logs') {
            loadAdminData();
        }
    }, [activeTab]);

    const loadMyData = async () => {
        try {
            setLoading(true);
            const [status, history] = await Promise.all([
                attendanceApi.todayStatus(),
                attendanceApi.getMyAttendance()
            ]);
            setTodayStatus(status);
            setMyHistory(history);
        } catch (error) {
            console.error('Failed to load attendance:', error);
            toast.error('Failed to load attendance records');
        } finally {
            setLoading(false);
        }
    };

    const loadAdminData = async () => {
        try {
            setLoading(true);
            const logs = await attendanceApi.getAll(filters);
            setAdminLogs(logs);
        } catch (error) {
            console.error('Failed to load logs:', error);
            toast.error('Failed to load audit logs');
        } finally {
            setLoading(false);
        }
    };

    // Bulk import refreshes whichever ledger is on screen.
    const refreshActiveList = () => {
        if (activeTab === 'admin-logs') {
            loadAdminData();
        } else {
            loadMyData();
        }
    };

    const handleCheckIn = async () => {
        setGeoLoading(true);
        if (!navigator.geolocation) {
            toast.info('Geolocation is not supported in this browser');
            setGeoLoading(false);
            return;
        }

        navigator.geolocation.getCurrentPosition(async (position) => {
            try {
                await attendanceApi.checkIn({
                    latitude: position.coords.latitude,
                    longitude: position.coords.longitude
                });
                toast.success('Checked in successfully');
                loadMyData();
            } catch (error: any) {
                toast.error(error.response?.data?.error || 'Check-in failed');
            } finally {
                setGeoLoading(false);
            }
        }, (error) => {
            console.error('Geo Error:', error);
            toast.info('Location access is required for check-in');
            setGeoLoading(false);
        });
    };

    const handleCheckOut = async () => {
        try {
            await attendanceApi.checkOut();
            toast.success('Checked out successfully');
            loadMyData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Check-out failed');
        }
    };

    const renderMyAttendance = () => (
        <div className="space-y-5">
            {/* Operational Status Card */}
            <div className="ent-card ent-hero-tint p-6 md:p-8 flex flex-col items-center justify-center text-center">
                <div className="mb-6 space-y-2.5">
                    <div className="inline-flex items-center gap-2 text-[#64748b] text-[12px] font-medium">
                        <Calendar size={14} className="text-[#111827]" />
                        <span>Today&apos;s shift</span>
                    </div>
                    <h2 className="text-[22px] font-semibold text-[#0f172a] tracking-[-0.02em] leading-tight">
                        {formatDate(new Date(), { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                    </h2>
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-white/90 rounded-lg border border-slate-900/[0.08] shadow-sm">
                        <Clock size={14} className="text-[#111827]" />
                        <span className="text-[13px] font-semibold text-[#0f172a] tabular-nums">
                            {formatTime(new Date(), { hour: '2-digit', minute: '2-digit' })}
                        </span>
                    </div>
                </div>

                <div className="flex items-center justify-center">
                    {!todayStatus?.checkedIn ? (
                        <button
                            onClick={handleCheckIn}
                            disabled={geoLoading}
                            className="btn-primary h-10 px-6 text-[13px] gap-2"
                        >
                            <MapPin size={16} />
                            {geoLoading ? 'Verifying location…' : 'Check in'}
                        </button>
                    ) : !todayStatus?.checkedOut ? (
                        <button
                            onClick={handleCheckOut}
                            className="h-10 px-6 rounded-lg bg-[#be123c] hover:bg-[#9f1239] text-white font-medium text-[13px] inline-flex items-center gap-2 transition-colors shadow-[0_6px_16px_-4px_rgba(190,18,60,0.35)] whitespace-nowrap"
                        >
                            <LogOut size={16} />
                            Check out
                        </button>
                    ) : (
                        <div className="px-4 py-2 bg-[#e6f7ee] text-[#15803d] rounded-lg inline-flex items-center gap-2 text-[12.5px] font-medium">
                            <span className="w-2 h-2 rounded-full bg-[#16a34a]" aria-hidden="true" />
                            <span>Shift completed for today</span>
                        </div>
                    )}
                </div>

                {todayStatus?.checkedIn && (
                    <div className="mt-5 inline-flex flex-wrap items-center justify-center gap-3 text-[12px] font-medium text-[#475569] bg-white/85 border border-slate-900/[0.08] px-3.5 py-1.5 rounded-lg">
                        <span className="flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#16a34a]" aria-hidden="true" />
                            Session active
                        </span>
                        <span className="text-[#cbd5e1]">·</span>
                        <span className="tabular-nums">Checked in at {formatTime(todayStatus.checkInTime)}</span>
                    </div>
                )}
            </div>

            {/* Individual Ledger */}
            <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                    <h3 className="text-[13px] font-semibold text-[#334155] flex items-center gap-2">
                        <Activity size={14} className="text-[#64748b]" /> Recent attendance
                    </h3>
                </div>

                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Date</th>
                                    <th className="text-left">Check-in / Check-out</th>
                                    <th className="text-left">Duration</th>
                                    <th className="text-left">Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {myHistory.map((record) => (
                                    <tr key={record.id}>
                                        <td className="font-medium text-[#0f172a]">
                                            {formatDate(record.date, { month: 'short', day: 'numeric', year: 'numeric' })}
                                        </td>
                                        <td>
                                            <div className="flex items-center gap-2 text-[12.5px] text-[#475569] tabular-nums">
                                                <span className="px-2 py-0.5 bg-[#f8fafc] rounded-md border border-slate-900/[0.06]">
                                                    {record.checkIn ? formatTime(record.checkIn, { hour: '2-digit', minute: '2-digit' }) : '—'}
                                                </span>
                                                <ChevronRight size={12} className="text-[#94a3b8]" />
                                                <span className="px-2 py-0.5 bg-[#f8fafc] rounded-md border border-slate-900/[0.06]">
                                                    {record.checkOut ? formatTime(record.checkOut, { hour: '2-digit', minute: '2-digit' }) : 'Active'}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="text-[12px] text-[#64748b]">
                                            Auto-calculated
                                        </td>
                                        <td>
                                            <span className={`ent-badge ${statusBadgeClass(record.status)}`}>
                                                {formatStatusLabel(record.status)}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                                {myHistory.length === 0 && (
                                    <tr>
                                        <td colSpan={4} className="py-12 text-center text-[12.5px] text-[#64748b]">
                                            No attendance records found for this period.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile card layout (< md): same data as the table */}
                    <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Recent attendance">
                        {myHistory.map((record) => (
                            <li key={record.id} className="p-4 space-y-2">
                                <div className="flex items-center justify-between gap-3">
                                    <p className="text-[13px] font-semibold text-[#0f172a]">
                                        {formatDate(record.date, { month: 'short', day: 'numeric', year: 'numeric' })}
                                    </p>
                                    <span className={`ent-badge shrink-0 ${statusBadgeClass(record.status)}`}>
                                        {formatStatusLabel(record.status)}
                                    </span>
                                </div>
                                <div className="flex items-center gap-2 text-[12px] text-[#475569] tabular-nums">
                                    <span className="px-2 py-0.5 bg-[#f8fafc] rounded-md border border-slate-900/[0.06]">
                                        {record.checkIn ? formatTime(record.checkIn, { hour: '2-digit', minute: '2-digit' }) : '—'}
                                    </span>
                                    <ChevronRight size={12} className="text-[#94a3b8]" aria-hidden="true" />
                                    <span className="px-2 py-0.5 bg-[#f8fafc] rounded-md border border-slate-900/[0.06]">
                                        {record.checkOut ? formatTime(record.checkOut, { hour: '2-digit', minute: '2-digit' }) : 'Active'}
                                    </span>
                                </div>
                                <p className="text-[11.5px] text-[#64748b]">Duration: auto-calculated</p>
                            </li>
                        ))}
                        {myHistory.length === 0 && (
                            <li className="py-12 px-4 text-center text-[12.5px] text-[#64748b]">
                                No attendance records found for this period.
                            </li>
                        )}
                    </ul>
                </div>
            </div>
        </div>
    );

    const renderAdminLogs = () => (
        <div className="space-y-4">
            {/* Filters */}
            <div className="ent-card p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                <div className="ent-form-group">
                    <label className="ent-label">Date</label>
                    <input
                        type="date"
                        value={filters.date}
                        onChange={(e) => setFilters({ ...filters, date: e.target.value })}
                        className="ent-input h-9"
                    />
                </div>
                <div className="ent-form-group">
                    <label className="ent-label">Employee name</label>
                    <div className="relative">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" size={14} />
                        <input
                            type="text"
                            placeholder="Search employee…"
                            value={filters.employeeName}
                            onChange={(e) => setFilters({ ...filters, employeeName: e.target.value })}
                            className="ent-input h-9 pl-9 pr-3"
                        />
                    </div>
                </div>
                <button
                    onClick={loadAdminData}
                    className="btn-primary h-9 gap-2"
                >
                    <Activity size={14} /> Apply filters
                </button>
            </div>

            {/* Audit Ledger */}
            <div className="ent-card overflow-hidden">
                <div className="ent-table-container hidden md:block">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th className="text-left">Employee</th>
                                <th className="text-left">Date</th>
                                <th className="text-left">Check-in</th>
                                <th className="text-left">Check-out</th>
                                <th className="text-left">Status</th>
                                <th className="text-left">Notes</th>
                            </tr>
                        </thead>
                        <tbody>
                            {adminLogs.map((log: any) => (
                                <tr key={log.id}>
                                    <td>
                                        <div className="flex items-center gap-3">
                                            <div className="w-8 h-8 rounded-full bg-[#111827] flex items-center justify-center font-semibold text-[11px] text-white shrink-0">
                                                {log.employee?.firstName?.[0]}{log.employee?.lastName?.[0]}
                                            </div>
                                            <div>
                                                <div className="text-[13px] font-medium text-[#0f172a] leading-tight">
                                                    {log.employee?.firstName} {log.employee?.lastName}
                                                </div>
                                                <div className="text-[11.5px] text-[#64748b] mt-0.5">
                                                    {log.employee?.department?.name || 'General'}
                                                </div>
                                            </div>
                                        </div>
                                    </td>
                                    <td className="text-[12.5px] text-[#334155] tabular-nums">
                                        {formatDate(log.date, { month: 'short', day: 'numeric', year: 'numeric' })}
                                    </td>
                                    <td className="text-[12.5px] text-[#334155] tabular-nums">
                                        {log.checkIn ? formatTime(log.checkIn, { hour: '2-digit', minute: '2-digit' }) : '—'}
                                    </td>
                                    <td className="text-[12.5px] text-[#334155] tabular-nums">
                                        {log.checkOut ? formatTime(log.checkOut, { hour: '2-digit', minute: '2-digit' }) : '—'}
                                    </td>
                                    <td>
                                        <span className={`ent-badge ${statusBadgeClass(log.status)}`}>
                                            {formatStatusLabel(log.status)}
                                        </span>
                                    </td>
                                    <td className="text-[12px] text-[#64748b]">
                                        {log.notes || 'No notes added'}
                                    </td>
                                </tr>
                            ))}
                            {adminLogs.length === 0 && (
                                <tr>
                                    <td colSpan={6} className="py-16 text-center text-[12.5px] text-[#64748b]">
                                        No attendance logs match your filters.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>

                {/* Mobile card layout (< md): same data as the audit table */}
                <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Attendance audit logs">
                    {adminLogs.map((log: any) => (
                        <li key={log.id} className="p-4 space-y-2.5">
                            <div className="flex items-center justify-between gap-3">
                                <div className="flex items-center gap-3 min-w-0">
                                    <div className="w-8 h-8 rounded-full bg-[#111827] flex items-center justify-center font-semibold text-[11px] text-white shrink-0" aria-hidden="true">
                                        {log.employee?.firstName?.[0]}{log.employee?.lastName?.[0]}
                                    </div>
                                    <div className="min-w-0">
                                        <p className="text-[13px] font-medium text-[#0f172a] truncate">{log.employee?.firstName} {log.employee?.lastName}</p>
                                        <p className="text-[11.5px] text-[#64748b] truncate">{log.employee?.department?.name || 'General'}</p>
                                    </div>
                                </div>
                                <span className={`ent-badge shrink-0 ${statusBadgeClass(log.status)}`}>
                                    {formatStatusLabel(log.status)}
                                </span>
                            </div>
                            <dl className="grid grid-cols-3 gap-x-3 gap-y-1 text-[12px]">
                                <div>
                                    <dt className="text-[11px] font-medium text-[#64748b]">Date</dt>
                                    <dd className="text-[#0f172a] tabular-nums">{formatDate(log.date, { month: 'short', day: 'numeric' })}</dd>
                                </div>
                                <div>
                                    <dt className="text-[11px] font-medium text-[#64748b]">In</dt>
                                    <dd className="text-[#334155] tabular-nums">{log.checkIn ? formatTime(log.checkIn, { hour: '2-digit', minute: '2-digit' }) : '—'}</dd>
                                </div>
                                <div>
                                    <dt className="text-[11px] font-medium text-[#64748b]">Out</dt>
                                    <dd className="text-[#334155] tabular-nums">{log.checkOut ? formatTime(log.checkOut, { hour: '2-digit', minute: '2-digit' }) : '—'}</dd>
                                </div>
                            </dl>
                            <p className="text-[11.5px] text-[#64748b] border-t border-slate-900/[0.05] pt-2">{log.notes || 'No notes added'}</p>
                        </li>
                    ))}
                    {adminLogs.length === 0 && (
                        <li className="py-14 px-4 text-center text-[12.5px] text-[#64748b]">
                            No attendance logs match your filters.
                        </li>
                    )}
                </ul>
            </div>
        </div>
    );

    const activeLabel = activeTab === 'my-attendance' ? 'My attendance' : 'Audit logs';

    return (
        <div className="max-w-6xl mx-auto space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Attendance records"
                subtitle={`Daily check-ins and team attendance · ${activeLabel}`}
                icon={Activity}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        {can('Attendance', 'create') && (
                            <button
                                type="button"
                                onClick={() => setShowImport(true)}
                                className="btn-secondary h-9 gap-1.5 shrink-0 whitespace-nowrap"
                            >
                                <Upload size={14} aria-hidden="true" /> Import
                            </button>
                        )}
                        <div className="ent-seg-tabs" role="tablist" aria-label="Attendance views">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === 'my-attendance'}
                                data-active={activeTab === 'my-attendance' ? 'true' : 'false'}
                                onClick={() => setActiveTab('my-attendance')}
                                className="ent-seg-tab inline-flex items-center gap-1.5"
                            >
                                <User size={13} /> My attendance
                            </button>
                            {isAdmin && (
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={activeTab === 'admin-logs'}
                                    data-active={activeTab === 'admin-logs' ? 'true' : 'false'}
                                    onClick={() => setActiveTab('admin-logs')}
                                    className="ent-seg-tab inline-flex items-center gap-1.5"
                                >
                                    <LayoutGrid size={13} /> Audit logs
                                </button>
                            )}
                            {isAdmin && (
                                <button
                                    type="button"
                                    onClick={() => window.location.href = '/hrms/attendance/register'}
                                    className="ent-seg-tab inline-flex items-center gap-1.5"
                                >
                                    <Calendar size={13} /> Muster roll
                                </button>
                            )}
                        </div>
                    </div>
                }
            />

            {loading && !geoLoading && (
                <div className="ent-card py-16 flex flex-col items-center justify-center">
                    <LoadingSpinner size="lg" />
                    <p className="mt-3 text-[12.5px] font-medium text-[#64748b]">Loading attendance records…</p>
                </div>
            )}

            {!loading && (
                <div className="animate-fade-in">
                    {activeTab === 'my-attendance' ? renderMyAttendance() : renderAdminLogs()}
                </div>
            )}

            <ImportDialog
                isOpen={showImport}
                onClose={() => setShowImport(false)}
                title="Import Attendance"
                description="Upload a CSV of attendance entries. Rows that fail validation are listed; successfully imported rows are kept."
                template={{
                    label: 'Template',
                    filename: 'attendance_import_template.csv',
                    request: () => api.get('/bulk-import/templates/attendance', { responseType: 'blob' }),
                }}
                upload={(file) => {
                    const formData = new FormData();
                    formData.append('file', file);
                    return api.post('/bulk-import/attendance', formData);
                }}
                onSuccess={(outcome) => {
                    if (outcome.successCount > 0) refreshActiveList();
                }}
            />
        </div>
    );
}

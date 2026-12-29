'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useEffect, useState } from 'react';
import { attendanceApi } from '@/lib/api/attendance';
import api from '@/lib/api';
import {
    CalendarDays,
    Info,
    RefreshCw,
    Save,
    Search,
    Trash2,
    Users,
    Zap,
    AlertCircle
} from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { Dialog } from '@/components/ui/Dialog';
import { ExportButton } from '@/components/import-export/ExportButton';
import { ErrorState } from '@/components/ui/ErrorState';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';
import { PermissionGuard } from '@/components/PermissionGuard';
import { formatDate } from '@/lib/format';

export default function AttendanceRegisterPage() {
    const toast = useToast();
    const { can, user } = usePermission();

    const [month, setMonth] = useState(new Date().getMonth() + 1);
    const [year, setYear] = useState(new Date().getFullYear());
    const [matrix, setMatrix] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [offDays, setOffDays] = useState<string[]>([]);
    const [daysInMonth, setDaysInMonth] = useState(31);
    const [departments, setDepartments] = useState<any[]>([]);
    const [selectedDept, setSelectedDept] = useState('all');
    const [loadError, setLoadError] = useState<string | null>(null);

    // Bulk Mark State
    const [showBulkModal, setShowBulkModal] = useState(false);
    const [bulkStart, setBulkStart] = useState('');
    const [bulkEnd, setBulkEnd] = useState('');
    const [bulkStatus, setBulkStatus] = useState('present');
    const [bulkCheckIn, setBulkCheckIn] = useState('09:00');
    const [bulkCheckOut, setBulkCheckOut] = useState('18:00');
    const [skipOffDays, setSkipOffDays] = useState(true);

    // Local changes to be saved
    const [pendingChanges, setPendingChanges] = useState<Record<string, any>>({});

    useEffect(() => {
        loadBaseData();
    }, []);

    useEffect(() => {
        loadRegister();
    }, [month, year, selectedDept]);

    const loadBaseData = async () => {
        try {
            const [deptRes] = await Promise.all([
                api.get('/departments')
            ]);
            setDepartments(deptRes.data);
        } catch {
            console.error('Failed to load departments');
        }
    };

    const loadRegister = async () => {
        try {
            setLoading(true);
            setLoadError(null);
            const data = await attendanceApi.getMusterRoll(month, year, selectedDept);
            setMatrix(data.matrix);
            setDaysInMonth(data.meta.daysInMonth);
            if (data.meta.offDays) {
                setOffDays(data.meta.offDays.split(',').map((s: string) => s.trim()));
            }
            setPendingChanges({});
        } catch (error: any) {
            console.error('Failed to load register:', error);
            setLoadError(error?.response?.data?.error || 'Failed to load muster roll');
        } finally {
            setLoading(false);
        }
    };

    const handleStatusChange = (employeeId: string, day: number, status: string | null, checkIn?: string, checkOut?: string) => {
        const key = `${employeeId}-${day}`;
        const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

        if (status === null) {
            setPendingChanges(prev => ({
                ...prev,
                [key]: { employeeId, date: dateStr, delete: true }
            }));
            return;
        }

        const change: any = { employeeId, date: dateStr, status };
        if (checkIn) change.checkIn = `${dateStr}T${checkIn}:00`;
        if (checkOut) change.checkOut = `${dateStr}T${checkOut}:00`;
        setPendingChanges(prev => ({
            ...prev,
            [key]: change
        }));
    };

    const handleSave = async () => {
        const changes = Object.values(pendingChanges);
        if (changes.length === 0) return;

        try {
            setSaving(true);

            // Separate deletes and marks
            const toDelete = changes.filter(c => c.delete);
            const toUpdate = changes.filter(c => !c.delete);

            const promises = [];
            if (toDelete.length > 0) {
                promises.push(...toDelete.map(d => attendanceApi.deleteRecord(d.employeeId, d.date)));
            }
            if (toUpdate.length > 0) {
                promises.push(attendanceApi.manualMark(toUpdate));
            }

            await Promise.all(promises);
            toast.success('Attendance records saved');
            loadRegister();
        } catch (error: any) {
            console.error('Save failed:', error);
            toast.error(error.response?.data?.error || 'Failed to save attendance records');
        } finally {
            setSaving(false);
        }
    };

    const handleBulkMark = () => {
        if (!bulkStart || !bulkEnd) {
            toast.error('Please select both start and end dates');
            return;
        }

        const start = new Date(bulkStart);
        const end = new Date(bulkEnd);

        if (start > end) {
            toast.error('End date must be after start date');
            return;
        }

        const newChanges = { ...pendingChanges };
        let count = 0;

        // Apply to all filtered employees
        matrix.filter(row =>
            `${row.employee.firstName} ${row.employee.lastName}`.toLowerCase().includes(searchTerm.toLowerCase()) ||
            row.employee.employeeId.toLowerCase().includes(searchTerm.toLowerCase())
        ).forEach(emp => {
            const current = new Date(start);
            while (current <= end) {
                if (current.getMonth() + 1 !== month || current.getFullYear() !== year) {
                    current.setDate(current.getDate() + 1);
                    continue;
                }

                const day = current.getDate();
                const dayName = formatDate(current, { weekday: 'long' });
                const isOff = offDays.includes(dayName);

                if (skipOffDays && isOff) {
                    current.setDate(current.getDate() + 1);
                    continue;
                }

                const key = `${emp.employee.id}-${day}`;
                const y = current.getFullYear();
                const m = String(current.getMonth() + 1).padStart(2, '0');
                const d = String(current.getDate()).padStart(2, '0');
                const dateStr = `${y}-${m}-${d}`;

                const checkInISO = bulkCheckIn ? `${dateStr}T${bulkCheckIn}:00` : null;
                const checkOutISO = bulkCheckOut ? `${dateStr}T${bulkCheckOut}:00` : null;

                newChanges[key] = {
                    employeeId: emp.employee.id,
                    date: dateStr,
                    status: bulkStatus,
                    checkIn: checkInISO,
                    checkOut: checkOutISO
                };
                count++;

                current.setDate(current.getDate() + 1);
            }
        });

        setPendingChanges(newChanges);
        setShowBulkModal(false);
        toast.info(`Staged ${count} entries. Click Save changes to apply.`);
    };

    const isOffDay = (day: number) => {
        const date = new Date(year, month - 1, day);
        const dayName = formatDate(date, { weekday: 'long' });
        return offDays.includes(dayName);
    };

    const renderCell = (row: any, day: number) => {
        const key = `${row.employee.id}-${day}`;
        const pending = pendingChanges[key];
        const record = pending || row.attendance[day];

        const formatTimeStr = (dt: string) => {
            if (!dt) return '';
            const d = new Date(dt);
            return isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        };

        const checkInTime = record?.checkIn ? formatTimeStr(record.checkIn) : '';
        const checkOutTime = record?.checkOut ? formatTimeStr(record.checkOut) : '';

        if (pending?.delete) {
            return (
                <div className="w-full h-8 flex items-center justify-center relative group">
                    <button
                        onClick={() => handleStatusChange(row.employee.id, day, 'present')}
                        className="text-[10px] font-medium text-[#be123c] bg-[#fdecec] rounded-md px-2 py-0.5"
                    >
                        Delete
                    </button>
                </div>
            );
        }

        const status = record?.status;
        const isOnLeaveButPresent = record?.onLeaveButPresent;
        const isHalfDayLeave = (status === 'leave' || status === 'on-leave') && (record?.durationType === 'half' || record?.durationType === 'first_half' || record?.durationType === 'second_half');
        const effectiveStatus = isHalfDayLeave ? 'half-day' : status;
        const isOff = isOffDay(day);

        const getCellStyles = () => {
            if (isOnLeaveButPresent) return 'bg-[#f1ebff] text-[#6d28d9] border-transparent font-medium ring-2 ring-[#7c3aed]/30';
            if (effectiveStatus === 'present') return 'bg-[#e6f7ee] text-[#15803d] border-transparent font-medium';
            if (effectiveStatus === 'absent') return 'bg-[#fdecec] text-[#be123c] border-transparent font-medium';
            if (effectiveStatus === 'holiday') return 'bg-[#f1ebff] text-[#6d28d9] border-transparent font-medium';
            if (effectiveStatus === 'leave') return 'bg-[#e8f2ff] text-[#1d4ed8] border-transparent font-medium';
            if (effectiveStatus === 'late') return 'bg-[#fff2e5] text-[#c2410c] border-transparent font-medium';
            if (effectiveStatus === 'half-day') return 'bg-[#fff2e5] text-[#c2410c] border-transparent font-medium';
            if (isOff) return 'bg-[#eef2f6] text-[#64748b] border-transparent';
            return 'bg-[#f8fafc] text-[#64748b] border-transparent';
        };

        const isReadonly = effectiveStatus === 'holiday' || effectiveStatus === 'leave' || (!can('Attendance', 'update') && !can('Attendance', 'create')) || isOnLeaveButPresent;

        if (isReadonly || isHalfDayLeave) {
            const label = isOnLeaveButPresent ? 'P'
                : isHalfDayLeave ? 'HD'
                    : effectiveStatus === 'leave' ? 'OL'
                        : effectiveStatus === 'holiday' ? 'H'
                            : isOff ? 'Off' : 'Off';
            return (
                <div className={`w-full h-8 flex items-center justify-center rounded-lg text-[11px] text-center select-none ${getCellStyles()}`}>
                    {label}
                </div>
            );
        }

        return (
            <div className="group relative w-full">
                <CustomSelect
                    value={status || ''}
                    onChange={(val) => handleStatusChange(row.employee.id, day, val, checkInTime, checkOutTime)}
                    options={[
                        { label: 'Pres', value: 'present' },
                        { label: 'Abs', value: 'absent' },
                        { label: 'Late', value: 'late' },
                        { label: 'Half', value: 'half-day' },
                        { label: 'Leave', value: 'leave' },
                        { label: 'Hol', value: 'holiday' }
                    ]}
                    className={`w-full min-w-[78px] rounded-lg text-[11px] h-8 ${getCellStyles()}`}
                    placeholder={isOff ? 'Off' : 'Abs'}
                    portal={true}
                />
                {(status === 'present' || status === 'late') && (
                    <div className="flex gap-0.5 mt-1 px-0.5">
                        <input
                            key={`ci-${key}-${checkInTime}`}
                            type="time"
                            defaultValue={checkInTime}
                            onChange={(e) => handleStatusChange(row.employee.id, day, status, e.target.value, checkOutTime)}
                            className="w-full text-[9px] text-[#64748b] bg-white/80 border border-slate-900/[0.08] rounded-md px-1 py-0.5 focus:outline-none focus:border-[#111827]"
                            onClick={(e) => e.stopPropagation()}
                        />
                        <input
                            key={`co-${key}-${checkOutTime}`}
                            type="time"
                            defaultValue={checkOutTime}
                            onChange={(e) => handleStatusChange(row.employee.id, day, status, checkInTime, e.target.value)}
                            className="w-full text-[9px] text-[#64748b] bg-white/80 border border-slate-900/[0.08] rounded-md px-1 py-0.5 focus:outline-none focus:border-[#111827]"
                            onClick={(e) => e.stopPropagation()}
                        />
                    </div>
                )}
                {status && status !== 'holiday' && status !== 'leave' && (
                    <button
                        onClick={async () => {
                            if (pending) {
                                const newPending = { ...pendingChanges };
                                delete newPending[key];
                                setPendingChanges(newPending);
                            } else {
                                handleStatusChange(row.employee.id, day, null);
                            }
                        }}
                        className="absolute -top-1 -right-1 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 bg-[#be123c] text-white rounded-md p-0.5 shadow-sm z-50 transition-all"
                        title="Clear entry"
                        aria-label="Clear entry"
                    >
                        <Trash2 size={9} />
                    </button>
                )}
            </div>
        );
    };

    if (user && !can('Attendance', 'read')) return <AccessDenied />;
    if (loading && matrix.length === 0) return <LoadingSpinner />;

    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const filteredMatrix = matrix.filter(row =>
        `${row.employee.firstName} ${row.employee.lastName}`.toLowerCase().includes(searchTerm.toLowerCase()) ||
        row.employee.employeeId.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const pendingCount = Object.keys(pendingChanges).length;

    return (
        <div className="flex flex-col gap-4 h-[calc(100vh-100px)] animate-fade-in relative">
            <div className="ent-page-header-container !mb-0 !p-4 flex flex-wrap justify-between items-center gap-3">
                <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-3">
                        <div className="ent-icon-box">
                            <CalendarDays className="w-5 h-5" />
                        </div>
                        <div>
                            <h2 className="ent-page-title">Muster roll</h2>
                            <p className="ent-page-subtitle">Monthly attendance register and reconciliation</p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        <div className="min-w-[136px]">
                            <CustomSelect
                                value={String(month)}
                                onChange={(val) => setMonth(parseInt(val, 10))}
                                options={monthNames.map((m, i) => ({ label: m, value: String(i + 1) }))}
                                searchable={false}
                            />
                        </div>
                        <input
                            type="number"
                            value={year}
                            onChange={(e) => setYear(parseInt(e.target.value, 10) || new Date().getFullYear())}
                            className="ent-input w-20 h-9 text-[12.5px] font-medium text-[#0f172a] tabular-nums"
                            aria-label="Select year"
                        />
                    </div>

                    <div className="hidden lg:flex items-center gap-2 min-w-[180px]">
                        <Users size={14} className="text-[#64748b]" />
                        <CustomSelect
                            value={selectedDept}
                            onChange={setSelectedDept}
                            options={[
                                { label: 'All departments', value: 'all' },
                                ...departments.map(d => ({ label: d.name, value: d.id })),
                            ]}
                            className="w-full"
                        />
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#64748b] pointer-events-none" />
                        <input
                            type="text"
                            placeholder="Find employee…"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="ent-input pl-9 pr-4 h-9 w-48 text-[12.5px]"
                        />
                    </div>

                    {can('Attendance', 'read') && (
                        <ExportButton
                            label="Export"
                            filename={`attendance-register_${year}-${String(month).padStart(2, '0')}.csv`}
                            request={() => attendanceApi.downloadRegisterCsv(month, year, selectedDept === 'all' ? undefined : selectedDept)}
                        />
                    )}

                    <button
                        onClick={() => setShowBulkModal(true)}
                        className="btn-secondary h-9 px-3.5 text-[12px] gap-1.5"
                    >
                        <Zap size={13} />
                        <span>Bulk mark</span>
                    </button>

                    <PermissionGuard module="Attendance" action="update">
                        <div className="flex items-center gap-2">
                            {pendingCount > 0 && (
                                <button
                                    onClick={() => setPendingChanges({})}
                                    className="btn-secondary h-9 px-3 text-[12px] text-[#be123c]"
                                >
                                    Discard
                                </button>
                            )}
                            <button
                                onClick={handleSave}
                                disabled={saving || pendingCount === 0}
                                className="btn-primary h-9 px-4 text-[12px] gap-1.5"
                            >
                                {saving ? <RefreshCw size={13} className="animate-spin" /> : <Save size={13} />}
                                <span>{saving ? 'Saving…' : `Save changes (${pendingCount})`}</span>
                            </button>
                        </div>
                    </PermissionGuard>
                </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
                <MicroBentoCard
                    label="Employees in register"
                    value={matrix.length}
                    sublabel={`${filteredMatrix.length} shown in current view`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Month days"
                    value={daysInMonth}
                    sublabel={`${monthNames[month - 1]} ${year}`}
                />
                <MicroBentoCard
                    label="Weekly off days"
                    value={offDays.length}
                    sublabel={offDays.length > 0 ? offDays.join(', ') : 'No weekly off days'}
                />
                <MicroBentoCard
                    label="Unsaved changes"
                    value={pendingCount}
                    sublabel={pendingCount > 0 ? 'Click Save changes to apply' : 'All attendance synced'}
                    badge={pendingCount > 0 ? 'Draft edits' : undefined}
                    badgeTone="warning"
                    highlight={pendingCount > 0}
                />
            </div>

            {loadError && (
                <ErrorState
                    title="Failed to load muster roll"
                    message={loadError}
                    onRetry={loadRegister}
                />
            )}

            {/* Matrix View */}
            <div className="ent-card overflow-hidden flex-grow relative">
                {loading && (
                    <div className="absolute inset-0 bg-white/90 z-[60] flex flex-col items-center justify-center gap-3">
                        <LoadingSpinner />
                        <span className="text-[12.5px] font-medium text-[#475569]">Loading attendance matrix…</span>
                    </div>
                )}

                <div className="overflow-auto h-full scrollbar-thin scrollbar-thumb-slate-200">
                    <table className="w-full border-separate border-spacing-0">
                        <thead className="sticky top-0 z-40">
                            <tr className="bg-white/95">
                                <th className="p-3.5 text-left text-[11.5px] font-medium text-[#64748b] sticky left-0 bg-white/95 border-b border-r border-slate-900/[0.06] z-50 w-64">
                                    Employee
                                </th>
                                <th className="p-3.5 text-center text-[11.5px] font-medium text-[#64748b] sticky left-64 bg-white/95 border-b border-r border-slate-900/[0.06] z-50 w-36">
                                    Summary
                                </th>
                                {Array.from({ length: daysInMonth }, (_, i) => i + 1).map(day => {
                                    const isOff = isOffDay(day);
                                    const date = new Date(year, month - 1, day);
                                    const dayName = formatDate(date, { weekday: 'short' });

                                    return (
                                        <th key={day} className={`p-1.5 border-b border-r border-slate-900/[0.05] last:border-r-0 min-w-[40px] ${isOff ? 'bg-[#f8fafc]' : ''}`}>
                                            <div className="flex flex-col items-center py-0.5">
                                                <span className={`text-[10.5px] font-medium leading-none ${isOff ? 'text-[#be123c]' : 'text-[#64748b]'}`}>
                                                    {dayName}
                                                </span>
                                                <span className="text-[13px] font-semibold text-[#0f172a] mt-1 tabular-nums">
                                                    {day}
                                                </span>
                                            </div>
                                        </th>
                                    );
                                })}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-900/[0.05]">
                            {filteredMatrix.map(row => (
                                <tr key={row.employee.id} className="hover:bg-white/75 transition-colors group">
                                    <td className="p-2.5 whitespace-nowrap sticky left-0 bg-white/[0.94] group-hover:bg-white z-30 border-r border-slate-900/[0.06]">
                                        <div className="flex items-center gap-2.5">
                                            <div className="h-8 w-8 rounded-full bg-[#111827] flex items-center justify-center text-white text-[11px] font-semibold shrink-0">
                                                {row.employee.firstName[0]}{row.employee.lastName[0]}
                                            </div>
                                            <div className="min-w-0">
                                                <div className="text-[12.5px] font-medium text-[#0f172a] truncate leading-tight">
                                                    {row.employee.firstName} {row.employee.lastName}
                                                </div>
                                                <div className="text-[11px] text-[#64748b] flex items-center gap-1.5 mt-0.5">
                                                    <span className="font-mono">{row.employee.employeeId}</span>
                                                    <span>·</span>
                                                    <span className="truncate max-w-[80px]">{row.employee.department?.name || 'General'}</span>
                                                </div>
                                            </div>
                                        </div>
                                    </td>
                                    <td className="p-2 whitespace-nowrap sticky left-64 bg-white/[0.94] group-hover:bg-white z-30 border-r border-slate-900/[0.06]">
                                        {(() => {
                                            const today = new Date();
                                            today.setHours(23, 59, 59, 999);

                                            const stats = Object.entries(row.attendance).reduce((acc: any, [day, r]: [string, any]) => {
                                                const date = new Date(year, month - 1, parseInt(day));
                                                if (date > today) return acc;

                                                if (r.status === 'present' || r.status === 'late') acc.present++;
                                                if (r.status === 'holiday') acc.holiday++;
                                                if (r.status === 'leave') {
                                                    if (r.isPaid) acc.paidLeave++;
                                                    else acc.unpaidLeave++;
                                                }
                                                if (r.status === 'half-day') acc.halfDay++;
                                                return acc;
                                            }, { present: 0, holiday: 0, paidLeave: 0, unpaidLeave: 0, halfDay: 0, weekend: 0 });

                                            for (let d = 1; d <= daysInMonth; d++) {
                                                const date = new Date(year, month - 1, d);
                                                if (date > today) break;
                                                const dayName = formatDate(date, { weekday: 'long' });
                                                if (offDays.includes(dayName) && !row.attendance[d]) {
                                                    stats.weekend++;
                                                }
                                            }

                                            const totalPaid = stats.present + stats.holiday + stats.weekend + stats.paidLeave + (stats.halfDay * 0.5);

                                            return (
                                                <div className="flex flex-col items-center">
                                                    <div className="text-[12px] font-semibold text-[#0f172a] tabular-nums">{totalPaid} <span className="text-[11px] font-normal text-[#64748b]">days</span></div>
                                                    <div className="flex gap-1 mt-1 tabular-nums">
                                                        <span title="Present" className="text-[10px] font-medium bg-[#e6f7ee] text-[#15803d] px-1.5 py-0.5 rounded-md">P:{stats.present}</span>
                                                        <span title="Off/Holiday" className="text-[10px] font-medium bg-[#f1ebff] text-[#6d28d9] px-1.5 py-0.5 rounded-md">O:{stats.weekend + stats.holiday}</span>
                                                        <span title="Paid Leave" className="text-[10px] font-medium bg-[#e8f2ff] text-[#1d4ed8] px-1.5 py-0.5 rounded-md">L:{stats.paidLeave}</span>
                                                    </div>
                                                </div>
                                            );
                                        })()}
                                    </td>
                                    {Array.from({ length: daysInMonth }, (_, i) => i + 1).map(day => (
                                        <td key={day} className={`p-1 border-r border-slate-900/[0.04] last:border-r-0 ${isOffDay(day) ? 'bg-[#f8fafc]/60' : ''}`}>
                                            {renderCell(row, day)}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Legend */}
            <div className="ent-card p-3.5 flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5 pr-3 border-r border-slate-900/[0.08] text-[12px] font-medium text-[#64748b]">
                    <Info className="w-3.5 h-3.5" />
                    <span>Legend</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-medium">
                    <span className="ent-badge ent-badge-success">Present</span>
                    <span className="ent-badge ent-badge-danger">Absent</span>
                    <span className="ent-badge ent-badge-warning">Late / Half-day</span>
                    <span className="ent-badge ent-badge-info">Leave</span>
                    <span className="ent-badge ent-badge-lavender">Holiday / Present on leave</span>
                    <span className="ent-badge ent-badge-neutral">Weekly off</span>
                </div>
            </div>

            {/* Bulk Mark Modal */}
            <Dialog
                isOpen={showBulkModal}
                onClose={() => setShowBulkModal(false)}
                title="Bulk mark attendance"
                maxWidth="md"
            >
                <div className="space-y-4">
                    <div className="flex items-start gap-2.5 bg-[#fff2e5] p-3 rounded-xl text-[#c2410c] text-[12px]">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <p>
                            Changes will apply to the currently filtered employees.
                        </p>
                    </div>

                    <div className="grid grid-cols-2 gap-3.5">
                        <div className="ent-form-group">
                            <label className="ent-label">Start date</label>
                            <input
                                type="date"
                                value={bulkStart}
                                onChange={(e) => setBulkStart(e.target.value)}
                                className="ent-input h-10"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">End date</label>
                            <input
                                type="date"
                                value={bulkEnd}
                                onChange={(e) => setBulkEnd(e.target.value)}
                                className="ent-input h-10"
                            />
                        </div>
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Status</label>
                        <CustomSelect
                            value={bulkStatus}
                            onChange={setBulkStatus}
                            options={[
                                { label: 'Present', value: 'present' },
                                { label: 'Absent', value: 'absent' },
                                { label: 'Late', value: 'late' },
                                { label: 'Half day', value: 'half-day' },
                            ]}
                            className="w-full"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3.5">
                        <div className="ent-form-group">
                            <label className="ent-label">Check-in time</label>
                            <input
                                type="time"
                                value={bulkCheckIn}
                                onChange={(e) => setBulkCheckIn(e.target.value)}
                                className="ent-input h-10"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Check-out time</label>
                            <input
                                type="time"
                                value={bulkCheckOut}
                                onChange={(e) => setBulkCheckOut(e.target.value)}
                                className="ent-input h-10"
                            />
                        </div>
                    </div>

                    <label className="flex items-center gap-2.5 pt-2 border-t border-slate-900/[0.06] cursor-pointer select-none">
                        <input
                            type="checkbox"
                            id="skipOffDays"
                            checked={skipOffDays}
                            onChange={(e) => setSkipOffDays(e.target.checked)}
                            className="w-4 h-4 rounded border-slate-300 text-[#111827]"
                        />
                        <span className="text-[12.5px] font-medium text-[#334155]">
                            Skip company off-days (recommended)
                        </span>
                    </label>

                    <div className="flex justify-end gap-2 pt-3 border-t border-slate-900/[0.06]">
                        <button
                            type="button"
                            onClick={() => setShowBulkModal(false)}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button
                            onClick={handleBulkMark}
                            className="btn-primary"
                        >
                            Stage batch changes
                        </button>
                    </div>
                </div>
            </Dialog>
        </div>
    );
}

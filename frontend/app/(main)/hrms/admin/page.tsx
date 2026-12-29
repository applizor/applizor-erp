'use client';

import { useEffect, useMemo, useState } from 'react';
import { attendanceApi, holidaysApi, rostersApi } from '@/lib/api/attendance';
import api from '@/lib/api'; // For employees
import { departmentsApi, positionsApi, Department, Position } from '@/lib/api/hrms';
import { Calendar, ChevronLeft, ChevronRight, Filter, Users, X, Loader2, Trash2, Search } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';
import { ExportButton } from '@/components/import-export/ExportButton';
import { ErrorState } from '@/components/ui/ErrorState';
import { Dialog } from '@/components/ui/Dialog';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { useConfirm } from '@/context/ConfirmationContext';
import { formatDate as formatDisplayDate } from '@/lib/format';

interface Employee {
    id: string;
    firstName: string;
    lastName: string;
    departmentId?: string | null;
    positionId?: string | null;
    department?: { id?: string; name: string } | null;
    position?: { id?: string; title: string } | null;
    employeeId: string;
    status?: string;
}

interface AttendanceRecord {
    id: string;
    date: string;
    status: string;
    checkIn?: string;
    checkOut?: string;
    employeeId: string;
}

export default function AdminAttendancePage() {
    const toast = useToast();
    const { confirm } = useConfirm();
    const { can, user } = usePermission();
    const [employees, setEmployees] = useState<Employee[]>([]);
    const [attendanceMap, setAttendanceMap] = useState<Record<string, Record<string, AttendanceRecord>>>({});
    const [holidays, setHolidays] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
    const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
    const [offDays, setOffDays] = useState<string[]>([]);
    const [showMarkModal, setShowMarkModal] = useState(false);
    const [marking, setMarking] = useState(false);
    const [showFilters, setShowFilters] = useState(true);
    const [departments, setDepartments] = useState<Department[]>([]);
    const [positions, setPositions] = useState<Position[]>([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [filterDepartment, setFilterDepartment] = useState('');
    const [filterPosition, setFilterPosition] = useState('');
    const [filterEmpStatus, setFilterEmpStatus] = useState('active');
    const [filterAttStatus, setFilterAttStatus] = useState('');
    const [manualData, setManualData] = useState<any>({
        employeeId: '',
        dateRange: { start: new Date().toISOString().split('T')[0], end: new Date().toISOString().split('T')[0] },
        status: 'present',
        checkInTime: '09:00',
        checkOutTime: '18:00',
        notes: '',
        skipOffDays: true,
        leaveType: '',
        durationType: '',
        isPaid: true
    });

    const formatDate = (date: Date | string) => {
        if (typeof date === 'string') {
            return date.split('T')[0];
        }
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    useEffect(() => {
        loadData();
    }, [selectedMonth, selectedYear]);

    useEffect(() => {
        if (!filterDepartment) {
            positionsApi.getAll().then(setPositions).catch(() => setPositions([]));
            return;
        }
        positionsApi.getAll(filterDepartment).then(setPositions).catch(() => setPositions([]));
        setFilterPosition('');
    }, [filterDepartment]);

    const loadData = async () => {
        try {
            setLoading(true);
            setLoadError(null);

            const startDate = new Date(selectedYear, selectedMonth, 1);
            const endDate = new Date(selectedYear, selectedMonth + 1, 0);

            const [empRes, attRes, rosterRes, holidayRes, companyRes, deptRes] = await Promise.all([
                api.get('/employees'),
                attendanceApi.getMusterRoll(selectedMonth + 1, selectedYear),
                rostersApi.getRoster(formatDate(startDate), formatDate(endDate)),
                holidaysApi.getAll(selectedYear),
                api.get('/company'),
                departmentsApi.getAll().catch(() => []),
            ]);

            setEmployees(empRes.data);
            setDepartments(Array.isArray(deptRes) ? deptRes : []);
            setHolidays(holidayRes as any[]);

            if (companyRes.data?.company?.offDays) {
                setOffDays(companyRes.data.company.offDays.split(',').map((s: string) => s.trim()));
            }

            const map: Record<string, Record<string, any>> = {};
            const holidaysData = holidayRes as any[];
            const roster = rosterRes as any[];
            const matrix = (attRes as any).matrix || [];

            matrix.forEach((entry: any) => {
                const empId = entry.employee.id;
                if (!map[empId]) map[empId] = {};
                Object.entries(entry.attendance).forEach(([dayStr, data]: [string, any]) => {
                    const day = parseInt(dayStr);
                    const dateKey = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                    map[empId][dateKey] = { ...data, source: 'matrix' };
                });
            });

            roster.forEach((entry: any) => {
                const empId = entry.employeeId;
                if (!map[empId]) map[empId] = {};
                const dateKey = formatDate(entry.date);
                const existing = map[empId][dateKey];

                const dateObj = new Date(entry.date);
                const isOff = offDays.includes(formatDisplayDate(dateObj, { weekday: 'long' }));

                if (existing && existing.status && existing.status !== 'absent' && existing.status !== 'unknown' && existing.status !== '') {
                    map[empId][dateKey] = {
                        ...existing,
                        shiftName: entry.shift?.name,
                        leaveType: entry.shift?.name?.replace('Leave: ', '')
                    };
                    return;
                }

                let status = existing?.status || '';
                if (entry.isLeave) {
                    status = 'on-leave';
                } else {
                    if (existing?.checkIn) {
                        const shiftStart = new Date(`${dateKey}T${entry.shift.startTime}`);
                        const checkIn = new Date(existing.checkIn);
                        shiftStart.setMinutes(shiftStart.getMinutes() + 15);
                        status = checkIn > shiftStart ? 'late' : 'present';
                    } else {
                        const isHoliday = holidaysData.find(h => formatDate(h.date) === dateKey);
                        if (isHoliday) {
                            status = 'holiday';
                        } else if (isOff) {
                            status = 'weekend';
                        } else {
                            const todayKey = formatDate(new Date());
                            status = dateKey > todayKey ? '' : 'absent';
                        }
                    }
                }

                map[empId][dateKey] = {
                    ...existing,
                    status,
                    shiftName: entry.shift?.name,
                    leaveType: entry.shift?.name?.replace('Leave: ', '')
                };
            });
            setAttendanceMap(map);
        } catch (error: any) {
            console.error('Failed to load muster roll:', error);
            setLoadError(error?.response?.data?.error || 'Failed to load attendance register');
        } finally {
            setLoading(false);
        }
    };

    const getDaysInMonth = () => {
        const date = new Date(selectedYear, selectedMonth, 1);
        const days = [];
        while (date.getMonth() === selectedMonth) {
            days.push(new Date(date));
            date.setDate(date.getDate() + 1);
        }
        return days;
    };

    const days = getDaysInMonth();

    const handleCellClick = (employeeId: string, dateKey: string, currentStatus?: string, record?: any) => {
        const formatTimeFromISO = (dt?: string) => {
            if (!dt) return '';
            const d = new Date(dt);
            return isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        };

        const isLeaveRecord = currentStatus === 'leave' || currentStatus === 'on-leave' || record?.isLeave;

        setManualData({
            employeeId,
            dateRange: { start: dateKey, end: dateKey },
            status: currentStatus || 'present',
            checkInTime: record?.checkIn ? formatTimeFromISO(record.checkIn) : '09:00',
            checkOutTime: record ? (record?.checkOut ? formatTimeFromISO(record.checkOut) : '') : '18:00',
            notes: (isLeaveRecord ? `[Leave: ${record?.leaveType || ''} ${record?.durationType === 'half' || record?.durationType === 'first_half' ? '(First Half)' : record?.durationType === 'second_half' ? '(Second Half)' : ''}] ` : '') + (record?.notes || ''),
            skipOffDays: true,
            leaveType: record?.leaveType || '',
            durationType: record?.durationType || '',
            isPaid: record?.isPaid !== undefined ? record?.isPaid : true
        });
        setShowMarkModal(true);
    };

    const getStatusIcon = (status?: string, date?: Date, onClick?: () => void, record?: any) => {
        const iconClass = "w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-semibold cursor-pointer hover:scale-110 transition-transform";
        if (!status && date && isOffDay(date)) {
            return <div onClick={onClick} className={`${iconClass} bg-[#eef2f6] text-[#64748b] text-[10px]`} title="Weekend Off">Off</div>;
        }

        let effectiveStatus = status;
        if ((status === 'leave' || status === 'on-leave') && (record?.durationType === 'half' || record?.durationType === 'first_half' || record?.durationType === 'second_half')) {
            effectiveStatus = 'half-day-leave';
        }

        if (record?.onLeaveButPresent) {
            return <div onClick={onClick} className={`${iconClass} bg-[#f1ebff] text-[#6d28d9] ring-2 ring-[#7c3aed]/30`} title={`Present (On Leave: ${record.leaveType || 'Leave'})`}>P</div>;
        }

        switch (effectiveStatus) {
            case 'present': return <div onClick={onClick} className={`${iconClass} bg-[#e6f7ee] text-[#15803d]`} title="Present">P</div>;
            case 'absent': return <div onClick={onClick} className={`${iconClass} bg-[#fdecec] text-[#be123c]`} title="Absent">A</div>;
            case 'half-day':
            case 'half-day-leave': return <div onClick={onClick} className={`${iconClass} bg-[#fff2e5] text-[#c2410c]`} title={record?.durationType === 'second_half' ? 'Half Day Leave (Second Half)' : 'Half Day Leave (First Half)'}>HD</div>;
            case 'late': return <div onClick={onClick} className={`${iconClass} bg-[#fff2e5] text-[#c2410c]`} title="Late">L</div>;
            case 'on-leave':
            case 'leave': return <div onClick={onClick} className={`${iconClass} bg-[#e8f2ff] text-[#1d4ed8]`} title="On Leave">OL</div>;
            case 'holiday': return <div onClick={onClick} className={`${iconClass} bg-[#f1ebff] text-[#6d28d9]`} title="Holiday">H</div>;
            case 'weekend': return <div onClick={onClick} className={`${iconClass} bg-[#eef2f6] text-[#64748b] text-[10px]`} title="Weekend Off">Off</div>;
            default: return <div onClick={onClick} className="w-7 h-7 rounded-full flex items-center justify-center text-[#94a3b8] text-[11px] font-medium cursor-pointer hover:bg-[#f1f5f9]" title="Click to mark">-</div>;
        }
    };

    const handlePreviousMonth = () => {
        if (selectedMonth === 0) {
            setSelectedMonth(11);
            setSelectedYear(selectedYear - 1);
        } else {
            setSelectedMonth(selectedMonth - 1);
        }
    };

    const handleNextMonth = () => {
        if (selectedMonth === 11) {
            setSelectedMonth(0);
            setSelectedYear(selectedYear + 1);
        } else {
            setSelectedMonth(selectedMonth + 1);
        }
    };

    const handleManualMark = async () => {
        if (!manualData.employeeId) return toast.error('Please select an employee');
        setMarking(true);
        try {
            const start = new Date(manualData.dateRange.start);
            const end = new Date(manualData.dateRange.end);
            const assignments = [];

            for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
                const dateStr = formatDate(new Date(d));

                // Combine date with time strings
                const checkInISO = manualData.checkInTime ? `${dateStr}T${manualData.checkInTime}:00` : null;
                const checkOutISO = manualData.checkOutTime ? `${dateStr}T${manualData.checkOutTime}:00` : null;

                assignments.push({
                    employeeId: manualData.employeeId,
                    date: dateStr,
                    status: manualData.status,
                    checkIn: checkInISO,
                    checkOut: checkOutISO,
                    notes: manualData.notes
                });
            }

            await api.post('/attendance-leave/attendance/manual', {
                assignments,
                skipOffDays: manualData.skipOffDays
            });
            toast.success('Attendance records updated');
            setShowMarkModal(false);
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to mark attendance');
        } finally {
            setMarking(false);
        }
    };

    const isOffDay = (date: Date) => {
        const dayName = formatDisplayDate(date, { weekday: 'long' });
        return offDays.includes(dayName);
    };

    const employeeHasAttendanceStatus = (empId: string, statusFilter: string) => {
        const records = attendanceMap[empId] || {};
        return Object.values(records).some((r: any) => {
            const st = r?.status || '';
            if (statusFilter === 'on-leave') return st === 'on-leave' || st === 'leave';
            if (statusFilter === 'half-day') return st === 'half-day' || r?.durationType === 'half' || r?.durationType === 'first_half' || r?.durationType === 'second_half';
            if (statusFilter === 'present-on-leave') return !!r?.onLeaveButPresent;
            return st === statusFilter;
        });
    };

    const filteredEmployees = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return employees.filter((emp) => {
            if (q) {
                const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.toLowerCase();
                const empCode = String(emp.employeeId || '').toLowerCase();
                if (!fullName.includes(q) && !empCode.includes(q)) return false;
            }

            const deptId = emp.departmentId || emp.department?.id || '';
            if (filterDepartment && deptId !== filterDepartment) return false;

            const posId = emp.positionId || emp.position?.id || '';
            if (filterPosition && posId !== filterPosition) return false;

            if (filterEmpStatus) {
                const status = (emp.status || 'active').toLowerCase();
                if (status !== filterEmpStatus.toLowerCase()) return false;
            }

            if (filterAttStatus && !employeeHasAttendanceStatus(emp.id, filterAttStatus)) return false;

            return true;
        });
    }, [employees, searchQuery, filterDepartment, filterPosition, filterEmpStatus, filterAttStatus, attendanceMap]);

    const activeFilterCount = [
        searchQuery.trim(),
        filterDepartment,
        filterPosition,
        filterEmpStatus && filterEmpStatus !== 'active' ? filterEmpStatus : '',
        filterAttStatus,
    ].filter(Boolean).length;

    const monthSummary = useMemo(() => {
        const today = new Date();
        today.setHours(23, 59, 59, 999);
        let present = 0;
        let absent = 0;
        let late = 0;
        let leave = 0;
        let halfDay = 0;
        filteredEmployees.forEach((emp) => {
            const records = attendanceMap[emp.id] || {};
            Object.entries(records).forEach(([dateKey, r]: [string, any]) => {
                if (new Date(dateKey) > today) return;
                const st = r?.status || '';
                if (st === 'present') present += 1;
                if (st === 'late') late += 1;
                if (st === 'absent') absent += 1;
                if (st === 'on-leave' || st === 'leave') leave += 1;
                if (st === 'half-day') halfDay += 1;
            });
        });
        const marked = present + absent + late + leave + halfDay;
        const attendanceRate = marked > 0 ? ((present + late + halfDay * 0.5) / marked) * 100 : 0;
        return { present, absent, late, leave, halfDay, attendanceRate, headcount: filteredEmployees.length };
    }, [filteredEmployees, attendanceMap]);

    const clearFilters = () => {
        setSearchQuery('');
        setFilterDepartment('');
        setFilterPosition('');
        setFilterEmpStatus('active');
        setFilterAttStatus('');
    };

    if (user && !can('Attendance', 'read')) return <AccessDenied />;

    return (
        <div className="space-y-4 animate-fade-in pb-6">
            <PageHeader
                title="Attendance register"
                subtitle="Monthly muster roll and daily presence overview"
                icon={Users}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex items-center bg-white/90 rounded-lg border border-slate-900/[0.08] shadow-sm overflow-hidden h-9">
                            <button onClick={handlePreviousMonth} className="px-2.5 h-full hover:bg-[#f8fafc] transition-colors text-[#475569]" aria-label="Previous month">
                                <ChevronLeft size={15} />
                            </button>
                            <div className="px-3 text-[12.5px] font-medium text-[#0f172a] min-w-[138px] text-center tabular-nums">
                                {formatDisplayDate(new Date(selectedYear, selectedMonth), { month: 'long', year: 'numeric' })}
                            </div>
                            <button onClick={handleNextMonth} className="px-2.5 h-full hover:bg-[#f8fafc] transition-colors text-[#475569]" aria-label="Next month">
                                <ChevronRight size={15} />
                            </button>
                        </div>

                        <button
                            onClick={() => setShowFilters((v) => !v)}
                            className={`btn-secondary h-9 gap-1.5 ${showFilters || activeFilterCount > 0 ? '!border-[#111827]/20' : ''}`}
                        >
                            <Filter size={13.5} />
                            <span>Filters</span>
                            {activeFilterCount > 0 && (
                                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#111827] text-white text-[10px] font-semibold flex items-center justify-center">
                                    {activeFilterCount}
                                </span>
                            )}
                        </button>

                        {can('Attendance', 'read') && (
                            <ExportButton
                                label="Export"
                                filename={`attendance-register_${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}.csv`}
                                request={() => attendanceApi.downloadRegisterCsv(selectedMonth + 1, selectedYear, filterDepartment || undefined)}
                            />
                        )}

                        <button
                            onClick={() => setShowMarkModal(true)}
                            className="btn-primary h-9 gap-1.5"
                        >
                            <Calendar size={13.5} />
                            Mark attendance
                        </button>
                    </div>
                }
            />

            {loadError && (
                <ErrorState
                    title="Failed to load attendance register"
                    message={loadError}
                    onRetry={loadData}
                />
            )}

            {showFilters && (
                <div className="ent-card p-4 animate-fade-in">
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3">
                        <div className="md:col-span-2 xl:col-span-2 ent-form-group">
                            <label className="ent-label">Search employee</label>
                            <div className="relative">
                                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" size={14} />
                                <input
                                    type="text"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder="Search by name or employee ID…"
                                    className="ent-input h-9 pl-9 pr-8"
                                />
                                {searchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => setSearchQuery('')}
                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#0f172a]"
                                        aria-label="Clear search"
                                    >
                                        <X size={13} />
                                    </button>
                                )}
                            </div>
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Department</label>
                            <CustomSelect
                                options={[
                                    { value: '', label: 'All departments' },
                                    ...departments.map((d) => ({ value: d.id, label: d.name })),
                                ]}
                                value={filterDepartment}
                                onChange={setFilterDepartment}
                                placeholder="All departments"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Role</label>
                            <CustomSelect
                                options={[
                                    { value: '', label: 'All roles' },
                                    ...positions.map((p) => ({ value: p.id, label: p.title })),
                                ]}
                                value={filterPosition}
                                onChange={setFilterPosition}
                                placeholder="All roles"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Employment status</label>
                            <CustomSelect
                                options={[
                                    { value: '', label: 'All statuses' },
                                    { value: 'active', label: 'Active' },
                                    { value: 'inactive', label: 'Inactive' },
                                    { value: 'terminated', label: 'Terminated' },
                                    { value: 'resigned', label: 'Resigned' },
                                ]}
                                value={filterEmpStatus}
                                onChange={setFilterEmpStatus}
                                placeholder="Employment status"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Month status</label>
                            <CustomSelect
                                options={[
                                    { value: '', label: 'Any status' },
                                    { value: 'present', label: 'Has present' },
                                    { value: 'late', label: 'Has late' },
                                    { value: 'absent', label: 'Has absent' },
                                    { value: 'on-leave', label: 'Has leave' },
                                    { value: 'half-day', label: 'Has half day' },
                                    { value: 'present-on-leave', label: 'Present on leave' },
                                ]}
                                value={filterAttStatus}
                                onChange={setFilterAttStatus}
                                placeholder="Any status"
                            />
                        </div>
                    </div>
                    <div className="mt-3 pt-2.5 border-t border-slate-900/[0.06] flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[12px] text-[#64748b] tabular-nums">
                            Showing <span className="font-semibold text-[#0f172a]">{filteredEmployees.length}</span> of {employees.length} employees
                        </p>
                        {activeFilterCount > 0 && (
                            <button
                                type="button"
                                onClick={clearFilters}
                                className="text-[12px] font-medium text-[#475569] hover:text-[#0f172a] flex items-center gap-1"
                            >
                                <X size={12} />
                                Clear filters
                            </button>
                        )}
                    </div>
                </div>
            )}

            <div className="ent-kpi-strip grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-slate-900/[0.06]">
                {[
                    { label: 'Headcount', value: String(monthSummary.headcount), dot: 'bg-[#111827]', hero: true },
                    { label: 'Attendance rate', value: `${monthSummary.attendanceRate.toFixed(1)}%`, dot: 'bg-[#16a34a]' },
                    { label: 'Present days', value: String(monthSummary.present), dot: 'bg-[#16a34a]' },
                    { label: 'Late marks', value: String(monthSummary.late), dot: 'bg-[#ea580c]' },
                    { label: 'Absences', value: String(monthSummary.absent), dot: 'bg-[#e11d48]' },
                    { label: 'Leave days', value: String(monthSummary.leave + monthSummary.halfDay * 0.5), dot: 'bg-[#2563eb]' },
                ].map((kpi) => (
                    <div key={kpi.label} className={`ent-kpi-cell ${kpi.hero ? 'ent-hero-tint' : ''}`}>
                        <p className="text-[11.5px] font-medium text-[#64748b] flex items-center gap-1.5">
                            <span className={`w-1.5 h-1.5 rounded-full ${kpi.dot}`} aria-hidden="true" />
                            {kpi.label}
                        </p>
                        <p className="text-[20px] font-semibold text-[#0f172a] mt-1 tabular-nums">{kpi.value}</p>
                    </div>
                ))}
            </div>

            <div className="ent-card p-3.5 flex flex-wrap items-center gap-3.5">
                <div className="flex items-center text-[12px] text-[#475569] gap-1.5"><span className="w-6 h-6 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center font-semibold text-[11px]">P</span> Present</div>
                <div className="flex items-center text-[12px] text-[#475569] gap-1.5"><span className="w-6 h-6 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center font-semibold text-[11px]">L</span> Late</div>
                <div className="flex items-center text-[12px] text-[#475569] gap-1.5"><span className="w-6 h-6 rounded-full bg-[#fdecec] text-[#be123c] flex items-center justify-center font-semibold text-[11px]">A</span> Absent</div>
                <div className="flex items-center text-[12px] text-[#475569] gap-1.5"><span className="w-6 h-6 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center font-semibold text-[11px]">OL</span> On leave</div>
                <div className="flex items-center text-[12px] text-[#475569] gap-1.5"><span className="w-6 h-6 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center font-semibold text-[11px]">H</span> Holiday</div>
                <div className="flex items-center text-[12px] text-[#475569] gap-1.5"><span className="w-6 h-6 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center font-semibold text-[11px]">HD</span> Half day</div>
                <div className="flex items-center text-[12px] text-[#475569] gap-1.5"><span className="w-6 h-6 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center font-semibold text-[11px] ring-2 ring-[#7c3aed]/30">P</span> Present on leave</div>
                <div className="flex items-center text-[12px] text-[#475569] gap-1.5"><span className="w-6 h-6 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center font-medium text-[9.5px]">Off</span> Weekend</div>
            </div>

            <div className="ent-card overflow-hidden">
                <div className="overflow-auto max-h-[65vh] relative scrollbar-thin scrollbar-thumb-slate-200">
                    <table className="w-full border-separate border-spacing-0">
                        <thead className="sticky top-0 z-20">
                            <tr className="bg-white/95">
                                <th className="px-4 py-3 text-left text-[11.5px] font-medium text-[#64748b] sticky left-0 bg-white/95 z-30 border-b border-r border-slate-900/[0.06] w-64">
                                    Employee
                                </th>
                                {days.map(day => (
                                    <th key={day.toISOString()} className="px-1 py-2.5 text-center text-[11px] font-medium text-[#64748b] min-w-[40px] border-b border-slate-900/[0.06]">
                                        <div className={`flex flex-col items-center ${isOffDay(day) ? 'text-[#be123c]' : ''}`}>
                                            <span className="tabular-nums font-semibold text-[#0f172a]">{day.getDate()}</span>
                                            <span className="text-[10px] opacity-75">{formatDisplayDate(day, { weekday: 'narrow' })}</span>
                                        </div>
                                    </th>
                                ))}
                                <th className="px-4 py-3 text-center text-[11.5px] font-medium text-[#64748b] sticky right-0 bg-white/95 z-30 border-b border-l border-slate-900/[0.06] w-24">
                                    Paid days
                                </th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-900/[0.05]">
                            {loading ? (
                                Array.from({ length: 8 }).map((_, i) => (
                                    <tr key={i} className="animate-pulse">
                                        <td className="px-4 py-3 sticky left-0 bg-white border-r border-slate-900/[0.06]"><div className="h-4 bg-slate-200/70 rounded-full w-32" /></td>
                                        {Array.from({ length: 30 }).map((_, j) => (
                                            <td key={j} className="px-1 py-2"><div className="h-6 w-6 bg-slate-100 rounded-full mx-auto" /></td>
                                        ))}
                                        <td className="px-4 py-3"><div className="h-4 bg-slate-200/70 rounded-full w-10 mx-auto" /></td>
                                    </tr>
                                ))
                            ) : filteredEmployees.length === 0 ? (
                                <tr>
                                    <td colSpan={days.length + 2} className="px-6 py-16 text-center">
                                        <p className="text-[14px] font-semibold text-[#0f172a]">No employees match your filters</p>
                                        <p className="text-[12.5px] text-[#64748b] mt-1">Try adjusting search, department, or attendance status.</p>
                                        {activeFilterCount > 0 && (
                                            <button
                                                type="button"
                                                onClick={clearFilters}
                                                className="btn-secondary h-8 px-3 text-[12px] mt-4"
                                            >
                                                Clear all filters
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            ) : filteredEmployees.map(emp => {
                                const empRecord = attendanceMap[emp.id] || {};
                                const today = new Date();
                                today.setHours(23, 59, 59, 999);

                                const stats = Object.entries(empRecord).reduce((acc, [dateKey, r]) => {
                                    const date = new Date(dateKey);
                                    if (date > today) return acc;

                                    if (r.status === 'present' || r.status === 'late') acc.present++;
                                    if (r.status === 'absent') acc.absent++;
                                    if (r.status === 'on-leave' || r.status === 'leave') {
                                        if ((r as any).isPaid) acc.leave++;
                                        else acc.unpaidLeave++;
                                    }
                                    if (r.status === 'holiday') acc.holiday++;
                                    if (r.status === 'weekend') acc.weekend++;
                                    if (r.status === 'half-day') acc.halfDay++;
                                    return acc;
                                }, { present: 0, absent: 0, leave: 0, holiday: 0, weekend: 0, halfDay: 0, unpaidLeave: 0 });

                                const totalPaidDays = stats.present + stats.holiday + stats.weekend + stats.leave + (stats.halfDay * 0.5);

                                return (
                                    <tr key={emp.id} className="hover:bg-white/75 group transition-colors">
                                        <td className="px-4 py-2.5 whitespace-nowrap sticky left-0 bg-white/[0.94] group-hover:bg-white z-10 border-r border-slate-900/[0.06]">
                                            <div className="flex items-center gap-2.5">
                                                <div className="h-8 w-8 rounded-full bg-[#111827] flex items-center justify-center text-white font-semibold text-[11px] shrink-0">
                                                    {emp.firstName[0]}{emp.lastName[0]}
                                                </div>
                                                <div className="min-w-0">
                                                    <div className="text-[12.5px] font-medium text-[#0f172a] truncate">{emp.firstName} {emp.lastName}</div>
                                                    <div className="text-[11px] text-[#64748b] font-mono">{emp.employeeId}</div>
                                                </div>
                                            </div>
                                        </td>
                                        {days.map(day => {
                                            const dateKey = formatDate(day);
                                            const record = empRecord[dateKey];
                                            let status = record?.status;

                                            if (!status) {
                                                const isHoliday = holidays.find((h: any) => formatDate(new Date(h.date)) === dateKey);
                                                if (isHoliday) status = 'holiday';
                                            }

                                            return (
                                                <td key={dateKey} className="px-1 py-2 text-center border-b border-slate-900/[0.04]">
                                                    <div className="flex justify-center">
                                                        {getStatusIcon(status, day, () => handleCellClick(emp.id, dateKey, status, record), record)}
                                                    </div>
                                                </td>
                                            );
                                        })}
                                        <td className="px-4 py-2.5 whitespace-nowrap sticky right-0 bg-white/[0.94] group-hover:bg-white z-10 border-l border-slate-900/[0.06] text-center">
                                            <span className="ent-badge ent-badge-neutral tabular-nums">{totalPaidDays} days</span>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Manual Mark Modal */}
            <Dialog
                isOpen={showMarkModal}
                onClose={() => setShowMarkModal(false)}
                title="Manage attendance entry"
                maxWidth="md"
            >
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">Select employee</label>
                        <CustomSelect
                            options={employees.map(e => ({ label: `${e.firstName} ${e.lastName} (${e.employeeId})`, value: e.id }))}
                            value={manualData.employeeId}
                            onChange={(val) => setManualData({ ...manualData, employeeId: val })}
                            placeholder="Choose employee…"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3.5">
                        <div className="ent-form-group">
                            <label className="ent-label">Start date</label>
                            <input
                                type="date"
                                className="ent-input h-10"
                                value={manualData.dateRange.start}
                                onChange={(e) => setManualData({ ...manualData, dateRange: { ...manualData.dateRange, start: e.target.value } })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">End date</label>
                            <input
                                type="date"
                                className="ent-input h-10"
                                value={manualData.dateRange.end}
                                onChange={(e) => setManualData({ ...manualData, dateRange: { ...manualData.dateRange, end: e.target.value } })}
                            />
                        </div>
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Status</label>
                        <CustomSelect
                            options={[
                                { label: 'Present', value: 'present' },
                                { label: 'Absent', value: 'absent' },
                                { label: 'Half day', value: 'half-day' },
                                { label: 'Late', value: 'late' },
                                { label: 'On leave (paid)', value: 'leave' },
                                { label: 'On leave (unpaid)', value: 'on-leave' }
                            ]}
                            value={manualData.status}
                            onChange={(val) => setManualData({ ...manualData, status: val })}
                        />
                    </div>

                    {manualData.leaveType && (
                        <div className="bg-[#e8f2ff] text-[#1d4ed8] rounded-xl p-3 text-[12px] flex flex-wrap items-center gap-2">
                            <span className="font-semibold">Leave info:</span>
                            <span>{manualData.leaveType}</span>
                            {manualData.durationType === 'half' || manualData.durationType === 'first_half' ? (
                                <span className="ent-badge ent-badge-warning">Half day (first half)</span>
                            ) : manualData.durationType === 'second_half' ? (
                                <span className="ent-badge ent-badge-warning">Half day (second half)</span>
                            ) : null}
                            {manualData.isPaid === false && (
                                <span className="ent-badge ent-badge-danger">Unpaid</span>
                            )}
                        </div>
                    )}

                    <div className="grid grid-cols-2 gap-3.5">
                        <div className="ent-form-group">
                            <label className="ent-label">Check-in time</label>
                            <input
                                type="time"
                                className="ent-input h-10"
                                value={manualData.checkInTime}
                                onChange={(e) => setManualData({ ...manualData, checkInTime: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Check-out time</label>
                            <input
                                type="time"
                                className="ent-input h-10"
                                value={manualData.checkOutTime}
                                onChange={(e) => setManualData({ ...manualData, checkOutTime: e.target.value })}
                            />
                        </div>
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Notes (optional)</label>
                        <textarea
                            className="ent-textarea h-20 resize-none"
                            placeholder="Reason for manual entry…"
                            value={manualData.notes}
                            onChange={(e) => setManualData({ ...manualData, notes: e.target.value })}
                        />
                    </div>

                    <label className="flex items-center gap-2.5 pt-2 border-t border-slate-900/[0.06] cursor-pointer">
                        <input
                            type="checkbox"
                            id="skipOffDaysAdmin"
                            checked={manualData.skipOffDays}
                            onChange={(e) => setManualData({ ...manualData, skipOffDays: e.target.checked })}
                            className="w-4 h-4 text-[#111827] border-slate-300 rounded"
                        />
                        <span className="text-[12.5px] font-medium text-[#334155]">
                            Skip company off-days (weekends)
                        </span>
                    </label>

                    <div className="flex justify-between items-center pt-4 border-t border-slate-900/[0.06]">
                        <button
                            onClick={async () => {
                                if (!manualData.employeeId) return toast.error('Please select an employee');
                                if (!await confirm({ message: 'Are you sure you want to delete these attendance records? This action cannot be undone.', type: 'danger' })) return;

                                setMarking(true);
                                try {
                                    const start = new Date(manualData.dateRange.start);
                                    const end = new Date(manualData.dateRange.end);
                                    const promises = [];

                                    const current = new Date(start);
                                    while (current <= end) {
                                        const dateStr = formatDate(new Date(current));
                                        promises.push(attendanceApi.deleteRecord(manualData.employeeId, dateStr));
                                        current.setDate(current.getDate() + 1);
                                    }

                                    await Promise.all(promises);
                                    toast.success('Attendance records deleted');
                                    setShowMarkModal(false);
                                    loadData();
                                } catch (error: any) {
                                    toast.error(error.response?.data?.error || 'Failed to delete records');
                                } finally {
                                    setMarking(false);
                                }
                            }}
                            disabled={marking}
                            className="ent-button-danger gap-1.5"
                        >
                            <Trash2 size={14} />
                            {marking ? 'Processing…' : 'Delete'}
                        </button>

                        <div className="flex gap-2">
                            <button
                                onClick={() => setShowMarkModal(false)}
                                className="btn-secondary"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleManualMark}
                                disabled={marking}
                                className="btn-primary gap-1.5"
                            >
                                {marking && <Loader2 size={14} className="animate-spin" />}
                                {marking ? 'Saving…' : 'Save entry'}
                            </button>
                        </div>
                    </div>
                </div>
            </Dialog>
        </div>
    );
}

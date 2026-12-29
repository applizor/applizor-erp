'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { holidaysApi, rostersApi, Holiday } from '@/lib/api/attendance';
import {
    ChevronLeft,
    ChevronRight,
    Save,
    Copy,
    Check,
    Clock,
    Calendar,
    Users,
    Search,
    Filter,
    Info,
    CalendarDays,
    RefreshCw,
    Upload,
    X
} from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { usePermission } from '@/hooks/usePermission';
// import { RosterGrid } from './components/RosterGrid';
import { useConfirm } from '@/context/ConfirmationContext';
import { PermissionGuard } from '@/components/PermissionGuard';
import { ImportDialog } from '@/components/import-export/ImportDialog';
import AccessDenied from '@/components/AccessDenied';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { formatDate } from '@/lib/format';

interface Employee {
    id: string;
    firstName: string;
    lastName: string;
    department?: { name: string };
    employeeId: string;
}

interface Shift {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    color?: string;
    isDefault?: boolean;
}

const getShiftColor = (name: string) => {
    const n = name.toLowerCase();
    if (n.includes('morning') || n.includes('general')) return 'bg-[#e8f2ff] text-[#1d4ed8] border-transparent';
    if (n.includes('evening') || n.includes('afternoon')) return 'bg-[#fff2e5] text-[#c2410c] border-transparent';
    if (n.includes('night')) return 'bg-[#f1ebff] text-[#6d28d9] border-transparent';
    return 'bg-[#eef2f6] text-[#475569] border-transparent';
};

const toLocalDateKey = (date: Date) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

export default function RosterPage() {
    const toast = useToast();
    const { can, user } = usePermission();
    const [employees, setEmployees] = useState<Employee[]>([]);
    const [shifts, setShifts] = useState<Shift[]>([]);
    const [roster, setRoster] = useState<Record<string, any>>({});
    const [holidays, setHolidays] = useState<Holiday[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [currentWeek, setCurrentWeek] = useState(new Date());
    const [searchTerm, setSearchTerm] = useState('');
    const [offDays, setOffDays] = useState<string[]>([]);
    const [importOpen, setImportOpen] = useState(false);
    const defaultShift = shifts.find(s => s.isDefault);

    useEffect(() => {
        loadInitialData();
    }, []);

    useEffect(() => {
        loadRoster();
    }, [currentWeek]);

    const loadInitialData = async () => {
        try {
            setLoading(true);
            const [empRes, shiftRes, companyRes] = await Promise.all([
                api.get('/employees'),
                api.get('/shifts'),
                api.get('/company')
            ]);
            setEmployees(empRes.data);
            setShifts(shiftRes.data);
            if (companyRes.data?.company?.offDays) {
                setOffDays(companyRes.data.company.offDays.split(',').map((s: string) => s.trim()));
            }
        } catch (error) {
            console.error('Failed to load initial data:', error);
            toast.error('Failed to load employee/shift data');
        } finally {
            setLoading(false);
        }
    };

    const loadRoster = async () => {
        try {
            const startOfWeek = getStartOfWeek(currentWeek);
            const endOfWeek = new Date(startOfWeek);
            endOfWeek.setDate(endOfWeek.getDate() + 6);

            const rosterRes = await api.get('/shift-rosters', {
                params: {
                    startDate: toLocalDateKey(startOfWeek),
                    endDate: toLocalDateKey(endOfWeek)
                }
            });

            const holidaysRes = await holidaysApi.getAll(currentWeek.getFullYear());
            setHolidays(holidaysRes);

            const rosterMap: Record<string, any> = {};
            rosterRes.data.forEach((entry: any) => {
                const dateKey = toLocalDateKey(new Date(entry.date));
                const key = `${entry.employeeId}-${dateKey}`;

                if (entry.isLeave) {
                    rosterMap[key] = {
                        type: 'leave',
                        name: entry.shift.name,
                        shiftId: 'LEAVE',
                        leaveType: entry.shift.name.replace('Leave: ', ''),
                        durationType: entry.durationType
                    };
                } else {
                    rosterMap[key] = {
                        type: 'shift',
                        shiftId: entry.shiftId
                    };
                }
            });
            setRoster(rosterMap);
        } catch (error) {
            console.error('Failed to load roster:', error);
            toast.error('Failed to sync roster data');
        }
    };

    const getStartOfWeek = (date: Date) => {
        const d = new Date(date);
        const day = d.getDay();
        const diff = d.getDate() - day + (day === 0 ? -6 : 1);
        d.setDate(diff);
        d.setHours(0, 0, 0, 0);
        return d;
    };

    const getWeekDays = () => {
        const start = getStartOfWeek(currentWeek);
        return Array.from({ length: 7 }, (_, i) => {
            const d = new Date(start);
            d.setDate(d.getDate() + i);
            return d;
        });
    };

    const handleShiftChange = (employeeId: string, date: Date, shiftId: string) => {
        const dateKey = toLocalDateKey(date);
        setRoster(prev => ({
            ...prev,
            [`${employeeId}-${dateKey}`]: { type: 'shift', shiftId }
        }));
    };

    const handleSave = async () => {
        try {
            setSaving(true);
            const assignments = Object.entries(roster)
                .filter(([_, val]: [string, any]) => val.type === 'shift')
                .map(([key, val]: [string, any]) => {
                    const date = key.slice(-10);
                    const employeeId = key.slice(0, -11);
                    return { employeeId, date, shiftId: val.shiftId };
                });

            await api.post('/shift-rosters/batch', { assignments });
            toast.success('Roster published successfully');
            loadRoster();
        } catch (error: any) {
            console.error('Failed to save roster:', error);
            toast.error(error.response?.data?.error || 'Failed to save roster');
        } finally {
            setSaving(false);
        }
    };

    const { confirm } = useConfirm();

    const handleCopyPreviousWeek = async () => {
        if (!await confirm({ message: 'Override current selections with previous week configuration?', type: 'warning' })) return;

        try {
            setSaving(true);
            const startOfWeek = getStartOfWeek(currentWeek);
            const endOfWeek = new Date(startOfWeek);
            endOfWeek.setDate(endOfWeek.getDate() + 6);

            const res = await api.post('/shift-rosters/sync-prev', {
                currentStartDate: toLocalDateKey(startOfWeek),
                currentEndDate: toLocalDateKey(endOfWeek)
            });

            if (res.data.success) {
                toast.success(`Successfully synced ${res.data.syncedCount} assignments.`);
                if (res.data.conflicts?.length > 0) {
                    toast.warning(`${res.data.conflicts.length} conflicts skipped due to leaves.`);
                }
                loadRoster();
            } else {
                toast.info(res.data.message || 'No data to sync');
            }
        } catch (error: any) {
            console.error('Sync error:', error);
            toast.error(error.response?.data?.error || 'Failed to sync with previous week');
        } finally {
            setSaving(false);
        }
    };

    if (user && !can('ShiftRoster', 'read')) {
        return <AccessDenied />;
    }

    const isOffDay = (date: Date) => {
        const dayName = formatDate(date, { weekday: 'long' });
        return offDays.includes(dayName);
    };

    const weekDays = getWeekDays();
    const filteredEmployees = employees.filter(e =>
        `${e.firstName} ${e.lastName}`.toLowerCase().includes(searchTerm.toLowerCase()) ||
        e.employeeId.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const handleAutoFillDefault = () => {
        if (!defaultShift) {
            toast.error('No default shift configured. Set one in Shift Configuration.');
            return;
        }
        const newRoster = { ...roster };
        weekDays.forEach(day => {
            const dateStr = toLocalDateKey(day);
            const isHoliday = holidays.some(h => toLocalDateKey(new Date(h.date)) === dateStr);
            const isWeekend = isOffDay(day);
            if (isHoliday || isWeekend) return;
            filteredEmployees.forEach(emp => {
                const key = `${emp.id}-${dateStr}`;
                if (!newRoster[key]) {
                    newRoster[key] = { type: 'shift', shiftId: defaultShift.id };
                }
            });
        });
        setRoster(newRoster);
        toast.success(`Auto-filled empty slots with ${defaultShift.name}`);
    };

    if (loading) return <LoadingSpinner />;

    return (
        <div className="flex flex-col gap-4 h-[calc(100vh-100px)] animate-fade-in">
            <div className="ent-page-header-container !mb-0 !p-4 flex flex-wrap justify-between items-center gap-3">
                <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-3">
                        <div className="ent-icon-box">
                            <CalendarDays className="w-5 h-5" />
                        </div>
                        <div>
                            <h2 className="ent-page-title">Weekly shift roster</h2>
                            <p className="ent-page-subtitle">Schedule shifts across team members and holidays</p>
                        </div>
                    </div>

                    <div className="inline-flex items-center bg-white/90 rounded-lg border border-slate-900/[0.08] shadow-sm overflow-hidden h-9">
                        <button
                            onClick={() => {
                                const d = new Date(currentWeek);
                                d.setDate(d.getDate() - 7);
                                setCurrentWeek(d);
                            }}
                            className="px-2.5 h-full hover:bg-[#f8fafc] transition-colors text-[#475569]"
                            aria-label="Previous week"
                        >
                            <ChevronLeft size={15} />
                        </button>
                        <div className="px-3 text-[12.5px] font-medium text-[#0f172a] min-w-[165px] text-center tabular-nums">
                            {formatDate(weekDays[0], { month: 'short', day: 'numeric' })} – {formatDate(weekDays[6], { month: 'short', day: 'numeric', year: 'numeric' })}
                        </div>
                        <button
                            onClick={() => {
                                const d = new Date(currentWeek);
                                d.setDate(d.getDate() + 7);
                                setCurrentWeek(d);
                            }}
                            className="px-2.5 h-full hover:bg-[#f8fafc] transition-colors text-[#475569]"
                            aria-label="Next week"
                        >
                            <ChevronRight size={15} />
                        </button>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#64748b] pointer-events-none" />
                        <input
                            type="text"
                            placeholder="Find member…"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="ent-input pl-9 pr-8 h-9 w-48 text-[12.5px]"
                        />
                        {searchTerm && (
                            <button onClick={() => setSearchTerm('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#0f172a]">
                                <X size={12} />
                            </button>
                        )}
                    </div>

                    {(can('ShiftRoster', 'create') || can('ShiftRoster', 'update')) && (
                        <>
                            <button
                                onClick={handleCopyPreviousWeek}
                                className="btn-secondary h-9 px-3.5 text-[12px] gap-1.5"
                            >
                                <Copy size={13} />
                                <span>Sync prev</span>
                            </button>
                            <button
                                onClick={handleAutoFillDefault}
                                className="h-9 px-3.5 rounded-lg bg-[#f1ebff] text-[#6d28d9] text-[12px] font-medium hover:bg-[#e5d9ff] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                                title="Auto-fill empty slots with default shift"
                            >
                                <Calendar size={13} />
                                <span>Fill default</span>
                            </button>
                        </>
                    )}

                    {can('ShiftRoster', 'update') && (
                        <button
                            onClick={() => setImportOpen(true)}
                            className="btn-secondary h-9 px-3.5 text-[12px] gap-1.5"
                            title="Upload a roster CSV (employeeId,date,shiftName)"
                        >
                            <Upload size={13} />
                            <span>Import CSV</span>
                        </button>
                    )}

                    <PermissionGuard module="ShiftRoster" action="update">
                        <button
                            onClick={handleSave}
                            disabled={saving}
                            className="btn-primary h-9 px-4 text-[12px] gap-1.5"
                        >
                            {saving ? <RefreshCw size={13} className="animate-spin" /> : <Save size={13} />}
                            <span>{saving ? 'Publishing…' : 'Publish roster'}</span>
                        </button>
                    </PermissionGuard>
                </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
                <MicroBentoCard
                    label="Scheduled members"
                    value={employees.length}
                    sublabel={`${weekDays.length}-day planning window`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Configured shifts"
                    value={shifts.length}
                    sublabel={defaultShift ? `Default: ${defaultShift.name}` : 'Custom shift mix'}
                    highlight
                />
                <MicroBentoCard
                    label="Assigned slots"
                    value={Object.keys(roster).length}
                    sublabel="Mapped employee-day entries"
                />
                <MicroBentoCard
                    label="Weekly off days"
                    value={offDays.length}
                    sublabel={`${holidays.length} holidays tracked`}
                />
            </div>

            <div className="ent-card overflow-hidden flex-grow relative">
                <div className="overflow-auto h-full scrollbar-thin scrollbar-thumb-slate-200">
                    <table className="w-full border-separate border-spacing-0">
                        <thead className="sticky top-0 z-30">
                            <tr className="bg-white/95">
                                <th className="p-3.5 text-left text-[11.5px] font-medium text-[#64748b] sticky left-0 bg-white/95 z-40 border-b border-r border-slate-900/[0.06] w-64">
                                    Employee
                                </th>
                                {weekDays.map(day => {
                                    const isWeekend = isOffDay(day);
                                    const dateStr = toLocalDateKey(day);
                                    const holiday = holidays.find(h => toLocalDateKey(new Date(h.date)) === dateStr);
                                    return (
                                        <th key={dateStr} className={`p-2.5 border-b border-r border-slate-900/[0.05] last:border-r-0 min-w-[125px] ${isWeekend ? 'bg-[#f8fafc]' : ''}`}>
                                            <div className="flex flex-col items-center">
                                                <span className={`text-[11px] font-medium ${isWeekend ? 'text-[#be123c]' : 'text-[#64748b]'}`}>
                                                    {formatDate(day, { weekday: 'short' })}
                                                </span>
                                                <span className="text-[15px] font-semibold text-[#0f172a] leading-tight mt-0.5 tabular-nums">
                                                    {day.getDate()}
                                                </span>
                                                {holiday && (
                                                    <span className="mt-1 ent-badge ent-badge-success truncate max-w-[100px]" title={holiday.name}>
                                                        Holiday
                                                    </span>
                                                )}
                                            </div>
                                        </th>
                                    );
                                })}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-900/[0.05]">
                            {filteredEmployees.map(emp => (
                                <tr key={emp.id} className="hover:bg-white/70 transition-colors group">
                                    <td className="p-2.5 whitespace-nowrap sticky left-0 bg-white/[0.94] group-hover:bg-white z-20 border-r border-slate-900/[0.06]">
                                        <div className="flex items-center gap-2.5">
                                            <div className="h-8 w-8 rounded-full bg-[#111827] flex items-center justify-center text-white text-[10.5px] font-semibold shrink-0">
                                                {emp.firstName?.[0]}{emp.lastName?.[0]}
                                            </div>
                                            <div className="min-w-0">
                                                <div className="text-[12.5px] font-medium text-[#0f172a] truncate leading-tight">
                                                    {emp.firstName} {emp.lastName}
                                                </div>
                                                <div className="text-[11px] text-[#64748b] flex items-center gap-1.5 mt-0.5">
                                                    <span className="font-mono">{emp.employeeId}</span>
                                                    <span>·</span>
                                                    <span className="truncate max-w-[85px]">{emp.department?.name || 'General'}</span>
                                                </div>
                                            </div>
                                        </div>
                                    </td>
                                    {weekDays.map(day => {
                                        const dateKey = toLocalDateKey(day);
                                        const entry = (roster as any)[`${emp.id}-${dateKey}`];
                                        const holiday = holidays.find(h => toLocalDateKey(new Date(h.date)) === dateKey);

                                        const isLeave = entry?.type === 'leave';
                                        const shiftId = entry?.type === 'shift' ? entry.shiftId : '';
                                        const leaveName = entry?.leaveType || 'Leave';
                                        const selectedShift = shifts.find(s => s.id === shiftId);

                                        let displayContent = null;
                                        let cellStyle = 'bg-[#f8fafc] text-[#64748b]';

                                        if (isLeave) {
                                            const isHalfDay = entry?.durationType === 'half' || entry?.durationType === 'first_half' || entry?.durationType === 'second_half';
                                            cellStyle = `font-medium ${isHalfDay ? 'bg-[#fff2e5] text-[#c2410c]' : 'bg-[#fdecec] text-[#be123c]'}`;
                                            displayContent = isHalfDay ? (
                                                <div className="flex items-center justify-center gap-1">
                                                    <div className="w-1.5 h-1.5 rounded-full bg-[#ea580c]" />
                                                    Half day
                                                </div>
                                            ) : (
                                                <div className="flex items-center justify-center gap-1">
                                                    <div className="w-1.5 h-1.5 rounded-full bg-[#e11d48]" />
                                                    {leaveName.split(' ')[0]}
                                                </div>
                                            );
                                        } else if (shiftId && selectedShift) {
                                            cellStyle = `${getShiftColor(selectedShift.name)} font-medium`;
                                            displayContent = selectedShift.name.split(' ')[0];
                                        } else if (holiday && !shiftId) {
                                            cellStyle = 'bg-[#e6f7ee] text-[#15803d] font-medium';
                                            displayContent = 'Holiday';
                                        }

                                        return (
                                            <td key={dateKey} className="p-1.5 border-r last:border-r-0 border-slate-900/[0.04]">
                                                <div className="relative">
                                                    {(can('ShiftRoster', 'create') || can('ShiftRoster', 'update')) && !isLeave ? (
                                                        <CustomSelect
                                                            value={shiftId}
                                                            onChange={(val) => handleShiftChange(emp.id, day, val)}
                                                            options={[
                                                                { label: 'Rest', value: '' },
                                                                ...shifts.map(s => ({ label: s.isDefault ? `${s.name} (Default)` : s.name, value: s.id }))
                                                            ]}
                                                            className={`w-full min-w-[104px] rounded-lg ${cellStyle}`}
                                                            placeholder="Rest"
                                                            align="left"
                                                        />
                                                    ) : (
                                                        <div className={`w-full py-2 px-2 rounded-lg text-[11.5px] text-center select-none ${cellStyle}`}>
                                                            {displayContent || (isOffDay(day) ? 'Off' : 'Off')}
                                                        </div>
                                                    )}
                                                </div>
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            <div className="ent-card p-3.5 flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#64748b] pr-3 border-r border-slate-900/[0.08]">
                    <Info className="w-3.5 h-3.5" />
                    <span>Legend</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-medium">
                    <span className="ent-badge ent-badge-info">General / Morning</span>
                    <span className="ent-badge ent-badge-warning">Evening / Afternoon</span>
                    <span className="ent-badge ent-badge-lavender">Night</span>
                    <span className="ent-badge ent-badge-danger">Full day leave</span>
                    <span className="ent-badge ent-badge-success">Public holiday</span>
                </div>
            </div>

            <ImportDialog
                isOpen={importOpen}
                onClose={() => setImportOpen(false)}
                title="Import Roster CSV"
                description={
                    <>
                        Columns: <code className="font-mono">employeeId,date,shiftName</code>. Employee matches by code or email,
                        shift by id, name or code; use <code className="font-mono">off</code> or <code className="font-mono">-</code> as
                        shiftName to clear an assignment. Existing rows for the same employee and date are overwritten.
                    </>
                }
                template={{
                    label: 'Download template',
                    filename: 'shift_roster_import_template.csv',
                    request: () => api.get('/bulk-import/templates/shift-roster', { responseType: 'blob' }),
                }}
                maxSizeMb={5}
                upload={(file) => rostersApi.uploadCsv(file)}
                normalize={(raw) => ({
                    totalRows: typeof raw?.totalRows === 'number' ? raw.totalRows : undefined,
                    successCount: Number(raw?.imported) || 0,
                    failureCount: Number(raw?.skipped) || 0,
                    failures: (Array.isArray(raw?.warnings) ? raw.warnings : []).map((w: any) => ({
                        row: w?.row ?? w?.employeeId ?? '-',
                        error: w?.error || 'Unknown error',
                    })),
                })}
                onSuccess={() => { loadRoster(); }}
                resultNote="Imported rows are saved immediately; there is no automatic rollback or retry. Fix the skipped rows above and upload again."
            />
        </div>
    );
}

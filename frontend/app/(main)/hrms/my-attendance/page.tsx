'use client';

import { useToast } from '@/hooks/useToast';
import PageHeader from '@/components/ui/PageHeader';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { attendanceApi, holidaysApi, Holiday } from '@/lib/api/attendance';
import { LogIn, LogOut, MapPin, AlertTriangle, CheckCircle, Calendar, History, ArrowRight, Info } from 'lucide-react';
import { formatDate, formatTime } from '@/lib/format';

interface Attendance {
    id: string;
    date: string;
    checkIn: string;
    checkOut: string;
    status: string;
    ipAddress?: string;
    location?: string;
}

function statusBadgeClass(status?: string): string {
    switch (status) {
        case 'present':
            return 'ent-badge-success';
        case 'absent':
            return 'ent-badge-danger';
        default:
            return 'ent-badge-warning';
    }
}

function formatStatusLabel(status?: string): string {
    if (!status) return 'Unknown';
    return status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();
}

export default function MyAttendancePage() {
    const toast = useToast();
    const [attendance, setAttendance] = useState<Attendance[]>([]);
    const [todayStatus, setTodayStatus] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [actionLoading, setActionLoading] = useState(false);
    const [location, setLocation] = useState<{ lat: number, lng: number } | null>(null);
    const [locError, setLocError] = useState<string | null>(null);
    const [todayHoliday, setTodayHoliday] = useState<any>(null);

    useEffect(() => {
        loadData();
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    setLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
                },
                () => {
                    setLocError('Location access denied. Geo-fencing may fail.');
                }
            );
        } else {
            setLocError('Geolocation not supported.');
        }
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            const [historyData, statusData] = await Promise.all([
                attendanceApi.getMyAttendance(),
                attendanceApi.todayStatus()
            ]);
            setAttendance(historyData);
            setTodayStatus(statusData);

            const todayStr = new Date().toDateString();
            const holidays = await holidaysApi.getAll(new Date().getFullYear());
            const holiday = holidays.find((h: Holiday) => new Date(h.date).toDateString() === todayStr);
            setTodayHoliday(holiday || null);
        } catch (error) {
            console.error('Failed to load attendance:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleCheckIn = async () => {
        try {
            setActionLoading(true);
            const payload: any = {};
            if (location) {
                payload.latitude = location.lat;
                payload.longitude = location.lng;
            }
            await attendanceApi.checkIn(payload);
            toast.success('Check-in successful');
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Check-in failed');
        } finally {
            setActionLoading(false);
        }
    };

    const handleCheckOut = async () => {
        try {
            setActionLoading(true);
            await attendanceApi.checkOut();
            toast.success('Check-out successful');
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Check-out failed');
        } finally {
            setActionLoading(false);
        }
    };

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="My attendance"
                subtitle="Manage your daily check-in and check-out logs"
                icon={MapPin}
                actions={
                    <Link href="/hrms/leaves" className="btn-secondary h-9 gap-1.5 group">
                        Leave requests <ArrowRight size={13} className="group-hover:translate-x-0.5 transition-transform" />
                    </Link>
                }
            />

            {todayHoliday && (
                <div className="ent-card bg-[#e6f7ee] border-[#e6f7ee] px-4 py-3 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-white/80 flex items-center justify-center shrink-0">
                        <Calendar size={16} className="text-[#15803d]" />
                    </div>
                    <div>
                        <p className="text-[12.5px] font-semibold text-[#15803d] leading-none">Today is a holiday</p>
                        <p className="text-[12px] text-[#15803d]/90 mt-1">{todayHoliday.name}</p>
                    </div>
                </div>
            )}

            {locError && (
                <div className="rounded-xl bg-[#fdecec] px-4 py-3 flex items-center gap-2.5 text-[#be123c]">
                    <AlertTriangle size={15} className="shrink-0" />
                    <span className="text-[12.5px] font-medium">{locError}</span>
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 ent-card ent-hero-tint p-6 flex flex-col justify-between min-h-[220px]">
                    <div className="flex justify-between items-start gap-3">
                        <div>
                            <p className="text-[12px] font-medium text-[#64748b] mb-1">Today&apos;s presence</p>
                            <h2 className="text-[20px] font-semibold text-[#0f172a] tracking-[-0.02em]">
                                {formatDate(new Date(), { weekday: 'long', month: 'long', day: 'numeric' })}
                            </h2>
                        </div>
                        {location && (
                            <span className="ent-badge ent-badge-success">
                                <CheckCircle size={11} />
                                Geo-verified
                            </span>
                        )}
                    </div>

                    <div className="grid grid-cols-2 gap-3.5 mt-6">
                        <div className="bg-white/80 rounded-xl border border-white p-4">
                            <div className="text-[11.5px] font-medium text-[#64748b] mb-1">Check-in</div>
                            <div className="text-[22px] font-semibold text-[#0f172a] tabular-nums tracking-tight">
                                {todayStatus?.checkInTime ? formatTime(todayStatus.checkInTime, { hour: '2-digit', minute: '2-digit', hour12: true }) : '--:--'}
                            </div>
                        </div>
                        <div className="bg-white/80 rounded-xl border border-white p-4">
                            <div className="text-[11.5px] font-medium text-[#64748b] mb-1">Check-out</div>
                            <div className="text-[22px] font-semibold text-[#0f172a] tabular-nums tracking-tight">
                                {todayStatus?.checkOutTime ? formatTime(todayStatus.checkOutTime, { hour: '2-digit', minute: '2-digit', hour12: true }) : '--:--'}
                            </div>
                        </div>
                    </div>
                </div>

                <div className="ent-card flex flex-col items-center justify-center p-6 text-center">
                    {todayStatus?.checkOutTime ? (
                        <div className="flex flex-col items-center justify-center p-5 bg-[#e6f7ee] rounded-xl w-full">
                            <div className="w-12 h-12 rounded-full bg-white flex items-center justify-center mb-3 text-[#15803d]">
                                <CheckCircle size={24} />
                            </div>
                            <h3 className="text-[14px] font-semibold text-[#15803d] mb-1">Shift complete</h3>
                            <p className="text-[12px] text-[#15803d]/90 tabular-nums">
                                {formatTime(todayStatus.checkInTime, { hour: '2-digit', minute: '2-digit', hour12: true })} – {formatTime(todayStatus.checkOutTime, { hour: '2-digit', minute: '2-digit', hour12: true })}
                            </p>
                        </div>
                    ) : !todayStatus?.checkInTime ? (
                        <div className="space-y-4 flex flex-col items-center">
                            <div className="w-14 h-14 rounded-full bg-[#111827] text-white flex items-center justify-center shadow-[var(--shadow-jet)]">
                                <LogIn size={22} />
                            </div>
                            <div className="space-y-1">
                                <p className="text-[13.5px] font-semibold text-[#0f172a]">Ready to start?</p>
                                <p className="text-[12px] text-[#64748b]">Record your check-in time for today.</p>
                            </div>
                            <button
                                onClick={handleCheckIn}
                                disabled={actionLoading}
                                className="btn-primary h-10 px-6 gap-2"
                            >
                                <LogIn size={15} />
                                {actionLoading ? 'Checking in…' : 'Check in'}
                            </button>
                        </div>
                    ) : (
                        <div className="space-y-4 flex flex-col items-center">
                            <div className="w-14 h-14 rounded-full bg-[#fdecec] text-[#be123c] flex items-center justify-center">
                                <LogOut size={22} />
                            </div>
                            <div className="space-y-1">
                                <p className="text-[13.5px] font-semibold text-[#0f172a]">Shift in progress</p>
                                <p className="text-[12px] text-[#64748b]">Check out when you finish for the day.</p>
                            </div>
                            <button
                                onClick={handleCheckOut}
                                disabled={actionLoading}
                                className="h-10 px-6 rounded-lg bg-[#be123c] hover:bg-[#9f1239] text-white text-[12.5px] font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                            >
                                <LogOut size={15} />
                                {actionLoading ? 'Checking out…' : 'Check out'}
                            </button>
                        </div>
                    )}
                </div>
            </div>

            <div className="ent-card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex justify-between items-center">
                    <h3 className="text-[13.5px] font-semibold text-[#0f172a]">Attendance history</h3>
                    <History size={15} className="text-[#64748b]" />
                </div>
                <div className="ent-table-container">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th className="text-left">Date</th>
                                <th className="text-left">In</th>
                                <th className="text-left">Out</th>
                                <th className="text-left">Status</th>
                                <th className="text-right">Verification</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan={5} className="py-12 text-center text-[12.5px] text-[#64748b]">
                                        Loading attendance history…
                                    </td>
                                </tr>
                            ) : attendance.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="px-6 py-12 text-center text-[#64748b]">
                                        <Info className="w-7 h-7 mx-auto mb-2 text-[#cbd5e1]" />
                                        <p className="text-[12.5px] font-medium">No attendance history yet</p>
                                    </td>
                                </tr>
                            ) : (
                                attendance.map((record) => (
                                    <tr key={record.id}>
                                        <td className="font-medium text-[#0f172a] whitespace-nowrap">
                                            {formatDate(record.date, { month: 'short', day: 'numeric', year: 'numeric' })}
                                        </td>
                                        <td className="text-[#334155] tabular-nums">
                                            {record.checkIn ? formatTime(record.checkIn, { hour: '2-digit', minute: '2-digit', hour12: true }) : '—'}
                                        </td>
                                        <td className="text-[#334155] tabular-nums">
                                            {record.checkOut ? formatTime(record.checkOut, { hour: '2-digit', minute: '2-digit', hour12: true }) : '—'}
                                        </td>
                                        <td>
                                            <span className={`ent-badge ${statusBadgeClass(record.status)}`}>
                                                {formatStatusLabel(record.status)}
                                            </span>
                                        </td>
                                        <td className="text-right">
                                            {(record.ipAddress || record.location) ? (
                                                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#475569]" title={`IP: ${record.ipAddress || 'N/A'}`}>
                                                    <span className={`w-1.5 h-1.5 rounded-full ${record.location ? 'bg-[#16a34a]' : 'bg-[#2563eb]'}`} />
                                                    Verified
                                                </span>
                                            ) : (
                                                <span className="text-[11.5px] text-[#94a3b8]">System</span>
                                            )}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}

import { Bell, LogOut, Search, User, Settings, HelpCircle, ChevronDown, Clock, Menu, Building2, Sun, Droplets, MoonStar, Check, Pause, Play, Square, Timer } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import NotificationCenter from './NotificationCenter';
import { useTheme, AppTheme } from '@/context/ThemeContext';
import { useSocket } from '@/context/SocketContext';
import { CommandPalette } from './ui/CommandPalette';
import { formatTime, formatDuration } from '@/lib/format';

const THEME_OPTIONS: { value: AppTheme; label: string; icon: typeof Sun }[] = [
    { value: 'default', label: 'Live', icon: Sun },
    { value: 'liquid-glass', label: 'Liquid Glass', icon: Droplets },
    { value: 'liquid-glass-dark', label: 'Liquid Glass Dark', icon: MoonStar },
];

export default function TopHeader() {
    const { user, logout } = useAuth();
    const { theme, setTheme } = useTheme();
    const isGlass = theme !== 'default';
    const [isProfileOpen, setIsProfileOpen] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const toast = useToast();

    // Attendance State
    const [attendanceLoading, setAttendanceLoading] = useState(false);
    const [checkedIn, setCheckedIn] = useState(false);
    const [checkedOut, setCheckedOut] = useState(false);
    const [checkInTime, setCheckInTime] = useState<string | null>(null);
    const [checkOutTime, setCheckOutTime] = useState<string | null>(null);
    const [statusFetched, setStatusFetched] = useState(false);

    const handleLogout = () => {
        logout();
        window.location.href = '/login';
    };

    // Close dropdown when clicking outside
    useEffect(() => {
        function handleClickOutside(event: MouseEvent | TouchEvent) {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsProfileOpen(false);
            }
        }
        document.addEventListener("mousedown", handleClickOutside);
        document.addEventListener("touchstart", handleClickOutside, { passive: true });
        return () => {
            document.removeEventListener("mousedown", handleClickOutside);
            document.removeEventListener("touchstart", handleClickOutside);
        };
    }, []);

    // Fetch Attendance Status on Mount
    useEffect(() => {
        if (user) {
            fetchStatus();
        }
    }, [user]);

    const fetchStatus = async () => {
        try {
            const res = await api.get('/attendance-leave/today-status');
            setCheckedIn(res.data.checkedIn);
            setCheckedOut(res.data.checkedOut);
            setCheckInTime(res.data.checkInTime);
            setCheckOutTime(res.data.checkOutTime);
        } catch (error) {
            console.error('Failed to fetch attendance status', error);
        } finally {
            setStatusFetched(true);
        }
    };

    const isAdmin = user?.roles?.some((r: any) => r.role?.name === 'Admin' || r.role?.name === 'Super Admin' || r === 'Admin' || r === 'Super Admin');

    const handleCheckIn = async () => {
        setAttendanceLoading(true);
        try {
            let latitude: number | null = null;
            let longitude: number | null = null;
            if (typeof navigator !== 'undefined' && navigator.geolocation) {
                try {
                    const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
                        navigator.geolocation.getCurrentPosition(resolve, reject, {
                            enableHighAccuracy: false,
                            timeout: 4000,
                            maximumAge: 60000,
                        });
                    });
                    latitude = pos.coords.latitude;
                    longitude = pos.coords.longitude;
                } catch {
                    // Geo optional — continue without coordinates
                }
            }
            await api.post('/attendance-leave/check-in', { latitude, longitude });
            toast.success('Checked in successfully!');
            await fetchStatus();
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to check in');
        } finally {
            setAttendanceLoading(false);
        }
    };

    const handleCheckOut = async () => {
        setAttendanceLoading(true);
        try {
            await api.post('/attendance-leave/check-out');
            toast.success('Checked out successfully!');
            await fetchStatus();
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to check out');
        } finally {
            setAttendanceLoading(false);
        }
    };

    // ── Global timer bar ────────────────────────────────────────────────────
    // Active timer comes from GET /timesheets/timer/active (includes task title
    // and project name). Any failure (401/404/...) silently hides the bar.
    const { socket } = useSocket();
    const [activeTimer, setActiveTimer] = useState<any>(null);
    const [timerNow, setTimerNow] = useState(() => Date.now());
    const [serverOffset, setServerOffset] = useState(0);
    const [timerBusy, setTimerBusy] = useState(false);
    // Paused timers aren't returned by GET /timer/active (running only), so the
    // socket refresh must not hide a timer the user just paused locally.
    const activeTimerRef = useRef<any>(null);
    useEffect(() => { activeTimerRef.current = activeTimer; }, [activeTimer]);
    // Set synchronously BEFORE the pause request resolves: the backend emits
    // TIMER_UPDATED before the HTTP response, so the state ref would be stale.
    const pausedLocallyRef = useRef(false);

    const fetchActiveTimer = useCallback(async () => {
        try {
            const res = await api.get('/timesheets/timer/active');
            const timer = res.data || null;
            if (!timer && pausedLocallyRef.current) {
                // The endpoint only returns running timers: keep the locally paused
                // one (merge so task/project relations are never lost).
                setActiveTimer((prev: any) => {
                    const current = prev ?? activeTimerRef.current;
                    return current ? { ...current } : null;
                });
                return;
            }
            setActiveTimer(timer);
            if (timer?.serverTime) {
                setServerOffset(new Date(timer.serverTime).getTime() - Date.now());
            }
        } catch (error: any) {
            // 401/404 (no permission / no timer) stay silent; only real failures are logged.
            const status = error?.response?.status;
            if (!status || status >= 500) {
                console.error('Failed to fetch active timer', error);
            }
            setActiveTimer(null);
        }
    }, []);

    useEffect(() => {
        if (user) fetchActiveTimer();
    }, [user, fetchActiveTimer]);

    // Realtime refresh: the backend emits TIMER_UPDATED to the project room.
    useEffect(() => {
        if (!socket) return;
        const handleTimerUpdated = () => {
            // A pause emits TIMER_UPDATED before its HTTP response lands; the
            // synchronous flag prevents the stale refetch from wiping the bar.
            if (pausedLocallyRef.current) return;
            fetchActiveTimer();
        };
        socket.on('TIMER_UPDATED', handleTimerUpdated);
        return () => { socket.off('TIMER_UPDATED', handleTimerUpdated); };
    }, [socket, fetchActiveTimer]);

    // Tick once a second while the timer is running (paused timers don't move).
    useEffect(() => {
        if (!activeTimer || activeTimer.isPaused) return;
        const interval = setInterval(() => setTimerNow(Date.now()), 1000);
        return () => clearInterval(interval);
    }, [activeTimer]);

    const elapsedSeconds = useMemo(() => {
        if (!activeTimer) return 0;
        const accumulated = activeTimer.accumulatedTime || 0;
        if (activeTimer.isPaused) return accumulated;
        const startedAt = new Date(activeTimer.startTime).getTime();
        return accumulated + Math.max(0, Math.floor(((timerNow + serverOffset) - startedAt) / 1000));
    }, [activeTimer, timerNow, serverOffset]);

    const handleTimerAction = async (action: 'pause' | 'resume' | 'stop') => {
        if (!activeTimer || timerBusy) return;
        setTimerBusy(true);
        // Flip synchronously BEFORE the request: the backend emits TIMER_UPDATED
        // ahead of the HTTP response, so this must not wait on state.
        pausedLocallyRef.current = action === 'pause';
        try {
            if (action === 'stop') {
                const res = await api.post(`/timesheets/timer/stop/${activeTimer.id}`);
                setActiveTimer(null);
                const hours = res.data?.durationHours;
                toast.success(hours ? `Work logged: ${hours} h` : 'Timer stopped');
            } else {
                const res = await api.post(`/timesheets/timer/${action}/${activeTimer.id}`);
                if (action === 'pause') {
                    // Keep the paused timer visible so it can be resumed from the bar
                    // (the active endpoint only returns running timers).
                    setActiveTimer((prev: any) => ({ ...prev, ...res.data, isPaused: true }));
                } else {
                    await fetchActiveTimer();
                }
            }
        } catch (error: any) {
            // Restore the pre-action paused state on failure.
            pausedLocallyRef.current = !!activeTimer.isPaused;
            toast.error(error?.response?.data?.error || `Failed to ${action} timer`);
        } finally {
            setTimerBusy(false);
        }
    };

    const handleOpenMenu = () => {
        window.dispatchEvent(new CustomEvent('open-mobile-menu'));
    };

    return (
        <header className={`app-header${isGlass ? ' glass-header' : ''}`}>
            {/* Mobile Menu Trigger & Brand */}
            <div className="flex items-center gap-3 md:hidden">
                <button 
                    type="button"
                    onClick={handleOpenMenu}
                    aria-label="Open navigation menu"
                    className="p-2 -ml-2 text-slate-600 hover:bg-slate-50 rounded-lg transition-colors duration-200"
                >
                    <Menu size={20} aria-hidden="true" />
                </button>
                <div className="flex items-center gap-2">
                    <div className="w-7 h-7 bg-primary-600 rounded-lg flex items-center justify-center shadow-sm">
                        <Building2 size={16} className="text-white" />
                    </div>
                    <span className="text-sm font-black tracking-tight text-primary-900 uppercase">Applizor</span>
                </div>
            </div>

            {/* Left Side (Search - Desktop only) */}
            <div className="relative flex-1 max-w-md hidden md:block">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={16} aria-hidden="true" />
                <input
                    type="text"
                    placeholder="Global search... (⌘K)"
                    aria-label="Global search"
                    className="app-search"
                    onClick={() => window.dispatchEvent(new CustomEvent('open-command-palette'))}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            const query = (e.target as HTMLInputElement).value.trim();
                            if (query) {
                                window.location.href = `/search?q=${encodeURIComponent(query)}`;
                            }
                        }
                    }}
                />
                <kbd className="absolute right-3 top-1/2 -translate-y-1/2 hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono text-slate-400 bg-slate-100/80 rounded border border-slate-200/60">
                    ⌘K
                </kbd>
            </div>

            {/* Right Side Actions */}
            <div className="flex items-center gap-1.5 md:gap-3">

                {/* Active timer (global) */}
                {activeTimer && (
                    <div
                        role="group"
                        aria-label="Active timer"
                        className={`flex items-center gap-1 sm:gap-2 px-1.5 sm:px-2.5 py-1.5 rounded-lg border transition-colors ${activeTimer.isPaused
                            ? 'bg-amber-50 border-amber-200'
                            : 'bg-white border-slate-200'
                            }${isGlass ? ' glass-panel' : ''}`}
                    >
                        <Timer
                            size={14}
                            aria-hidden="true"
                            className={`hidden sm:block shrink-0 ${activeTimer.isPaused ? 'text-amber-600' : 'text-primary-600'}`}
                        />
                        <div className="hidden sm:flex flex-col leading-none min-w-0 max-w-[150px]">
                            <Link
                                href={activeTimer.taskId ? `/tasks?taskId=${activeTimer.taskId}` : `/projects/${activeTimer.projectId}`}
                                className="text-[10px] font-bold text-slate-700 hover:text-primary-700 truncate"
                                title={activeTimer.task?.title || activeTimer.project?.name || 'Timer'}
                            >
                                {activeTimer.task?.title || activeTimer.project?.name || 'Timer'}
                            </Link>
                            {activeTimer.task?.title && activeTimer.project?.name && (
                                <span className="text-[9px] font-semibold text-slate-400 truncate mt-0.5">
                                    {activeTimer.project.name}
                                </span>
                            )}
                        </div>
                        <span
                            className={`text-[11px] font-mono font-bold tabular-nums ${activeTimer.isPaused ? 'text-amber-700' : 'text-slate-700'}`}
                            aria-label={`Elapsed ${formatDuration(elapsedSeconds)}`}
                        >
                            {formatDuration(elapsedSeconds)}
                        </span>
                        <div className="flex items-center gap-0.5">
                            <button
                                type="button"
                                onClick={() => handleTimerAction(activeTimer.isPaused ? 'resume' : 'pause')}
                                disabled={timerBusy}
                                aria-label={activeTimer.isPaused ? 'Resume timer' : 'Pause timer'}
                                title={activeTimer.isPaused ? 'Resume timer' : 'Pause timer'}
                                className="p-1.5 rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors disabled:opacity-50"
                            >
                                {activeTimer.isPaused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
                            </button>
                            <button
                                type="button"
                                onClick={() => handleTimerAction('stop')}
                                disabled={timerBusy}
                                aria-label="Stop timer"
                                title="Stop timer"
                                className="p-1.5 rounded text-rose-500 hover:bg-rose-50 hover:text-rose-700 transition-colors disabled:opacity-50"
                            >
                                <Square size={11} aria-hidden="true" />
                            </button>
                        </div>
                    </div>
                )}

                {/* Attendance Button */}
                {statusFetched && !checkedOut && !isAdmin && (
                    <div className="flex items-center gap-2">
                        {checkInTime && (
                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-tight hidden md:inline-block">
                                In: {formatTime(checkInTime)}
                            </span>
                        )}
                        <button
                            onClick={checkedIn ? handleCheckOut : handleCheckIn}
                            disabled={attendanceLoading}
                            className={`
                                flex items-center gap-2 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider
                                transition-[background-color,border-color,box-shadow] duration-200 shadow-sm
                                ${checkedIn
                                    ? 'bg-amber-50 text-amber-700 hover:bg-amber-100 border border-amber-200'
                                    : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200'
                                }
                                ${attendanceLoading ? 'opacity-70 cursor-wait' : ''}
                            `}
                        >
                            <Clock size={14} />
                            {attendanceLoading ? 'Processing...' : (checkedIn ? 'Check Out' : 'Check In')}
                        </button>
                    </div>
                )}
                {statusFetched && checkedOut && !isAdmin && (
                    <div className="hidden md:flex items-center gap-3 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-400 cursor-default">
                        <div className="flex flex-col items-end leading-none gap-0.5">
                            <span className="text-[9px] font-bold">
                                IN: {checkInTime ? formatTime(checkInTime) : '--'}
                            </span>
                            <span className="text-[9px] font-bold">
                                OUT: {checkOutTime ? formatTime(checkOutTime) : '--'}
                            </span>
                        </div>
                        <div className="h-6 w-px bg-slate-200"></div>
                        <div className="flex items-center gap-2">
                            <Clock size={14} />
                            <span className="text-[10px] font-black uppercase tracking-wider">Completed</span>
                        </div>
                    </div>
                )}

                {/* Mobile search entry point (the desktop field above is hidden below md) */}
                <button
                    type="button"
                    onClick={() => window.dispatchEvent(new CustomEvent('open-command-palette'))}
                    aria-label="Search"
                    className="md:hidden p-2 text-slate-600 hover:bg-slate-50 rounded-lg transition-colors duration-200"
                >
                    <Search size={18} aria-hidden="true" />
                </button>

                <NotificationCenter />

                <Link
                    href="/helpdesk"
                    className="hidden md:flex p-2 text-slate-500 hover:bg-slate-50 hover:text-primary-600 rounded-lg transition-colors duration-200"
                    title="Helpdesk"
                    aria-label="Helpdesk"
                >
                    <HelpCircle size={18} aria-hidden="true" />
                </Link>

                {/* Profile Dropdown */}
                <div className="relative" ref={dropdownRef}>
                    <button
                        type="button"
                        onClick={() => setIsProfileOpen(!isProfileOpen)}
                        aria-haspopup="menu"
                        aria-expanded={isProfileOpen}
                        className="flex items-center gap-3 pl-2 pr-1.5 py-1 rounded-lg transition-colors duration-200 border border-transparent hover:bg-slate-50 hover:border-slate-100"
                    >
                        {/* Visible name/role remain the accessible name (WCAG 2.5.3); this hint is additive. */}
                        <span className="sr-only">Account menu</span>
                        <div className="text-right hidden md:block">
                            <p className="text-[11px] font-black text-slate-900 leading-none">{user?.firstName} {user?.lastName}</p>
                            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest leading-none mt-1">
                                {(() => {
                                    const roles = user?.roles || [];
                                    const first = roles[0];
                                    if (typeof first === 'string') return first;
                                    if (first && typeof first === 'object' && (first as any).role?.name) return (first as any).role.name;
                                    if (first && typeof first === 'object' && (first as any).name) return (first as any).name;
                                    return 'User';
                                })()}
                            </p>
                        </div>
                        <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-primary-600 to-primary-800 text-white flex items-center justify-center font-black text-xs shadow-sm ring-2 ring-white">
                            {user?.firstName?.[0]}{user?.lastName?.[0]}
                        </div>
                        <ChevronDown size={14} aria-hidden="true" className={`text-slate-400 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${isProfileOpen ? 'rotate-180' : ''}`} />
                    </button>

                    {isProfileOpen && (
                        <div className={`absolute right-0 top-full mt-2 w-56 bg-white/95 backdrop-blur-md rounded-lg shadow-lg border border-slate-100 py-1 animate-in fade-in zoom-in-95 duration-150 origin-top-right${isGlass ? ' glass-overlay' : ''}`}>
                            <div className="px-4 py-3 border-b border-slate-50 md:hidden">
                                <p className="text-sm font-black text-slate-900">{user?.firstName} {user?.lastName}</p>
                                <p className="text-xs text-slate-500">{user?.email}</p>
                            </div>

                            {/* Theme quick switch — personal preference, no permission gate */}
                            <div className="px-2 pt-2 pb-1 border-b border-slate-50">
                                <p className="px-2 pb-1 text-[9px] font-black uppercase tracking-widest text-slate-400">Theme</p>
                                <div role="group" aria-label="Interface theme" className="space-y-0.5">
                                    {THEME_OPTIONS.map((option) => {
                                        const Icon = option.icon;
                                        const selected = theme === option.value;
                                        return (
                                            <button
                                                key={option.value}
                                                type="button"
                                                onClick={() => setTheme(option.value)}
                                                aria-pressed={selected}
                                                className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-[11px] font-bold transition-colors duration-150 ${selected
                                                    ? 'text-primary-700 bg-primary-50'
                                                    : 'text-slate-600 hover:text-primary-700 hover:bg-primary-50'
                                                }`}
                                            >
                                                <Icon size={14} className="flex-shrink-0" />
                                                <span className="flex-1 text-left whitespace-nowrap">{option.label}</span>
                                                {selected && <Check size={14} className="flex-shrink-0 text-primary-600" />}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="p-1">
                                <Link href="/profile" className="flex items-center gap-3 px-3 py-2 text-[11px] font-bold text-slate-600 hover:text-primary-700 hover:bg-primary-50 rounded-md transition-colors duration-150">
                                    <User size={14} /> My Profile
                                </Link>
                                <Link href="/settings" className="flex items-center gap-3 px-3 py-2 text-[11px] font-bold text-slate-600 hover:text-primary-700 hover:bg-primary-50 rounded-md transition-colors duration-150">
                                    <Settings size={14} /> Settings
                                </Link>
                            </div>

                            <div className="border-t border-slate-50 p-1 mt-1">
                                <button
                                    onClick={handleLogout}
                                    className="w-full flex items-center gap-3 px-3 py-2 text-[11px] font-bold text-rose-600 hover:bg-rose-50 rounded-md transition-colors duration-150"
                                >
                                    <LogOut size={14} /> Logout Session
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Global ⌘K command palette */}
            <CommandPalette />
        </header>
    );
}

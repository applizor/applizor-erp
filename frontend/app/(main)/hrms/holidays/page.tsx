'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useEffect, useState } from 'react';
import { holidaysApi, Holiday } from '@/lib/api/attendance';
import { PermissionGuard } from '@/components/PermissionGuard';
import { ChevronLeft, ChevronRight, Plus, Calendar, Trash2, Globe, Briefcase, Building2 } from 'lucide-react';
import { useConfirm } from '@/context/ConfirmationContext';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { formatDate, formatDateTime } from '@/lib/format';

export default function HolidaysPage() {
    const toast = useToast();
    const [holidays, setHolidays] = useState<Holiday[]>([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [formData, setFormData] = useState({
        name: '',
        date: '',
        type: 'national'
    });

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            const data = await holidaysApi.getAll(new Date().getFullYear());
            setHolidays(data);
        } catch (error) {
            console.error('Failed to load holidays:', error);
            toast.error('Failed to load holidays');
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            await holidaysApi.create({
                ...formData,
                type: formData.type as 'national' | 'regional' | 'company'
            });
            setIsModalOpen(false);
            setFormData({ name: '', date: '', type: 'national' });
            loadData();
            toast.success('Holiday added successfully');
        } catch (error) {
            console.error('Failed to create holiday:', error);
            toast.error('Failed to add holiday');
        }
    };

    const { confirm } = useConfirm();

    const handleDelete = async (id: string) => {
        if (await confirm({ message: 'Are you sure you want to delete this holiday?', type: 'danger' })) {
            try {
                await holidaysApi.delete(id);
                loadData();
                toast.success('Holiday deleted');
            } catch (error) {
                console.error('Failed to delete:', error);
                toast.error('Failed to delete holiday');
            }
        }
    };

    const getHolidayIcon = (type: string) => {
        switch (type) {
            case 'national': return <Globe className="w-3.5 h-3.5" />;
            case 'regional': return <Briefcase className="w-3.5 h-3.5" />;
            case 'company': return <Building2 className="w-3.5 h-3.5" />;
            default: return <Calendar className="w-3.5 h-3.5" />;
        }
    };

    const [viewMode, setViewMode] = useState<'list' | 'calendar' | 'single-month'>('list');
    const [selectedDate, setSelectedDate] = useState(new Date());

    // Helper to generate calendar grid for a specific month
    const renderMonthCalendar = (monthIndex: number, year: number, isInteractive = true) => {
        const firstDay = new Date(year, monthIndex, 1).getDay();
        const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
        const monthName = formatDateTime(new Date(year, monthIndex), { month: 'long' });
        const hasHolidays = holidays.some(h => {
            const d = new Date(h.date);
            return d.getMonth() === monthIndex && d.getFullYear() === year;
        });

        const days = [];
        for (let i = 0; i < firstDay; i++) {
            days.push(<div key={`empty-${i}`} className="h-8 w-8" />);
        }

        for (let day = 1; day <= daysInMonth; day++) {
            const dateStr = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const holiday = holidays.find(h => h.date === dateStr);

            days.push(
                <div
                    key={day}
                    className={`h-8 w-8 flex items-center justify-center rounded-full text-[12px] font-medium relative group transition-all tabular-nums
                    ${holiday
                        ? (holiday.type === 'national' ? 'bg-[#1d4ed8] text-white'
                            : holiday.type === 'regional' ? 'bg-[#ea580c] text-white'
                                : 'bg-[#7c3aed] text-white')
                        : 'text-[#475569] hover:bg-[#f1f5f9]'}
                `}
                >
                    {day}
                    {holiday && (
                        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 hidden group-hover:block z-20 w-max max-w-[190px]">
                            <div className="bg-[#111827] text-white text-[11px] py-2 px-3 rounded-xl shadow-[var(--shadow-modal)]">
                                <p className="font-semibold border-b border-white/15 pb-1 mb-1">{holiday.name}</p>
                                <div className="flex justify-between gap-4 text-white/80">
                                    <span className="capitalize">{holiday.type}</span>
                                    <span>{formatDate(holiday.date, { weekday: 'short' })}</span>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            );
        }

        return (
            <div
                key={monthName}
                onClick={() => {
                    if (isInteractive) {
                        setSelectedDate(new Date(year, monthIndex, 1));
                        setViewMode('single-month');
                    }
                }}
                className={`ent-card p-5 transition-all duration-200 ${isInteractive ? 'ent-card-interactive cursor-pointer' : ''} ${hasHolidays && isInteractive ? 'ent-hero-tint' : ''}`}
            >
                <div className="flex justify-between items-center mb-4">
                    <h3 className="text-[14px] font-semibold text-[#0f172a]">{monthName}</h3>
                    {hasHolidays && <div className="h-2 w-2 rounded-full bg-[#111827]" />}
                </div>

                <div className="grid grid-cols-7 gap-1 text-center mb-2">
                    {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, idx) => (
                        <span key={`${d}-${idx}`} className="text-[10.5px] font-medium text-[#94a3b8]">{d}</span>
                    ))}
                </div>
                <div className="grid grid-cols-7 gap-1 place-items-center">
                    {days}
                </div>
            </div>
        );
    };

    const renderCalendarView = () => {
        const year = new Date().getFullYear();
        return (
            <div className="animate-fade-in space-y-4">
                <p className="text-[12.5px] text-[#64748b] text-center">Select a month to inspect scheduled holidays</p>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {Array.from({ length: 12 }).map((_, i) => renderMonthCalendar(i, year))}
                </div>
            </div>
        );
    };

    const renderSingleMonthView = () => {
        const monthIndex = selectedDate.getMonth();
        const year = selectedDate.getFullYear();
        const monthName = formatDateTime(selectedDate, { month: 'long' });

        const monthHolidays = holidays.filter(h => {
            const d = new Date(h.date);
            return d.getMonth() === monthIndex && d.getFullYear() === year;
        }).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

        const changeMonth = (delta: number) => {
            const newDate = new Date(selectedDate);
            newDate.setMonth(newDate.getMonth() + delta);
            setSelectedDate(newDate);
        };

        return (
            <div className="animate-fade-in max-w-5xl mx-auto space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <button onClick={() => setViewMode('calendar')} className="btn-secondary h-9 gap-1.5">
                        <ChevronLeft className="w-4 h-4" /> Year view
                    </button>

                    <div className="flex items-center gap-4 bg-white/90 px-3.5 py-1.5 rounded-lg shadow-sm border border-slate-900/[0.08]">
                        <button onClick={() => changeMonth(-1)} className="p-1 hover:bg-[#f1f5f9] rounded-md text-[#475569] transition-colors" aria-label="Previous month">
                            <ChevronLeft className="w-4 h-4" />
                        </button>
                        <h2 className="text-[15px] font-semibold text-[#0f172a] w-36 text-center select-none tabular-nums">
                            {monthName} <span className="text-[#64748b] font-normal">{year}</span>
                        </h2>
                        <button onClick={() => changeMonth(1)} className="p-1 hover:bg-[#f1f5f9] rounded-md text-[#475569] transition-colors" aria-label="Next month">
                            <ChevronRight className="w-4 h-4" />
                        </button>
                    </div>

                    <div className="w-24 hidden sm:block" />
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    <div className="lg:col-span-2">
                        <div className="ent-card p-6">
                            <div className="grid grid-cols-7 gap-3 text-center mb-4">
                                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
                                    <span key={d} className="text-[11.5px] font-medium text-[#64748b]">{d}</span>
                                ))}
                            </div>
                            <div className="grid grid-cols-7 gap-2.5">
                                {(() => {
                                    const firstDay = new Date(year, monthIndex, 1).getDay();
                                    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
                                    const grid = [];

                                    for (let i = 0; i < firstDay; i++) grid.push(<div key={`empty-${i}`} className="h-14 lg:h-20" />);

                                    for (let day = 1; day <= daysInMonth; day++) {
                                        const dateStr = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                                        const holiday = holidays.find(h => h.date === dateStr);

                                        grid.push(
                                            <div key={day} className={`h-14 lg:h-20 rounded-xl flex flex-col items-center justify-start py-2 relative transition-all
                                                ${holiday
                                                    ? (holiday.type === 'national' ? 'bg-[#e8f2ff] text-[#1d4ed8]'
                                                        : holiday.type === 'regional' ? 'bg-[#fff2e5] text-[#c2410c]'
                                                            : 'bg-[#f1ebff] text-[#6d28d9]')
                                                    : 'bg-[#f8fafc]/70 hover:bg-white'}
                                            `}>
                                                <span className={`text-[13px] font-semibold tabular-nums ${holiday ? '' : 'text-[#475569]'}`}>{day}</span>
                                                {holiday && (
                                                    <div className={`w-1.5 h-1.5 rounded-full mt-1
                                                        ${holiday.type === 'national' ? 'bg-[#2563eb]'
                                                            : holiday.type === 'regional' ? 'bg-[#ea580c]'
                                                                : 'bg-[#7c3aed]'}
                                                    `} />
                                                )}
                                                {holiday && (
                                                    <span className="hidden lg:block text-[10px] font-medium text-center px-1.5 leading-tight mt-1 line-clamp-2">{holiday.name}</span>
                                                )}
                                            </div>
                                        );
                                    }
                                    return grid;
                                })()}
                            </div>
                        </div>
                    </div>

                    <div className="lg:col-span-1">
                        <div className="ent-card ent-hero-tint p-5 h-full space-y-4">
                            <h3 className="text-[14px] font-semibold text-[#0f172a] flex items-center gap-2">
                                <Calendar className="w-4 h-4 text-[#111827]" />
                                Events this month
                            </h3>

                            {monthHolidays.length > 0 ? (
                                <div className="space-y-3">
                                    {monthHolidays.map(holiday => (
                                        <div key={holiday.id} className="bg-white/85 p-4 rounded-xl border border-white space-y-1.5">
                                            <div className="flex items-center justify-between">
                                                <span className={`ent-badge capitalize
                                                    ${holiday.type === 'national' ? 'ent-badge-info'
                                                        : holiday.type === 'regional' ? 'ent-badge-warning'
                                                            : 'ent-badge-lavender'}
                                                `}>
                                                    {holiday.type}
                                                </span>
                                                <span className="text-[12.5px] font-semibold text-[#64748b] tabular-nums">
                                                    {new Date(holiday.date).getDate()}
                                                </span>
                                            </div>
                                            <h4 className="text-[13.5px] font-semibold text-[#0f172a] leading-snug">{holiday.name}</h4>
                                            <p className="text-[12px] text-[#64748b]">
                                                {formatDate(holiday.date, { weekday: 'long' })}
                                            </p>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="text-center py-10">
                                    <div className="w-11 h-11 bg-white/80 rounded-full flex items-center justify-center mx-auto mb-3">
                                        <Calendar className="w-5 h-5 text-[#94a3b8]" />
                                    </div>
                                    <p className="text-[12.5px] text-[#64748b]">No holidays scheduled this month</p>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        );
    };

    if (loading) return <LoadingSpinner />;

    const nationalCount = holidays.filter((h) => h.type === 'national').length;
    const regionalCount = holidays.filter((h) => h.type === 'regional').length;
    const companyCount = holidays.filter((h) => h.type === 'company').length;
    const upcomingCount = holidays.filter((h) => new Date(h.date) >= new Date()).length;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title={`Holiday calendar (${new Date().getFullYear()})`}
                subtitle="Company and public holiday schedule"
                icon={Calendar}
                actions={
                    <div className="flex flex-wrap items-center gap-2.5">
                        <div className="ent-seg-tabs" role="tablist" aria-label="Holiday view">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={viewMode === 'list'}
                                data-active={viewMode === 'list' ? 'true' : 'false'}
                                onClick={() => setViewMode('list')}
                                className="ent-seg-tab"
                            >
                                List
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={viewMode === 'calendar' || viewMode === 'single-month'}
                                data-active={(viewMode === 'calendar' || viewMode === 'single-month') ? 'true' : 'false'}
                                onClick={() => setViewMode('calendar')}
                                className="ent-seg-tab"
                            >
                                Calendar
                            </button>
                        </div>

                        <PermissionGuard module="Holiday" action="create">
                            <button
                                onClick={() => setIsModalOpen(true)}
                                className="btn-primary h-9 gap-1.5"
                            >
                                <Plus className="w-3.5 h-3.5" />
                                Add holiday
                            </button>
                        </PermissionGuard>
                    </div>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Total holidays"
                    value={holidays.length}
                    sublabel={`${upcomingCount} upcoming this year`}
                    visual="bars"
                    highlight
                />
                <MicroBentoCard
                    label="National"
                    value={nationalCount}
                    sublabel="Public statutory holidays"
                    visual="progress"
                    progress={holidays.length > 0 ? Math.round((nationalCount / holidays.length) * 100) : 0}
                />
                <MicroBentoCard
                    label="Regional"
                    value={regionalCount}
                    sublabel="Location-specific observances"
                />
                <MicroBentoCard
                    label="Company"
                    value={companyCount}
                    sublabel="Organization holidays"
                />
            </div>

            {viewMode === 'list' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 animate-fade-in">
                    {holidays.map((holiday) => (
                        <div key={holiday.id} className="ent-card ent-card-interactive flex flex-col justify-between group p-5 space-y-4">
                            <div className="flex justify-between items-start gap-2">
                                <span className={`ent-badge capitalize ${holiday.type === 'national' ? 'ent-badge-info' :
                                    holiday.type === 'regional' ? 'ent-badge-warning' :
                                        'ent-badge-lavender'
                                    }`}>
                                    {getHolidayIcon(holiday.type)}
                                    {holiday.type}
                                </span>
                                <PermissionGuard module="Holiday" action="delete">
                                    <button
                                        onClick={() => handleDelete(holiday.id)}
                                        title="Delete holiday"
                                        aria-label={`Delete ${holiday.name}`}
                                        className="w-7 h-7 rounded-full flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                    >
                                        <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                </PermissionGuard>
                            </div>
                            <div>
                                <h3 className="text-[14.5px] font-semibold text-[#0f172a] truncate" title={holiday.name}>{holiday.name}</h3>
                                <div className="mt-2 flex items-baseline gap-2">
                                    <span className="text-[28px] font-semibold text-[#111827] tracking-tight tabular-nums leading-none">
                                        {new Date(holiday.date).getDate()}
                                    </span>
                                    <span className="text-[12px] font-medium text-[#64748b]">
                                        {formatDate(holiday.date, { month: 'long', weekday: 'short' })}
                                    </span>
                                </div>
                            </div>
                        </div>
                    ))}

                    {holidays.length === 0 && (
                        <div className="col-span-full ent-card py-14 text-center">
                            <Calendar className="w-10 h-10 text-[#cbd5e1] mx-auto mb-2.5" />
                            <p className="text-[13px] font-medium text-[#64748b]">No holidays scheduled for this year.</p>
                        </div>
                    )}
                </div>
            ) : viewMode === 'single-month' ? (
                renderSingleMonthView()
            ) : (
                renderCalendarView()
            )}

            <Dialog
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title="Add holiday"
                maxWidth="md"
            >
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">Holiday name</label>
                        <input
                            type="text"
                            required
                            value={formData.name}
                            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                            placeholder="e.g. Independence Day"
                            className="ent-input h-10"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3.5">
                        <div className="ent-form-group">
                            <label className="ent-label">Date</label>
                            <input
                                type="date"
                                required
                                value={formData.date}
                                onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                                className="ent-input h-10"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Type</label>
                            <CustomSelect
                                value={formData.type}
                                onChange={(val) => setFormData({ ...formData, type: val })}
                                options={[
                                    { label: 'National', value: 'national' },
                                    { label: 'Regional', value: 'regional' },
                                    { label: 'Company', value: 'company' }
                                ]}
                                className="w-full"
                            />
                        </div>
                    </div>

                    <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                        <button
                            type="button"
                            onClick={() => setIsModalOpen(false)}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="btn-primary"
                        >
                            Create holiday
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}

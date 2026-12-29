'use client';

import React, { useState, useEffect } from 'react';
import { useParams } from 'next/navigation';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { Layout, Calendar, ChevronRight, ChevronLeft, Search, Plus, ListFilter } from 'lucide-react';

import dynamic from 'next/dynamic';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const TaskDrawer = dynamic(() => import('@/components/tasks/TaskDrawer'), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/20">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-[#111827]" role="status" aria-label="Loading" />
    </div>
  ),
});

interface Epic {
    id: string;
    title: string;
    status: string;
    startDate: string | null;
    dueDate: string | null;
    _count?: { tasksInEpic: number };
}

export default function RoadmapPage() {
    const { id: projectId } = useParams();
    const [epics, setEpics] = useState<Epic[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedEpic, setSelectedEpic] = useState<string | null>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [project, setProject] = useState<Record<string, any> | null>(null);
    const toast = useToast();
    const { can } = useProjectPermissions(project);

    useEffect(() => {
        if (!projectId) return;
        api.get(`/projects/${projectId}`)
            .then((res) => setProject(res.data))
            .catch(() => setProject(null));
    }, [projectId]);

    // Timeline settings
    const [viewDate, setViewDate] = useState(new Date()); // Current month view
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    useEffect(() => {
        fetchEpics();
    }, [projectId]);

    const fetchEpics = async () => {
        try {
            setLoading(true);
            const res = await api.get(`/tasks?projectId=${projectId}&type=epic`);
            setEpics(res.data?.tasks || res.data || []);
        } catch (error) {
            toast.error('Failed to load roadmap');
        } finally {
            setLoading(false);
        }
    };

    // Calculate timeline dates (Current month + 2 months)
    const getTimelineDays = () => {
        const start = new Date(viewDate.getFullYear(), viewDate.getMonth(), 1);
        const days = [];
        for (let i = 0; i < 90; i++) { // Show 90 days
            const d = new Date(start);
            d.setDate(start.getDate() + i);
            days.push(d);
        }
        return days;
    };

    const timelineDays = getTimelineDays();
    const startDate = timelineDays[0];
    const endDate = timelineDays[timelineDays.length - 1];

    const getBarRange = (startStr: string | null, dueStr: string | null): { left: number; width: number } | null => {
        if (!startStr && !dueStr) return null;
        const winStart = startDate.getTime();
        const winEnd = endDate.getTime();
        const totalMs = winEnd - winStart;
        if (totalMs <= 0) return null;
        const rawStart = startStr ? new Date(startStr).getTime() : new Date(dueStr!).getTime();
        const rawEnd = dueStr ? new Date(dueStr).getTime() : rawStart;
        const itemStart = Math.min(rawStart, rawEnd);
        const itemEnd = Math.max(rawStart, rawEnd);
        if (itemEnd < winStart || itemStart > winEnd) return null;
        const clampedStart = Math.max(itemStart, winStart);
        const clampedEnd = Math.min(itemEnd, winEnd);
        const left = ((clampedStart - winStart) / totalMs) * 100;
        const width = Math.max(4, ((clampedEnd - clampedStart) / totalMs) * 100);
        return { left, width };
    };

    const getPosition = (dateStr: string | null) => {
        if (!dateStr) return null;
        const t = new Date(dateStr).getTime();
        const winStart = startDate.getTime();
        const winEnd = endDate.getTime();
        if (t < winStart || t > winEnd) return null;
        return ((t - winStart) / (winEnd - winStart)) * 100;
    };

    if (loading) return <div className="p-8 text-center text-slate-500 font-medium text-xs">Building roadmap...</div>;

    return (
        <div className="space-y-5 h-full flex flex-col pb-12">
            <div className="flex flex-wrap justify-between items-center gap-3">
                <div>
                    <h2 className="text-lg font-semibold text-slate-900 tracking-tight">Roadmap</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Visual timeline of your project epics</p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                    <div className="ent-seg-tabs" role="group" aria-label="Timeline navigation">
                        <button
                            type="button"
                            aria-label="Previous month"
                            className="ent-seg-tab inline-flex items-center justify-center px-2.5"
                            onClick={() => {
                                const d = new Date(viewDate);
                                d.setMonth(d.getMonth() - 1);
                                setViewDate(d);
                            }}
                        >
                            <ChevronLeft size={14} aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            data-active="true"
                            className="ent-seg-tab"
                            onClick={() => setViewDate(new Date())}
                        >
                            Today
                        </button>
                        <button
                            type="button"
                            aria-label="Next month"
                            className="ent-seg-tab inline-flex items-center justify-center px-2.5"
                            onClick={() => {
                                const d = new Date(viewDate);
                                d.setMonth(d.getMonth() + 1);
                                setViewDate(d);
                            }}
                        >
                            <ChevronRight size={14} aria-hidden="true" />
                        </button>
                    </div>
                    {can('tasks', 'create') && (
                        <button
                            type="button"
                            onClick={() => {
                                setSelectedEpic('new');
                                setIsModalOpen(true);
                            }}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" /> Create epic
                        </button>
                    )}
                </div>
            </div>

            <div className="ent-card flex-1 flex flex-col overflow-hidden min-h-[560px]">
                {/* Timeline Header */}
                <div className="flex border-b border-slate-900/[0.06]">
                    <div className="w-72 sm:w-80 border-r border-slate-900/[0.06] px-4 py-3 text-xs font-medium text-slate-500 bg-white/75">
                        Epic details
                    </div>
                    <div className="flex-1 relative bg-white/50">
                        <div className="flex h-full">
                            {/* Monthly Ticks */}
                            {[0, 30, 60].map(offset => {
                                const d = new Date(startDate);
                                d.setDate(d.getDate() + offset);
                                return (
                                    <div key={offset} className="flex-1 border-r border-slate-900/[0.05] px-2 py-3 text-xs font-medium text-slate-500 text-center">
                                        {months[d.getMonth()]} {d.getFullYear()}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>

                {/* Scoped Content */}
                <div className="flex-1 overflow-y-auto divide-y divide-slate-900/[0.05]">
                    {epics.map(epic => {
                        const bar = getBarRange(epic.startDate, epic.dueDate);

                        return (
                            <div key={epic.id} className="group flex hover:bg-white/60 transition-colors">
                                <div className="w-72 sm:w-80 border-r border-slate-900/[0.06] p-4 flex items-center gap-3 shrink-0">
                                    <div className="w-8 h-8 rounded-lg bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center shrink-0">
                                        <Layout size={14} aria-hidden="true" />
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSelectedEpic(epic.id);
                                            setIsModalOpen(true);
                                        }}
                                        className="flex-1 min-w-0 text-left"
                                    >
                                        <h4 className="text-[13px] font-semibold text-slate-900 truncate group-hover:text-violet-700 transition-colors">{epic.title}</h4>
                                        <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                            {epic._count?.tasksInEpic || 0} issues · {epic.status}
                                        </p>
                                    </button>
                                </div>
                                <div className="flex-1 relative h-16 p-4">
                                    {bar ? (
                                        <div
                                            onClick={() => {
                                                setSelectedEpic(epic.id);
                                                setIsModalOpen(true);
                                            }}
                                            className="absolute h-8 bg-[#6d28d9] rounded-lg shadow-sm flex items-center px-3 group-hover:bg-[#5b21b6] transition-all cursor-pointer border border-white"
                                            style={{
                                                left: `${bar.left}%`,
                                                width: `${bar.width}%`,
                                                top: '50%',
                                                transform: 'translateY(-50%)'
                                            }}
                                        >
                                            <span className="text-[11px] font-semibold text-white whitespace-nowrap overflow-hidden text-ellipsis">
                                                {epic.title}
                                            </span>
                                        </div>
                                    ) : (
                                        <div className="absolute inset-0 flex items-center px-4">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSelectedEpic(epic.id);
                                                    setIsModalOpen(true);
                                                }}
                                                className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-white/80 px-3 py-1 text-xs font-medium text-slate-500 hover:border-violet-400 hover:text-violet-700 transition-colors"
                                            >
                                                <Calendar size={12} aria-hidden="true" /> {epic.startDate || epic.dueDate ? 'Outside 90-day window — edit dates' : 'Set dates to plot'}
                                            </button>
                                        </div>
                                    )}

                                    {/* Vertical Day Grid (Subtle) */}
                                    <div className="absolute inset-0 flex pointer-events-none opacity-40">
                                        {[...Array(9)].map((_, i) => (
                                            <div key={i} className="flex-1 border-r border-slate-200/60 border-dashed" />
                                        ))}
                                    </div>

                                    {/* Today Indicator */}
                                    {getPosition(new Date().toISOString()) !== null && (
                                        <div
                                            className="absolute top-0 bottom-0 w-[2px] bg-rose-500 z-20 pointer-events-none flex flex-col items-center"
                                            style={{ left: `${getPosition(new Date().toISOString())}%` }}
                                        >
                                            <div className="w-2 h-2 rounded-full bg-rose-600 -translate-y-1/2" />
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}

                    {epics.length === 0 && (
                        <div className="flex-1 flex flex-col items-center justify-center p-16 text-center">
                            <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mb-3">
                                <Search size={22} aria-hidden="true" />
                            </div>
                            <h3 className="text-sm font-semibold text-slate-900 mb-1">No epics found</h3>
                            <p className="text-xs text-slate-500 max-w-xs">Create an issue with type &apos;Epic&apos; and set its start and due dates to visualize it on the roadmap.</p>
                        </div>
                    )}
                </div>
            </div>

            {isModalOpen && selectedEpic && (
                <TaskDrawer
                    taskId={selectedEpic}
                    projectId={projectId as string}
                    canUpdate={can('tasks', 'edit')}
                    canCreate={can('tasks', 'create')}
                    onClose={() => {
                        setIsModalOpen(false);
                        fetchEpics();
                    }}
                    onUpdate={() => {}}
                />
            )}
        </div>
    );
}

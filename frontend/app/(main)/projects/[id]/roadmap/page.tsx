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
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-primary-600" role="status" aria-label="Loading" />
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

    if (loading) return <div className="p-8 text-center text-gray-500 font-bold uppercase tracking-widest text-xs animate-pulse">Building Roadmap...</div>;

    return (
        <div className="space-y-8 h-full flex flex-col">
            <div className="flex justify-between items-center mb-6">
                <div>
                    <h2 className="text-xl font-black text-gray-900 tracking-tight">Roadmap</h2>
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-widest">Visual timeline of your project epics</p>
                </div>
                <div className="flex gap-2">
                    <button className="p-2 hover:bg-gray-100 rounded border border-gray-200" onClick={() => {
                        const d = new Date(viewDate);
                        d.setMonth(d.getMonth() - 1);
                        setViewDate(d);
                    }}>
                        <ChevronLeft size={16} />
                    </button>
                    <button className="px-4 py-2 bg-white border border-gray-200 rounded text-[10px] font-black uppercase tracking-widest" onClick={() => setViewDate(new Date())}>
                        Today
                    </button>
                    <button className="p-2 hover:bg-gray-100 rounded border border-gray-200" onClick={() => {
                        const d = new Date(viewDate);
                        d.setMonth(d.getMonth() + 1);
                        setViewDate(d);
                    }}>
                        <ChevronRight size={16} />
                    </button>
                    {can('tasks', 'create') && (
                        <button
                            onClick={() => {
                                setSelectedEpic('new');
                                setIsModalOpen(true);
                            }}
                            className="flex items-center gap-2 bg-gray-900 text-white px-4 py-2 rounded text-[10px] font-black uppercase tracking-widest hover:bg-gray-800 transition-all"
                        >
                            <Plus size={14} /> Create Epic
                        </button>
                    )}
                </div>
            </div>

            <div className="ent-card flex-1 flex flex-col overflow-hidden min-h-[600px]">
                {/* Timeline Header */}
                <div className="flex border-b border-gray-100">
                    <div className="w-80 border-r border-gray-100 p-4 font-black text-[10px] text-gray-400 uppercase tracking-widest bg-gray-50/50">
                        Epic Details
                    </div>
                    <div className="flex-1 relative bg-gray-50/30">
                        <div className="flex h-full">
                            {/* Monthly Ticks */}
                            {[0, 30, 60].map(offset => {
                                const d = new Date(startDate);
                                d.setDate(d.getDate() + offset);
                                return (
                                    <div key={offset} className="flex-1 border-r border-gray-100/50 p-2 text-[10px] font-black text-gray-400 uppercase tracking-widest text-center">
                                        {months[d.getMonth()]} {d.getFullYear()}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>

                {/* Scoped Content */}
                <div className="flex-1 overflow-y-auto">
                    {epics.map(epic => {
                        const bar = getBarRange(epic.startDate, epic.dueDate);

                        return (
                            <div key={epic.id} className="group flex border-b border-gray-50 hover:bg-gray-50/30 transition-colors">
                                <div className="w-80 border-r border-gray-100 p-4 flex items-center gap-3">
                                    <div className="w-6 h-6 rounded bg-purple-100 text-purple-600 flex items-center justify-center shrink-0">
                                        <Layout size={12} />
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSelectedEpic(epic.id);
                                            setIsModalOpen(true);
                                        }}
                                        className="flex-1 min-w-0 text-left"
                                    >
                                        <h4 className="text-[12px] font-bold text-gray-900 truncate group-hover:text-purple-700 transition-colors">{epic.title}</h4>
                                        <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest">
                                            {epic._count?.tasksInEpic || 0} Issues • {epic.status}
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
                                            className="absolute h-8 bg-purple-600 rounded-full shadow-lg shadow-purple-600/20 flex items-center px-4 group-hover:bg-purple-700 transition-all cursor-pointer border-2 border-white"
                                            style={{
                                                left: `${bar.left}%`,
                                                width: `${bar.width}%`,
                                                top: '50%',
                                                transform: 'translateY(-50%)'
                                            }}
                                        >
                                            <span className="text-[9px] font-black text-white uppercase whitespace-nowrap overflow-hidden">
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
                                                className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-slate-300 bg-white px-3 py-1 text-[10px] font-medium text-slate-500 hover:border-purple-400 hover:text-purple-700 transition-colors"
                                            >
                                                <Calendar size={11} /> {epic.startDate || epic.dueDate ? 'Outside 90-day window — edit dates' : 'Set dates to plot'}
                                            </button>
                                        </div>
                                    )}

                                    {/* Vertical Day Grid (Subtle) */}
                                    <div className="absolute inset-0 flex pointer-events-none opacity-20">
                                        {[...Array(9)].map((_, i) => (
                                            <div key={i} className="flex-1 border-r border-gray-100 border-dashed" />
                                        ))}
                                    </div>

                                    {/* Today Indicator */}
                                    {getPosition(new Date().toISOString()) !== null && (
                                        <div
                                            className="absolute top-0 bottom-0 w-[2px] bg-rose-500 z-20 pointer-events-none flex flex-col items-center"
                                            style={{ left: `${getPosition(new Date().toISOString())}%` }}
                                        >
                                            <div className="w-1.5 h-1.5 rounded-full bg-rose-600 -translate-y-1/2" />
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}

                    {epics.length === 0 && (
                        <div className="flex-1 flex flex-col items-center justify-center p-20 text-center">
                            <div className="w-16 h-16 bg-gray-50 rounded-full flex items-center justify-center mb-4 text-gray-300">
                                <Search size={32} />
                            </div>
                            <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest mb-1">No Epics Found</h3>
                            <p className="text-xs text-gray-500 max-w-xs">Create an issue with type &apos;Epic&apos; and set its start and due dates to visualize on the roadmap.</p>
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

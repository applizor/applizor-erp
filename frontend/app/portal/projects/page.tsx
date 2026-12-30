'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Briefcase, Calendar, CheckCircle2, AlertCircle, RefreshCw, Search, ListTodo, Users } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { useSocket } from '@/context/SocketContext';
import { formatDate } from '@/lib/format';

function statusBadgeClass(status?: string): string {
    switch (status) {
        case 'active':
            return 'bg-emerald-50 text-emerald-700 border-emerald-200/80';
        case 'completed':
            return 'bg-blue-50 text-blue-700 border-blue-200/80';
        case 'on-hold':
        case 'on_hold':
            return 'bg-amber-50 text-amber-700 border-amber-200/80';
        default:
            return 'bg-slate-50 text-slate-600 border-slate-200/80';
    }
}

export default function PortalProjects() {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const { socket } = useSocket();
    const [projects, setProjects] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');

    const fetchProjects = useCallback(async (opts?: { silent?: boolean } | unknown) => {
        const silent = Boolean(
            opts && typeof opts === 'object' && 'silent' in opts && (opts as { silent?: boolean }).silent,
        );
        if (!silent) {
            setLoading(true);
            setError(null);
        }
        try {
            const res = await api.get('/portal/projects');
            setProjects(Array.isArray(res.data) ? res.data : []);
        } catch (err: any) {
            console.error('Failed to load portal projects', err);
            if (!silent) {
                setError(err?.response?.data?.error || 'Could not load your projects. Please try again.');
            }
        } finally {
            if (!silent) setLoading(false);
        }
    }, []);

    useEffect(() => {
        void fetchProjects();
    }, [fetchProjects]);

    useEffect(() => {
        if (!socket) return;
        const onLiveUpdate = () => {
            void fetchProjects({ silent: true });
        };
        socket.on('TASK_CREATED', onLiveUpdate);
        socket.on('TASK_UPDATED', onLiveUpdate);
        socket.on('TASK_DELETED', onLiveUpdate);
        socket.on('MILESTONE_UPDATED', onLiveUpdate);
        socket.on('notification', onLiveUpdate);
        return () => {
            socket.off('TASK_CREATED', onLiveUpdate);
            socket.off('TASK_UPDATED', onLiveUpdate);
            socket.off('TASK_DELETED', onLiveUpdate);
            socket.off('MILESTONE_UPDATED', onLiveUpdate);
            socket.off('notification', onLiveUpdate);
        };
    }, [socket, fetchProjects]);

    const filteredProjects = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return projects.filter((p) => {
            if (q && !(p.name || '').toLowerCase().includes(q) && !(p.description || '').toLowerCase().includes(q)) {
                return false;
            }
            if (statusFilter !== 'all' && String(p.status || '').toLowerCase() !== statusFilter) {
                return false;
            }
            return true;
        });
    }, [projects, searchQuery, statusFilter]);

    if (loading) {
        return (
            <div className="h-[60vh] flex items-center justify-center">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    return (
        <div className={`animate-fade-in space-y-6${isGlass ? ' portal-page' : ''}`}>
            <PageHeader
                title="My Projects"
                subtitle="Overview of your ongoing engagements and deliverables."
                icon={Briefcase}
            />

            {!error && projects.length > 0 && (
                <div className={`ent-card p-3 flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between${isGlass ? ' glass-card' : ''}`}>
                    <div className="relative flex-1 min-w-0">
                        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                            type="search"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search projects..."
                            className="ent-input w-full pl-9 h-9 text-xs"
                        />
                    </div>
                    <CustomSelect
                        searchable={false}
                        ariaLabel="Filter projects by status"
                        value={statusFilter}
                        onChange={setStatusFilter}
                        className="sm:w-[170px]"
                        options={[
                            { label: 'All Statuses', value: 'all' },
                            { label: 'Active', value: 'active' },
                            { label: 'Completed', value: 'completed' },
                            { label: 'On Hold', value: 'on-hold' },
                        ]}
                    />
                </div>
            )}

            {error ? (
                <div role="alert" className={`ent-card p-6 sm:p-8 flex flex-col items-center text-center gap-3${isGlass ? ' glass-card' : ''}`}>
                    <div className="w-11 h-11 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center">
                        <AlertCircle size={20} aria-hidden="true" />
                    </div>
                    <h2 className="text-[14px] font-semibold text-slate-900">Unable to load projects</h2>
                    <p className="text-[13px] text-slate-500 max-w-md">{error}</p>
                    <button
                        type="button"
                        onClick={() => void fetchProjects()}
                        className="btn-primary mt-1 px-4 py-2 text-[13px] font-medium inline-flex items-center gap-2 min-h-[38px]"
                    >
                        <RefreshCw size={14} aria-hidden="true" />
                        Retry
                    </button>
                </div>
            ) : filteredProjects.length === 0 ? (
                <div className={`ent-card text-center py-12 px-6 border-dashed${isGlass ? ' glass-card' : ''}`}>
                    <Briefcase size={32} className="mx-auto text-slate-300 mb-2" aria-hidden="true" />
                    <h2 className="text-[14px] font-semibold text-slate-900">
                        {projects.length === 0 ? 'No active projects' : 'No matching projects'}
                    </h2>
                    <p className="text-[13px] text-slate-500 mt-1">
                        {projects.length === 0
                            ? 'Projects will appear here once assigned to your account.'
                            : 'Try clearing your search or status filter.'}
                    </p>
                </div>
            ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-5">
                    {filteredProjects.map((project) => (
                        <Link
                            href={`/portal/projects/${project.id}`}
                            key={project.id}
                            className={`ent-card group hover:shadow-md hover:border-slate-900/20 transition-all duration-200 flex flex-col h-full p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20${isGlass ? ' glass-card' : ''}`}
                        >
                            <div className="flex justify-between items-start gap-3 mb-4">
                                <div className="p-2.5 bg-slate-100 rounded-lg text-[#0f172a] group-hover:bg-[#111827] group-hover:text-white transition-colors shrink-0">
                                    <Briefcase size={18} aria-hidden="true" />
                                </div>
                                <span className={`inline-flex items-center px-2.5 py-0.5 rounded-[6px] text-[11px] font-semibold border capitalize ${statusBadgeClass(project.status)}`}>
                                    {(project.status === 'active' || project.status === 'completed') && (
                                        <CheckCircle2 size={11} className="mr-1 shrink-0" aria-hidden="true" />
                                    )}
                                    {String(project.status || 'unknown').replace(/[_-]/g, ' ')}
                                </span>
                            </div>

                            <h2 className="text-[15px] font-semibold text-slate-900 tracking-tight mb-1.5 transition-colors break-words">
                                {project.name}
                            </h2>
                            <p className="text-[13px] text-slate-500 line-clamp-2 mb-4 flex-1">
                                {project.description || 'No description provided.'}
                            </p>

                            <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-slate-500 mb-3">
                                <span className="inline-flex items-center gap-1 font-medium">
                                    <ListTodo size={12} className="text-slate-400" aria-hidden="true" />
                                    {project._count?.tasks ?? 0} tasks
                                </span>
                                <span className="inline-flex items-center gap-1 font-medium">
                                    <Users size={12} className="text-slate-400" aria-hidden="true" />
                                    {project._count?.members ?? 0} team
                                </span>
                            </div>

                            <div className="pt-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                                <span className="inline-flex items-center font-medium text-slate-400">
                                    <Calendar size={13} className="mr-1.5 shrink-0" aria-hidden="true" />
                                    Timeline
                                </span>
                                <span className="font-medium text-slate-700">
                                    {project.startDate ? formatDate(project.startDate, { month: 'short', day: 'numeric' }) : 'TBD'}
                                    <span className="text-slate-300 mx-1">→</span>
                                    {project.endDate ? formatDate(project.endDate, { month: 'short', day: 'numeric', year: '2-digit' }) : 'Ongoing'}
                                </span>
                            </div>
                        </Link>
                    ))}
                </div>
            )}
        </div>
    );
}

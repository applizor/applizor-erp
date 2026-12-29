'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import api from '@/lib/api';
import {
    Plus, LayoutGrid, List, Filter, Search, Briefcase, Clock,
    CheckCircle2, AlertTriangle, Users, ChevronRight
} from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { usePermission } from '@/hooks/usePermission';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import { ExportButton } from '@/components/import-export/ExportButton';
import { formatDate } from '@/lib/format';

export default function ProjectsPage() {
    const toast = useToast();
    const { can, user } = usePermission();
    const [view, setView] = useState<'grid' | 'table'>('table');
    const [search, setSearch] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const canReadProjects = can('Project', 'read');

    const {
        data: projectsData,
        isPending,
        isError,
    } = useQuery({
        queryKey: ['projects'],
        queryFn: () => api.get('/projects').then((res) => (Array.isArray(res.data) ? res.data : [])),
        enabled: canReadProjects,
    });

    useEffect(() => {
        if (isError) toast.error('Failed to load projects');
    }, [isError, toast]);

    const projects: any[] = useMemo(() => projectsData || [], [projectsData]);
    const loading = canReadProjects && isPending;

    const filteredProjects = useMemo(() => {
        return projects.filter(p => {
            const matchesSearch = p.name.toLowerCase().includes(search.toLowerCase()) ||
                (p.client?.name || '').toLowerCase().includes(search.toLowerCase());
            const matchesStatus = statusFilter ? p.status === statusFilter : true;
            return matchesSearch && matchesStatus;
        });
    }, [projects, search, statusFilter]);

    // Metrics — everything below is computed from the projects the API returned.
    // No hardcoded trend percentages or progress bars: `/projects` does not
    // include task completion data, so any "Avg. Progress" here would be invented.
    const metrics = useMemo(() => {
        const total = projects.length;
        const active = projects.filter(p => p.status === 'active').length;
        const completed = projects.filter(p => p.status === 'completed').length;
        const planning = projects.filter(p => p.status === 'planning').length;
        const delayed = projects.filter(p => {
            if (!p.endDate || p.status === 'completed') return false;
            return new Date(p.endDate) < new Date();
        }).length;
        const onSchedule = projects.filter(p => {
            if (p.status !== 'active') return false;
            if (!p.endDate) return true;
            return new Date(p.endDate) >= new Date();
        }).length;
        const completedPercent = total > 0 ? Math.round((completed / total) * 100) : 0;
        return { total, active, completed, planning, delayed, onSchedule, completedPercent };
    }, [projects]);

    const getStatusBadge = (status: string) => {
        switch (status) {
            case 'active': return { cls: 'ent-badge-success', dot: 'bg-emerald-600' };
            case 'planning': return { cls: 'ent-badge-info', dot: 'bg-sky-600' };
            case 'on-hold': return { cls: 'ent-badge-warning', dot: 'bg-amber-600' };
            case 'completed': return { cls: 'ent-badge-neutral', dot: 'bg-slate-500' };
            case 'cancelled': return { cls: 'ent-badge-danger', dot: 'bg-rose-600' };
            default: return { cls: 'ent-badge-neutral', dot: 'bg-slate-400' };
        }
    };

    if (user && !can('Project', 'read')) {
        return (
            <div className="min-h-[60vh] flex items-center justify-center px-4">
                <div className="ent-card px-8 py-10 max-w-md w-full text-center">
                    <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-4">
                        <Filter size={22} aria-hidden="true" />
                    </div>
                    <h3 className="text-base font-semibold text-slate-900">Access denied</h3>
                    <p className="text-xs text-slate-500 mt-1.5">You do not have permission to view projects.</p>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-6 pb-16">
            {/* Mo CRM Page Header */}
            <div className="ent-page-header-container">
                <div className="flex items-start sm:items-center gap-3.5 w-full min-w-0">
                    <div className="w-10 h-10 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0 shadow-sm">
                        <Briefcase size={18} aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                            <h1 className="ent-page-title">Projects</h1>
                            <span className="ent-badge ent-badge-neutral tabular-nums">
                                {projects.length} total
                            </span>
                        </div>
                        <p className="ent-page-subtitle">
                            Manage active initiatives, delivery timelines, and teams
                        </p>
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto justify-start lg:justify-end shrink-0">
                    {canReadProjects && (
                        <ExportButton
                            filename="projects_export.csv"
                            title="Exports all projects you can see (max 5,000)"
                            request={() => api.get('/projects/export', { responseType: 'blob' })}
                        />
                    )}
                    {can('Project', 'create') && (
                        <Link
                            href="/projects/new"
                            className="btn-primary gap-1.5 whitespace-nowrap no-underline"
                        >
                            <Plus size={14} aria-hidden="true" /> New project
                        </Link>
                    )}
                </div>
            </div>

            {/* Bento Metric Row — values derived from the loaded projects */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <MetricCard
                    label="Active projects"
                    value={metrics.active}
                    icon={<Briefcase size={16} aria-hidden="true" />}
                    detail={`${metrics.planning} in planning · ${metrics.total} total`}
                    badgeTone="bg-emerald-50 text-emerald-700"
                    highlight
                />
                <MetricCard
                    label="On schedule"
                    value={metrics.onSchedule}
                    icon={<CheckCircle2 size={16} aria-hidden="true" />}
                    detail="Active within target date"
                    badgeTone="bg-sky-50 text-sky-700"
                />
                <MetricCard
                    label="Delayed"
                    value={metrics.delayed}
                    icon={<AlertTriangle size={16} aria-hidden="true" />}
                    detail="Past end date, still open"
                    badgeTone="bg-rose-50 text-rose-700"
                />
                <MetricCard
                    label="Completed"
                    value={metrics.completed}
                    icon={<CheckCircle2 size={16} aria-hidden="true" />}
                    detail={`${metrics.completedPercent}% of ${metrics.total} projects`}
                    badgeTone="bg-slate-100 text-slate-700"
                />
            </div>

            {/* Filters & View Switch */}
            <div className="ent-card p-3.5 sm:px-4 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full md:w-auto">
                    <div className="relative w-full sm:w-72">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" aria-hidden="true" />
                        <input
                            type="text"
                            placeholder="Search by project or client..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            aria-label="Search by project or client"
                            className="ent-input pl-9"
                        />
                    </div>
                    <div className="w-full sm:w-48">
                        <CustomSelect
                            options={[
                                { label: 'All statuses', value: '' },
                                { label: 'Planning', value: 'planning' },
                                { label: 'Active', value: 'active' },
                                { label: 'Completed', value: 'completed' },
                                { label: 'On hold', value: 'on-hold' }
                            ]}
                            value={statusFilter}
                            onChange={(val) => setStatusFilter(val)}
                        />
                    </div>
                </div>
                <div className="ent-seg-tabs self-start md:self-auto" role="group" aria-label="Projects view">
                    <button
                        type="button"
                        data-active={view === 'table'}
                        onClick={() => setView('table')}
                        className="ent-seg-tab inline-flex items-center gap-1.5"
                    >
                        <List size={13} aria-hidden="true" /> List
                    </button>
                    <button
                        type="button"
                        data-active={view === 'grid'}
                        onClick={() => setView('grid')}
                        className="ent-seg-tab inline-flex items-center gap-1.5"
                    >
                        <LayoutGrid size={13} aria-hidden="true" /> Grid
                    </button>
                </div>
            </div>

            {/* Content */}
            {loading ? (
                <div className="h-64 flex items-center justify-center">
                    <LoadingSpinner />
                </div>
            ) : filteredProjects.length === 0 ? (
                <EmptyState
                    icon={Briefcase}
                    title="No projects found"
                    description={search || statusFilter ? 'Adjust your filters to see more results.' : 'Create a new project to get started.'}
                    action={(search || statusFilter) ? (
                        <button
                            type="button"
                            onClick={() => { setSearch(''); setStatusFilter(''); }}
                            className="btn-secondary whitespace-nowrap"
                        >
                            Reset filters
                        </button>
                    ) : undefined}
                />
            ) : (
                <>
                    {view === 'table' ? (
                        <div className="ent-card overflow-hidden">
                            <div className="overflow-x-auto hidden md:block">
                                <table className="ent-table">
                                    <thead>
                                        <tr>
                                            <th className="w-[40%] text-left">Project &amp; client</th>
                                            <th className="text-center">Status</th>
                                            <th className="text-center">Timeline</th>
                                            <th className="text-center">Team</th>
                                            <th className="text-right"><span className="sr-only">Open</span></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredProjects.map((project) => {
                                            const badge = getStatusBadge(project.status);
                                            const isDelayed = project.endDate && new Date(project.endDate) < new Date() && project.status !== 'completed';
                                            return (
                                                <tr key={project.id} className="group">
                                                    <td>
                                                        <div className="flex items-center gap-3.5 min-w-0">
                                                            <div className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center text-xs font-semibold shrink-0 shadow-sm">
                                                                {project.name.charAt(0).toUpperCase()}
                                                            </div>
                                                            <div className="min-w-0">
                                                                <Link href={`/projects/${project.id}`} className="text-[13.5px] font-semibold text-slate-900 hover:text-slate-600 transition-colors block truncate no-underline">
                                                                    {project.name}
                                                                </Link>
                                                                <span className="text-xs text-slate-500 block truncate">
                                                                    {project.client?.name || 'Internal'}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td className="text-center">
                                                        <span className={`ent-badge capitalize ${badge.cls}`}>
                                                            <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
                                                            {project.status.replace('-', ' ')}
                                                        </span>
                                                    </td>
                                                    <td>
                                                        <div className="flex flex-col items-center">
                                                            <span className="text-xs font-medium text-slate-700 tabular-nums">
                                                                {project.endDate ? formatDate(project.endDate, { month: 'short', day: 'numeric', year: 'numeric' }) : 'TBD'}
                                                            </span>
                                                            {isDelayed && (
                                                                <span className="text-[11px] font-medium text-rose-600 flex items-center gap-1 mt-0.5">
                                                                    <AlertTriangle size={10} aria-hidden="true" /> Delayed
                                                                </span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="text-center">
                                                        <div className="inline-flex items-center gap-1.5 text-xs text-slate-600 tabular-nums">
                                                            <Users size={13} className="text-slate-400" aria-hidden="true" />
                                                            {project._count?.members || 0}{' '}
                                                            {(project._count?.members || 0) === 1 ? 'member' : 'members'}
                                                        </div>
                                                    </td>
                                                    <td className="text-right">
                                                        <Link
                                                            href={`/projects/${project.id}`}
                                                            aria-label={`Open ${project.name}`}
                                                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                                                        >
                                                            <ChevronRight size={16} aria-hidden="true" />
                                                        </Link>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile list (< md) */}
                            <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Projects">
                                {filteredProjects.map((project) => {
                                    const badge = getStatusBadge(project.status);
                                    const isDelayed = project.endDate && new Date(project.endDate) < new Date() && project.status !== 'completed';
                                    return (
                                        <li key={project.id}>
                                            <Link href={`/projects/${project.id}`} className="flex items-center justify-between gap-3 p-4 hover:bg-white/60 transition-colors no-underline">
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <div className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center text-xs font-semibold shrink-0">
                                                        {project.name.charAt(0).toUpperCase()}
                                                    </div>
                                                    <div className="min-w-0">
                                                        <p className="text-[13.5px] font-semibold text-slate-900 truncate">{project.name}</p>
                                                        <p className="text-xs text-slate-500 truncate">
                                                            {project.client?.name || 'Internal'} · {project._count?.members || 0} members
                                                        </p>
                                                        {isDelayed && (
                                                            <p className="text-[11px] font-medium text-rose-600 flex items-center gap-1 mt-0.5">
                                                                <AlertTriangle size={10} aria-hidden="true" /> Delayed
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>
                                                <div className="flex items-center gap-2 shrink-0">
                                                    <span className={`ent-badge capitalize ${badge.cls}`}>{project.status.replace('-', ' ')}</span>
                                                    <ChevronRight size={15} className="text-slate-400" aria-hidden="true" />
                                                </div>
                                            </Link>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                            {filteredProjects.map((project: any) => {
                                const badge = getStatusBadge(project.status);
                                return (
                                    <Link
                                        href={`/projects/${project.id}`}
                                        key={project.id}
                                        className="ent-card ent-card-interactive p-5 flex flex-col h-full no-underline group"
                                    >
                                        <div className="flex justify-between items-start gap-3 mb-4">
                                            <div className="w-10 h-10 rounded-full bg-[#111827] text-white flex items-center justify-center text-sm font-semibold shrink-0 shadow-sm">
                                                {project.name.charAt(0).toUpperCase()}
                                            </div>
                                            <span className={`ent-badge capitalize ${badge.cls}`}>
                                                <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
                                                {project.status.replace('-', ' ')}
                                            </span>
                                        </div>

                                        <h3 className="text-[15px] font-semibold text-slate-900 mb-0.5 group-hover:text-slate-700 transition-colors truncate">
                                            {project.name}
                                        </h3>
                                        <p className="text-xs font-medium text-slate-500 mb-3 truncate">
                                            {project.client?.name || 'Internal project'}
                                        </p>

                                        <p className="text-xs text-slate-500 line-clamp-2 mb-5 min-h-[2.5em] leading-relaxed">
                                            {project.description || 'No description provided for this project.'}
                                        </p>

                                        <div className="mt-auto pt-3.5 border-t border-slate-900/[0.06] grid grid-cols-2 gap-4">
                                            <div>
                                                <p className="text-[11px] font-medium text-slate-400 mb-0.5 flex items-center gap-1">
                                                    <Clock size={11} aria-hidden="true" /> Deadline
                                                </p>
                                                <p className="text-xs font-semibold text-slate-800 tabular-nums">
                                                    {project.endDate ? formatDate(project.endDate) : 'TBD'}
                                                </p>
                                            </div>
                                            <div className="text-right">
                                                <p className="text-[11px] font-medium text-slate-400 mb-0.5 flex items-center justify-end gap-1">
                                                    <Users size={11} aria-hidden="true" /> Team
                                                </p>
                                                <p className="text-xs font-semibold text-slate-800 tabular-nums">
                                                    {project._count?.members || 0} members
                                                </p>
                                            </div>
                                        </div>
                                    </Link>
                                );
                            })}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

function MetricCard({ label, value, icon, detail, badgeTone, highlight = false }: {
    label: string;
    value: number;
    icon: React.ReactNode;
    detail: string;
    badgeTone: string;
    highlight?: boolean;
}) {
    return (
        <div className={`ent-card p-4 sm:p-5 flex flex-col justify-between gap-3 ${highlight ? 'ent-hero-tint' : ''}`}>
            <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500">{label}</span>
                <span className={`w-8 h-8 rounded-full inline-flex items-center justify-center shrink-0 ${badgeTone}`}>
                    {icon}
                </span>
            </div>
            <div>
                <h2 className="text-2xl font-semibold text-slate-900 tracking-tight leading-none tabular-nums">{value}</h2>
                <p className="text-[11px] text-slate-500 mt-1.5">{detail}</p>
            </div>
        </div>
    );
}

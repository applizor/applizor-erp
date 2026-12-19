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

    const getStatusColor = (status: string) => {
        switch (status) {
            case 'active': return 'bg-emerald-50 text-emerald-700 border-emerald-200';
            case 'planning': return 'bg-blue-50 text-blue-700 border-blue-200';
            case 'on-hold': return 'bg-amber-50 text-amber-700 border-amber-200';
            case 'completed': return 'bg-slate-100 text-slate-600 border-slate-200';
            case 'cancelled': return 'bg-rose-50 text-rose-700 border-rose-200';
            default: return 'bg-slate-50 text-slate-600 border-slate-200';
        }
    };

    if (user && !can('Project', 'read')) {
        return (
            <div className="flex h-96 items-center justify-center">
                <div className="text-center animate-fade-in">
                    <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4">
                        <Filter className="w-8 h-8 text-slate-300" />
                    </div>
                    <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight">Access Denied</h3>
                    <p className="text-xs text-slate-500 font-bold mt-2">You do not have permission to view projects.</p>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-8 pb-20 animate-fade-in">
            {/* Header Area */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                    <h1 className="text-2xl font-black text-slate-900 uppercase tracking-tight flex items-center gap-3">
                        Project Control Center
                        <span className="px-2.5 py-1 rounded-full bg-slate-900 text-white text-[10px] tracking-widest font-bold">
                            {projects.length}
                        </span>
                    </h1>
                    <p className="text-xs text-slate-500 font-bold mt-1 uppercase tracking-wide">
                        Manage strategic initiatives, timelines, and deliverables
                    </p>
                </div>
                <div className="flex items-center gap-2">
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
                            className="bg-slate-900 hover:bg-primary-600 text-white px-5 py-2.5 rounded-md text-xs font-black uppercase tracking-widest transition-all shadow-lg shadow-slate-900/10 flex items-center gap-2"
                        >
                            <Plus size={14} strokeWidth={3} /> New Project
                        </Link>
                    )}
                </div>
            </div>

            {/* Metric Cards — values derived from the loaded projects */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <MetricCard
                    label="Active Projects"
                    value={metrics.active}
                    icon={<Briefcase size={18} />}
                    detail={`${metrics.planning} in planning · ${metrics.total} total`}
                    color="text-emerald-600"
                    bgColor="bg-emerald-50"
                />
                <MetricCard
                    label="On Schedule"
                    value={metrics.onSchedule}
                    icon={<CheckCircle2 size={18} />}
                    detail="Active with end date not passed"
                    color="text-blue-600"
                    bgColor="bg-blue-50"
                />
                <MetricCard
                    label="Delayed"
                    value={metrics.delayed}
                    icon={<AlertTriangle size={18} />}
                    detail="Past end date, not completed"
                    color="text-rose-600"
                    bgColor="bg-rose-50"
                />
                <MetricCard
                    label="Completed"
                    value={metrics.completed}
                    icon={<CheckCircle2 size={18} />}
                    detail={`${metrics.completedPercent}% of ${metrics.total} projects`}
                    color="text-slate-600"
                    bgColor="bg-slate-50"
                />
            </div>

            {/* Filters & Controls */}
            <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm flex flex-col md:flex-row gap-4 items-center justify-between">
                <div className="flex items-center gap-3 w-full md:w-auto">
                    <div className="relative w-full md:w-80">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
                        <input
                            type="text"
                            placeholder="SEARCH BY PROJECT OR CLIENT..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-md text-xs font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent uppercase tracking-wide transition-all"
                        />
                    </div>
                    <div className="w-48">
                        <CustomSelect
                            options={[
                                { label: 'All Status', value: '' },
                                { label: 'Planning', value: 'planning' },
                                { label: 'Active', value: 'active' },
                                { label: 'Completed', value: 'completed' },
                                { label: 'On Hold', value: 'on-hold' }
                            ]}
                            value={statusFilter}
                            onChange={(val) => setStatusFilter(val)}
                        />
                    </div>
                </div>
                <div className="flex bg-slate-100 p-1 rounded-md">
                    <button
                        onClick={() => setView('table')}
                        className={`px-3 py-1.5 rounded-sm text-[10px] font-black uppercase tracking-wider transition-all flex items-center gap-2 ${view === 'table' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-400 hover:text-slate-600'}`}
                    >
                        <List size={12} /> List View
                    </button>
                    <button
                        onClick={() => setView('grid')}
                        className={`px-3 py-1.5 rounded-sm text-[10px] font-black uppercase tracking-wider transition-all flex items-center gap-2 ${view === 'grid' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-400 hover:text-slate-600'}`}
                    >
                        <LayoutGrid size={12} /> Grid View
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
                    title="No Projects Found"
                    description={search || statusFilter ? 'Adjust your filters to see more results.' : 'Launch a new initiative to get started.'}
                    action={(search || statusFilter) ? (
                        <button
                            type="button"
                            onClick={() => { setSearch(''); setStatusFilter(''); }}
                            className="text-[10px] font-black text-primary-600 uppercase tracking-widest hover:underline"
                        >
                            Reset Filters
                        </button>
                    ) : undefined}
                />
            ) : (
                <>
                    {view === 'table' ? (
                        <div className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
                            <div className="ent-table-container">
                                <table className="w-full text-left border-collapse">
                                    <thead>
                                        <tr className="bg-slate-50 border-b border-slate-200">
                                            <th className="px-6 py-4 text-[9px] font-black text-slate-500 uppercase tracking-widest w-[40%]">Project & Client</th>
                                            <th className="px-6 py-4 text-[9px] font-black text-slate-500 uppercase tracking-widest text-center">Status</th>
                                            <th className="px-6 py-4 text-[9px] font-black text-slate-500 uppercase tracking-widest text-center">Timeline</th>
                                            <th className="px-6 py-4 text-[9px] font-black text-slate-500 uppercase tracking-widest text-center">Team</th>
                                            <th className="px-6 py-4 text-[9px] font-black text-slate-500 uppercase tracking-widest"></th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {filteredProjects.map((project) => (
                                            <tr key={project.id} className="group hover:bg-slate-50/80 transition-colors">
                                                <td className="px-6 py-4">
                                                    <div className="flex items-center gap-4">
                                                        <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center text-sm font-black shadow-md group-hover:scale-105 transition-transform">
                                                            {project.name.charAt(0)}
                                                        </div>
                                                        <div>
                                                            <Link href={`/projects/${project.id}`} className="text-sm font-bold text-slate-900 hover:text-primary-600 transition-colors block leading-tight">
                                                                {project.name}
                                                            </Link>
                                                            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider mt-0.5 block">
                                                                {project.client?.name || 'Internal'}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4 text-center">
                                                    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${getStatusColor(project.status)}`}>
                                                        {project.status.replace('-', ' ')}
                                                    </span>
                                                </td>
                                                <td className="px-6 py-4">
                                                    <div className="flex flex-col items-center">
                                                        <span className="text-xs font-bold text-slate-700">
                                                            {project.endDate ? formatDate(project.endDate, { month: 'short', day: 'numeric' }) : 'TBD'}
                                                        </span>
                                                        {project.endDate && new Date(project.endDate) < new Date() && project.status !== 'completed' && (
                                                            <span className="text-[9px] font-bold text-rose-500 uppercase tracking-wide flex items-center gap-1 mt-0.5">
                                                                <AlertTriangle size={8} /> Delayed
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4 text-center">
                                                    <div className="inline-flex items-center gap-1.5 text-[10px] font-bold text-slate-500">
                                                        <Users size={12} className="text-slate-400" />
                                                        {project._count?.members || 0}
                                                        <span className="uppercase tracking-wide">
                                                            {(project._count?.members || 0) === 1 ? 'member' : 'members'}
                                                        </span>
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4 text-right">
                                                    <Link
                                                        href={`/projects/${project.id}`}
                                                        className="text-slate-300 hover:text-primary-600 transition-colors"
                                                    >
                                                        <ChevronRight size={18} />
                                                    </Link>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                            {filteredProjects.map((project: any) => (
                                <Link
                                    href={`/projects/${project.id}`}
                                    key={project.id}
                                    className="group bg-white rounded-lg border border-slate-200 p-6 hover:shadow-xl hover:shadow-slate-200/50 hover:border-primary-500/30 transition-all duration-300 flex flex-col h-full"
                                >
                                    <div className="flex justify-between items-start mb-6">
                                        <div className="w-12 h-12 rounded-xl bg-slate-900 text-white flex items-center justify-center text-lg font-black shadow-lg group-hover:scale-110 transition-transform">
                                            {project.name.charAt(0)}
                                        </div>
                                        <span className={`px-2.5 py-1 rounded text-[9px] font-black uppercase tracking-widest border ${getStatusColor(project.status)}`}>
                                            {project.status.replace('-', ' ')}
                                        </span>
                                    </div>

                                    <h3 className="text-base font-black text-slate-900 mb-1 group-hover:text-primary-600 transition-colors">
                                        {project.name}
                                    </h3>
                                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-4">
                                        {project.client?.name || 'Internal Project'}
                                    </p>

                                    <p className="text-xs text-slate-500 font-medium line-clamp-2 mb-6 min-h-[2.5em] leading-relaxed">
                                        {project.description || 'No description provided for this project.'}
                                    </p>

                                    <div className="mt-auto pt-5 border-t border-slate-100 grid grid-cols-2 gap-4">
                                        <div>
                                            <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 flex items-center gap-1">
                                                <Clock size={10} /> Deadline
                                            </p>
                                            <p className="text-xs font-bold text-slate-700">
                                                {project.endDate ? formatDate(project.endDate) : 'TBD'}
                                            </p>
                                        </div>
                                        <div className="text-right">
                                            <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1 flex items-center justify-end gap-1">
                                                <Users size={10} /> Team
                                            </p>
                                            <p className="text-xs font-bold text-slate-700">
                                                {project._count?.members || 0} Members
                                            </p>
                                        </div>
                                    </div>
                                </Link>
                            ))}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

function MetricCard({ label, value, icon, detail, color, bgColor }: any) {
    return (
        <div className="bg-white p-5 rounded-lg border border-slate-200 shadow-sm flex items-start justify-between group hover:border-slate-300 transition-colors">
            <div>
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{label}</p>
                <h2 className="text-2xl font-black text-slate-900 mt-1">{value}</h2>
                <p className={`text-[10px] font-bold mt-2 ${color}`}>{detail}</p>
            </div>
            <div className={`p-2.5 rounded-lg ${bgColor} ${color} group-hover:scale-110 transition-transform`}>
                {icon}
            </div>
        </div>
    );
}

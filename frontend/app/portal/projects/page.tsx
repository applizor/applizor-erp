'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Briefcase, Calendar, CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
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
    const [projects, setProjects] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchProjects = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await api.get('/portal/projects');
            setProjects(Array.isArray(res.data) ? res.data : []);
        } catch (err: any) {
            console.error('Failed to load portal projects', err);
            setError(err?.response?.data?.error || 'Could not load your projects. Please try again.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void fetchProjects();
    }, [fetchProjects]);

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
            ) : projects.length === 0 ? (
                <div className={`ent-card text-center py-12 px-6 border-dashed${isGlass ? ' glass-card' : ''}`}>
                    <Briefcase size={32} className="mx-auto text-slate-300 mb-2" aria-hidden="true" />
                    <h2 className="text-[14px] font-semibold text-slate-900">No active projects</h2>
                    <p className="text-[13px] text-slate-500 mt-1">Projects will appear here once assigned to your account.</p>
                </div>
            ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-5">
                    {projects.map((project) => (
                        <Link
                            href={`/portal/projects/${project.id}`}
                            key={project.id}
                            className={`ent-card group hover:shadow-md hover:border-primary-200 transition-all duration-200 flex flex-col h-full p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500${isGlass ? ' glass-card' : ''}`}
                        >
                            <div className="flex justify-between items-start gap-3 mb-4">
                                <div className="p-2.5 bg-primary-50 rounded-lg text-primary-600 group-hover:bg-primary-600 group-hover:text-white transition-colors shrink-0">
                                    <Briefcase size={18} aria-hidden="true" />
                                </div>
                                <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold border capitalize ${statusBadgeClass(project.status)}`}>
                                    {(project.status === 'active' || project.status === 'completed') && (
                                        <CheckCircle2 size={11} className="mr-1 shrink-0" aria-hidden="true" />
                                    )}
                                    {String(project.status || 'unknown').replace(/[_-]/g, ' ')}
                                </span>
                            </div>

                            <h2 className="text-[15px] font-semibold text-slate-900 tracking-tight mb-1.5 group-hover:text-primary-700 transition-colors break-words">
                                {project.name}
                            </h2>
                            <p className="text-[13px] text-slate-500 line-clamp-2 mb-5 flex-1">
                                {project.description || 'No description provided.'}
                            </p>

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

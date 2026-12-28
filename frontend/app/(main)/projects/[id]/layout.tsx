
'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useParams } from 'next/navigation';
import api from '@/lib/api';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { EditProjectModal } from '@/components/projects/EditProjectModal';
import {
    LayoutDashboard, CheckSquare, Flag, FileText,
    DollarSign, BookOpen, Settings, ChevronLeft,
    Calendar, Users, Building2, Pencil, MapPin, Zap, Clock, Code2
} from 'lucide-react';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ScrollArea } from '@/components/ui/ScrollArea';
import { formatDate } from '@/lib/format';

export default function ProjectLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const pathname = usePathname();
    const router = useRouter();
    const params = useParams();
    const id = params.id as string;
    const [project, setProject] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [isEditModalOpen, setIsEditModalOpen] = useState(false);

    useEffect(() => {
        fetchProjectHeader();
    }, [id]);

    const fetchProjectHeader = async () => {
        try {
            // We might need a lightweight endpoint just for header info if the full getProject is heavy
            // For now, using the main endpoint
            const res = await api.get(`/projects/${id}`);
            setProject(res.data);
        } catch (error) {
            console.error('Failed to load project header', error);
        } finally {
            setLoading(false);
        }
    };

    const { role, can } = useProjectPermissions(project);

    const allTabs = [
        { id: '', label: 'Overview', icon: LayoutDashboard, permission: 'tasks', action: 'view' },
        { id: '/roadmap', label: 'Roadmap', icon: MapPin, permission: 'tasks', action: 'view' },
        { id: '/backlog', label: 'Backlog', icon: BookOpen, permission: 'tasks', action: 'view' },
        { id: '/tasks', label: 'Board', icon: CheckSquare, permission: 'tasks', action: 'view' },
        { id: '/milestones', label: 'Milestones', icon: Flag, permission: 'milestones', action: 'view' },
        { id: '/members', label: 'Members', icon: Users, permission: 'team', action: 'view' },
        { id: '/files', label: 'Files', icon: FileText, permission: 'tasks', action: 'view' },
        { id: '/wiki', label: 'Wiki', icon: BookOpen, permission: 'tasks', action: 'view' },
        { id: '/financials', label: 'Financials', icon: DollarSign, permission: 'financials', action: 'view' },
        { id: '/timesheets', label: 'Timesheets', icon: Clock, permission: 'tasks', action: 'view' },
        { id: '/api', label: 'API', icon: Code2, permission: 'api', action: 'view' },
        { id: '/automation', label: 'Automation', icon: Zap, permission: 'settings', action: 'edit' },
        { id: '/settings', label: 'Settings', icon: Settings, permission: 'settings', action: 'view' },
    ];

    // Filter tabs
    const tabs = allTabs.filter(tab => {
        if (!project) return false;
        // Overview is always visible if they can access project
        if (tab.id === '') return true;
        // Wiki/Files currently mapped to tasks view permission for simplicity, or default loose
        // Ideally we add 'wiki' and 'files' to permission matrix. 
        // For strict compliance as requested:
        return can(tab.permission as any, tab.action as any);
    });

    const getStatusColor = (status: string) => {
        switch (status) {
            case 'active': return 'bg-emerald-50 text-emerald-700 border-emerald-200/80';
            case 'planning': return 'bg-sky-50 text-sky-700 border-sky-200/80';
            case 'on-hold': return 'bg-amber-50 text-amber-700 border-amber-200/80';
            default: return 'bg-slate-50 text-slate-600 border-slate-200';
        }
    };

    if (loading) return (
        <div className="flex h-[60vh] items-center justify-center">
            <LoadingSpinner size="lg" />
        </div>
    );

    if (!project) return <div className="ent-card p-8 text-sm text-slate-600">Project not found</div>;

    return (
        <div className="space-y-4 pb-12">
            {/* Compact Enterprise Project Header + Inline Tabs */}
            <div className="ent-card overflow-hidden">
                <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <Link
                            href="/projects"
                            aria-label="Back to Projects"
                            title="Back to Projects"
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-slate-500 hover:text-primary-700 hover:bg-slate-100 transition-colors shrink-0"
                        >
                            <ChevronLeft size={14} aria-hidden="true" />
                            <span className="hidden sm:inline">Projects</span>
                        </Link>
                        <span className="text-slate-300 hidden sm:inline" aria-hidden="true">/</span>
                        <h1 className="text-base sm:text-lg font-semibold text-slate-900 tracking-tight leading-tight truncate max-w-[320px] sm:max-w-[420px]">
                            {project.name}
                        </h1>
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium capitalize border shrink-0 ${getStatusColor(project.status)}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${project.status === 'active' ? 'bg-emerald-500' : project.status === 'planning' ? 'bg-sky-500' : project.status === 'on-hold' ? 'bg-amber-500' : 'bg-slate-400'}`} aria-hidden="true" />
                            {project.status}
                        </span>
                        {can('settings', 'edit') && (
                            <button
                                type="button"
                                onClick={() => setIsEditModalOpen(true)}
                                aria-label="Edit project details"
                                title="Edit project details"
                                className="p-1 rounded-md text-slate-400 hover:text-primary-700 hover:bg-slate-100 transition-colors shrink-0"
                            >
                                <Pencil size={13} aria-hidden="true" />
                            </button>
                        )}
                        <span className="hidden lg:inline text-slate-300" aria-hidden="true">|</span>
                        <div className="hidden lg:flex items-center gap-2 text-xs text-slate-500">
                            <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                                <Building2 size={12} className="text-slate-400 shrink-0" aria-hidden="true" />
                                {project.client?.name || 'Internal'}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 tabular-nums">
                                <Calendar size={12} className="text-slate-400 shrink-0" aria-hidden="true" />
                                {project.startDate ? formatDate(project.startDate) : 'TBD'}
                                {' – '}
                                {project.endDate ? formatDate(project.endDate) : 'TBD'}
                            </span>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                        <div className="flex -space-x-1.5">
                            {project.members?.slice(0, 5).map((m: any) => (
                                <div
                                    key={m.id}
                                    className="w-7 h-7 rounded-full bg-primary-700 border-2 border-white text-white text-[11px] font-medium flex items-center justify-center shadow-sm"
                                    title={`${m.employee.firstName || ''} ${m.employee.lastName || ''}`.trim()}
                                >
                                    {(m.employee.firstName?.[0] || '').toUpperCase()}
                                    {(m.employee.lastName?.[0] || '').toUpperCase()}
                                </div>
                            ))}
                            {project.members?.length > 5 && (
                                <div className="w-7 h-7 rounded-full bg-slate-100 border-2 border-white text-slate-600 text-[10px] font-medium flex items-center justify-center shadow-sm">
                                    +{project.members.length - 5}
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* Single-Row Compact Underline Tab Strip (all 13 tabs fit cleanly at 1280px+) */}
                <div className="relative border-t border-slate-100">
                    <ScrollArea className="flex items-center gap-0.5 px-2 sm:px-3 overflow-x-auto">
                        {tabs.map((tab) => {
                            const fullPath = `/projects/${id}${tab.id}`;
                            const isActive = pathname === fullPath;

                            return (
                                <Link
                                    key={tab.id}
                                    href={fullPath}
                                    draggable={false}
                                    className={`relative inline-flex items-center gap-1.5 px-2 py-2 text-xs transition-colors whitespace-nowrap shrink-0 border-b-2 -mb-px
                                        ${isActive
                                            ? 'border-primary-600 text-primary-700 font-semibold'
                                            : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-200 font-medium'}
                                    `}
                                >
                                    <tab.icon
                                        size={13}
                                        className={isActive ? 'text-primary-600' : 'text-slate-400'}
                                        aria-hidden="true"
                                    />
                                    {tab.label}
                                </Link>
                            );
                        })}
                    </ScrollArea>
                </div>
            </div>

            {/* Dynamic Content — no transform-based animation wrappers (breaks DnD fixed positioning) */}
            <div>
                {children}
            </div>

            <EditProjectModal
                isOpen={isEditModalOpen}
                onClose={() => setIsEditModalOpen(false)}
                project={project}
                onUpdate={fetchProjectHeader}
            />
        </div>
    );
}

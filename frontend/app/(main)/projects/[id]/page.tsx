'use client';

import { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { usePermission } from '@/hooks/usePermission';
import { useSocket } from '@/context/SocketContext';
import { MemberManagementModal } from '@/components/projects/MemberManagementModal';
import {
    Clock, CheckCircle2, TrendingUp, AlertCircle,
    ArrowUpRight, ArrowDownRight, DollarSign, Wallet, Users, Settings2,
    Calendar, Activity, FileText, Globe, ExternalLink, Zap
} from 'lucide-react';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

import dynamic from 'next/dynamic';

// Recharts is heavy — load chart islands only when the dashboard renders.
const chartLoading = () => <div className="h-full w-full animate-pulse rounded-md bg-slate-100/70" aria-hidden="true" />;
const StatusPie = dynamic(() => import('./ProjectCharts').then((m) => m.StatusPie), { ssr: false, loading: chartLoading });
const PriorityPie = dynamic(() => import('./ProjectCharts').then((m) => m.PriorityPie), { ssr: false, loading: chartLoading });
const TeamLoadBar = dynamic(() => import('./ProjectCharts').then((m) => m.TeamLoadBar), { ssr: false, loading: chartLoading });
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format';
import { useTheme } from '@/context/ThemeContext';

const STATUS_COLORS: any = {
    todo: '#64748b',
    doing: '#0ea5e9',
    review: '#8b5cf6',
    done: '#10b981',
    cancelled: '#ef4444'
};

const PRIORITY_COLORS: any = {
    low: '#94a3b8',
    medium: '#f59e0b',
    high: '#ef4444',
    urgent: '#7f1d1d'
};

// GET /projects/:id activityFeed shape (ProjectActivity rows). Legacy merged-feed
// fields (action/user/taskTitle/milestoneTitle) optional defensive fallback ke liye.
interface ProjectActivityItem {
    id?: string;
    type: string;
    message?: string;
    createdAt: string;
    userId?: string | null;
    taskId?: string | null;
    metadata?: Record<string, unknown> | null;
    action?: string;
    user?: { firstName?: string; lastName?: string } | string | null;
    taskTitle?: string;
    milestoneTitle?: string;
}

interface ProjectMemberLike {
    employee?: {
        userId?: string;
        firstName?: string;
        lastName?: string;
    };
}

export default function ProjectDashboard({ params }: { params: { id: string } }) {
    const router = useRouter();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const queryClient = useQueryClient();
    const [isMemberModalOpen, setIsMemberModalOpen] = useState(false);

    const {
        data: projectData,
        isPending,
    } = useQuery({
        queryKey: ['project', params.id],
        queryFn: () => api.get(`/projects/${params.id}`).then((res) => res.data),
    });

    const { can } = useProjectPermissions(projectData);
    const { can: canGlobal } = usePermission();
    const canReadContracts = canGlobal('Contract', 'read');
    const { socket } = useSocket();

    const project = projectData;
    const stats = project?.stats;
    const activityFeed: ProjectActivityItem[] = project?.activityFeed || [];
    const loading = isPending;

    // Contracts linked to this project (M6). Contract read permission ho tabhi fetch;
    // `/contracts` projectId filter support nahi karta, isliye client-side filter.
    const {
        data: contractsData,
        isPending: contractsPending,
    } = useQuery({
        queryKey: ['project-contracts', params.id],
        queryFn: () => api.get('/contracts').then((res) =>
            (res.data || []).filter((c: any) => c.projectId === params.id)
        ),
        enabled: canReadContracts,
    });

    const contracts: any[] = canReadContracts ? (contractsData || []) : [];
    const contractsLoading = canReadContracts && contractsPending;

    useEffect(() => {
        if (!socket || !params.id) return;
        const onConnect = () => socket.emit('join-project', params.id);
        if (socket.connected) onConnect();
        socket.on('connect', onConnect);
        const refresh = () => {
            queryClient.invalidateQueries({ queryKey: ['project', params.id] });
        };
        socket.on('TASK_CREATED', refresh);
        socket.on('TASK_UPDATED', refresh);
        socket.on('TASK_DELETED', refresh);
        return () => {
            socket.off('connect', onConnect);
            socket.off('TASK_CREATED', refresh);
            socket.off('TASK_UPDATED', refresh);
            socket.off('TASK_DELETED', refresh);
        };
    }, [socket, params.id, queryClient]);

    if (loading) return <div className="p-12"><LoadingSpinner /></div>;
    if (!project) return null;

    const efficiency = stats?.efficiency || { completionRate: 0, status: 'optimal', totalLoggedHours: 0 };
    const financials = stats?.financials || { budget: 0, revenue: 0, expenses: 0, netProfit: 0, margin: 0 };

    // Prepare chart data
    const statusData = Object.entries(efficiency.statusDistribution || {}).map(([name, value]) => ({ name, value: Number(value) }));
    const priorityData = Object.entries(efficiency.priorityDistribution || {}).map(([name, value]) => ({ name, value: Number(value) }));
    const assigneeData = Object.entries(efficiency.assigneeDistribution || {}).map(([name, count]) => ({ name, count: Number(count) }));

    return (
        <div className="space-y-5 animate-fade-in pb-12">
            {/* 1. Header KPIs — Fluent 2 calm numeric hierarchy */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
                <MetricTile title="Total Tasks" value={efficiency.totalTasks ?? 0} icon={<FileText size={17} />} color="sky" />
                <MetricTile title="Completion" value={`${efficiency.completionRate ?? 0}%`} icon={<CheckCircle2 size={17} />} color="emerald" />
                <MetricTile title="Profit Margin" value={`${financials.margin ?? 0}%`} icon={<TrendingUp size={17} />} color="violet" subValue="Net Margin" />
                <MetricTile title="Open Milestones" value={project.milestones?.filter((m: any) => m.status !== 'completed').length || 0} icon={<Calendar size={17} />} color="amber" />
                <MetricTile title="Logged Hours" value={efficiency.totalLoggedHours ?? 0} icon={<Clock size={17} />} color="slate" subValue="Hours" />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left Column: Analytics & Roadmap */}
                <div className="lg:col-span-8 space-y-5">

                    {/* Distribution Analytics Hub */}
                    <div className={`ent-card p-5 sm:p-6 overflow-hidden ${isGlass ? 'glass-card' : 'bg-white'}`}>
                        <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
                            <div>
                                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                    <Activity size={16} className="text-primary-600" aria-hidden="true" />
                                    Workload Overview
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5">Live task breakdown across status, priority, and assignees</p>
                            </div>
                            <div className="flex items-center gap-4 text-xs text-slate-500">
                                <div className="flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
                                    <span>On track</span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full bg-amber-500" aria-hidden="true" />
                                    <span>Needs attention</span>
                                </div>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-8">
                            {/* Status Chart */}
                            <div className="text-center">
                                <p className="text-xs font-medium text-slate-600 mb-3">Task Status</p>
                                <div className="h-44 relative">
                                    <StatusPie data={statusData} colors={STATUS_COLORS} />
                                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                                        <span className="text-xl font-semibold text-slate-900 tabular-nums">{efficiency.totalTasks ?? 0}</span>
                                        <span className="text-[11px] font-medium text-slate-500">Tasks</span>
                                    </div>
                                </div>
                                <div className="mt-3 flex flex-wrap justify-center gap-x-3 gap-y-1.5">
                                    {statusData.map((s: any) => (
                                        <div key={s.name} className="flex items-center gap-1.5 text-xs text-slate-600">
                                            <span className="w-2 h-2 rounded-full shrink-0" aria-hidden="true" style={{ backgroundColor: STATUS_COLORS[s.name] || '#cbd5e1' }} />
                                            <span className="capitalize">{s.name.replace(/-/g, ' ')}</span>
                                            <span className="font-medium text-slate-900 tabular-nums">{s.value}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {/* Priority Distribution */}
                            <div className="text-center">
                                <p className="text-xs font-medium text-slate-600 mb-3">Priority Mix</p>
                                <div className="h-44">
                                    <PriorityPie data={priorityData} colors={PRIORITY_COLORS} />
                                </div>
                                <div className="mt-3 flex flex-wrap justify-center gap-x-3 gap-y-1.5">
                                    {priorityData.map((p: any) => (
                                        <div key={p.name} className="flex items-center gap-1.5 text-xs text-slate-600">
                                            <span className="w-2 h-2 rounded-full shrink-0" aria-hidden="true" style={{ backgroundColor: PRIORITY_COLORS[p.name] || '#cbd5e1' }} />
                                            <span className="capitalize">{p.name}</span>
                                            <span className="font-medium text-slate-900 tabular-nums">{p.value}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {/* Team Load */}
                            <div className="text-center">
                                <p className="text-xs font-medium text-slate-600 mb-3">Team Resource Load</p>
                                <div className="h-44">
                                    <TeamLoadBar data={assigneeData} />
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Milestone Roadmap */}
                    <div className={`ent-card p-5 sm:p-6 overflow-hidden ${isGlass ? 'glass-card' : 'bg-white'}`}>
                        <div className="flex flex-wrap justify-between items-center gap-2 mb-5">
                            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                <Zap size={16} className="text-amber-500" aria-hidden="true" />
                                Milestones Roadmap
                            </h3>
                            <span className="text-xs font-medium text-slate-500 tabular-nums">
                                {project.milestones?.filter((m: any) => m.status === 'completed').length || 0} of {project.milestones?.length || 0} completed
                            </span>
                        </div>
                        {(!project.milestones || project.milestones.length === 0) ? (
                            <p className="text-xs text-slate-500 py-4">No milestones added yet.</p>
                        ) : (
                            <div className="relative pl-4 border-l border-slate-200 ml-2 space-y-4">
                                {project.milestones.map((milestone: any) => (
                                    <div key={milestone.id} className="relative pl-5 group">
                                        <div className={`absolute -left-[21px] top-3.5 w-3.5 h-3.5 rounded-full border-2 border-white shadow-sm flex items-center justify-center
                                            ${milestone.status === 'completed' ? 'bg-emerald-500' : 'bg-slate-300'}`}
                                        >
                                            {milestone.status === 'completed' && <CheckCircle2 size={9} className="text-white" aria-hidden="true" />}
                                        </div>
                                        <div className={`p-3.5 rounded-lg border transition-colors ${isGlass ? 'glass-panel border-transparent' : 'bg-slate-50/70 border-slate-100 group-hover:bg-primary-50/40 group-hover:border-primary-100'}`}>
                                            <div className="flex flex-wrap justify-between items-start gap-3">
                                                <div className="min-w-0">
                                                    <h4 className={`text-[13px] font-semibold ${milestone.status === 'completed' ? 'text-slate-500 line-through' : 'text-slate-900'}`}>{milestone.title}</h4>
                                                    {milestone.description && (
                                                        <p className="text-xs text-slate-500 mt-0.5">{milestone.description}</p>
                                                    )}
                                                </div>
                                                <div className="text-right shrink-0">
                                                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium capitalize ${milestone.status === 'completed' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80' : 'bg-amber-50 text-amber-700 border border-amber-200/80'}`}>
                                                        {milestone.status}
                                                    </span>
                                                    <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                                                        {milestone.dueDate ? formatDateTime(milestone.dueDate, {
                                                            month: 'short',
                                                            day: 'numeric',
                                                            year: 'numeric',
                                                            hour: 'numeric',
                                                            minute: '2-digit',
                                                            hour12: true,
                                                        }) : 'TBD'}
                                                    </p>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Linked Contracts (M6) */}
                    {canReadContracts && (
                        <div className={`ent-card p-5 sm:p-6 overflow-hidden ${isGlass ? 'glass-card' : 'bg-white'}`}>
                            <div className="flex justify-between items-center mb-5">
                                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                    <FileText size={16} className="text-primary-600" aria-hidden="true" />
                                    Linked Contracts
                                </h3>
                                <span className="text-xs font-medium text-slate-500 tabular-nums">
                                    {contracts.length} linked
                                </span>
                            </div>
                            {contractsLoading ? (
                                <div className="space-y-2 animate-pulse" aria-hidden="true">
                                    <div className="h-12 bg-slate-100 rounded-lg" />
                                    <div className="h-12 bg-slate-100 rounded-lg" />
                                </div>
                            ) : contracts.length === 0 ? (
                                <div className="text-center py-8">
                                    <FileText size={28} className="mx-auto mb-2.5 text-slate-300" aria-hidden="true" />
                                    <p className="text-sm font-medium text-slate-600">No contracts linked yet</p>
                                    <p className="text-xs text-slate-400 mt-1">Select this project when creating or editing a contract.</p>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    {contracts.map((contract: any) => (
                                        <Link
                                            key={contract.id}
                                            href={`/crm/contracts/${contract.id}`}
                                            className={`flex items-center justify-between gap-4 p-3 rounded-lg hover:bg-primary-50/40 hover:border-primary-200 transition-colors no-underline group ${isGlass ? 'glass-panel' : 'border border-slate-100 bg-slate-50/60'}`}
                                        >
                                            <div className="min-w-0 flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-lg bg-primary-50 text-primary-700 border border-primary-100 flex items-center justify-center shrink-0">
                                                    <FileText size={15} aria-hidden="true" />
                                                </div>
                                                <div className="min-w-0">
                                                    <p className="text-[13px] font-semibold text-slate-900 truncate">{contract.title}</p>
                                                    <p className="text-xs text-slate-500 truncate">
                                                        {contract.client?.name || 'No client'} · {contract.validUntil ? formatDate(contract.validUntil) : 'No expiry'}
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-3 shrink-0">
                                                {contract.contractValue ? (
                                                    <span className="text-xs font-semibold text-slate-700 tabular-nums">
                                                        {formatCurrency(contract.contractValue, contract.currency || 'INR')}
                                                    </span>
                                                ) : null}
                                                <span className={contractBadgeClass(contract.status)}>{contract.status}</span>
                                                <ArrowUpRight size={14} className="text-slate-400 group-hover:text-primary-600 transition-colors" aria-hidden="true" />
                                            </div>
                                        </Link>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Right Column: Activity & Financials */}
                <div className="lg:col-span-4 space-y-5">
                    {/* Activity Feed — Clean Fluent 2 light card (no harsh black box) */}
                    <div className={`ent-card p-5 sm:p-6 overflow-hidden ${isGlass ? 'glass-card' : 'bg-white'}`}>
                        <div className="flex items-center justify-between mb-5">
                            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                <Activity size={16} className="text-primary-600" aria-hidden="true" />
                                Recent Activity
                            </h3>
                            {activityFeed.length > 0 && (
                                <span className="text-xs text-slate-500 tabular-nums">{activityFeed.length} events</span>
                            )}
                        </div>
                        <div className="space-y-4">
                            {activityFeed.length > 0 ? activityFeed.map((activity, i) => (
                                <div key={activity.id || i} className="flex gap-3 group">
                                    <div className="flex flex-col items-center">
                                        <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${activity.type === 'comment' ? 'bg-indigo-500' :
                                            activity.type === 'milestone' ? 'bg-emerald-500' : 'bg-primary-600'
                                            }`} aria-hidden="true" />
                                        <span className="flex-1 w-px bg-slate-200 my-1 group-last:bg-transparent" aria-hidden="true" />
                                    </div>
                                    <div className="pb-2 min-w-0">
                                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-0.5">
                                            <span className="text-xs font-semibold text-slate-900">{activityActorName(activity, project.members || [])}</span>
                                            <span className="text-[11px] font-medium text-slate-400 capitalize">{activity.type}</span>
                                        </div>
                                        <p className="text-xs text-slate-600 leading-relaxed break-words">
                                            {activity.action || activity.message}
                                            {(activity.taskTitle || activity.milestoneTitle) && (
                                                <span className="font-semibold text-slate-900"> {activity.taskTitle || activity.milestoneTitle}</span>
                                            )}
                                        </p>
                                        <div className="mt-1 flex items-center gap-3 text-[11px] text-slate-400">
                                            <span>{formatRelativeTime(activity.createdAt)}</span>
                                            {activity.taskId && (
                                                <button
                                                    type="button"
                                                    onClick={() => router.push(`/projects/${params.id}/tasks?taskId=${activity.taskId}`)}
                                                    className="font-medium text-primary-700 hover:underline"
                                                >
                                                    View task
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )) : (
                                <div className="text-center py-12 px-4 rounded-lg bg-slate-50/70 border border-dashed border-slate-200">
                                    <Activity size={28} className="mx-auto mb-2.5 text-slate-300" aria-hidden="true" />
                                    <p className="text-sm font-medium text-slate-600">No recent activity yet</p>
                                    <p className="text-xs text-slate-400 mt-1">Updates will appear here as tasks, comments, and milestones move.</p>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Financial Pulse */}
                    {can('financials', 'view') && (
                        <div className={`ent-card p-5 sm:p-6 ${isGlass ? 'glass-card' : 'bg-white'}`}>
                            <h3 className="text-sm font-semibold text-slate-900 mb-5 flex items-center gap-2">
                                <DollarSign size={16} className="text-emerald-600" aria-hidden="true" />
                                Financial Health
                            </h3>
                            <div className="space-y-4">
                                <div className="flex justify-between items-end gap-3">
                                    <div>
                                        <p className="text-xs font-medium text-slate-500 mb-0.5">Invoiced Revenue</p>
                                        <p className="text-xl font-semibold text-slate-900 tabular-nums">{formatCurrency(financials.revenue, project.currency)}</p>
                                    </div>
                                    <div className="text-right">
                                        <p className="text-xs font-medium text-slate-500 mb-0.5">Expenses</p>
                                        <p className="text-sm font-semibold text-rose-600 tabular-nums">{formatCurrency(financials.expenses, project.currency)}</p>
                                    </div>
                                </div>
                                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                                    <div
                                        className="h-full bg-emerald-500 rounded-full transition-all"
                                        style={{ width: `${Math.min(100, (financials.expenses / (financials.revenue || 1)) * 100)}%` }}
                                    />
                                </div>
                                <p className="text-xs text-slate-500 text-right tabular-nums">
                                    Budget utilization: <span className="font-medium text-slate-700">{financials.budget > 0 ? `${Math.round((financials.revenue / financials.budget) * 100)}%` : 'T&M basis'}</span>
                                </p>
                            </div>
                        </div>
                    )}

                    {/* Team Load Indicators */}
                    <div className={`ent-card p-5 sm:p-6 ${isGlass ? 'glass-card' : 'bg-white'}`}>
                        <h3 className="text-sm font-semibold text-slate-900 mb-4 flex items-center gap-2">
                            <Users size={16} className="text-slate-500" aria-hidden="true" />
                            Team Members
                        </h3>
                        <div className="divide-y divide-slate-100">
                            {project.members?.map((member: any) => (
                                <div key={member.id} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0 gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-8 h-8 rounded-full bg-primary-50 text-primary-700 border border-primary-100 flex items-center justify-center text-xs font-semibold shrink-0">
                                            {(member.employee.firstName?.[0] || '').toUpperCase()}
                                            {(member.employee.lastName?.[0] || '').toUpperCase()}
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-[13px] font-medium text-slate-900 truncate">
                                                {`${member.employee.firstName || ''} ${member.employee.lastName || ''}`.trim()}
                                            </p>
                                            <p className="text-xs text-slate-500 capitalize">{member.role}</p>
                                        </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                        <div className="text-[11px] text-slate-400">Active</div>
                                        <span className="text-xs font-semibold text-slate-800 tabular-nums">
                                            {project.tasks?.filter((t: any) => t.assignedToId === member.employee.userId && t.status !== 'done').length ?? 0}
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </div>

            <MemberManagementModal
                isOpen={isMemberModalOpen}
                onClose={() => setIsMemberModalOpen(false)}
                projectId={params.id}
                currentMembers={project.members || []}
                onUpdate={() => queryClient.invalidateQueries({ queryKey: ['project', params.id] })}
            />
        </div>
    );
}

function contractBadgeClass(status: string): string {
    switch (status) {
        case 'signed': return 'ent-badge ent-badge-success';
        case 'sent': return 'ent-badge ent-badge-info';
        case 'viewed': return 'ent-badge ent-badge-warning';
        case 'expired': return 'ent-badge ent-badge-danger';
        case 'cancelled': return 'ent-badge bg-slate-100 text-slate-400 border-slate-200';
        default: return 'ent-badge ent-badge-neutral';
    }
}

// ProjectActivity.userId -> project member ka naam; legacy feed ke liye activity.user fallback.
function activityActorName(activity: ProjectActivityItem, members: ProjectMemberLike[]): string {
    if (activity.userId) {
        const member = members.find((m) => m.employee?.userId === activity.userId);
        if (member?.employee) {
            const name = `${member.employee.firstName || ''} ${member.employee.lastName || ''}`.trim();
            if (name) return name;
        }
        return 'System';
    }
    if (typeof activity.user === 'string' && activity.user) return activity.user;
    if (activity.user && typeof activity.user === 'object') {
        const name = `${activity.user.firstName || ''} ${activity.user.lastName || ''}`.trim();
        if (name) return name;
    }
    return 'System';
}

function formatRelativeTime(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const minutes = Math.floor((Date.now() - date.getTime()) / 60000);
    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}d ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months}mo ago`;
    return `${Math.floor(months / 12)}y ago`;
}

function MetricTile({ title, value, icon, color, trend, subValue }: any) {
    const colorClasses: any = {
        sky: 'bg-sky-50 text-sky-700 border border-sky-100',
        emerald: 'bg-emerald-50 text-emerald-700 border border-emerald-100',
        violet: 'bg-violet-50 text-violet-700 border border-violet-100',
        amber: 'bg-amber-50 text-amber-700 border border-amber-100',
        slate: 'bg-slate-100 text-slate-700 border border-slate-200/70'
    };

    const { theme } = useTheme();
    const isGlass = theme !== 'default';

    return (
        <div className={`p-4 sm:p-5 rounded-xl transition-all hover:shadow-md ${isGlass ? 'glass-card' : 'bg-white border border-slate-200/90 shadow-sm'}`}>
            <div className="flex justify-between items-center mb-3">
                <div className={`p-2 rounded-lg ${colorClasses[color]}`}>
                    {icon}
                </div>
                {trend && <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-full">{trend}</span>}
            </div>
            <div>
                <p className="text-xs font-medium text-slate-500">{title}</p>
                <div className="flex items-baseline gap-1.5 mt-1">
                    <h4 className="text-2xl font-semibold text-slate-900 tracking-tight leading-none tabular-nums">{value}</h4>
                    {subValue && <span className="text-[11px] text-slate-400 font-medium">{subValue}</span>}
                </div>
            </div>
        </div>
    );
}


function FlagIcon() {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-slate-400">
            <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
            <line x1="4" x2="4" y1="22" y2="15" />
        </svg>
    )
}

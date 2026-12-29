'use client';

import { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { usePermission } from '@/hooks/usePermission';
import { useSocket } from '@/context/SocketContext';
import { MemberManagementModal } from '@/components/projects/MemberManagementModal';
import {
    Clock, CheckCircle2, TrendingUp, ArrowUpRight,
    DollarSign, Users, Calendar, Activity, FileText, Zap
} from 'lucide-react';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format';
import { fallbackStatusLabel, type ProjectStatusRecord } from '@/lib/api/project-statuses';

const chartLoading = () => <div className="h-full w-full animate-pulse rounded-xl bg-slate-100/70" aria-hidden="true" />;
const StatusPie = dynamic(() => import('./ProjectCharts').then((m) => m.StatusPie), { ssr: false, loading: chartLoading });
const PriorityPie = dynamic(() => import('./ProjectCharts').then((m) => m.PriorityPie), { ssr: false, loading: chartLoading });
const TeamLoadBar = dynamic(() => import('./ProjectCharts').then((m) => m.TeamLoadBar), { ssr: false, loading: chartLoading });

// Calm monochrome + pastel Mo CRM chart palette
const STATUS_COLORS: Record<string, string> = {
    todo: '#cbd5e1',
    doing: '#334155',
    'in-progress': '#334155',
    review: '#8b5cf6',
    done: '#111827',
    cancelled: '#e11d48',
};

const PRIORITY_COLORS: Record<string, string> = {
    low: '#cbd5e1',
    medium: '#94a3b8',
    high: '#f59e0b',
    urgent: '#e11d48',
};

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
    const queryClient = useQueryClient();
    const [isMemberModalOpen, setIsMemberModalOpen] = useState(false);

    const { data: projectData, isPending } = useQuery({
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

    const { data: contractsData, isPending: contractsPending } = useQuery({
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
        socket.on('PROJECT_STATUSES_UPDATED', refresh);
        return () => {
            socket.off('connect', onConnect);
            socket.off('TASK_CREATED', refresh);
            socket.off('TASK_UPDATED', refresh);
            socket.off('TASK_DELETED', refresh);
            socket.off('PROJECT_STATUSES_UPDATED', refresh);
        };
    }, [socket, params.id, queryClient]);

    if (loading) return <div className="p-12"><LoadingSpinner /></div>;
    if (!project) return null;

    const efficiency = stats?.efficiency || { totalTasks: 0, completionRate: 0, status: 'optimal', totalLoggedHours: 0 };
    const financials = stats?.financials || { budget: 0, revenue: 0, expenses: 0, netProfit: 0, margin: 0 };
    const workflowStatuses: ProjectStatusRecord[] = Array.isArray(project?.statuses) ? project.statuses : [];
    const statusByKey = new Map<string, ProjectStatusRecord>(workflowStatuses.map((s) => [s.key, s]));
    const doneStatusKeys = new Set<string>([
        'done',
        'completed',
        ...workflowStatuses.filter((s) => s.category === 'done').map((s) => s.key),
    ]);

    const statusChartColors: Record<string, string> = { ...STATUS_COLORS };
    for (const s of workflowStatuses) {
        if (s.color) statusChartColors[s.name] = s.color;
        if (s.color) statusChartColors[s.key] = s.color;
    }

    const rawStatusData = Object.entries(efficiency.statusDistribution || {}).map(([key, value]) => ({
        key,
        name: statusByKey.get(key)?.name || fallbackStatusLabel(key),
        value: Number(value),
        color: statusByKey.get(key)?.color || STATUS_COLORS[key] || '#cbd5e1',
    }));
    const statusData = rawStatusData;
    const priorityData = Object.entries(efficiency.priorityDistribution || {}).map(([name, value]) => ({ name, value: Number(value) }));
    const assigneeData = Object.entries(efficiency.assigneeDistribution || {}).map(([name, count]) => ({ name, count: Number(count) }));

    const completedMilestones = project.milestones?.filter((m: any) => m.status === 'completed').length || 0;
    const totalMilestones = project.milestones?.length || 0;
    const openMilestones = Math.max(0, totalMilestones - completedMilestones);
    const completionPct = Math.min(100, Math.max(0, Number(efficiency.completionRate ?? 0)));
    const doneTasks =
        typeof efficiency.completedTasks === 'number'
            ? efficiency.completedTasks
            : rawStatusData.filter((s) => doneStatusKeys.has(s.key)).reduce((sum, s) => sum + s.value, 0);

    return (
        <div className="space-y-5 pb-12">
            {/* 1. Mo CRM Bento KPI Row: Tinted Hero Completion + 4 Micro KPIs */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-4 ent-card ent-hero-tint p-5 flex flex-col justify-between gap-4">
                    <div className="flex items-start justify-between gap-3">
                        <div>
                            <span className="text-xs font-medium text-slate-500">Delivery progress</span>
                            <div className="flex items-baseline gap-2.5 mt-1">
                                <span className="text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 tabular-nums">
                                    {completionPct}%
                                </span>
                                <span className={`ent-badge ${completionPct >= 75 ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                    {completionPct >= 75 ? 'On track' : 'In progress'}
                                </span>
                            </div>
                        </div>
                        <div className="w-10 h-10 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0 shadow-sm">
                            <CheckCircle2 size={18} aria-hidden="true" />
                        </div>
                    </div>
                    <div className="space-y-1.5">
                        <div className="h-2 w-full rounded-full bg-white/80 overflow-hidden border border-white">
                            <div
                                className="h-full rounded-full bg-[#111827] transition-all duration-300"
                                style={{ width: `${completionPct}%` }}
                            />
                        </div>
                        <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
                            <span>{doneTasks} done</span>
                            <span>{efficiency.totalTasks ?? 0} total tasks</span>
                        </div>
                    </div>
                </div>

                <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                    <MicroMetricCard
                        label="Total tasks"
                        value={efficiency.totalTasks ?? 0}
                        caption="Tracked issues"
                        icon={<FileText size={16} />}
                        badgeTone="bg-sky-50 text-sky-700"
                    />
                    <MicroMetricCard
                        label="Profit margin"
                        value={`${financials.margin ?? 0}%`}
                        caption="Net margin"
                        icon={<TrendingUp size={16} />}
                        badgeTone="bg-violet-50 text-violet-700"
                    />
                    <MicroMetricCard
                        label="Open milestones"
                        value={openMilestones}
                        caption={`${totalMilestones} total`}
                        icon={<Calendar size={16} />}
                        badgeTone="bg-amber-50 text-amber-700"
                    />
                    <MicroMetricCard
                        label="Logged hours"
                        value={efficiency.totalLoggedHours ?? 0}
                        caption="Tracked time"
                        icon={<Clock size={16} />}
                        badgeTone="bg-slate-100 text-slate-700"
                    />
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left Column: Analytics & Roadmap */}
                <div className="lg:col-span-8 space-y-5">
                    {/* Workload Overview */}
                    <div className="ent-card p-5 sm:p-6 overflow-hidden">
                        <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
                            <div>
                                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                                    <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 inline-flex items-center justify-center">
                                        <Activity size={14} aria-hidden="true" />
                                    </span>
                                    Workload overview
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5">Live task breakdown across status, priority, and assignees</p>
                            </div>
                            <div className="flex items-center gap-2">
                                <span className="ent-badge ent-badge-success">On track</span>
                                <span className="ent-badge ent-badge-warning">Needs review</span>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-8">
                            {/* Status Chart */}
                            <div className="text-center">
                                <p className="text-xs font-medium text-slate-500 mb-3">Task status</p>
                                <div className="h-44 relative">
                                    <StatusPie data={statusData} colors={statusChartColors} />
                                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                                        <span className="text-xl font-semibold text-slate-900 tabular-nums">{efficiency.totalTasks ?? 0}</span>
                                        <span className="text-[11px] font-medium text-slate-500">Tasks</span>
                                    </div>
                                </div>
                                <div className="mt-3 flex flex-wrap justify-center gap-x-3 gap-y-1.5">
                                    {statusData.map((s) => (
                                        <div key={s.key} className="flex items-center gap-1.5 text-xs text-slate-600">
                                            <span className="w-2 h-2 rounded-full shrink-0" aria-hidden="true" style={{ backgroundColor: s.color }} />
                                            <span>{s.name}</span>
                                            <span className="font-semibold text-slate-900 tabular-nums">{s.value}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {/* Priority Distribution */}
                            <div className="text-center">
                                <p className="text-xs font-medium text-slate-500 mb-3">Priority mix</p>
                                <div className="h-44">
                                    <PriorityPie data={priorityData} colors={PRIORITY_COLORS} />
                                </div>
                                <div className="mt-3 flex flex-wrap justify-center gap-x-3 gap-y-1.5">
                                    {priorityData.map((p) => (
                                        <div key={p.name} className="flex items-center gap-1.5 text-xs text-slate-600">
                                            <span className="w-2 h-2 rounded-full shrink-0" aria-hidden="true" style={{ backgroundColor: PRIORITY_COLORS[p.name] || '#cbd5e1' }} />
                                            <span className="capitalize">{p.name}</span>
                                            <span className="font-semibold text-slate-900 tabular-nums">{p.value}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {/* Team Load */}
                            <div className="text-center">
                                <p className="text-xs font-medium text-slate-500 mb-3">Team resource load</p>
                                <div className="h-44">
                                    <TeamLoadBar data={assigneeData} />
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Milestone Roadmap */}
                    <div className="ent-card p-5 sm:p-6 overflow-hidden">
                        <div className="flex flex-wrap justify-between items-center gap-2 mb-5">
                            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                                <span className="w-7 h-7 rounded-full bg-amber-50 text-amber-700 inline-flex items-center justify-center">
                                    <Zap size={14} aria-hidden="true" />
                                </span>
                                Milestones roadmap
                            </h3>
                            <span className="ent-badge ent-badge-neutral tabular-nums">
                                {completedMilestones} of {totalMilestones} completed
                            </span>
                        </div>
                        {(!project.milestones || project.milestones.length === 0) ? (
                            <div className="rounded-xl bg-white/50 border border-dashed border-slate-900/[0.12] py-8 text-center">
                                <p className="text-sm font-medium text-slate-600">No milestones added yet</p>
                                <p className="text-xs text-slate-400 mt-1">Create project milestones to track delivery checkpoints.</p>
                            </div>
                        ) : (
                            <div className="relative pl-4 border-l border-slate-200/80 ml-2 space-y-3.5">
                                {project.milestones.map((milestone: any) => (
                                    <div key={milestone.id} className="relative pl-5 group">
                                        <div className={`absolute -left-[22px] top-3.5 w-3.5 h-3.5 rounded-full border-2 border-white shadow-sm flex items-center justify-center
                                            ${milestone.status === 'completed' ? 'bg-[#111827]' : 'bg-slate-300'}`}
                                        >
                                            {milestone.status === 'completed' && <CheckCircle2 size={9} className="text-white" aria-hidden="true" />}
                                        </div>
                                        <div className="p-3.5 rounded-xl bg-white/75 border border-slate-200/60 group-hover:border-slate-300/80 transition-colors">
                                            <div className="flex flex-wrap justify-between items-start gap-3">
                                                <div className="min-w-0">
                                                    <h4 className={`text-sm font-semibold ${milestone.status === 'completed' ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{milestone.title}</h4>
                                                    {milestone.description && (
                                                        <p className="text-xs text-slate-500 mt-0.5">{milestone.description}</p>
                                                    )}
                                                </div>
                                                <div className="text-right shrink-0">
                                                    <span className={`ent-badge capitalize ${milestone.status === 'completed' ? 'ent-badge-success' : 'ent-badge-warning'}`}>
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

                    {/* Linked Contracts */}
                    {canReadContracts && (
                        <div className="ent-card p-5 sm:p-6 overflow-hidden">
                            <div className="flex justify-between items-center mb-5">
                                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                                    <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 inline-flex items-center justify-center">
                                        <FileText size={14} aria-hidden="true" />
                                    </span>
                                    Linked contracts
                                </h3>
                                <span className="ent-badge ent-badge-neutral tabular-nums">
                                    {contracts.length} linked
                                </span>
                            </div>
                            {contractsLoading ? (
                                <div className="space-y-2 animate-pulse" aria-hidden="true">
                                    <div className="h-12 bg-slate-100 rounded-xl" />
                                    <div className="h-12 bg-slate-100 rounded-xl" />
                                </div>
                            ) : contracts.length === 0 ? (
                                <div className="text-center py-8 rounded-xl bg-white/50 border border-dashed border-slate-900/[0.12]">
                                    <FileText size={26} className="mx-auto mb-2 text-slate-300" aria-hidden="true" />
                                    <p className="text-sm font-medium text-slate-600">No contracts linked yet</p>
                                    <p className="text-xs text-slate-400 mt-1">Select this project when creating or editing a contract.</p>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    {contracts.map((contract: any) => (
                                        <Link
                                            key={contract.id}
                                            href={`/crm/contracts/${contract.id}`}
                                            className="flex items-center justify-between gap-4 p-3 rounded-xl bg-white/75 border border-slate-200/60 hover:border-slate-300 transition-colors no-underline group"
                                        >
                                            <div className="min-w-0 flex items-center gap-3">
                                                <div className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0">
                                                    <FileText size={14} aria-hidden="true" />
                                                </div>
                                                <div className="min-w-0">
                                                    <p className="text-sm font-semibold text-slate-900 truncate">{contract.title}</p>
                                                    <p className="text-xs text-slate-500 truncate">
                                                        {contract.client?.name || 'No client'} · {contract.validUntil ? formatDate(contract.validUntil) : 'No expiry'}
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-3 shrink-0">
                                                {contract.contractValue ? (
                                                    <span className="text-xs font-semibold text-slate-800 tabular-nums">
                                                        {formatCurrency(contract.contractValue, contract.currency || 'INR')}
                                                    </span>
                                                ) : null}
                                                <span className={contractBadgeClass(contract.status)}>{contract.status}</span>
                                                <ArrowUpRight size={14} className="text-slate-400 group-hover:text-slate-900 transition-colors" aria-hidden="true" />
                                            </div>
                                        </Link>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Right Column: Activity, Financials & Team */}
                <div className="lg:col-span-4 space-y-5">
                    {/* Recent Activity */}
                    <div className="ent-card p-5 sm:p-6 overflow-hidden">
                        <div className="flex items-center justify-between mb-5">
                            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                                <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 inline-flex items-center justify-center">
                                    <Activity size={14} aria-hidden="true" />
                                </span>
                                Recent activity
                            </h3>
                            {activityFeed.length > 0 && (
                                <span className="ent-badge ent-badge-neutral tabular-nums">{activityFeed.length} events</span>
                            )}
                        </div>
                        <div className="space-y-4">
                            {activityFeed.length > 0 ? activityFeed.map((activity, i) => (
                                <div key={activity.id || i} className="flex gap-3 group">
                                    <div className="flex flex-col items-center">
                                        <span
                                            className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                                                activity.type === 'comment'
                                                    ? 'bg-violet-500'
                                                    : activity.type === 'milestone'
                                                        ? 'bg-emerald-500'
                                                        : 'bg-[#111827]'
                                            }`}
                                            aria-hidden="true"
                                        />
                                        <span className="flex-1 w-px bg-slate-200/80 my-1 group-last:bg-transparent" aria-hidden="true" />
                                    </div>
                                    <div className="pb-2 min-w-0">
                                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-0.5">
                                            <span className="text-xs font-semibold text-slate-900">{activityActorName(activity, project.members || [])}</span>
                                            <span className="ent-badge ent-badge-neutral capitalize">{activity.type}</span>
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
                                                    className="font-medium text-slate-700 hover:text-[#111827] hover:underline"
                                                >
                                                    View task
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )) : (
                                <div className="text-center py-10 px-4 rounded-xl bg-white/50 border border-dashed border-slate-900/[0.12]">
                                    <Activity size={26} className="mx-auto mb-2 text-slate-300" aria-hidden="true" />
                                    <p className="text-sm font-medium text-slate-600">No recent activity yet</p>
                                    <p className="text-xs text-slate-400 mt-1">Updates appear here as tasks, comments, and milestones move.</p>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Financial Health */}
                    {can('financials', 'view') && (
                        <div className="ent-card p-5 sm:p-6">
                            <h3 className="text-base font-semibold text-slate-900 mb-5 flex items-center gap-2">
                                <span className="w-7 h-7 rounded-full bg-emerald-50 text-emerald-700 inline-flex items-center justify-center">
                                    <DollarSign size={14} aria-hidden="true" />
                                </span>
                                Financial health
                            </h3>
                            <div className="space-y-4">
                                <div className="flex justify-between items-end gap-3">
                                    <div>
                                        <p className="text-xs font-medium text-slate-500 mb-0.5">Invoiced revenue</p>
                                        <p className="text-2xl font-semibold text-slate-900 tracking-tight tabular-nums">{formatCurrency(financials.revenue, project.currency)}</p>
                                    </div>
                                    <div className="text-right">
                                        <p className="text-xs font-medium text-slate-500 mb-0.5">Expenses</p>
                                        <p className="text-sm font-semibold text-rose-600 tabular-nums">{formatCurrency(financials.expenses, project.currency)}</p>
                                    </div>
                                </div>
                                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                                    <div
                                        className="h-full bg-[#111827] rounded-full transition-all"
                                        style={{ width: `${Math.min(100, (financials.expenses / (financials.revenue || 1)) * 100)}%` }}
                                    />
                                </div>
                                <div className="flex items-center justify-between text-xs text-slate-500">
                                    <span>Budget utilization</span>
                                    <span className="ent-badge ent-badge-neutral tabular-nums">
                                        {financials.budget > 0 ? `${Math.round((financials.revenue / financials.budget) * 100)}%` : 'T&M basis'}
                                    </span>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Team Members */}
                    <div className="ent-card p-5 sm:p-6">
                        <div className="flex items-center justify-between mb-4">
                            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                                <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 inline-flex items-center justify-center">
                                    <Users size={14} aria-hidden="true" />
                                </span>
                                Team members
                            </h3>
                            {can('team', 'edit') && (
                                <button
                                    type="button"
                                    onClick={() => setIsMemberModalOpen(true)}
                                    className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/70 text-xs font-medium text-slate-700 transition-colors"
                                >
                                    Manage
                                </button>
                            )}
                        </div>
                        <div className="divide-y divide-slate-100/80">
                            {project.members?.map((member: any) => {
                                const uid = member.employee.userId;
                                const activeCount = project.tasks?.filter(
                                    (t: any) =>
                                        (t.assignedToId === uid || t.assignees?.some((a: any) => a.user?.id === uid || a.userId === uid)) &&
                                        !doneStatusKeys.has(t.status)
                                ).length ?? 0;
                                return (
                                    <div key={member.id} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0 gap-3">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="w-8 h-8 rounded-full bg-[#111827] text-white flex items-center justify-center text-xs font-semibold shrink-0">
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
                                        <span className="ent-badge ent-badge-neutral tabular-nums shrink-0">
                                            {activeCount} active
                                        </span>
                                    </div>
                                );
                            })}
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

function MicroMetricCard({
    label,
    value,
    caption,
    icon,
    badgeTone,
}: {
    label: string;
    value: string | number;
    caption: string;
    icon: React.ReactNode;
    badgeTone: string;
}) {
    return (
        <div className="ent-card p-4 sm:p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500">{label}</span>
                <span className={`w-8 h-8 rounded-full inline-flex items-center justify-center shrink-0 ${badgeTone}`}>
                    {icon}
                </span>
            </div>
            <div>
                <div className="text-2xl font-semibold text-slate-900 tracking-tight leading-none tabular-nums">
                    {value}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">{caption}</p>
            </div>
        </div>
    );
}

function contractBadgeClass(status: string): string {
    switch (status) {
        case 'signed': return 'ent-badge ent-badge-success';
        case 'sent': return 'ent-badge ent-badge-info';
        case 'viewed': return 'ent-badge ent-badge-warning';
        case 'expired': return 'ent-badge ent-badge-danger';
        case 'cancelled': return 'ent-badge bg-slate-100 text-slate-500 border-slate-200';
        default: return 'ent-badge ent-badge-neutral';
    }
}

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

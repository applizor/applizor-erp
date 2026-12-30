'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { useSocket } from '@/context/SocketContext';
import {
    LayoutDashboard,
    CreditCard,
    Briefcase,
    AlertCircle,
    CheckCircle2,
    ListTodo,
    BellRing,
    MessageSquare,
    RefreshCw,
    ArrowRight,
    FolderOpen,
    LifeBuoy,
} from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { useTheme } from '@/context/ThemeContext';
import { useIsMainClient } from '@/lib/portal-access';
import { formatCurrency } from '@/lib/format';

function stripHtml(value?: string | null): string {
    if (!value) return '';
    return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function getActivitySnippet(content?: string | null, max = 120): string {
    const plain = stripHtml(content);
    if (!plain) return 'No message preview available.';
    if (plain.length <= max) return plain;
    return `${plain.slice(0, max).trimEnd()}…`;
}

function getActivityAuthor(name?: string | null): string {
    if (!name) return 'Team Member';
    const cleaned = name.replace(/\bundefined\b|\bnull\b/g, '').trim();
    return cleaned || 'Team Member';
}

export default function PortalDashboard() {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const isMain = useIsMainClient();
    const { socket } = useSocket();
    const [stats, setStats] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchDashboard = useCallback(async (opts?: { silent?: boolean } | unknown) => {
        const silent = Boolean(
            opts && typeof opts === 'object' && 'silent' in opts && (opts as { silent?: boolean }).silent,
        );
        if (!silent) {
            setLoading(true);
            setError(null);
        }
        try {
            const res = await api.get('/portal/dashboard');
            setStats(res.data);
        } catch (err: any) {
            console.error('Failed to load portal dashboard', err);
            if (!silent) {
                setError(err?.response?.data?.error || 'Could not load dashboard summary. Please try again.');
            }
        } finally {
            if (!silent) setLoading(false);
        }
    }, []);

    useEffect(() => {
        void fetchDashboard();
    }, [fetchDashboard]);

    useEffect(() => {
        if (!socket) return;
        const onLiveUpdate = () => {
            void fetchDashboard({ silent: true });
        };
        socket.on('TASK_CREATED', onLiveUpdate);
        socket.on('TASK_UPDATED', onLiveUpdate);
        socket.on('TASK_DELETED', onLiveUpdate);
        socket.on('COMMENT_ADDED', onLiveUpdate);
        socket.on('MILESTONE_UPDATED', onLiveUpdate);
        socket.on('notification', onLiveUpdate);
        return () => {
            socket.off('TASK_CREATED', onLiveUpdate);
            socket.off('TASK_UPDATED', onLiveUpdate);
            socket.off('TASK_DELETED', onLiveUpdate);
            socket.off('COMMENT_ADDED', onLiveUpdate);
            socket.off('MILESTONE_UPDATED', onLiveUpdate);
            socket.off('notification', onLiveUpdate);
        };
    }, [socket, fetchDashboard]);

    if (loading) {
        return (
            <div className="h-[60vh] flex items-center justify-center">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    if (error || !stats) {
        return (
            <div className={`animate-fade-in space-y-6${isGlass ? ' portal-page' : ''}`}>
                <PageHeader
                    title="Workspace Dashboard"
                    subtitle="Overview of your projects, tasks, and notifications."
                    icon={LayoutDashboard}
                />
                <div role="alert" className="ent-card p-6 sm:p-8 flex flex-col items-center text-center gap-3">
                    <div className="w-11 h-11 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center">
                        <AlertCircle size={20} aria-hidden="true" />
                    </div>
                    <h2 className="text-[14px] font-semibold text-slate-900">Unable to load dashboard</h2>
                    <p className="text-[13px] text-slate-500 max-w-md">{error || 'Dashboard data is currently unavailable.'}</p>
                    <button
                        type="button"
                        onClick={() => void fetchDashboard()}
                        className="btn-primary mt-1 px-4 py-2 text-[13px] font-medium inline-flex items-center gap-2 min-h-[38px]"
                    >
                        <RefreshCw size={14} aria-hidden="true" />
                        Retry
                    </button>
                </div>
            </div>
        );
    }

    const tasksInReview = Number(stats.tasksInReview || 0);
    const tasksInProgress = Number(stats.tasksInProgress || 0);
    const activeProjects = Number(stats.activeProjects || 0);
    const pendingInvoicesCount = Number(stats.pendingInvoicesCount || 0);

    return (
        <div className={`animate-fade-in space-y-6${isGlass ? ' portal-page' : ''}`}>
            <PageHeader
                title="Workspace Dashboard"
                subtitle="Overview of your projects, tasks, and recent updates."
                icon={LayoutDashboard}
            />

            {/* Top Metrics Grid */}
            <div className={`grid grid-cols-1 sm:grid-cols-2 ${isMain ? 'xl:grid-cols-4' : 'lg:grid-cols-3'} gap-4 md:gap-5`}>
                {/* 1. Needs Review */}
                <Link
                    href="/portal/projects"
                    className={`ent-card p-5 border-l-4 border-l-violet-500 relative overflow-hidden group hover:shadow-md transition-shadow block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500${isGlass ? ' glass-card' : ''}`}
                >
                    <div className="absolute right-3 top-3 opacity-10 group-hover:opacity-20 transition-opacity text-violet-600 pointer-events-none">
                        <BellRing size={48} aria-hidden="true" />
                    </div>
                    <div className="relative">
                        <h3 className="text-[12px] font-semibold text-violet-700 mb-1.5">Needs Your Review</h3>
                        <div className="flex items-baseline gap-1.5">
                            <span className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight tabular-nums">
                                {tasksInReview}
                            </span>
                            <span className="text-[12px] font-medium text-slate-500">tasks</span>
                        </div>
                        {tasksInReview > 0 ? (
                            <div className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-semibold text-violet-700 bg-violet-50 border border-violet-200/80 px-2.5 py-1 rounded-md">
                                <AlertCircle size={12} aria-hidden="true" />
                                Action required
                            </div>
                        ) : (
                            <div className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200/80 px-2.5 py-1 rounded-md">
                                <CheckCircle2 size={12} aria-hidden="true" />
                                All caught up
                            </div>
                        )}
                    </div>
                </Link>

                {/* 2. Total Outstanding (main client only) */}
                {isMain && (
                    <Link
                        href="/portal/invoices"
                        className={`ent-card p-5 border-l-4 border-l-rose-500 relative overflow-hidden group hover:shadow-md transition-shadow block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500${isGlass ? ' glass-card' : ''}`}
                    >
                        <div className="absolute right-3 top-3 opacity-10 group-hover:opacity-20 transition-opacity text-rose-600 pointer-events-none">
                            <CreditCard size={48} aria-hidden="true" />
                        </div>
                        <div className="relative">
                            <h3 className="text-[12px] font-semibold text-slate-500 mb-1.5">Total Outstanding</h3>
                            <div className="flex items-baseline gap-1.5">
                                <span className="text-2xl font-semibold text-slate-900 tracking-tight tabular-nums break-words">
                                    {formatCurrency(stats.totalDue, stats.currency || 'INR')}
                                </span>
                            </div>
                            <div className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200/80 px-2.5 py-1 rounded-md">
                                {pendingInvoicesCount} {pendingInvoicesCount === 1 ? 'invoice' : 'invoices'} pending
                            </div>
                        </div>
                    </Link>
                )}

                {/* 3. Work In Progress */}
                <Link
                    href="/portal/projects"
                    className={`ent-card p-5 border-l-4 border-l-blue-500 relative overflow-hidden group hover:shadow-md transition-shadow block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500${isGlass ? ' glass-card' : ''}`}
                >
                    <div className="absolute right-3 top-3 opacity-10 group-hover:opacity-20 transition-opacity text-blue-600 pointer-events-none">
                        <ListTodo size={48} aria-hidden="true" />
                    </div>
                    <div className="relative">
                        <h3 className="text-[12px] font-semibold text-slate-500 mb-1.5">Work In Progress</h3>
                        <div className="flex items-baseline gap-1.5">
                            <span className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight tabular-nums">
                                {tasksInProgress}
                            </span>
                            <span className="text-[12px] font-medium text-slate-500">open tasks</span>
                        </div>
                        <p className="mt-3 text-[12px] font-medium text-blue-600">
                            Across {activeProjects} active {activeProjects === 1 ? 'project' : 'projects'}
                        </p>
                    </div>
                </Link>

                {/* 4. Active Projects */}
                <Link
                    href="/portal/projects"
                    className={`ent-card p-5 border-l-4 border-l-emerald-500 relative overflow-hidden group hover:shadow-md transition-shadow block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500${isGlass ? ' glass-card' : ''}`}
                >
                    <div className="absolute right-3 top-3 opacity-10 group-hover:opacity-20 transition-opacity text-emerald-600 pointer-events-none">
                        <Briefcase size={48} aria-hidden="true" />
                    </div>
                    <div className="relative">
                        <h3 className="text-[12px] font-semibold text-slate-500 mb-1.5">Active Projects</h3>
                        <div className="flex items-baseline gap-1.5">
                            <span className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight tabular-nums">
                                {activeProjects}
                            </span>
                            <span className="text-[12px] font-medium text-slate-500">{activeProjects === 1 ? 'engagement' : 'engagements'}</span>
                        </div>
                        <div className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-emerald-700">
                            View projects <ArrowRight size={13} aria-hidden="true" />
                        </div>
                    </div>
                </Link>
            </div>

            {/* Recent Updates & Quick Access */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Recent Updates Feed */}
                <div className="lg:col-span-2 space-y-3 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                        <h2 className="text-[14px] font-semibold text-slate-900 flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-violet-500 shrink-0" aria-hidden="true" />
                            Recent Updates
                        </h2>
                        <Link href="/portal/projects" className="text-[12px] font-medium text-primary-600 hover:underline shrink-0">
                            View all projects
                        </Link>
                    </div>

                    {Array.isArray(stats.recentActivities) && stats.recentActivities.length > 0 ? (
                        <div className="space-y-3">
                            {stats.recentActivities.map((activity: any) => {
                                const author = getActivityAuthor(activity.user);
                                const preview = getActivitySnippet(activity.content);
                                const timestamp = activity.createdAt
                                    ? `${formatDistanceToNow(new Date(activity.createdAt))} ago`
                                    : '';

                                const cardInner = (
                                    <div className="flex gap-3 sm:gap-4 items-start min-w-0">
                                        <div className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center shrink-0 text-slate-500 group-hover:bg-violet-50 group-hover:text-violet-600 transition-colors">
                                            <MessageSquare size={16} aria-hidden="true" />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1 sm:gap-3">
                                                <p className="text-[13px] font-medium text-slate-800 leading-snug break-words">
                                                    <span className="font-semibold text-slate-900">{author}</span>{' '}
                                                    commented on{' '}
                                                    <span className="font-semibold text-slate-900">{activity.taskTitle || 'a task'}</span>
                                                </p>
                                                {timestamp && (
                                                    <span className="text-[11px] font-medium text-slate-400 shrink-0 whitespace-nowrap">
                                                        {timestamp}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="mt-2 text-[12px] text-slate-600 bg-white/75 border border-slate-900/[0.08] px-3 py-2 rounded-lg break-words">
                                                {preview}
                                            </div>
                                        </div>
                                    </div>
                                );

                                return activity.projectId ? (
                                    <Link
                                        key={activity.id}
                                        href={`/portal/projects/${activity.projectId}${activity.taskId ? `?taskId=${encodeURIComponent(activity.taskId)}` : ''}`}
                                        className={`ent-card p-4 block hover:shadow-md hover:border-slate-900/15 transition-all group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20${isGlass ? ' glass-card' : ''}`}
                                    >
                                        {cardInner}
                                    </Link>
                                ) : (
                                    <div
                                        key={activity.id}
                                        className={`ent-card p-4 group${isGlass ? ' glass-card' : ''}`}
                                    >
                                        {cardInner}
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <div className={`ent-card p-8 text-center border-dashed${isGlass ? ' glass-card' : ''}`}>
                            <MessageSquare size={24} className="mx-auto text-slate-300 mb-2" aria-hidden="true" />
                            <p className="text-[13px] font-medium text-slate-600">No recent updates yet</p>
                            <p className="text-[12px] text-slate-400 mt-1">Comments from the delivery team will appear here.</p>
                        </div>
                    )}
                </div>

                {/* Right Sidebar / Quick Access */}
                <div className="space-y-4">
                    <div className={`ent-card p-5${isGlass ? ' glass-card' : ''}`}>
                        <h2 className="text-[14px] font-semibold text-slate-900 mb-3">Quick Links</h2>
                        <div className="space-y-2">
                            <Link
                                href="/portal/documents"
                                className="flex items-center justify-between gap-2 text-[13px] font-medium px-3 py-2.5 rounded-lg border border-slate-900/[0.08] bg-white/75 text-slate-700 hover:bg-white hover:border-slate-900/20 hover:text-slate-900 transition-colors min-h-[40px]"
                            >
                                <span className="flex items-center gap-2 min-w-0">
                                    <FolderOpen size={15} className="text-[#111827] shrink-0" aria-hidden="true" />
                                    <span className="truncate">Shared Documents</span>
                                </span>
                                <ArrowRight size={14} className="text-slate-400 shrink-0" aria-hidden="true" />
                            </Link>
                            <Link
                                href="/portal/tickets"
                                className="flex items-center justify-between gap-2 text-[13px] font-medium px-3 py-2.5 rounded-lg border border-slate-900/[0.08] bg-white/75 text-slate-700 hover:bg-white hover:border-slate-900/20 hover:text-slate-900 transition-colors min-h-[40px]"
                            >
                                <span className="flex items-center gap-2 min-w-0">
                                    <LifeBuoy size={15} className="text-[#111827] shrink-0" aria-hidden="true" />
                                    <span className="truncate">Support Tickets</span>
                                </span>
                                <ArrowRight size={14} className="text-slate-400 shrink-0" aria-hidden="true" />
                            </Link>
                            {isMain && (
                                <Link
                                    href="/portal/invoices"
                                    className="flex items-center justify-between gap-2 text-[13px] font-medium px-3 py-2.5 rounded-lg border border-slate-900/[0.08] bg-white/75 text-slate-700 hover:bg-white hover:border-slate-900/20 hover:text-slate-900 transition-colors min-h-[40px]"
                                >
                                    <span className="flex items-center gap-2 min-w-0">
                                        <CreditCard size={15} className="text-[#111827] shrink-0" aria-hidden="true" />
                                        <span className="truncate">Invoices</span>
                                    </span>
                                    <span className="text-[11px] font-semibold text-slate-500 tabular-nums shrink-0">
                                        {pendingInvoicesCount} pending
                                    </span>
                                </Link>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

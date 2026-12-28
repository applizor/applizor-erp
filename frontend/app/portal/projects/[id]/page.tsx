'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorState } from '@/components/ui/ErrorState';
import { Dialog } from '@/components/ui/Dialog';
import {
    Briefcase, Calendar, CheckCircle2, Plus, ArrowLeft, TrendingUp,
    Wallet, TerminalSquare, UserPlus, Users, ShieldCheck, Loader2,
} from 'lucide-react';
import PortalTaskBoard, { type PortalProjectStatus } from '@/components/portal/PortalTaskBoard';
import PortalCreateIssueModal from '@/components/portal/PortalCreateIssueModal';
import PortalTaskDetailModal from '@/components/portal/PortalTaskDetailModal';
import PortalRoadmap from '@/components/portal/PortalRoadmap';
import PortalFiles from '@/components/portal/PortalFiles';
import { useSocket } from '@/context/SocketContext';
import { useTheme } from '@/context/ThemeContext';
import { useToast } from '@/hooks/useToast';
import { usePortalPermission, useIsMainClient } from '@/lib/portal-access';
import {
    getMyTeam,
    inviteTeamMember,
    addProjectTeamRole,
    type ClientTeamMember,
    type ProjectClientMemberRole,
} from '@/lib/api/portal-team';
import { formatCurrency, formatDate } from '@/lib/format';

export default function PortalProjectDetail({ params }: { params: { id: string } }) {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const toast = useToast();
    const { socket } = useSocket();
    const canManageTasks = usePortalPermission('manageTasks', params.id);
    const showFinancials = useIsMainClient();

    const [project, setProject] = useState<any>(null);
    const [tasks, setTasks] = useState<any[]>([]);
    const [statuses, setStatuses] = useState<PortalProjectStatus[]>([]);
    const [milestones, setMilestones] = useState<any[]>([]);
    const [activeTab, setActiveTab] = useState<'board' | 'review' | 'roadmap' | 'files' | 'team' | 'financials'>('board');
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [selectedTask, setSelectedTask] = useState<any | null>(null);

    // Inline Client Team Add / Invite state (main client only)
    const [isAddMemberOpen, setIsAddMemberOpen] = useState(false);
    const [addMode, setAddMode] = useState<'existing' | 'invite'>('existing');
    const [allTeamMembers, setAllTeamMembers] = useState<ClientTeamMember[]>([]);
    const [selectedMemberId, setSelectedMemberId] = useState('');
    const [inviteName, setInviteName] = useState('');
    const [inviteEmail, setInviteEmail] = useState('');
    const [memberRole, setMemberRole] = useState<ProjectClientMemberRole>('member');
    const [canManageFlag, setCanManageFlag] = useState(false);
    const [canReviewFlag, setCanReviewFlag] = useState(false);
    const [canUploadFlag, setCanUploadFlag] = useState(false);
    const [canCommentFlag, setCanCommentFlag] = useState(true);
    const [submittingMember, setSubmittingMember] = useState(false);

    const money = (value: number | string | null | undefined) =>
        formatCurrency(value, project?.currency || 'INR');

    const fetchProjectData = useCallback(async () => {
        setLoadError('');
        try {
            const [projectRes, tasksRes, milestonesRes, statusesRes] = await Promise.all([
                api.get(`/portal/projects/${params.id}`),
                api.get(`/portal/tasks?projectId=${params.id}&limit=500`),
                api.get(`/portal/projects/${params.id}/milestones`),
                api.get(`/portal/projects/${params.id}/statuses`).catch(() => ({ data: [] })),
            ]);
            setProject(projectRes.data);
            setTasks(Array.isArray(tasksRes.data) ? tasksRes.data : []);
            setMilestones(Array.isArray(milestonesRes.data) ? milestonesRes.data : []);
            setStatuses(Array.isArray(statusesRes.data) ? statusesRes.data : []);
        } catch (error: any) {
            setLoadError(error?.response?.data?.error || 'Failed to load project details');
        } finally {
            setLoading(false);
        }
    }, [params.id]);

    useEffect(() => {
        if (params.id) fetchProjectData();
    }, [params.id, fetchProjectData]);

    useEffect(() => {
        if (!socket || !params.id) return;
        const onConnect = () => socket.emit('join-project', params.id);
        if (socket.connected) onConnect();
        const refresh = (data: any) => {
            if (!data?.projectId || data.projectId === params.id) fetchProjectData();
        };
        socket.on('connect', onConnect);
        socket.on('TASK_CREATED', refresh);
        socket.on('TASK_UPDATED', refresh);
        socket.on('TASK_DELETED', refresh);
        return () => {
            socket.off('connect', onConnect);
            socket.off('TASK_CREATED', refresh);
            socket.off('TASK_UPDATED', refresh);
            socket.off('TASK_DELETED', refresh);
        };
    }, [socket, params.id, fetchProjectData]);

    const openAddMemberModal = async () => {
        setIsAddMemberOpen(true);
        setSelectedMemberId('');
        setInviteName('');
        setInviteEmail('');
        setMemberRole('member');
        setCanManageFlag(false);
        setCanReviewFlag(false);
        setCanUploadFlag(false);
        setCanCommentFlag(true);
        try {
            const members = await getMyTeam();
            setAllTeamMembers(members.filter(m => m.status !== 'disabled'));
        } catch {
            setAllTeamMembers([]);
        }
    };

    const existingAssignedIds = new Set(
        (project?.clientMembers || []).map((cm: any) => cm.clientTeamMember?.id).filter(Boolean),
    );
    const availableToAssign = allTeamMembers.filter(m => !existingAssignedIds.has(m.id));

    const handleSubmitProjectMember = async (e: React.FormEvent) => {
        e.preventDefault();
        setSubmittingMember(true);
        try {
            let memberId = selectedMemberId;
            if (addMode === 'invite') {
                if (!inviteName.trim() || !inviteEmail.trim()) {
                    toast.error('Name and email are required');
                    setSubmittingMember(false);
                    return;
                }
                const invited = await inviteTeamMember({ name: inviteName.trim(), email: inviteEmail.trim() });
                memberId = invited.member?.id || '';
                if (!memberId) throw new Error('Member invitation failed');
            }
            if (!memberId) {
                toast.error('Select a team member to add');
                setSubmittingMember(false);
                return;
            }
            await addProjectTeamRole(params.id, {
                clientTeamMemberId: memberId,
                role: memberRole,
                canManageTasks: canManageFlag,
                canReviewMilestones: canReviewFlag,
                canUploadDocuments: canUploadFlag,
                canComment: canCommentFlag,
            });
            toast.success(addMode === 'invite' ? 'Member invited and added to project' : 'Member added to project');
            setIsAddMemberOpen(false);
            fetchProjectData();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to add member to project');
        } finally {
            setSubmittingMember(false);
        }
    };

    const isReviewTask = (t: any) => {
        const meta = statuses.find(s => s.key === t.status);
        return meta ? meta.category === 'review' : t.status === 'review';
    };
    const isDoneTask = (t: any) => {
        const meta = statuses.find(s => s.key === t.status);
        return meta ? meta.category === 'done' : ['done', 'cancelled'].includes(t.status);
    };

    if (loading) {
        return (
            <div className="h-[60vh] flex items-center justify-center">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    if (loadError || !project) {
        return (
            <div className="space-y-4">
                <Link href="/portal/projects" className="text-xs font-medium text-slate-500 hover:text-primary-600 inline-flex items-center gap-1">
                    <ArrowLeft size={14} /> Back to Projects
                </Link>
                <ErrorState message={loadError || 'Project not found'} onRetry={fetchProjectData} />
            </div>
        );
    }

    const reviewCount = tasks.filter(isReviewTask).length;
    const filteredTasks = tasks.filter(t => (activeTab === 'review' ? isReviewTask(t) : !isReviewTask(t)));
    const doneCount = tasks.filter(isDoneTask).length;
    const completedMilestones = milestones.filter(m => m.status === 'completed').length;

    const totalInvoiced = project.invoices?.reduce((acc: number, inv: any) => acc + Number(inv.total || 0), 0) || 0;
    const totalPaid = project.invoices?.reduce((acc: number, inv: any) => acc + Number(inv.paidAmount || 0), 0) || 0;

    return (
        <div className={`animate-fade-in flex flex-col space-y-5 pb-10${isGlass ? ' portal-page' : ''}`}>
            {/* Header */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4">
                <div className="min-w-0 flex-1">
                    <Link href="/portal/projects" className="text-xs font-medium text-slate-500 hover:text-primary-600 inline-flex items-center gap-1 mb-2">
                        <ArrowLeft size={13} /> Back to Projects
                    </Link>
                    <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight flex flex-wrap items-center gap-2">
                        <span className="break-words">{project.name}</span>
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium capitalize border ${
                            project.status === 'active'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}>
                            {project.status === 'active' && <CheckCircle2 size={12} className="mr-1" />}
                            {project.status}
                        </span>
                    </h1>
                    {project.description && (
                        <p className="text-xs sm:text-sm text-slate-600 mt-1.5 max-w-3xl leading-relaxed">{project.description}</p>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
                    {showFinancials && (
                        <button
                            type="button"
                            onClick={openAddMemberModal}
                            className="btn-secondary flex-1 sm:flex-none px-3.5 py-2 text-xs flex items-center justify-center gap-1.5"
                        >
                            <UserPlus size={14} /> Add Member
                        </button>
                    )}
                    {canManageTasks && (
                        <button
                            type="button"
                            onClick={() => setIsCreateModalOpen(true)}
                            className="btn-primary flex-1 sm:flex-none px-4 py-2 text-xs flex items-center justify-center gap-1.5"
                        >
                            <Plus size={14} /> Report Issue
                        </button>
                    )}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="ent-card p-4">
                    <p className="text-xs font-medium text-slate-500 mb-1.5">Project Status</p>
                    <div className="flex items-center gap-2">
                        <Briefcase size={15} className="text-primary-600 shrink-0" />
                        <p className="text-sm font-semibold text-slate-900 capitalize">{project.priority || 'Medium'} priority</p>
                    </div>
                </div>

                <div className="ent-card p-4">
                    <p className="text-xs font-medium text-slate-500 mb-2">Progress</p>
                    <div className="space-y-2.5">
                        <div>
                            <div className="flex justify-between text-xs mb-1">
                                <span className="text-slate-600">Tasks</span>
                                <span className="font-semibold text-slate-900 tabular-nums">{doneCount}/{tasks.length}</span>
                            </div>
                            <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${tasks.length > 0 ? (doneCount / tasks.length) * 100 : 0}%` }} />
                            </div>
                        </div>
                        <div>
                            <div className="flex justify-between text-xs mb-1">
                                <span className="text-slate-600">Milestones</span>
                                <span className="font-semibold text-slate-900 tabular-nums">{completedMilestones}/{milestones.length}</span>
                            </div>
                            <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${milestones.length > 0 ? (completedMilestones / milestones.length) * 100 : 0}%` }} />
                            </div>
                        </div>
                    </div>
                </div>

                <div className="ent-card p-4 sm:col-span-2 lg:col-span-1">
                    <p className="text-xs font-medium text-slate-500 mb-1.5">Timeline</p>
                    <div className="flex items-center gap-2">
                        <Calendar size={15} className="text-primary-600 shrink-0" />
                        <p className="text-sm font-semibold text-slate-900">
                            {project.startDate ? formatDate(project.startDate) : 'TBD'} – {project.endDate ? formatDate(project.endDate) : 'Ongoing'}
                        </p>
                    </div>
                </div>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto whitespace-nowrap scrollbar-hide -mx-4 px-4 sm:mx-0 sm:px-0">
                {[
                    { id: 'board', label: 'Project Board' },
                    { id: 'review', label: 'Ready for Review', badge: reviewCount },
                    { id: 'roadmap', label: 'Roadmap' },
                    { id: 'files', label: 'Files' },
                    { id: 'team', label: 'Team' },
                    ...(showFinancials ? [{ id: 'financials', label: 'Financials' }] : []),
                ].map((tab) => (
                    <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveTab(tab.id as any)}
                        className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-2 shrink-0 ${
                            activeTab === tab.id
                                ? 'border-primary-600 text-primary-700'
                                : 'border-transparent text-slate-500 hover:text-slate-800'
                        }`}
                    >
                        {tab.label}
                        {tab.badge ? (
                            <span className="bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full text-[11px] font-semibold">
                                {tab.badge}
                            </span>
                        ) : null}
                    </button>
                ))}
                <Link
                    href={`/portal/projects/${params.id}/api`}
                    className="px-3.5 py-2.5 text-xs font-semibold border-b-2 border-transparent text-slate-500 hover:text-slate-800 transition-colors inline-flex items-center gap-1.5 shrink-0"
                >
                    <TerminalSquare size={14} /> API Workspace
                </Link>
            </div>

            {/* Tab content */}
            <div className="flex-1 min-w-0">
                {activeTab === 'review' && filteredTasks.length === 0 ? (
                    <div className="ent-card py-16 px-6 text-center">
                        <CheckCircle2 size={32} className="mx-auto text-slate-300 mb-3" />
                        <p className="text-sm font-medium text-slate-600">No tasks pending review</p>
                    </div>
                ) : activeTab === 'roadmap' ? (
                    <PortalRoadmap projectId={params.id} />
                ) : activeTab === 'files' ? (
                    <PortalFiles projectId={params.id} />
                ) : activeTab === 'team' ? (
                    <div className="space-y-6 animate-slide-up">
                        {/* Client Team */}
                        <section className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <Users size={16} className="text-primary-600" />
                                    <h2 className="text-sm font-semibold text-slate-900">Your Team on This Project</h2>
                                </div>
                                {showFinancials && (
                                    <div className="flex items-center gap-2">
                                        <Link href="/portal/team" className="text-xs font-medium text-primary-600 hover:underline">
                                            Manage all members
                                        </Link>
                                        <button type="button" onClick={openAddMemberModal} className="btn-primary px-3 py-1.5 text-xs inline-flex items-center gap-1.5">
                                            <UserPlus size={13} /> Add / Invite Member
                                        </button>
                                    </div>
                                )}
                            </div>
                            {project.clientMembers && project.clientMembers.length > 0 ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                                    {project.clientMembers.map((cm: any) => {
                                        const name = cm.clientTeamMember?.name || 'Team Member';
                                        const initials = name.split(/\s+/).map((w: string) => w[0]).join('').slice(0, 2).toUpperCase();
                                        return (
                                            <div key={cm.id} className="ent-card p-4 flex items-center gap-3">
                                                <div className="w-10 h-10 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 flex items-center justify-center text-xs font-semibold shrink-0">
                                                    {initials}
                                                </div>
                                                <div className="min-w-0 flex-1">
                                                    <p className="text-sm font-semibold text-slate-900 truncate">{name}</p>
                                                    {cm.clientTeamMember?.email && (
                                                        <p className="text-xs text-slate-500 truncate">{cm.clientTeamMember.email}</p>
                                                    )}
                                                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                                                        <span className="text-[11px] font-medium capitalize bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full">
                                                            {cm.role}
                                                        </span>
                                                        {cm.clientTeamMember?.status === 'invited' && (
                                                            <span className="text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-full">
                                                                Invited
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="ent-card p-8 text-center">
                                    <p className="text-sm text-slate-600">No client team members assigned yet.</p>
                                    {showFinancials && (
                                        <p className="text-xs text-slate-500 mt-1">Click &ldquo;Add / Invite Member&rdquo; to give teammates access to this project.</p>
                                    )}
                                </div>
                            )}
                            <div className="ent-card p-3.5 flex items-start gap-2.5 text-xs text-slate-600">
                                <ShieldCheck size={15} className="text-primary-600 shrink-0 mt-0.5" />
                                <p>API Workspace access for you and your team members is granted and managed by your delivery team.</p>
                            </div>
                        </section>

                        {/* Delivery Team */}
                        <section className="space-y-3">
                            <h2 className="text-sm font-semibold text-slate-900">Delivery Team</h2>
                            {project.members && project.members.length > 0 ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                                    {project.members.map((member: any) => {
                                        const fn = member.employee?.firstName || '';
                                        const ln = member.employee?.lastName || '';
                                        const initials = `${fn[0] || ''}${ln[0] || ''}`.toUpperCase() || 'DT';
                                        return (
                                            <div key={member.id} className="ent-card p-4 flex items-center gap-3">
                                                <div className="w-10 h-10 rounded-full bg-primary-50 text-primary-700 border border-primary-100 flex items-center justify-center text-xs font-semibold shrink-0">
                                                    {initials}
                                                </div>
                                                <div className="min-w-0">
                                                    <h4 className="text-sm font-semibold text-slate-900 truncate">
                                                        {[fn, ln].filter(Boolean).join(' ') || 'Team Member'}
                                                    </h4>
                                                    <p className="text-xs text-slate-500 capitalize">{member.role || 'Member'}</p>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="ent-card p-8 text-center text-sm text-slate-500">
                                    No delivery team members assigned yet.
                                </div>
                            )}
                        </section>
                    </div>
                ) : activeTab === 'financials' && showFinancials ? (
                    <div className="animate-slide-up space-y-6">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                            <div className="ent-card p-5 border-t-4 border-t-primary-600">
                                <div className="flex justify-between items-start mb-2">
                                    <p className="text-xs font-medium text-slate-500">Total Invoiced</p>
                                    <TrendingUp size={15} className="text-primary-600" />
                                </div>
                                <h3 className="text-2xl font-semibold text-slate-900 tabular-nums">{money(totalInvoiced)}</h3>
                            </div>
                            <div className="ent-card p-5 border-t-4 border-t-emerald-500">
                                <div className="flex justify-between items-start mb-2">
                                    <p className="text-xs font-medium text-slate-500">Paid Amount</p>
                                    <CheckCircle2 size={15} className="text-emerald-600" />
                                </div>
                                <h3 className="text-2xl font-semibold text-slate-900 tabular-nums">{money(totalPaid)}</h3>
                            </div>
                            <div className="ent-card p-5 border-t-4 border-t-amber-500">
                                <div className="flex justify-between items-start mb-2">
                                    <p className="text-xs font-medium text-slate-500">Outstanding</p>
                                    <Wallet size={15} className="text-amber-600" />
                                </div>
                                <h3 className="text-2xl font-semibold text-slate-900 tabular-nums">{money(Math.max(0, totalInvoiced - totalPaid))}</h3>
                            </div>
                        </div>

                        <div className="ent-card overflow-hidden">
                            <div className="px-5 py-4 border-b border-slate-100 flex justify-between items-center">
                                <h3 className="text-sm font-semibold text-slate-900">Project Invoices</h3>
                                <Link href="/portal/invoices" className="text-xs font-medium text-primary-600 hover:underline">View All</Link>
                            </div>
                            <div className="overflow-x-auto">
                                <table className="w-full text-left">
                                    <thead>
                                        <tr className="bg-slate-50 border-b border-slate-200">
                                            <th className="px-5 py-3 text-xs font-semibold text-slate-600">Invoice #</th>
                                            <th className="px-5 py-3 text-xs font-semibold text-slate-600">Date</th>
                                            <th className="px-5 py-3 text-xs font-semibold text-slate-600 text-right">Amount</th>
                                            <th className="px-5 py-3 text-xs font-semibold text-slate-600 text-center">Status</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {project.invoices && project.invoices.length > 0 ? (
                                            project.invoices.map((inv: any) => (
                                                <tr key={inv.id} className="hover:bg-slate-50/60 transition-colors">
                                                    <td className="px-5 py-3.5 text-sm font-semibold">
                                                        <Link href={`/portal/invoices/${inv.id}`} className="text-primary-600 hover:underline">
                                                            {inv.invoiceNumber}
                                                        </Link>
                                                    </td>
                                                    <td className="px-5 py-3.5 text-xs text-slate-600">{formatDate(inv.invoiceDate)}</td>
                                                    <td className="px-5 py-3.5 text-right text-sm font-semibold text-slate-900 tabular-nums">
                                                        {money(Number(inv.total))}
                                                    </td>
                                                    <td className="px-5 py-3.5 text-center">
                                                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium capitalize border ${
                                                            inv.status === 'paid'
                                                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                                : inv.status === 'overdue'
                                                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                                                    : 'bg-amber-50 text-amber-700 border-amber-200'
                                                        }`}>
                                                            {inv.status}
                                                        </span>
                                                    </td>
                                                </tr>
                                            ))
                                        ) : (
                                            <tr>
                                                <td colSpan={4} className="px-5 py-10 text-center text-sm text-slate-500">
                                                    No invoices yet for this project.
                                                </td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                ) : (
                    <PortalTaskBoard
                        tasks={filteredTasks}
                        statuses={statuses}
                        onTaskClick={setSelectedTask}
                        canManage={canManageTasks}
                    />
                )}
            </div>

            {isCreateModalOpen && (
                <PortalCreateIssueModal
                    projectId={params.id}
                    onClose={() => setIsCreateModalOpen(false)}
                    onSuccess={fetchProjectData}
                />
            )}

            {selectedTask && (
                <PortalTaskDetailModal
                    taskId={selectedTask.id}
                    onClose={() => setSelectedTask(null)}
                    onUpdate={fetchProjectData}
                />
            )}

            {/* Inline Add / Invite Client Member Modal */}
            <Dialog isOpen={isAddMemberOpen} onClose={() => setIsAddMemberOpen(false)} title="Add Client Member to Project" maxWidth="md">
                <form onSubmit={handleSubmitProjectMember} className="space-y-4">
                    <div className="flex rounded-lg border border-slate-200 p-1 bg-slate-50 gap-1">
                        <button
                            type="button"
                            onClick={() => setAddMode('existing')}
                            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${addMode === 'existing' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                        >
                            Existing Member
                        </button>
                        <button
                            type="button"
                            onClick={() => setAddMode('invite')}
                            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${addMode === 'invite' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                        >
                            Invite New Member
                        </button>
                    </div>

                    {addMode === 'existing' ? (
                        <div>
                            <label htmlFor="proj-existing-member" className="ent-label">Team Member</label>
                            <select
                                id="proj-existing-member"
                                value={selectedMemberId}
                                onChange={(e) => setSelectedMemberId(e.target.value)}
                                className="ent-select w-full"
                                required
                            >
                                <option value="">Select a team member...</option>
                                {availableToAssign.map(m => (
                                    <option key={m.id} value={m.id}>
                                        {m.name} ({m.email}){m.status === 'invited' ? ' — Invited' : ''}
                                    </option>
                                ))}
                            </select>
                            {availableToAssign.length === 0 && (
                                <p className="text-xs text-slate-500 mt-1.5">
                                    No unassigned members found. Switch to &ldquo;Invite New Member&rdquo; above to invite someone right away.
                                </p>
                            )}
                        </div>
                    ) : (
                        <div className="space-y-3">
                            <div>
                                <label htmlFor="proj-invite-name" className="ent-label">Full Name</label>
                                <input
                                    id="proj-invite-name"
                                    type="text"
                                    required
                                    value={inviteName}
                                    onChange={(e) => setInviteName(e.target.value)}
                                    className="ent-input w-full"
                                    placeholder="e.g. Priya Sharma"
                                />
                            </div>
                            <div>
                                <label htmlFor="proj-invite-email" className="ent-label">Email Address</label>
                                <input
                                    id="proj-invite-email"
                                    type="email"
                                    required
                                    value={inviteEmail}
                                    onChange={(e) => setInviteEmail(e.target.value)}
                                    className="ent-input w-full"
                                    placeholder="name@company.com"
                                />
                                <p className="text-[11px] text-slate-500 mt-1">A one-time set-password link will be emailed to them.</p>
                            </div>
                        </div>
                    )}

                    <div>
                        <label htmlFor="proj-member-role" className="ent-label">Project Role</label>
                        <select
                            id="proj-member-role"
                            value={memberRole}
                            onChange={(e) => setMemberRole(e.target.value as ProjectClientMemberRole)}
                            className="ent-select w-full"
                        >
                            <option value="viewer">Viewer</option>
                            <option value="member">Member</option>
                            <option value="manager">Manager</option>
                        </select>
                    </div>

                    <div className="space-y-2 pt-1">
                        <p className="text-xs font-medium text-slate-700">Project Permissions</p>
                        {[
                            { id: 'flag-tasks', label: 'Create & manage tasks', checked: canManageFlag, set: setCanManageFlag },
                            { id: 'flag-milestones', label: 'Review & approve milestones', checked: canReviewFlag, set: setCanReviewFlag },
                            { id: 'flag-docs', label: 'Upload project documents', checked: canUploadFlag, set: setCanUploadFlag },
                            { id: 'flag-comment', label: 'Post comments on tasks', checked: canCommentFlag, set: setCanCommentFlag },
                        ].map(item => (
                            <label key={item.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={item.checked}
                                    onChange={(e) => item.set(e.target.checked)}
                                    className="rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                                />
                                {item.label}
                            </label>
                        ))}
                    </div>

                    <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                        <button type="button" onClick={() => setIsAddMemberOpen(false)} className="btn-secondary px-4 py-2 text-xs">
                            Cancel
                        </button>
                        <button type="submit" disabled={submittingMember} className="btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5">
                            {submittingMember && <Loader2 size={13} className="animate-spin" />}
                            {addMode === 'invite' ? 'Invite & Add' : 'Add to Project'}
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}

'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import api from '@/lib/api';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorState } from '@/components/ui/ErrorState';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import {
    MobileCard,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
} from '@/components/ui/MobileCardList';
import {
    Briefcase, Calendar, CheckCircle2, Plus, ArrowLeft, TrendingUp,
    Wallet, TerminalSquare, UserPlus, Users, ShieldCheck, Loader2,
    Search, LayoutGrid, List, Pencil, Trash2, Eye, EyeOff, RotateCcw,
} from 'lucide-react';
import PortalTaskBoard, { type PortalProjectStatus } from '@/components/portal/PortalTaskBoard';
import PortalCreateIssueModal from '@/components/portal/PortalCreateIssueModal';
import PortalTaskDetailModal from '@/components/portal/PortalTaskDetailModal';
import PortalRoadmap from '@/components/portal/PortalRoadmap';
import PortalFiles from '@/components/portal/PortalFiles';
import { useSocket } from '@/context/SocketContext';
import { useTheme } from '@/context/ThemeContext';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { usePortalPermission, useIsMainClient } from '@/lib/portal-access';
import {
    getMyTeam,
    inviteTeamMember,
    addProjectTeamRole,
    updateProjectTeamRole,
    removeProjectTeamRole,
    ROLE_PRESET_FLAGS,
    type ClientTeamMember,
    type ProjectClientMemberRole,
    type ProjectClientMemberFlags,
} from '@/lib/api/portal-team';
import { formatCurrency, formatDate } from '@/lib/format';

type PortalProjectTab = 'board' | 'review' | 'roadmap' | 'files' | 'team' | 'financials';
const PORTAL_PROJECT_TABS: readonly PortalProjectTab[] = ['board', 'review', 'roadmap', 'files', 'team', 'financials'];
const resolvePortalTab = (raw: string | null, canShowFinancials: boolean): PortalProjectTab => {
    if (raw && (PORTAL_PROJECT_TABS as readonly string[]).includes(raw)) {
        if (raw === 'financials' && !canShowFinancials) return 'board';
        return raw as PortalProjectTab;
    }
    return 'board';
};

export default function PortalProjectDetail({ params }: { params: { id: string } }) {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const toast = useToast();
    const { confirm } = useConfirm();
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const { socket } = useSocket();
    const canManageTasks = usePortalPermission('manageTasks', params.id);
    const showFinancials = useIsMainClient();

    const [project, setProject] = useState<any>(null);
    const [tasks, setTasks] = useState<any[]>([]);
    const [statuses, setStatuses] = useState<PortalProjectStatus[]>([]);
    const [milestones, setMilestones] = useState<any[]>([]);
    const [activeTab, setActiveTab] = useState<PortalProjectTab>(() =>
        resolvePortalTab(searchParams.get('tab'), showFinancials),
    );
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [selectedTask, setSelectedTask] = useState<any | null>(null);
    const handledTaskParamRef = useRef<string | null>(null);

    // Filter & View Controls (Board & Ready for Review)
    const [viewMode, setViewMode] = useState<'board' | 'table'>(() =>
        searchParams.get('view') === 'table' ? 'table' : 'board',
    );
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [priorityFilter, setPriorityFilter] = useState('all');
    const [typeFilter, setTypeFilter] = useState('all');
    const [assigneeFilter, setAssigneeFilter] = useState('all');
    const [sortBy, setSortBy] = useState<'updated' | 'priority' | 'dueDate' | 'newest'>('updated');

    // Inline Client Team Add / Invite / Direct Create + Edit state (main client only)
    const [isAddMemberOpen, setIsAddMemberOpen] = useState(false);
    const [addMode, setAddMode] = useState<'existing' | 'invite' | 'direct'>('existing');
    const [allTeamMembers, setAllTeamMembers] = useState<ClientTeamMember[]>([]);
    const [selectedMemberId, setSelectedMemberId] = useState('');
    const [inviteName, setInviteName] = useState('');
    const [inviteEmail, setInviteEmail] = useState('');
    const [directPassword, setDirectPassword] = useState('');
    const [directConfirmPassword, setDirectConfirmPassword] = useState('');
    const [showDirectPassword, setShowDirectPassword] = useState(false);
    const [memberRole, setMemberRole] = useState<ProjectClientMemberRole>('member');
    const [memberFlags, setMemberFlags] = useState<ProjectClientMemberFlags>({ ...ROLE_PRESET_FLAGS.member });
    const [submittingMember, setSubmittingMember] = useState(false);

    // Edit existing project member permissions
    const [editingMember, setEditingMember] = useState<any | null>(null);
    const [editRole, setEditRole] = useState<ProjectClientMemberRole>('member');
    const [editFlags, setEditFlags] = useState<ProjectClientMemberFlags>({ ...ROLE_PRESET_FLAGS.member });
    const [savingEditMember, setSavingEditMember] = useState(false);
    const [removingMemberId, setRemovingMemberId] = useState<string | null>(null);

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
        setActiveTab(resolvePortalTab(searchParams.get('tab'), showFinancials));
        setViewMode(searchParams.get('view') === 'table' ? 'table' : 'board');
    }, [searchParams, showFinancials]);

    const handleTabChange = useCallback(
        (nextTab: PortalProjectTab) => {
            if (nextTab === 'financials' && !showFinancials) return;
            setActiveTab(nextTab);
            const next = new URLSearchParams(searchParams.toString());
            if (nextTab === 'board') {
                next.delete('tab');
            } else {
                next.set('tab', nextTab);
            }
            if (nextTab !== 'board' && nextTab !== 'review') {
                next.delete('view');
            }
            if (nextTab !== 'files') {
                next.delete('source');
            }
            const qs = next.toString();
            router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
        },
        [searchParams, showFinancials, router, pathname],
    );

    const handleViewModeChange = useCallback(
        (nextView: 'board' | 'table') => {
            setViewMode(nextView);
            const next = new URLSearchParams(searchParams.toString());
            if (nextView === 'board') {
                next.delete('view');
            } else {
                next.set('view', nextView);
            }
            const qs = next.toString();
            router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
        },
        [searchParams, router, pathname],
    );

    useEffect(() => {
        const taskIdParam = searchParams.get('taskId');
        if (!taskIdParam) {
            handledTaskParamRef.current = null;
            return;
        }
        if (handledTaskParamRef.current === taskIdParam) return;
        handledTaskParamRef.current = taskIdParam;
        const match = tasks.find((t) => t.id === taskIdParam);
        setSelectedTask(match || { id: taskIdParam });
    }, [searchParams, tasks]);

    const handleCloseTaskModal = useCallback(() => {
        setSelectedTask(null);
        if (searchParams.get('taskId')) {
            const next = new URLSearchParams(searchParams.toString());
            next.delete('taskId');
            const qs = next.toString();
            router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
        }
    }, [searchParams, router, pathname]);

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
        socket.on('COMMENT_ADDED', refresh);
        socket.on('MILESTONE_CREATED', refresh);
        socket.on('MILESTONE_UPDATED', refresh);
        socket.on('MILESTONE_DELETED', refresh);
        socket.on('PROJECT_STATUSES_UPDATED', refresh);
        socket.on('PORTAL_DOCUMENT_UPDATED', refresh);
        socket.on('PROJECT_UPDATED', refresh);
        socket.on('API_WORKSPACE_UPDATED', refresh);
        return () => {
            socket.off('connect', onConnect);
            socket.off('TASK_CREATED', refresh);
            socket.off('TASK_UPDATED', refresh);
            socket.off('TASK_DELETED', refresh);
            socket.off('COMMENT_ADDED', refresh);
            socket.off('MILESTONE_CREATED', refresh);
            socket.off('MILESTONE_UPDATED', refresh);
            socket.off('MILESTONE_DELETED', refresh);
            socket.off('PROJECT_STATUSES_UPDATED', refresh);
            socket.off('PORTAL_DOCUMENT_UPDATED', refresh);
            socket.off('PROJECT_UPDATED', refresh);
            socket.off('API_WORKSPACE_UPDATED', refresh);
        };
    }, [socket, params.id, fetchProjectData]);

    const openAddMemberModal = async () => {
        setIsAddMemberOpen(true);
        setAddMode('existing');
        setSelectedMemberId('');
        setInviteName('');
        setInviteEmail('');
        setDirectPassword('');
        setDirectConfirmPassword('');
        setShowDirectPassword(false);
        setMemberRole('member');
        setMemberFlags({ ...ROLE_PRESET_FLAGS.member });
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
            if (addMode === 'invite' || addMode === 'direct') {
                if (!inviteName.trim() || !inviteEmail.trim()) {
                    toast.error('Name and email are required');
                    setSubmittingMember(false);
                    return;
                }
                if (addMode === 'direct') {
                    if (directPassword.length < 8 || !/[a-zA-Z]/.test(directPassword) || !/\d/.test(directPassword)) {
                        toast.error('Password must be at least 8 characters with letters and numbers');
                        setSubmittingMember(false);
                        return;
                    }
                    if (directPassword !== directConfirmPassword) {
                        toast.error('Passwords do not match');
                        setSubmittingMember(false);
                        return;
                    }
                }
                const created = await inviteTeamMember({
                    name: inviteName.trim(),
                    email: inviteEmail.trim(),
                    mode: addMode,
                    ...(addMode === 'direct' ? { password: directPassword } : {}),
                });
                memberId = created.member?.id || '';
                if (!memberId) throw new Error('Member creation failed');
            }
            if (!memberId) {
                toast.error('Select a team member to add');
                setSubmittingMember(false);
                return;
            }
            await addProjectTeamRole(params.id, {
                clientTeamMemberId: memberId,
                role: memberRole,
                ...memberFlags,
            });
            toast.success(
                addMode === 'direct'
                    ? 'Member profile created and added to project'
                    : addMode === 'invite'
                        ? 'Member invited and added to project'
                        : 'Member added to project',
            );
            setIsAddMemberOpen(false);
            fetchProjectData();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to add member to project');
        } finally {
            setSubmittingMember(false);
        }
    };

    const openEditMemberModal = (cm: any) => {
        setEditingMember(cm);
        const currentRole = (cm.role || 'member') as ProjectClientMemberRole;
        setEditRole(currentRole);
        setEditFlags({
            canManageTasks: Boolean(cm.canManageTasks),
            canReviewMilestones: Boolean(cm.canReviewMilestones),
            canUploadDocuments: Boolean(cm.canUploadDocuments),
            canComment: Boolean(cm.canComment),
            canViewBudget: Boolean(cm.canViewBudget),
        });
    };

    const handleSaveEditMember = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editingMember) return;
        setSavingEditMember(true);
        try {
            await updateProjectTeamRole(params.id, editingMember.id, {
                role: editRole,
                ...editFlags,
            });
            toast.success('Member permissions updated');
            setEditingMember(null);
            fetchProjectData();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to update permissions');
        } finally {
            setSavingEditMember(false);
        }
    };

    const handleRemoveProjectMember = async (cm: any) => {
        const name = cm.clientTeamMember?.name || 'this member';
        const ok = await confirm({
            title: 'Remove member from project',
            message: `Remove ${name} from this project? They will immediately lose project access.`,
            confirmText: 'Remove',
            type: 'danger',
        });
        if (!ok) return;
        setRemovingMemberId(cm.id);
        try {
            await removeProjectTeamRole(params.id, cm.id);
            toast.success(`${name} removed from project`);
            fetchProjectData();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to remove member');
        } finally {
            setRemovingMemberId(null);
        }
    };

    const isReviewTask = useCallback(
        (t: any) => {
            const meta = statuses.find((s) => s.key === t.status);
            return meta ? meta.category === 'review' : t.status === 'review';
        },
        [statuses],
    );
    const isDoneTask = (t: any) => {
        const meta = statuses.find((s) => s.key === t.status);
        return meta ? meta.category === 'done' : ['done', 'cancelled'].includes(t.status);
    };

    const reviewTasks = useMemo(() => tasks.filter(isReviewTask), [tasks, isReviewTask]);
    const reviewCount = reviewTasks.length;
    const baseTabTasks = activeTab === 'review' ? reviewTasks : tasks;

    const assigneeOptions = useMemo(() => {
        const opts: Array<{ label: string; value: string }> = [
            { label: 'All Assignees', value: 'all' },
            { label: 'Unassigned', value: 'unassigned' },
        ];
        for (const cm of project?.clientMembers || []) {
            const ctm = cm.clientTeamMember;
            if (ctm?.id && ctm?.name) {
                opts.push({ label: `${ctm.name} (Your Team)`, value: `client:${ctm.id}` });
            }
        }
        for (const pm of project?.members || []) {
            const emp = pm.employee;
            if (emp?.id) {
                const fullName = [emp.firstName, emp.lastName].filter(Boolean).join(' ').trim();
                if (fullName) {
                    opts.push({ label: `${fullName} (Project Team)`, value: `staff:${emp.id}` });
                }
            }
        }
        return opts;
    }, [project?.clientMembers, project?.members]);

    const taskTypes = useMemo(() => {
        const set = new Set<string>(['task', 'bug', 'issue', 'feature']);
        for (const t of tasks) {
            if (t.type) set.add(String(t.type).toLowerCase());
        }
        return Array.from(set);
    }, [tasks]);

    const filteredTasks = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        const priorityRank: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

        return baseTabTasks
            .filter((t) => {
                if (q) {
                    const shortId = `#${(t.id || '').slice(0, 6).toLowerCase()}`;
                    const titleMatch = (t.title || '').toLowerCase().includes(q);
                    if (!titleMatch && !shortId.includes(q)) return false;
                }
                if (activeTab === 'board' && statusFilter !== 'all' && t.status !== statusFilter) {
                    return false;
                }
                if (priorityFilter !== 'all' && (t.priority || 'medium').toLowerCase() !== priorityFilter) {
                    return false;
                }
                if (typeFilter !== 'all' && (t.type || 'task').toLowerCase() !== typeFilter) {
                    return false;
                }
                if (assigneeFilter !== 'all') {
                    const clientIds = (t.clientAssignees || [])
                        .map((ca: any) => ca.clientTeamMemberId || ca.clientTeamMember?.id)
                        .filter(Boolean);
                    const staffIds = [
                        ...(t.assignees || []).map((a: any) => a.user?.id).filter(Boolean),
                        ...(t.assignee?.id ? [t.assignee.id] : []),
                    ];
                    if (assigneeFilter === 'unassigned') {
                        if (clientIds.length > 0 || staffIds.length > 0) return false;
                    } else if (assigneeFilter.startsWith('client:')) {
                        const targetId = assigneeFilter.slice(7);
                        if (!clientIds.includes(targetId)) return false;
                    } else if (assigneeFilter.startsWith('staff:')) {
                        const targetId = assigneeFilter.slice(6);
                        if (!staffIds.includes(targetId)) return false;
                    }
                }
                return true;
            })
            .slice()
            .sort((a, b) => {
                if (sortBy === 'priority') {
                    const diff =
                        (priorityRank[(a.priority || 'medium').toLowerCase()] ?? 2) -
                        (priorityRank[(b.priority || 'medium').toLowerCase()] ?? 2);
                    if (diff !== 0) return diff;
                } else if (sortBy === 'dueDate') {
                    const da = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
                    const db = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
                    if (da !== db) return da - db;
                } else if (sortBy === 'newest') {
                    return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
                }
                return (
                    new Date(b.updatedAt || b.createdAt || 0).getTime() -
                    new Date(a.updatedAt || a.createdAt || 0).getTime()
                );
            });
    }, [baseTabTasks, activeTab, searchQuery, statusFilter, priorityFilter, typeFilter, assigneeFilter, sortBy]);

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

    const hasActiveFilters =
        Boolean(searchQuery.trim()) ||
        (activeTab === 'board' && statusFilter !== 'all') ||
        priorityFilter !== 'all' ||
        typeFilter !== 'all' ||
        assigneeFilter !== 'all' ||
        sortBy !== 'updated';

    const clearFilters = () => {
        setSearchQuery('');
        setStatusFilter('all');
        setPriorityFilter('all');
        setTypeFilter('all');
        setAssigneeFilter('all');
        setSortBy('updated');
    };

    const doneCount = tasks.filter(isDoneTask).length;
    const completedMilestones = milestones.filter(m => m.status === 'completed').length;

    const totalInvoiced = project.invoices?.reduce((acc: number, inv: any) => acc + Number(inv.total || 0), 0) || 0;
    const totalPaid = project.invoices?.reduce((acc: number, inv: any) => acc + Number(inv.paidAmount || 0), 0) || 0;

    return (
        <div className={`animate-fade-in flex flex-col space-y-3.5 pb-6${isGlass ? ' portal-page' : ''}`}>
            {/* Unified Compact Project Header, Progress Strip & Tabs (matches ERP ProjectLayout) */}
            <div className="ent-card p-4 sm:px-5 sm:py-3.5 space-y-3 overflow-hidden">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                            <Link
                                href="/portal/projects"
                                aria-label="Back to Projects"
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-100/80 hover:bg-slate-200/70 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors shrink-0 whitespace-nowrap"
                            >
                                <ArrowLeft size={13} aria-hidden="true" />
                                <span>Projects</span>
                            </Link>
                            <h1 className="text-lg sm:text-xl font-semibold text-slate-900 tracking-tight truncate">
                                {project.name}
                            </h1>
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium capitalize border shrink-0 ${
                                project.status === 'active'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}>
                                {project.status === 'active' && <CheckCircle2 size={11} className="mr-1" />}
                                {project.status}
                            </span>
                            <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 pl-2.5 border-l border-slate-200/80">
                                <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 capitalize">
                                    <Briefcase size={12} className="text-primary-600 shrink-0" aria-hidden="true" />
                                    {project.priority || 'Medium'} priority
                                </span>
                                <span className="text-slate-300" aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1.5 tabular-nums">
                                    <Calendar size={12} className="text-slate-400 shrink-0" aria-hidden="true" />
                                    {project.startDate ? formatDate(project.startDate) : 'TBD'} – {project.endDate ? formatDate(project.endDate) : 'Ongoing'}
                                </span>
                            </div>
                        </div>
                        {project.description && (
                            <p className="text-xs text-slate-600 max-w-3xl line-clamp-2 leading-relaxed">{project.description}</p>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {showFinancials && (
                            <button
                                type="button"
                                onClick={openAddMemberModal}
                                className="btn-secondary h-8 px-3 text-xs flex items-center justify-center gap-1.5"
                            >
                                <UserPlus size={13} /> Add Member
                            </button>
                        )}
                        {canManageTasks && (
                            <button
                                type="button"
                                onClick={() => setIsCreateModalOpen(true)}
                                className="btn-primary h-8 px-3.5 text-xs flex items-center justify-center gap-1.5"
                            >
                                <Plus size={13} /> Report Issue
                            </button>
                        )}
                    </div>
                </div>

                {/* Compact Progress Strip & Mobile Meta */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-2 pt-2.5 border-t border-slate-100">
                    <div className="flex items-center gap-3">
                        <span className="text-xs font-medium text-slate-500 shrink-0 w-16">Tasks</span>
                        <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                                className="h-full bg-emerald-500 rounded-full transition-all"
                                style={{ width: `${tasks.length > 0 ? (doneCount / tasks.length) * 100 : 0}%` }}
                            />
                        </div>
                        <span className="text-xs font-semibold text-slate-800 tabular-nums shrink-0">{doneCount}/{tasks.length}</span>
                    </div>

                    <div className="flex items-center gap-3">
                        <span className="text-xs font-medium text-slate-500 shrink-0 w-20">Milestones</span>
                        <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                                className="h-full bg-indigo-500 rounded-full transition-all"
                                style={{ width: `${milestones.length > 0 ? (completedMilestones / milestones.length) * 100 : 0}%` }}
                            />
                        </div>
                        <span className="text-xs font-semibold text-slate-800 tabular-nums shrink-0">{completedMilestones}/{milestones.length}</span>
                    </div>

                    <div className="flex md:hidden items-center justify-between gap-2 text-xs text-slate-600 sm:col-span-2">
                        <span className="inline-flex items-center gap-1.5 capitalize font-medium">
                            <Briefcase size={12} className="text-primary-600" />
                            {project.priority || 'Medium'} priority
                        </span>
                        <span className="inline-flex items-center gap-1.5 tabular-nums text-slate-500">
                            <Calendar size={12} />
                            {project.startDate ? formatDate(project.startDate) : 'TBD'} – {project.endDate ? formatDate(project.endDate) : 'Ongoing'}
                        </span>
                    </div>
                </div>

                {/* Single-Row Tab Strip */}
                <div className="flex items-center gap-1 p-1 rounded-[10px] bg-slate-100/75 border border-slate-200/60 overflow-x-auto no-scrollbar">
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
                            onClick={() => handleTabChange(tab.id as PortalProjectTab)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] text-xs whitespace-nowrap shrink-0 transition-all ${
                                activeTab === tab.id
                                    ? 'bg-[#111827] text-white font-medium shadow-sm'
                                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/70 font-medium'
                            }`}
                        >
                            {tab.label}
                            {tab.badge ? (
                                <span className={`px-1.5 py-0.5 rounded-md text-[10.5px] font-semibold ${
                                    activeTab === tab.id
                                        ? 'bg-red-400/25 text-red-200'
                                        : 'bg-red-100 text-red-700'
                                }`}>
                                    {tab.badge}
                                </span>
                            ) : null}
                        </button>
                    ))}
                    {project.apiWorkspaceVisible === true && (
                        <Link
                            href={`/portal/projects/${params.id}/api`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-white/70 whitespace-nowrap shrink-0 transition-all"
                        >
                            <TerminalSquare size={13} /> API Workspace
                        </Link>
                    )}
                </div>
            </div>

            {/* Aligned Two-Zone Filter & View Bar (never truncates search placeholder) */}
            {(activeTab === 'board' || activeTab === 'review') && (
                <div className="ent-card p-2.5 sm:p-3 space-y-2.5">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 justify-between">
                        <div className="relative flex-1 min-w-0">
                            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                            <input
                                type="search"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Search tasks by title or #ID..."
                                className="ent-input w-full pl-9 h-8 text-xs"
                            />
                        </div>

                        <div className="flex items-center justify-end gap-2 shrink-0">
                            {hasActiveFilters && (
                                <button
                                    type="button"
                                    onClick={clearFilters}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 h-8 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors"
                                >
                                    <RotateCcw size={12} />
                                    Clear
                                </button>
                            )}

                            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 h-8 items-center shrink-0">
                                <button
                                    type="button"
                                    onClick={() => handleViewModeChange('board')}
                                    aria-label="Board view"
                                    className={`inline-flex items-center gap-1 rounded-md px-2.5 h-7 text-xs font-medium transition-colors ${
                                        viewMode === 'board'
                                            ? 'bg-white text-slate-900 shadow-sm'
                                            : 'text-slate-500 hover:text-slate-700'
                                    }`}
                                >
                                    <LayoutGrid size={13} />
                                    <span>{activeTab === 'review' ? 'Cards' : 'Board'}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleViewModeChange('table')}
                                    aria-label="Table view"
                                    className={`inline-flex items-center gap-1 rounded-md px-2.5 h-7 text-xs font-medium transition-colors ${
                                        viewMode === 'table'
                                            ? 'bg-white text-slate-900 shadow-sm'
                                            : 'text-slate-500 hover:text-slate-700'
                                    }`}
                                >
                                    <List size={13} />
                                    <span>Table</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    <div className={`grid grid-cols-2 sm:grid-cols-3 ${activeTab === 'board' ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-2`}>
                        {activeTab === 'board' && (
                            <CustomSelect
                                searchable={false}
                                ariaLabel="Filter by status"
                                value={statusFilter}
                                onChange={setStatusFilter}
                                className="w-full"
                                options={[
                                    { label: 'All Statuses', value: 'all' },
                                    ...statuses.map((s) => ({ label: s.label || s.name || s.key, value: s.key })),
                                ]}
                            />
                        )}
                        <CustomSelect
                            searchable={false}
                            ariaLabel="Filter by priority"
                            value={priorityFilter}
                            onChange={setPriorityFilter}
                            className="w-full"
                            options={[
                                { label: 'All Priorities', value: 'all' },
                                { label: 'Urgent', value: 'urgent' },
                                { label: 'High', value: 'high' },
                                { label: 'Medium', value: 'medium' },
                                { label: 'Low', value: 'low' },
                            ]}
                        />
                        <CustomSelect
                            searchable={false}
                            ariaLabel="Filter by type"
                            value={typeFilter}
                            onChange={setTypeFilter}
                            className="w-full"
                            options={[
                                { label: 'All Types', value: 'all' },
                                ...taskTypes.map((tp) => ({
                                    label: tp.charAt(0).toUpperCase() + tp.slice(1),
                                    value: tp,
                                })),
                            ]}
                        />
                        <CustomSelect
                            searchable={false}
                            ariaLabel="Filter by assignee"
                            value={assigneeFilter}
                            onChange={setAssigneeFilter}
                            className="w-full"
                            options={assigneeOptions}
                        />
                        <CustomSelect
                            searchable={false}
                            ariaLabel="Sort tasks"
                            value={sortBy}
                            onChange={(val) => setSortBy(val as any)}
                            className="w-full col-span-2 sm:col-span-1"
                            options={[
                                { label: 'Recently Updated', value: 'updated' },
                                { label: 'Priority', value: 'priority' },
                                { label: 'Due Date', value: 'dueDate' },
                                { label: 'Newest Created', value: 'newest' },
                            ]}
                        />
                    </div>
                </div>
            )}

            {/* Tab content */}
            <div className="flex-1 min-w-0">
                {activeTab === 'review' && reviewCount === 0 ? (
                    <div className="ent-card py-16 px-6 text-center">
                        <CheckCircle2 size={32} className="mx-auto text-emerald-400 mb-3" />
                        <p className="text-sm font-medium text-slate-700">No tasks pending review</p>
                        <p className="text-xs text-slate-500 mt-1">
                            When your delivery team moves a task to a Review stage, it will appear here for sign-off.
                        </p>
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
                                        const permBadges = [
                                            cm.canManageTasks && 'Tasks',
                                            cm.canReviewMilestones && 'Milestones',
                                            cm.canUploadDocuments && 'Files',
                                            cm.canComment && 'Comment',
                                            cm.canViewBudget && 'Budget',
                                        ].filter(Boolean) as string[];
                                        return (
                                            <div key={cm.id} className="ent-card p-4 flex flex-col justify-between gap-3">
                                                <div className="flex items-start gap-3">
                                                    <div className="w-10 h-10 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 flex items-center justify-center text-xs font-semibold shrink-0">
                                                        {initials}
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <p className="text-sm font-semibold text-slate-900 truncate">{name}</p>
                                                        {cm.clientTeamMember?.email && (
                                                            <p className="text-xs text-slate-500 truncate">{cm.clientTeamMember.email}</p>
                                                        )}
                                                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                                                            <span className="text-[11px] font-medium capitalize bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md">
                                                                {cm.role}
                                                            </span>
                                                            {cm.clientTeamMember?.status === 'invited' && (
                                                                <span className="text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-md">
                                                                    Invited
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="flex flex-wrap gap-1 pt-2 border-t border-slate-100">
                                                    {permBadges.length > 0 ? (
                                                        permBadges.map((perm) => (
                                                            <span
                                                                key={perm}
                                                                className="rounded-md bg-emerald-50 border border-emerald-200/70 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-700"
                                                            >
                                                                {perm}
                                                            </span>
                                                        ))
                                                    ) : (
                                                        <span className="text-[11px] text-slate-400">View-only access</span>
                                                    )}
                                                </div>

                                                {showFinancials && (
                                                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                                                        <button
                                                            type="button"
                                                            onClick={() => openEditMemberModal(cm)}
                                                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                                                        >
                                                            <Pencil size={11} />
                                                            Permissions
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={removingMemberId === cm.id}
                                                            onClick={() => handleRemoveProjectMember(cm)}
                                                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition-colors"
                                                        >
                                                            <Trash2 size={11} />
                                                            Remove
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="ent-card p-8 text-center">
                                    <p className="text-sm text-slate-600">No team members assigned yet.</p>
                                    {showFinancials && (
                                        <p className="text-xs text-slate-500 mt-1">Click &ldquo;Add / Invite Member&rdquo; to give teammates access to this project.</p>
                                    )}
                                </div>
                            )}
                            <div className="ent-card p-3.5 flex items-start gap-2.5 text-xs text-slate-600">
                                <ShieldCheck size={15} className="text-primary-600 shrink-0 mt-0.5" />
                                <p>API Workspace permissions for team members are configured by your project team.</p>
                            </div>
                        </section>

                        {/* Delivery Team — shown only when explicitly enabled in Project Settings */}
                        {project.showDeliveryTeamInPortal === true && (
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
                        )}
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
                            <div className="ent-table-container hidden md:block">
                                <table className="ent-table w-full text-left">
                                    <caption className="sr-only">Project invoices</caption>
                                    <thead>
                                        <tr>
                                            <th scope="col">Invoice #</th>
                                            <th scope="col">Date</th>
                                            <th scope="col" className="text-right">Amount</th>
                                            <th scope="col" className="text-center">Status</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {project.invoices && project.invoices.length > 0 ? (
                                            project.invoices.map((inv: any) => (
                                                <tr key={inv.id} className="hover:bg-slate-50/60 transition-colors">
                                                    <td className="text-sm font-semibold">
                                                        <Link href={`/portal/invoices/${inv.id}`} className="text-primary-600 hover:underline">
                                                            {inv.invoiceNumber}
                                                        </Link>
                                                    </td>
                                                    <td className="text-xs text-slate-600">{formatDate(inv.invoiceDate)}</td>
                                                    <td className="text-right text-sm font-semibold text-slate-900 tabular-nums">
                                                        {money(Number(inv.total))}
                                                    </td>
                                                    <td className="text-center">
                                                        <span className={`px-2 py-0.5 rounded-md text-xs font-medium capitalize border ${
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

                            {project.invoices && project.invoices.length > 0 ? (
                                <MobileCardList label="Project invoices">
                                    {project.invoices.map((inv: any) => (
                                        <MobileCard key={inv.id}>
                                            <MobileCardHeader
                                                primary={
                                                    <Link href={`/portal/invoices/${inv.id}`} className="text-primary-600 hover:underline">
                                                        {inv.invoiceNumber}
                                                    </Link>
                                                }
                                                secondary={formatDate(inv.invoiceDate)}
                                                right={
                                                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-medium capitalize border ${
                                                        inv.status === 'paid'
                                                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                            : inv.status === 'overdue'
                                                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                                                : 'bg-amber-50 text-amber-700 border-amber-200'
                                                    }`}>
                                                        {inv.status}
                                                    </span>
                                                }
                                            />
                                            <MobileCardFields>
                                                <MobileCardField
                                                    label="Amount"
                                                    align="right"
                                                    mono
                                                    className="col-span-2"
                                                    value={money(Number(inv.total))}
                                                />
                                            </MobileCardFields>
                                        </MobileCard>
                                    ))}
                                </MobileCardList>
                            ) : (
                                <div className="md:hidden px-5 py-10 text-center text-sm text-slate-500">
                                    No invoices yet for this project.
                                </div>
                            )}
                        </div>
                    </div>
                ) : (
                    <PortalTaskBoard
                        projectId={params.id}
                        tasks={filteredTasks}
                        statuses={statuses}
                        projectMembers={project?.showDeliveryTeamInPortal ? project?.members : []}
                        projectClientMembers={project?.clientMembers}
                        onTaskClick={setSelectedTask}
                        canManage={canManageTasks}
                        allowUserReorder={sortBy === 'updated' && activeTab !== 'review'}
                        viewMode={viewMode}
                        isReviewQueue={activeTab === 'review'}
                        onTaskUpdated={fetchProjectData}
                    />
                )}
            </div>

            {isCreateModalOpen && (
                <PortalCreateIssueModal
                    projectId={params.id}
                    onClose={() => setIsCreateModalOpen(false)}
                    onSuccess={fetchProjectData}
                    projectClientMembers={project.clientMembers}
                />
            )}

            {selectedTask && (
                <PortalTaskDetailModal
                    taskId={selectedTask.id}
                    projectClientMembers={project?.clientMembers}
                    onClose={handleCloseTaskModal}
                    onUpdate={fetchProjectData}
                />
            )}

            {/* Inline Add / Invite / Direct Create Team Member Modal */}
            <Dialog isOpen={isAddMemberOpen} onClose={() => setIsAddMemberOpen(false)} title="Add Member to Project" maxWidth="lg">
                <form onSubmit={handleSubmitProjectMember} className="space-y-4">
                    <div className="flex rounded-[10px] border border-slate-900/[0.08] p-1 bg-slate-100/80 gap-1">
                        {[
                            { id: 'existing', label: 'Existing' },
                            { id: 'invite', label: 'Invite Email' },
                            { id: 'direct', label: 'Direct Profile' },
                        ].map((tab) => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setAddMode(tab.id as any)}
                                className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                                    addMode === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                                }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {addMode === 'existing' ? (
                        <div>
                            <label className="ent-label">Team Member</label>
                            <CustomSelect
                                searchable
                                ariaLabel="Select team member"
                                value={selectedMemberId}
                                onChange={setSelectedMemberId}
                                placeholder="Select a team member..."
                                options={[
                                    { label: 'Select a team member...', value: '' },
                                    ...availableToAssign.map(m => ({
                                        label: `${m.name} (${m.email})${m.status === 'invited' ? ' — Invited' : ''}`,
                                        value: m.id,
                                    })),
                                ]}
                            />
                            {availableToAssign.length === 0 && (
                                <p className="text-xs text-slate-500 mt-1.5">
                                    No unassigned members found. Switch to &ldquo;Invite Email&rdquo; or &ldquo;Direct Profile&rdquo; above to create someone right away.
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
                                {addMode === 'invite' && (
                                    <p className="text-[11px] text-slate-500 mt-1">
                                        A one-time set-password link will be emailed to them.
                                    </p>
                                )}
                            </div>
                            {addMode === 'direct' && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div>
                                        <label htmlFor="proj-direct-password" className="ent-label">Password</label>
                                        <div className="relative">
                                            <input
                                                id="proj-direct-password"
                                                type={showDirectPassword ? 'text' : 'password'}
                                                required
                                                value={directPassword}
                                                onChange={(e) => setDirectPassword(e.target.value)}
                                                className="ent-input w-full pr-9"
                                                placeholder="Min 8 chars, letters + numbers"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowDirectPassword((v) => !v)}
                                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                                aria-label={showDirectPassword ? 'Hide password' : 'Show password'}
                                            >
                                                {showDirectPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                                            </button>
                                        </div>
                                    </div>
                                    <div>
                                        <label htmlFor="proj-direct-confirm" className="ent-label">Confirm Password</label>
                                        <input
                                            id="proj-direct-confirm"
                                            type={showDirectPassword ? 'text' : 'password'}
                                            required
                                            value={directConfirmPassword}
                                            onChange={(e) => setDirectConfirmPassword(e.target.value)}
                                            className="ent-input w-full"
                                            placeholder="Re-enter password"
                                        />
                                    </div>
                                    <p className="sm:col-span-2 text-[11px] text-slate-500">
                                        Creates an active profile immediately so they can log in right away without an invite email.
                                    </p>
                                </div>
                            )}
                        </div>
                    )}

                    <div>
                        <label className="ent-label">Project Role</label>
                        <CustomSelect
                            searchable={false}
                            ariaLabel="Project Role"
                            value={memberRole}
                            onChange={(val) => {
                                const nextRole = val as ProjectClientMemberRole;
                                setMemberRole(nextRole);
                                setMemberFlags({ ...ROLE_PRESET_FLAGS[nextRole] });
                            }}
                            options={[
                                { label: 'Viewer', value: 'viewer' },
                                { label: 'Member', value: 'member' },
                                { label: 'Manager', value: 'manager' },
                            ]}
                        />
                        <p className="text-[11px] text-slate-500 mt-1">
                            Selecting a role pre-fills recommended permissions below; you can customize any box.
                        </p>
                    </div>

                    <div className="space-y-2 pt-1">
                        <p className="text-xs font-medium text-slate-700">Project Permissions</p>
                        {([
                            { key: 'canManageTasks', label: 'Create & manage tasks' },
                            { key: 'canReviewMilestones', label: 'Review & approve milestones' },
                            { key: 'canUploadDocuments', label: 'Upload project documents' },
                            { key: 'canComment', label: 'Post comments on tasks' },
                            { key: 'canViewBudget', label: 'View budget & financials' },
                        ] as const).map((item) => (
                            <label key={item.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={memberFlags[item.key]}
                                    onChange={(e) =>
                                        setMemberFlags((prev) => ({ ...prev, [item.key]: e.target.checked }))
                                    }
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
                            {addMode === 'direct'
                                ? 'Create & Add'
                                : addMode === 'invite'
                                    ? 'Invite & Add'
                                    : 'Add to Project'}
                        </button>
                    </div>
                </form>
            </Dialog>

            {/* Edit Member Permissions Modal */}
            <Dialog
                isOpen={Boolean(editingMember)}
                onClose={() => !savingEditMember && setEditingMember(null)}
                title="Edit Member Permissions"
                subtitle={editingMember?.clientTeamMember?.name}
                maxWidth="sm"
            >
                <form onSubmit={handleSaveEditMember} className="space-y-4">
                    <div>
                        <label className="ent-label">Project Role</label>
                        <CustomSelect
                            searchable={false}
                            ariaLabel="Edit project role"
                            value={editRole}
                            onChange={(val) => {
                                const nextRole = val as ProjectClientMemberRole;
                                setEditRole(nextRole);
                                setEditFlags({ ...ROLE_PRESET_FLAGS[nextRole] });
                            }}
                            options={[
                                { label: 'Viewer', value: 'viewer' },
                                { label: 'Member', value: 'member' },
                                { label: 'Manager', value: 'manager' },
                            ]}
                        />
                    </div>
                    <div className="space-y-2 pt-1">
                        <p className="text-xs font-medium text-slate-700">Project Permissions</p>
                        {([
                            { key: 'canManageTasks', label: 'Create & manage tasks' },
                            { key: 'canReviewMilestones', label: 'Review & approve milestones' },
                            { key: 'canUploadDocuments', label: 'Upload project documents' },
                            { key: 'canComment', label: 'Post comments on tasks' },
                            { key: 'canViewBudget', label: 'View budget & financials' },
                        ] as const).map((item) => (
                            <label key={item.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={editFlags[item.key]}
                                    onChange={(e) =>
                                        setEditFlags((prev) => ({ ...prev, [item.key]: e.target.checked }))
                                    }
                                    className="rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                                />
                                {item.label}
                            </label>
                        ))}
                    </div>
                    <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                        <button
                            type="button"
                            onClick={() => setEditingMember(null)}
                            disabled={savingEditMember}
                            className="btn-secondary px-4 py-2 text-xs"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={savingEditMember}
                            className="btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5"
                        >
                            {savingEditMember && <Loader2 size={13} className="animate-spin" />}
                            Save Permissions
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}

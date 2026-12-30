'use client';

import { useState, useEffect, useMemo } from 'react';
import { Search, UserPlus, Trash2, Shield, User, Users as UsersIcon, Building2, Eye, EyeOff } from 'lucide-react';
import { employeesApi } from '@/lib/api/employees';
import { teamsApi } from '@/lib/api/teams';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { projectStatusesApi, type ProjectStatusRecord } from '@/lib/api/project-statuses';
import {
    getClientTeam,
    inviteClientTeamMember,
    getProjectClientMembers,
    addProjectClientMember,
    updateProjectClientMember,
    removeProjectClientMember,
    ROLE_PRESET_FLAGS,
    type ClientTeamMember,
    type ProjectClientMember,
    type ProjectClientMemberFlags,
    type ProjectClientMemberRole,
} from '@/lib/api/portal-team';
import { Dialog } from '@/components/ui/Dialog';
import {
    MobileCard,
    MobileCardActions,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
} from '@/components/ui/MobileCardList';

const CLIENT_ROLE_OPTIONS: { value: ProjectClientMemberRole; label: string }[] = [
    { value: 'manager', label: 'Client Manager' },
    { value: 'member', label: 'Client Member' },
    { value: 'viewer', label: 'Client Viewer' },
];

const CLIENT_FLAG_FIELDS: { key: keyof ProjectClientMemberFlags; label: string }[] = [
    { key: 'canManageTasks', label: 'Manage tasks' },
    { key: 'canReviewMilestones', label: 'Review milestones' },
    { key: 'canUploadDocuments', label: 'Upload documents' },
    { key: 'canComment', label: 'Comment' },
    { key: 'canViewBudget', label: 'View budget' },
];

const CLIENT_DEFAULT_FLAGS: ProjectClientMemberFlags = ROLE_PRESET_FLAGS.member;

export default function ProjectMembersPage({ params }: { params: { id: string } }) {
    const toast = useToast();
    const [project, setProject] = useState<any>(null);
    const [members, setMembers] = useState<any[]>([]);
    const [tasks, setTasks] = useState<any[]>([]);
    const [workflowStatuses, setWorkflowStatuses] = useState<ProjectStatusRecord[]>([]);
    const [loading, setLoading] = useState(true);

    // Search State
    const [search, setSearch] = useState('');
    const [employees, setEmployees] = useState<any[]>([]);
    const [teams, setTeams] = useState<any[]>([]);
    const [selectedTeam, setSelectedTeam] = useState<string | null>(null);
    const [searchLoading, setSearchLoading] = useState(false);
    const [roleToAssign, setRoleToAssign] = useState('member');

    // Mutating team UI (add / role change / remove / client access) is gated by
    // the shared project permission source (module: team).
    const { can } = useProjectPermissions(project);
    const canManageTeam = can('team', 'edit');

    // Client team (portal) section
    const [clientMembers, setClientMembers] = useState<ProjectClientMember[]>([]);
    const [clientTeam, setClientTeam] = useState<ClientTeamMember[]>([]);
    const [clientMembersLoading, setClientMembersLoading] = useState(false);
    const [selectedClientMemberId, setSelectedClientMemberId] = useState('');
    const [clientRoleToAssign, setClientRoleToAssign] = useState<ProjectClientMemberRole>('member');
    const [clientFlagsToAssign, setClientFlagsToAssign] = useState<ProjectClientMemberFlags>(CLIENT_DEFAULT_FLAGS);
    const [addingClientMember, setAddingClientMember] = useState(false);
    const [busyClientMemberId, setBusyClientMemberId] = useState<string | null>(null);
    const [inviteClientOpen, setInviteClientOpen] = useState(false);
    const [inviteClientMode, setInviteClientMode] = useState<'invite' | 'direct'>('invite');
    const [inviteClientName, setInviteClientName] = useState('');
    const [inviteClientEmail, setInviteClientEmail] = useState('');
    const [inviteClientPassword, setInviteClientPassword] = useState('');
    const [inviteClientConfirmPassword, setInviteClientConfirmPassword] = useState('');
    const [showInviteClientPassword, setShowInviteClientPassword] = useState(false);
    const [invitingClient, setInvitingClient] = useState(false);

    useEffect(() => {
        fetchProject();
        fetchTeams();
    }, [params.id]);

    const fetchProject = async () => {
        try {
            const [projRes, tasksRes, statusList] = await Promise.all([
                api.get(`/projects/${params.id}`),
                // limit=1000 = backend cap (task.controller.ts); default 50 silently
                // truncated the workload numbers.
                api.get(`/tasks?projectId=${params.id}&limit=1000&page=1`),
                projectStatusesApi.list(params.id).catch(() => [] as ProjectStatusRecord[]),
            ]);
            setProject(projRes.data);
            setMembers(projRes.data.members || []);
            setTasks(tasksRes.data?.tasks || tasksRes.data || []);
            setWorkflowStatuses(Array.isArray(statusList) ? statusList : []);
            fetchClientTeam(projRes.data.clientId);
        } catch (error) {
            console.error(error);
            toast.error('Failed to load project team data');
        } finally {
            setLoading(false);
        }
    };

    const fetchClientTeam = async (clientId?: string | null) => {
        try {
            setClientMembersLoading(true);
            const membersPromise = getProjectClientMembers(params.id);

            if (!clientId) {
                setClientTeam([]);
                setClientMembers(await membersPromise);
                return;
            }

            const [projectClientMembers, team] = await Promise.all([
                membersPromise,
                getClientTeam(clientId).catch(() => [] as ClientTeamMember[]),
            ]);
            setClientMembers(projectClientMembers);
            setClientTeam(team);
        } catch (error) {
            console.error('Failed to load client team', error);
        } finally {
            setClientMembersLoading(false);
        }
    };

    const handleAddClientMember = async () => {
        if (!canManageTeam || !selectedClientMemberId) return;
        try {
            setAddingClientMember(true);
            await addProjectClientMember(params.id, {
                clientTeamMemberId: selectedClientMemberId,
                role: clientRoleToAssign,
                ...clientFlagsToAssign,
            });
            toast.success('Client team member added to project');
            setSelectedClientMemberId('');
            setClientFlagsToAssign(CLIENT_DEFAULT_FLAGS);
            fetchClientTeam(project?.clientId);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to add client team member');
        } finally {
            setAddingClientMember(false);
        }
    };

    const handleClientMemberFlagChange = async (
        member: ProjectClientMember,
        flag: keyof ProjectClientMemberFlags,
        value: boolean
    ) => {
        if (!canManageTeam) return;
        try {
            setBusyClientMemberId(member.id);
            const updated = await updateProjectClientMember(params.id, member.id, { [flag]: value });
            // Merge karo (replace nahi): update response me `clientTeamMember` relation nahi aata,
            // replace karne se row ka name/email kho jata hai.
            setClientMembers((prev) =>
                prev.map((row) =>
                    row.id === member.id
                        ? { ...row, ...updated, clientTeamMember: row.clientTeamMember ?? updated.clientTeamMember }
                        : row
                )
            );
            toast.success('Client access updated');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to update client access');
        } finally {
            setBusyClientMemberId(null);
        }
    };

    const handleClientMemberRoleChange = async (
        member: ProjectClientMember,
        role: ProjectClientMemberRole
    ) => {
        if (!canManageTeam) return;
        try {
            setBusyClientMemberId(member.id);
            const updated = await updateProjectClientMember(params.id, member.id, { role });
            // Merge karo (replace nahi): warna `clientTeamMember` (name/email) ud jata hai.
            setClientMembers((prev) =>
                prev.map((row) =>
                    row.id === member.id
                        ? { ...row, ...updated, clientTeamMember: row.clientTeamMember ?? updated.clientTeamMember }
                        : row
                )
            );
            toast.success('Client role updated');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to update client role');
        } finally {
            setBusyClientMemberId(null);
        }
    };

    const handleRemoveClientMember = async (member: ProjectClientMember) => {
        if (!canManageTeam) return;
        try {
            setBusyClientMemberId(member.id);
            await removeProjectClientMember(params.id, member.id);
            toast.success('Client team member removed from project');
            fetchClientTeam(project?.clientId);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to remove client team member');
        } finally {
            setBusyClientMemberId(null);
        }
    };

    const assignableClientTeam = useMemo(() => {
        const assigned = new Set(clientMembers.map((row) => row.clientTeamMemberId));
        return clientTeam.filter(
            (member) => member.status !== 'disabled' && !assigned.has(member.id)
        );
    }, [clientTeam, clientMembers]);

    const handleInviteAndAddClientMember = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!project?.clientId || !inviteClientName.trim() || !inviteClientEmail.trim()) return;
        if (inviteClientMode === 'direct') {
            if (
                inviteClientPassword.length < 8 ||
                !/[a-zA-Z]/.test(inviteClientPassword) ||
                !/\d/.test(inviteClientPassword)
            ) {
                toast.error('Password must be at least 8 characters with letters and numbers');
                return;
            }
            if (inviteClientPassword !== inviteClientConfirmPassword) {
                toast.error('Passwords do not match');
                return;
            }
        }
        setInvitingClient(true);
        try {
            const res = await inviteClientTeamMember(project.clientId, {
                name: inviteClientName.trim(),
                email: inviteClientEmail.trim(),
                mode: inviteClientMode,
                ...(inviteClientMode === 'direct' ? { password: inviteClientPassword } : {}),
            });
            if (res.member?.id) {
                await addProjectClientMember(params.id, {
                    clientTeamMemberId: res.member.id,
                    role: clientRoleToAssign,
                    ...clientFlagsToAssign,
                });
            }
            toast.success(
                inviteClientMode === 'direct'
                    ? 'Client member profile created and added to project'
                    : 'Client member invited and added to project',
            );
            setInviteClientOpen(false);
            setInviteClientName('');
            setInviteClientEmail('');
            setInviteClientPassword('');
            setInviteClientConfirmPassword('');
            fetchClientTeam(project.clientId);
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to add client team member');
        } finally {
            setInvitingClient(false);
        }
    };

    const fetchTeams = async () => {
        try {
            const res = await teamsApi.getAll();
            setTeams(res.data || res || []);
        } catch (error) {
            console.error(error);
        }
    };

    const handleAssignTeam = async () => {
        if (!canManageTeam) {
            toast.error('You do not have permission to manage this project team');
            return;
        }
        if (!selectedTeam) return;
        try {
            await api.post(`/projects/${params.id}/members`, { teamId: selectedTeam, role: roleToAssign });
            toast.success('Team members assigned successfully.');
            fetchProject();
            setSelectedTeam(null);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to assign team.');
        }
    };

    // Search Effect
    useEffect(() => {
        if (search.length > 1) {
            const timer = setTimeout(() => {
                searchEmployees();
            }, 300);
            return () => clearTimeout(timer);
        } else {
            setEmployees([]);
        }
    }, [search]);

    const searchEmployees = async () => {
        setSearchLoading(true);
        try {
            const res = await employeesApi.getAll({ search, limit: 5 });
            const list = res.employees || res;

            // Filter out existing members
            const memberIds = new Set(members.map(m => m.employeeId));
            const available = list.filter((e: any) => !memberIds.has(e.id));

            setEmployees(available);
        } catch (error) {
            console.error(error);
        } finally {
            setSearchLoading(false);
        }
    };

    const handleAddMember = async (employeeId: string) => {
        if (!canManageTeam) {
            toast.error('You do not have permission to manage this project team');
            return;
        }
        try {
            await api.post(`/projects/${params.id}/members`, { employeeId, role: roleToAssign });
            toast.success('Member added successfully');
            setSearch('');
            setEmployees([]);
            fetchProject(); // Refresh list
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to add member');
        }
    };

    const handleRoleChange = async (memberId: string, newRole: string) => {
        try {
            await api.put(`/projects/${params.id}/members/${memberId}`, { role: newRole });
            toast.success('Member role updated successfully');
            fetchProject();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to update member role');
        }
    };

    // Delete Confirmation State
    const [memberToDelete, setMemberToDelete] = useState<string | null>(null);

    const confirmDelete = async () => {
        if (!memberToDelete) return;
        try {
            await api.delete(`/projects/${params.id}/members/${memberToDelete}`);
            toast.success('Member removed');
            fetchProject();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to remove member');
        } finally {
            setMemberToDelete(null);
        }
    };

    if (loading) return <div className="p-12"><LoadingSpinner /></div>;

    return (
        <>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">

                {/* Left: Current Team */}
                <div className="lg:col-span-2 space-y-5 min-w-0">
                    <div className="ent-card p-0 overflow-hidden">
                        <div className="px-5 py-3.5 border-b border-slate-900/[0.06] bg-slate-50/70 flex justify-between items-center">
                            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                <span className="w-7 h-7 rounded-full bg-sky-50 text-sky-700 inline-flex items-center justify-center">
                                    <User size={14} aria-hidden="true" />
                                </span>
                                Project team ({members.length})
                            </h3>
                        </div>

                        <div className="divide-y divide-slate-900/[0.06]">
                            {members.length === 0 && (
                                <div className="p-8 text-center text-slate-500 text-xs">
                                    No members assigned to this project yet.
                                </div>
                            )}
                            {members.map((member) => {
                                const doneKeys = new Set<string>([
                                    'done',
                                    'completed',
                                    'cancelled',
                                    'canceled',
                                    ...workflowStatuses
                                        .filter((s) => s.category === 'done' || s.category === 'cancelled')
                                        .map((s) => s.key),
                                ]);
                                const uid = member.employee.userId;
                                const memberTasks = tasks.filter(
                                    (t) =>
                                        (t.assignedToId === uid || t.assignees?.some((a: any) => a.user?.id === uid || a.userId === uid)) &&
                                        !doneKeys.has(t.status)
                                );
                                const points = memberTasks.reduce((acc, t) => acc + (t.storyPoints || 0), 0);
                                const pct = Math.min(100, (points / 25) * 100);
                                const barColor = points > 20 ? 'bg-rose-500' : points > 10 ? 'bg-amber-500' : 'bg-emerald-500';
                                return (
                                    <div key={member.id} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 hover:bg-white/60 transition-colors group">
                                        <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
                                            <div className="w-10 h-10 rounded-full bg-[#111827] text-white font-semibold text-xs flex items-center justify-center shrink-0">
                                                {(member.employee.firstName?.[0] || '').toUpperCase()}
                                                {(member.employee.lastName?.[0] || '').toUpperCase()}
                                            </div>
                                            <div className="min-w-0">
                                                <h4 className="text-sm font-semibold text-slate-900 truncate">
                                                    {member.employee.firstName} {member.employee.lastName}
                                                </h4>
                                                <div className="flex flex-wrap items-center gap-2 mt-1">
                                                    <span className="text-xs text-slate-500">
                                                        {member.employee.position?.title || 'No position'}
                                                    </span>
                                                    <span className="text-slate-300" aria-hidden="true">·</span>
                                                    <CustomSelect
                                                        value={member.role}
                                                        onChange={(val) => handleRoleChange(member.id, val)}
                                                        disabled={!canManageTeam}
                                                        searchable={false}
                                                        ariaLabel={`Role for ${member.employee.firstName} ${member.employee.lastName}`}
                                                        options={[
                                                            { label: 'Team member', value: 'member' },
                                                            { label: 'Team lead', value: 'lead' },
                                                            { label: 'Project manager', value: 'manager' },
                                                            { label: 'Viewer', value: 'viewer' },
                                                        ]}
                                                        className="min-w-[145px]"
                                                    />
                                                </div>

                                                {/* Workload Indicator */}
                                                <div className="mt-2.5 w-48 max-w-full">
                                                    <div className="flex justify-between items-center mb-1 text-[11px]">
                                                        <span className="text-slate-500">Workload</span>
                                                        <span className="font-medium text-slate-800 tabular-nums">
                                                            {points} pts / {memberTasks.length} issues
                                                        </span>
                                                    </div>
                                                    <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                                                        <div
                                                            className={`h-full transition-all duration-500 rounded-full ${barColor}`}
                                                            style={{ width: `${pct}%` }}
                                                        />
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                        {canManageTeam && (
                                            <button
                                                type="button"
                                                onClick={() => setMemberToDelete(member.id)}
                                                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors shrink-0"
                                                title="Remove from project"
                                                aria-label={`Remove ${member.employee.firstName} ${member.employee.lastName} from project`}
                                            >
                                                <Trash2 size={15} aria-hidden="true" />
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>

                {/* Right: Add Member */}
                <div className="space-y-5">
                    {canManageTeam ? (
                        <div className="ent-card p-5 space-y-4">
                            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                <span className="w-7 h-7 rounded-lg bg-[#111827] text-white inline-flex items-center justify-center">
                                    <UserPlus size={13} aria-hidden="true" />
                                </span>
                                Add member
                            </h3>

                            <div className="space-y-4">
                                {/* Bulk Assign by Team */}
                                <div className="space-y-2.5">
                                    <label className="ent-label flex items-center gap-1.5">
                                        <UsersIcon size={12} className="text-slate-600" aria-hidden="true" /> Assign whole team
                                    </label>
                                    <CustomSelect
                                        options={teams.map(t => ({ label: `${t.name} (${t._count?.members ?? 0})`, value: t.id }))}
                                        value={selectedTeam || ''}
                                        onChange={(val) => setSelectedTeam(val || null)}
                                        placeholder="Search or select a team..."
                                    />
                                    <button
                                        type="button"
                                        onClick={handleAssignTeam}
                                        disabled={!selectedTeam}
                                        className="btn-primary w-full whitespace-nowrap"
                                    >
                                        Assign {selectedTeam ? 'team' : 'members'} to project
                                    </button>
                                </div>

                                <div className="flex items-center gap-3 text-xs font-medium text-slate-400">
                                    <span className="h-px flex-1 bg-slate-200/80" aria-hidden="true" />
                                    <span>or</span>
                                    <span className="h-px flex-1 bg-slate-200/80" aria-hidden="true" />
                                </div>

                                <div className="ent-form-group">
                                    <label className="ent-label">Assign role</label>
                                    <CustomSelect
                                        options={[
                                            { value: 'member', label: 'Team member' },
                                            { value: 'lead', label: 'Team lead' },
                                            { value: 'manager', label: 'Project manager' }
                                        ]}
                                        value={roleToAssign}
                                        onChange={setRoleToAssign}
                                    />
                                </div>

                                <div className="relative">
                                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" aria-hidden="true" />
                                    <input
                                        type="text"
                                        className="ent-input pl-9"
                                        placeholder="Search employee name..."
                                        value={search}
                                        onChange={(e) => setSearch(e.target.value)}
                                    />
                                </div>

                                {/* Search Results */}
                                {(searchLoading || employees.length > 0) && (
                                    <div className="border border-slate-200/70 rounded-xl overflow-hidden bg-white divide-y divide-slate-900/[0.05]">
                                        {searchLoading && <div className="p-4 flex justify-center"><LoadingSpinner size="sm" /></div>}
                                        {!searchLoading && employees.map(emp => (
                                            <button
                                                type="button"
                                                key={emp.id}
                                                onClick={() => handleAddMember(emp.id)}
                                                className="w-full text-left p-3 hover:bg-slate-50 flex items-center justify-between group transition-colors"
                                            >
                                                <div className="min-w-0">
                                                    <p className="text-xs font-semibold text-slate-900 truncate">{emp.firstName} {emp.lastName}</p>
                                                    <p className="text-[11px] text-slate-500 truncate">{emp.position?.title || 'Employee'}</p>
                                                </div>
                                                <div className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 group-hover:bg-[#111827] group-hover:text-white flex items-center justify-center transition-colors shrink-0">
                                                    <UserPlus size={12} aria-hidden="true" />
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                )}

                                {!searchLoading && employees.length === 0 && search.length > 1 && (
                                    <p className="text-xs text-slate-400 text-center">No matching employees found.</p>
                                )}
                            </div>
                        </div>
                    ) : (
                        <div className="ent-card p-5 space-y-2">
                            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 inline-flex items-center justify-center">
                                    <Shield size={13} aria-hidden="true" />
                                </span>
                                Team is read-only for your role
                            </h3>
                            <p className="text-xs text-slate-500 leading-relaxed">
                                Your project role cannot add, remove, or change members. Ask a project manager to update the team.
                            </p>
                        </div>
                    )}

                    <div className="bg-sky-50/60 border border-sky-200/60 p-4 rounded-xl">
                        <h4 className="text-xs font-semibold text-sky-900 mb-1.5 flex items-center gap-2">
                            <Shield size={13} aria-hidden="true" /> Access control
                        </h4>
                        <p className="text-xs text-sky-800/80 leading-relaxed">
                            Managers have full control over tasks, milestones, and settings. Members can view and edit tasks assigned to them.
                        </p>
                    </div>
                </div>
            </div>

            {/* Client Team (Portal Team) — internal projects have no client, so hide entirely */}
            {project?.clientId && (
            <>
            <div className="ent-card p-0 overflow-hidden mt-5 mb-12">
                <div className="px-5 py-3.5 border-b border-slate-900/[0.06] bg-slate-50/70 flex flex-wrap justify-between items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                        <span className="w-7 h-7 rounded-full bg-violet-50 text-violet-700 inline-flex items-center justify-center">
                            <Building2 size={14} aria-hidden="true" />
                        </span>
                        Client team ({clientMembers.length})
                    </h3>
                    {canManageTeam && project?.clientId && (
                        <button
                            type="button"
                            onClick={() => setInviteClientOpen(true)}
                            className="btn-secondary gap-1.5 whitespace-nowrap"
                        >
                            <UserPlus size={13} aria-hidden="true" /> Invite client member
                        </button>
                    )}
                </div>

                {!project?.clientId ? (
                    <div className="p-8 text-center text-slate-500 text-xs">
                        This project has no client linked, so client portal members cannot be added.
                    </div>
                ) : (
                    <>
                        {/* Grant access (team.edit only) */}
                        {canManageTeam && (
                            <div className="p-5 border-b border-slate-900/[0.06] bg-white/50">
                                <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 md:items-end">
                                    <div className="ent-form-group">
                                        <label className="ent-label">Client team member</label>
                                        <CustomSelect
                                            options={assignableClientTeam.map((member) => ({
                                                value: member.id,
                                                label: `${member.name}${member.status === 'invited' ? ' (Invited)' : ''}`,
                                                description: member.email,
                                            }))}
                                            value={selectedClientMemberId}
                                            onChange={setSelectedClientMemberId}
                                            placeholder="Search or select a member..."
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label className="ent-label">Role</label>
                                        <CustomSelect
                                            options={CLIENT_ROLE_OPTIONS}
                                            value={clientRoleToAssign}
                                            onChange={(value) => {
                                                const nextRole = value as ProjectClientMemberRole;
                                                setClientRoleToAssign(nextRole);
                                                setClientFlagsToAssign({ ...ROLE_PRESET_FLAGS[nextRole] });
                                            }}
                                            searchable={false}
                                        />
                                    </div>
                                    <button
                                        type="button"
                                        onClick={handleAddClientMember}
                                        disabled={!selectedClientMemberId || addingClientMember}
                                        className="btn-primary whitespace-nowrap"
                                    >
                                        {addingClientMember ? 'Adding...' : 'Add to project'}
                                    </button>
                                </div>

                                <div className="flex flex-wrap gap-x-5 gap-y-2 mt-3.5">
                                    {CLIENT_FLAG_FIELDS.map((field) => (
                                        <label
                                            key={field.key}
                                            className="flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer"
                                        >
                                            <input
                                                type="checkbox"
                                                className="rounded border-slate-300 text-[#111827] h-3.5 w-3.5"
                                                checked={clientFlagsToAssign[field.key]}
                                                onChange={(e) =>
                                                    setClientFlagsToAssign((prev) => ({ ...prev, [field.key]: e.target.checked }))
                                                }
                                            />
                                            {field.label}
                                        </label>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Current client members */}
                        {clientMembersLoading ? (
                            <div className="p-8 flex justify-center">
                                <LoadingSpinner />
                            </div>
                        ) : clientMembers.length === 0 ? (
                            <div className="p-8 text-center text-slate-500 text-xs">
                                No client team members have access to this project yet.
                            </div>
                        ) : (
                            <>
                                <div className="ent-table-container hidden md:block">
                                    <table className="ent-table w-full">
                                        <caption className="sr-only">Client team members on this project</caption>
                                        <thead>
                                            <tr>
                                                <th className="text-left">Member</th>
                                                <th className="text-left">Role</th>
                                                {CLIENT_FLAG_FIELDS.map((field) => (
                                                    <th key={field.key} className="text-center">
                                                        {field.label}
                                                    </th>
                                                ))}
                                                <th className="text-right">Action</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {clientMembers.map((member) => (
                                                <tr key={member.id}>
                                                    <td>
                                                        <div className="font-semibold text-slate-900">
                                                            {member.clientTeamMember?.name || 'Client member'}
                                                        </div>
                                                        <div className="text-[11px] text-slate-500">
                                                            {member.clientTeamMember?.email || ''}
                                                        </div>
                                                    </td>
                                                    <td>
                                                        <CustomSelect
                                                            value={member.role}
                                                            onChange={(val) =>
                                                                handleClientMemberRoleChange(member, val as ProjectClientMemberRole)
                                                            }
                                                            disabled={!canManageTeam || busyClientMemberId === member.id}
                                                            searchable={false}
                                                            className="min-w-[140px]"
                                                            ariaLabel={`Role for ${member.clientTeamMember?.name || 'client member'}`}
                                                            options={CLIENT_ROLE_OPTIONS.map((option) => ({
                                                                label: option.label,
                                                                value: option.value,
                                                            }))}
                                                        />
                                                    </td>
                                                    {CLIENT_FLAG_FIELDS.map((field) => (
                                                        <td key={field.key} className="text-center">
                                                            <input
                                                                type="checkbox"
                                                                className="rounded border-slate-300 text-[#111827] h-4 w-4"
                                                                checked={member.flags[field.key]}
                                                                onChange={(e) =>
                                                                    handleClientMemberFlagChange(member, field.key, e.target.checked)
                                                                }
                                                                disabled={!canManageTeam || busyClientMemberId === member.id}
                                                                aria-label={`${field.label} for ${member.clientTeamMember?.name || 'client member'}`}
                                                            />
                                                        </td>
                                                    ))}
                                                    <td className="text-right">
                                                        {canManageTeam && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleRemoveClientMember(member)}
                                                                disabled={busyClientMemberId === member.id}
                                                                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors disabled:opacity-50"
                                                                title="Remove from project"
                                                                aria-label={`Remove ${member.clientTeamMember?.name || 'client member'} from project`}
                                                            >
                                                                <Trash2 size={14} aria-hidden="true" />
                                                            </button>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>

                                <MobileCardList label="Client team members">
                                    {clientMembers.map((member) => (
                                        <MobileCard key={member.id}>
                                            <MobileCardHeader
                                                primary={member.clientTeamMember?.name || 'Client member'}
                                                secondary={member.clientTeamMember?.email || ''}
                                            />
                                            <MobileCardFields>
                                                <MobileCardField
                                                    label="Role"
                                                    value={
                                                        <CustomSelect
                                                            value={member.role}
                                                            onChange={(val) =>
                                                                handleClientMemberRoleChange(member, val as ProjectClientMemberRole)
                                                            }
                                                            disabled={!canManageTeam || busyClientMemberId === member.id}
                                                            searchable={false}
                                                            className="w-full mt-1"
                                                            ariaLabel={`Role for ${member.clientTeamMember?.name || 'client member'}`}
                                                            options={CLIENT_ROLE_OPTIONS.map((option) => ({
                                                                label: option.label,
                                                                value: option.value,
                                                            }))}
                                                        />
                                                    }
                                                />
                                            </MobileCardFields>
                                            <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-2">
                                                {CLIENT_FLAG_FIELDS.map((field) => (
                                                    <label
                                                        key={field.key}
                                                        className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700"
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            className="rounded border-slate-300 text-[#111827] h-3.5 w-3.5"
                                                            checked={member.flags[field.key]}
                                                            onChange={(e) =>
                                                                handleClientMemberFlagChange(member, field.key, e.target.checked)
                                                            }
                                                            disabled={!canManageTeam || busyClientMemberId === member.id}
                                                            aria-label={`${field.label} for ${member.clientTeamMember?.name || 'client member'}`}
                                                        />
                                                        {field.label}
                                                    </label>
                                                ))}
                                            </div>
                                            {canManageTeam && (
                                                <MobileCardActions>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleRemoveClientMember(member)}
                                                        disabled={busyClientMemberId === member.id}
                                                        aria-label={`Remove ${member.clientTeamMember?.name || 'client member'} from project`}
                                                        className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-rose-700 hover:bg-rose-100 disabled:opacity-50 inline-flex items-center gap-1"
                                                    >
                                                        <Trash2 size={11} aria-hidden="true" /> Remove
                                                    </button>
                                                </MobileCardActions>
                                            )}
                                        </MobileCard>
                                    ))}
                                </MobileCardList>
                            </>
                        )}
                    </>
                )}
            </div>
            </>
            )}

            {/* Delete Confirmation Modal */}
            <ConfirmDialog
                isOpen={!!memberToDelete}
                onClose={() => setMemberToDelete(null)}
                onConfirm={confirmDelete}
                title="Remove member?"
                message="Are you sure you want to remove this member from the project? They will lose access to all tasks and files immediately."
                confirmText="Remove member"
                type="danger"
            />

            {/* Add / Invite New Client Member Modal */}
            <Dialog
                isOpen={inviteClientOpen}
                onClose={() => setInviteClientOpen(false)}
                title="Add new client member"
                maxWidth="md"
            >
                <form onSubmit={handleInviteAndAddClientMember} className="space-y-4">
                    <div className="flex rounded-[10px] border border-slate-900/[0.08] p-1 bg-slate-100/80 gap-1">
                        <button
                            type="button"
                            onClick={() => setInviteClientMode('invite')}
                            className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                                inviteClientMode === 'invite' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                            }`}
                        >
                            Invite via Email
                        </button>
                        <button
                            type="button"
                            onClick={() => setInviteClientMode('direct')}
                            className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                                inviteClientMode === 'direct' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                            }`}
                        >
                            Create Direct (Password)
                        </button>
                    </div>
                    <div className="ent-form-group">
                        <label htmlFor="staff-invite-client-name" className="ent-label">Full name</label>
                        <input
                            id="staff-invite-client-name"
                            type="text"
                            required
                            value={inviteClientName}
                            onChange={(e) => setInviteClientName(e.target.value)}
                            className="ent-input w-full"
                            placeholder="e.g. Rohan Mehta"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label htmlFor="staff-invite-client-email" className="ent-label">Email address</label>
                        <input
                            id="staff-invite-client-email"
                            type="email"
                            required
                            value={inviteClientEmail}
                            onChange={(e) => setInviteClientEmail(e.target.value)}
                            className="ent-input w-full"
                            placeholder="name@clientcompany.com"
                        />
                        {inviteClientMode === 'invite' && (
                            <p className="text-xs text-slate-500 mt-1">
                                They will receive a one-time set-password link and immediately be attached to this project using the role &amp; permissions selected above.
                            </p>
                        )}
                    </div>
                    {inviteClientMode === 'direct' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="ent-form-group">
                                <label htmlFor="staff-direct-client-password" className="ent-label">Password</label>
                                <div className="relative">
                                    <input
                                        id="staff-direct-client-password"
                                        type={showInviteClientPassword ? 'text' : 'password'}
                                        required
                                        value={inviteClientPassword}
                                        onChange={(e) => setInviteClientPassword(e.target.value)}
                                        className="ent-input w-full pr-9"
                                        placeholder="Min 8 chars, letters + numbers"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowInviteClientPassword((v) => !v)}
                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                        aria-label={showInviteClientPassword ? 'Hide password' : 'Show password'}
                                    >
                                        {showInviteClientPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                                    </button>
                                </div>
                            </div>
                            <div className="ent-form-group">
                                <label htmlFor="staff-direct-client-confirm" className="ent-label">Confirm password</label>
                                <input
                                    id="staff-direct-client-confirm"
                                    type={showInviteClientPassword ? 'text' : 'password'}
                                    required
                                    value={inviteClientConfirmPassword}
                                    onChange={(e) => setInviteClientConfirmPassword(e.target.value)}
                                    className="ent-input w-full"
                                    placeholder="Re-enter password"
                                />
                            </div>
                            <p className="sm:col-span-2 text-xs text-slate-500">
                                Creates an active portal account immediately using the role &amp; permissions selected above.
                            </p>
                        </div>
                    )}
                    <div className="flex justify-end gap-2 pt-3 border-t border-slate-900/[0.06]">
                        <button type="button" onClick={() => setInviteClientOpen(false)} className="btn-secondary">
                            Cancel
                        </button>
                        <button type="submit" disabled={invitingClient} className="btn-primary whitespace-nowrap">
                            {invitingClient
                                ? inviteClientMode === 'direct'
                                    ? 'Creating...'
                                    : 'Inviting...'
                                : inviteClientMode === 'direct'
                                    ? 'Create & add to project'
                                    : 'Invite & add to project'}
                        </button>
                    </div>
                </form>
            </Dialog>
        </>
    );
}

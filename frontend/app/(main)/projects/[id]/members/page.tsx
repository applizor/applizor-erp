'use client';

import { useState, useEffect, useMemo } from 'react';
import { Search, UserPlus, Trash2, Shield, User, Users as UsersIcon, Building2 } from 'lucide-react';
import { employeesApi } from '@/lib/api/employees';
import { teamsApi } from '@/lib/api/teams';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import {
    getClientTeam,
    inviteClientTeamMember,
    getProjectClientMembers,
    addProjectClientMember,
    updateProjectClientMember,
    removeProjectClientMember,
    type ClientTeamMember,
    type ProjectClientMember,
    type ProjectClientMemberFlags,
    type ProjectClientMemberRole,
} from '@/lib/api/portal-team';
import { Dialog } from '@/components/ui/Dialog';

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

const CLIENT_DEFAULT_FLAGS: ProjectClientMemberFlags = {
    canManageTasks: false,
    canReviewMilestones: false,
    canUploadDocuments: false,
    canComment: true,
    canViewBudget: false,
};

export default function ProjectMembersPage({ params }: { params: { id: string } }) {
    const toast = useToast();
    const [project, setProject] = useState<any>(null);
    const [members, setMembers] = useState<any[]>([]);
    const [tasks, setTasks] = useState<any[]>([]);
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
    const [inviteClientName, setInviteClientName] = useState('');
    const [inviteClientEmail, setInviteClientEmail] = useState('');
    const [invitingClient, setInvitingClient] = useState(false);

    useEffect(() => {
        fetchProject();
        fetchTeams();
    }, [params.id]);

    const fetchProject = async () => {
        try {
            const [projRes, tasksRes] = await Promise.all([
                api.get(`/projects/${params.id}`),
                // limit=1000 = backend cap (task.controller.ts); default 50 silently
                // truncated the workload numbers.
                api.get(`/tasks?projectId=${params.id}&limit=1000&page=1`)
            ]);
            setProject(projRes.data);
            setMembers(projRes.data.members || []);
            setTasks(tasksRes.data?.tasks || tasksRes.data || []);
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
        setInvitingClient(true);
        try {
            const res = await inviteClientTeamMember(project.clientId, {
                name: inviteClientName.trim(),
                email: inviteClientEmail.trim(),
            });
            if (res.member?.id) {
                await addProjectClientMember(params.id, {
                    clientTeamMemberId: res.member.id,
                    role: clientRoleToAssign,
                    ...clientFlagsToAssign,
                });
            }
            toast.success('Client member invited and added to project');
            setInviteClientOpen(false);
            setInviteClientName('');
            setInviteClientEmail('');
            fetchClientTeam(project.clientId);
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to invite client team member');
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
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-6xl mx-auto">

                {/* Left: Current Team */}
                <div className="md:col-span-2 space-y-6">
                    <div className="ent-card p-0 overflow-hidden">
                        <div className="p-4 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
                            <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest flex items-center gap-2">
                                <User size={14} className="text-primary-600" />
                                Project Team ({members.length})
                            </h3>
                        </div>

                        <div className="divide-y divide-gray-100">
                            {members.length === 0 && (
                                <div className="p-8 text-center text-gray-400 text-xs italic">
                                    No members assigned to this project yet.
                                </div>
                            )}
                            {members.map((member) => (
                                <div key={member.id} className="p-4 flex items-center justify-between hover:bg-gray-50 transition-colors group">
                                    <div className="flex items-center gap-4">
                                        <div className="w-10 h-10 rounded-md bg-white border border-gray-200 text-gray-700 font-black text-sm flex items-center justify-center shadow-sm">
                                            {member.employee.firstName[0]}{member.employee.lastName[0]}
                                        </div>
                                        <div>
                                            <h4 className="text-sm font-bold text-gray-900 uppercase tracking-tight">
                                                {member.employee.firstName} {member.employee.lastName}
                                            </h4>
                                            <div className="flex items-center gap-2 mt-1">
                                                <span className="text-[10px] text-gray-500 font-bold uppercase tracking-widest">
                                                    {member.employee.position?.title || 'No Position'}
                                                </span>
                                                <span className="text-gray-300">|</span>
                                                 <select
                                                     value={member.role}
                                                     onChange={(e) => handleRoleChange(member.id, e.target.value)}
                                                     disabled={!canManageTeam}
                                                     aria-label={`Role for ${member.employee.firstName} ${member.employee.lastName}`}
                                                     className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded border border-gray-200 cursor-pointer focus:outline-none focus:ring-1 focus:ring-primary-500 disabled:opacity-60 disabled:cursor-not-allowed ${member.role === 'manager' ? 'bg-primary-50 text-primary-700 border-primary-100' : 'bg-gray-50 text-gray-600 border-gray-200'}`}
                                                 >
                                                     <option value="member">Team Member</option>
                                                     <option value="lead">Team Lead</option>
                                                     <option value="manager">Project Manager</option>
                                                     <option value="viewer">Viewer</option>
                                                 </select>
                                            </div>

                                            {/* Workload Indicator */}
                                            <div className="mt-3 w-48">
                                                <div className="flex justify-between items-center mb-1">
                                                    <span className="text-[8px] font-black text-gray-400 uppercase tracking-widest">Workload</span>
                                                    <span className="text-[8px] font-black text-gray-900 uppercase">
                                                        {(() => {
                                                            const memberTasks = tasks.filter(t => t.assignedToId === member.employee.userId && t.status !== 'done');
                                                            const points = memberTasks.reduce((acc, t) => acc + (t.storyPoints || 0), 0);
                                                            return `${points} pts / ${memberTasks.length} issues`;
                                                        })()}
                                                    </span>
                                                </div>
                                                <div className="w-full bg-gray-100 h-1 rounded-full overflow-hidden">
                                                    <div
                                                        className={`h-full transition-all duration-500 ${(() => {
                                                            const memberTasks = tasks.filter(t => t.assignedToId === member.employee.userId && t.status !== 'done');
                                                            const points = memberTasks.reduce((acc, t) => acc + (t.storyPoints || 0), 0);
                                                            if (points > 20) return 'bg-rose-500';
                                                            if (points > 10) return 'bg-amber-500';
                                                            return 'bg-emerald-500';
                                                        })()}`}
                                                        style={{
                                                            width: `${(() => {
                                                                const memberTasks = tasks.filter(t => t.assignedToId === member.employee.userId && t.status !== 'done');
                                                                const points = memberTasks.reduce((acc, t) => acc + (t.storyPoints || 0), 0);
                                                                return Math.min(100, (points / 25) * 100);
                                                            })()}%`
                                                        }}
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                    {canManageTeam && (
                                        <button
                                            onClick={() => setMemberToDelete(member.id)}
                                            className="p-2 text-gray-300 hover:text-rose-500 hover:bg-rose-50 rounded transition-all opacity-0 group-hover:opacity-100"
                                            title="Remove from project"
                                        >
                                            <Trash2 size={16} />
                                        </button>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                {/* Right: Add Member */}
                < div className="space-y-6" >
                    {canManageTeam ? (
                    <div className="ent-card p-6 border-t-4 border-t-primary-600">
                        <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest mb-4 flex items-center gap-2">
                            <UserPlus size={14} className="text-primary-600" />
                            Add Member
                        </h3>

                        <div className="space-y-4">
                            {/* Bulk Assign by Team */}
                            <div className="p-3 bg-primary-50/50 border border-primary-100 rounded-md">
                                <label className="ent-label block mb-1 flex items-center gap-1.5">
                                    <UsersIcon size={11} className="text-primary-600" /> Assign Whole Team
                                </label>
                                <CustomSelect
                                    options={teams.map(t => ({ label: `${t.name} (${t._count?.members ?? 0})`, value: t.id }))}
                                    value={selectedTeam || ''}
                                    onChange={(val) => setSelectedTeam(val || null)}
                                    placeholder="Search or select a team..."
                                />
                                <button
                                    onClick={handleAssignTeam}
                                    disabled={!selectedTeam}
                                    className="w-full mt-2 px-4 py-2 bg-primary-600 text-white rounded-md text-[10px] font-black uppercase tracking-widest hover:bg-primary-700 transition-all disabled:bg-gray-300 disabled:cursor-not-allowed active:scale-95"
                                >
                                    Assign {selectedTeam ? 'Team' : 'Members'} to Project
                                </button>
                            </div>

                            <div className="relative my-2 text-center">
                                <span className="text-[10px] font-bold text-slate-400 bg-white px-2 z-10 relative uppercase tracking-widest">OR</span>
                                <hr className="absolute top-1/2 left-0 w-full -translate-y-1/2 border-slate-100" />
                            </div>

                            <div>
                                <label className="ent-label block mb-1">Assign Role</label>
                                <CustomSelect
                                    options={[
                                        { value: 'member', label: 'Team Member' },
                                        { value: 'lead', label: 'Team Lead' },
                                        { value: 'manager', label: 'Project Manager' }
                                    ]}
                                    value={roleToAssign}
                                    onChange={setRoleToAssign}
                                />
                            </div>

                            <div className="relative">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
                                <input
                                    type="text"
                                    className="ent-input pl-10"
                                    placeholder="SEARCH NAME..."
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                />
                            </div>

                            {/* Search Results */}
                            {(searchLoading || employees.length > 0) && (
                                <div className="border border-gray-100 rounded-lg overflow-hidden bg-white">
                                    {searchLoading && <div className="p-4 flex justify-center"><LoadingSpinner size="sm" /></div>}
                                    {!searchLoading && employees.map(emp => (
                                        <button
                                            key={emp.id}
                                            onClick={() => handleAddMember(emp.id)}
                                            className="w-full text-left p-3 hover:bg-gray-50 border-b border-gray-50 last:border-0 flex items-center justify-between group transition-colors"
                                        >
                                            <div>
                                                <p className="text-xs font-bold text-gray-900">{emp.firstName} {emp.lastName}</p>
                                                <p className="text-[9px] text-gray-400 uppercase tracking-widest">{emp.position?.title}</p>
                                            </div>
                                            <div className="bg-primary-50 text-primary-600 p-1 rounded opacity-0 group-hover:opacity-100 transition-opacity">
                                                <UserPlus size={12} />
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            )}

                            {!searchLoading && employees.length === 0 && search.length > 1 && (
                                <p className="text-[10px] text-gray-400 text-center italic">No matching employees found.</p>
                            )}
                        </div>
                    </div>
                    ) : (
                    <div className="ent-card p-6">
                        <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest mb-2 flex items-center gap-2">
                            <Shield size={14} className="text-primary-600" />
                            Team is read-only for your role
                        </h3>
                        <p className="text-[10px] text-gray-500 leading-relaxed">
                            Your project role cannot add, remove or change members. Ask a project manager to update the team.
                        </p>
                    </div>
                    )}

                    <div className="bg-blue-50 border border-blue-100 p-4 rounded-md">
                        <h4 className="text-xs font-black text-blue-800 uppercase tracking-widest mb-2 flex items-center gap-2">
                            <Shield size={12} /> Access Control
                        </h4>
                        <p className="text-[10px] text-blue-600 leading-relaxed">
                            Managers have full control over tasks, milestones, and settings. Members can view and edit tasks assigned to them.
                        </p>
                    </div>
                </div >
            </div >

            {/* Client Team (Portal Team) */}
            <div className="ent-card p-0 overflow-hidden max-w-6xl mx-auto mt-6">
                <div className="p-4 border-b border-gray-100 bg-gray-50 flex flex-wrap justify-between items-center gap-2">
                    <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-2">
                        <Building2 size={15} className="text-primary-600" />
                        Client Team ({clientMembers.length})
                    </h3>
                    {canManageTeam && project?.clientId && (
                        <button
                            type="button"
                            onClick={() => setInviteClientOpen(true)}
                            className="btn-secondary px-3 py-1.5 text-xs inline-flex items-center gap-1.5"
                        >
                            <UserPlus size={13} /> Invite New Client Member
                        </button>
                    )}
                </div>

                {!project?.clientId ? (
                    <div className="p-8 text-center text-gray-400 text-xs italic">
                        This project has no client linked, so client portal members cannot be added.
                    </div>
                ) : (
                    <>
                        {/* Grant access (team.edit only) */}
                        {canManageTeam && (
                        <div className="p-4 border-b border-gray-100 bg-white">
                            <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 md:items-end">
                                <div>
                                    <label className="ent-label block mb-1">Client team member</label>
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
                                <div>
                                    <label className="ent-label block mb-1">Role</label>
                                    <CustomSelect
                                        options={CLIENT_ROLE_OPTIONS}
                                        value={clientRoleToAssign}
                                        onChange={(value) => setClientRoleToAssign(value as ProjectClientMemberRole)}
                                        searchable={false}
                                    />
                                </div>
                                <button
                                    onClick={handleAddClientMember}
                                    disabled={!selectedClientMemberId || addingClientMember}
                                    className="px-4 py-2 bg-primary-600 text-white rounded-md text-[10px] font-black uppercase tracking-widest hover:bg-primary-700 transition-all disabled:bg-gray-300 disabled:cursor-not-allowed"
                                >
                                    {addingClientMember ? 'Adding...' : 'Add to Project'}
                                </button>
                            </div>

                            <div className="flex flex-wrap gap-x-4 gap-y-2 mt-3">
                                {CLIENT_FLAG_FIELDS.map((field) => (
                                    <label
                                        key={field.key}
                                        className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-gray-600 cursor-pointer"
                                    >
                                        <input
                                            type="checkbox"
                                            className="accent-primary-600 h-3.5 w-3.5"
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
                            <div className="p-8 text-center text-gray-400 text-xs italic">
                                No client team members have access to this project yet.
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="ent-table w-full">
                                    <thead>
                                        <tr>
                                            <th className="text-left pl-4">Member</th>
                                            <th>Role</th>
                                            {CLIENT_FLAG_FIELDS.map((field) => (
                                                <th key={field.key} className="text-center">
                                                    {field.label}
                                                </th>
                                            ))}
                                            <th className="text-right pr-4">Action</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {clientMembers.map((member) => (
                                            <tr key={member.id}>
                                                <td className="pl-4">
                                                    <div className="font-bold text-gray-900">
                                                        {member.clientTeamMember?.name || 'Client member'}
                                                    </div>
                                                    <div className="text-[10px] text-gray-400">
                                                        {member.clientTeamMember?.email || ''}
                                                    </div>
                                                </td>
                                                <td>
                                                    <select
                                                        value={member.role}
                                                        onChange={(e) =>
                                                            handleClientMemberRoleChange(member, e.target.value as ProjectClientMemberRole)
                                                        }
                                                        disabled={!canManageTeam || busyClientMemberId === member.id}
                                                        className="text-[9px] font-black uppercase tracking-widest px-2 py-1 rounded border border-gray-200 bg-white cursor-pointer focus:outline-none focus:ring-1 focus:ring-primary-500 disabled:opacity-50"
                                                        aria-label={`Role for ${member.clientTeamMember?.name || 'client member'}`}
                                                    >
                                                        {CLIENT_ROLE_OPTIONS.map((option) => (
                                                            <option key={option.value} value={option.value}>
                                                                {option.label}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </td>
                                                {CLIENT_FLAG_FIELDS.map((field) => (
                                                    <td key={field.key} className="text-center">
                                                        <input
                                                            type="checkbox"
                                                            className="accent-primary-600 h-3.5 w-3.5"
                                                            checked={member.flags[field.key]}
                                                            onChange={(e) =>
                                                                handleClientMemberFlagChange(member, field.key, e.target.checked)
                                                            }
                                                            disabled={!canManageTeam || busyClientMemberId === member.id}
                                                            aria-label={`${field.label} for ${member.clientTeamMember?.name || 'client member'}`}
                                                        />
                                                    </td>
                                                ))}
                                                <td className="text-right pr-4">
                                                    {canManageTeam && (
                                                        <button
                                                            onClick={() => handleRemoveClientMember(member)}
                                                            disabled={busyClientMemberId === member.id}
                                                            className="p-1.5 text-gray-300 hover:text-rose-500 hover:bg-rose-50 rounded transition-all disabled:opacity-50"
                                                            title="Remove from project"
                                                            aria-label={`Remove ${member.clientTeamMember?.name || 'client member'} from project`}
                                                        >
                                                            <Trash2 size={14} />
                                                        </button>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* Delete Confirmation Modal */}
            <ConfirmDialog
                isOpen={!!memberToDelete}
                onClose={() => setMemberToDelete(null)}
                onConfirm={confirmDelete}
                title="Remove Member?"
                message="Are you sure you want to remove this member from the project? They will lose access to all tasks and files immediately."
                confirmText="Remove Member"
                type="danger"
            />

            {/* Invite New Client Member Modal */}
            <Dialog
                isOpen={inviteClientOpen}
                onClose={() => setInviteClientOpen(false)}
                title="Invite New Client Member"
                maxWidth="md"
            >
                <form onSubmit={handleInviteAndAddClientMember} className="space-y-4">
                    <div>
                        <label htmlFor="staff-invite-client-name" className="ent-label">Full Name</label>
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
                    <div>
                        <label htmlFor="staff-invite-client-email" className="ent-label">Email Address</label>
                        <input
                            id="staff-invite-client-email"
                            type="email"
                            required
                            value={inviteClientEmail}
                            onChange={(e) => setInviteClientEmail(e.target.value)}
                            className="ent-input w-full"
                            placeholder="name@clientcompany.com"
                        />
                        <p className="text-[11px] text-slate-500 mt-1">
                            They will receive a one-time set-password link and immediately be attached to this project using the role &amp; permissions selected above.
                        </p>
                    </div>
                    <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                        <button type="button" onClick={() => setInviteClientOpen(false)} className="btn-secondary px-4 py-2 text-xs">
                            Cancel
                        </button>
                        <button type="submit" disabled={invitingClient} className="btn-primary px-4 py-2 text-xs">
                            {invitingClient ? 'Inviting...' : 'Invite & Add to Project'}
                        </button>
                    </div>
                </form>
            </Dialog>
        </>
    );
}

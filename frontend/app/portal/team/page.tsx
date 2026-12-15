'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Users,
  UserPlus,
  ShieldCheck,
  Trash2,
  Ban,
  CheckCircle2,
  Briefcase,
  Mail,
} from 'lucide-react';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { useTheme } from '@/context/ThemeContext';
import { getPortalActor } from '@/lib/portal-access';
import { formatDate } from '@/lib/format';
import {
  addProjectTeamRole,
  getMyTeam,
  getProjectTeamRoles,
  inviteTeamMember,
  removeProjectTeamRole,
  removeTeamMember,
  resendTeamInvite,
  updateProjectTeamRole,
  updateTeamMember,
  type ClientTeamMember,
  type ClientTeamMemberStatus,
  type ProjectClientMember,
  type ProjectClientMemberFlags,
  type ProjectClientMemberRole,
} from '@/lib/api/portal-team';

const ROLE_OPTIONS: { value: ProjectClientMemberRole; label: string }[] = [
  { value: 'manager', label: 'Manager' },
  { value: 'member', label: 'Member' },
  { value: 'viewer', label: 'Viewer' },
];

const STATUS_BADGE: Record<ClientTeamMemberStatus, string> = {
  invited: 'ent-badge ent-badge-warning',
  active: 'ent-badge ent-badge-success',
  disabled: 'ent-badge ent-badge-neutral',
};

const DEFAULT_FLAGS: ProjectClientMemberFlags = {
  canManageTasks: false,
  canReviewMilestones: false,
  canUploadDocuments: false,
  canComment: true,
  canViewBudget: false,
};

const FLAG_FIELDS: { key: keyof ProjectClientMemberFlags; label: string }[] = [
  { key: 'canManageTasks', label: 'Manage tasks' },
  { key: 'canReviewMilestones', label: 'Review milestones' },
  { key: 'canUploadDocuments', label: 'Upload documents' },
  { key: 'canComment', label: 'Comment' },
  { key: 'canViewBudget', label: 'View budget' },
];

interface PortalProjectOption {
  id: string;
  name: string;
}

export default function PortalTeamPage() {
  const router = useRouter();
  const toast = useToast();
  const { confirm } = useConfirm();
  const { theme } = useTheme();
  const isGlass = theme !== 'default';

  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [members, setMembers] = useState<ClientTeamMember[]>([]);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);

  // Invite form
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviting, setInviting] = useState(false);

  // Per-project access
  const [projects, setProjects] = useState<PortalProjectOption[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [projectRoles, setProjectRoles] = useState<ProjectClientMember[]>([]);
  const [projectRolesLoading, setProjectRolesLoading] = useState(false);
  const [assignMemberId, setAssignMemberId] = useState('');
  const [assignRole, setAssignRole] = useState<ProjectClientMemberRole>('member');
  const [assignFlags, setAssignFlags] = useState<ProjectClientMemberFlags>(DEFAULT_FLAGS);
  const [assigning, setAssigning] = useState(false);
  const [busyRoleId, setBusyRoleId] = useState<string | null>(null);

  useEffect(() => {
    const actor = getPortalActor();
    if (!actor || !actor.isMainClient) {
      setAllowed(false);
      router.replace('/portal/dashboard');
      return;
    }
    setAllowed(true);
    loadMembers();
    loadProjects();
  }, []);

  const loadMembers = async () => {
    try {
      setLoading(true);
      const team = await getMyTeam();
      setMembers(team || []);
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to load team');
    } finally {
      setLoading(false);
    }
  };

  const loadProjects = async () => {
    try {
      const { data } = await api.get('/portal/projects');
      const list: PortalProjectOption[] = (Array.isArray(data) ? data : []).map((p: any) => ({
        id: p.id,
        name: p.name,
      }));
      setProjects(list);
    } catch (error) {
      console.error('Failed to load portal projects', error);
    }
  };

  const loadProjectRoles = async (projectId: string) => {
    if (!projectId) {
      setProjectRoles([]);
      return;
    }
    try {
      setProjectRolesLoading(true);
      const rows = await getProjectTeamRoles(projectId);
      setProjectRoles(rows || []);
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to load project access');
      setProjectRoles([]);
    } finally {
      setProjectRolesLoading(false);
    }
  };

  const handleSelectProject = (projectId: string) => {
    setSelectedProjectId(projectId);
    setAssignMemberId('');
    setAssignRole('member');
    setAssignFlags(DEFAULT_FLAGS);
    loadProjectRoles(projectId);
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteName.trim() || !inviteEmail.trim()) return;

    try {
      setInviting(true);
      await inviteTeamMember({ name: inviteName.trim(), email: inviteEmail.trim() });
      toast.success('Invitation sent');
      setInviteName('');
      setInviteEmail('');
      loadMembers();
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to invite member');
    } finally {
      setInviting(false);
    }
  };

  const handleResendInvite = async (member: ClientTeamMember) => {
    try {
      setBusyMemberId(member.id);
      const result = await resendTeamInvite(member.id);
      toast.success(result?.message || `Invite resent to ${member.email}`);
      loadMembers();
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to resend invite');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleToggleStatus = async (member: ClientTeamMember) => {
    const nextStatus: Exclude<ClientTeamMemberStatus, 'invited'> =
      member.status === 'disabled' ? 'active' : 'disabled';

    if (nextStatus === 'disabled') {
      const ok = await confirm({
        title: 'Disable member',
        message: `${member.name} portal me login nahi kar payega. Continue?`,
        type: 'warning',
        confirmText: 'Disable',
      });
      if (!ok) return;
    }

    try {
      setBusyMemberId(member.id);
      await updateTeamMember(member.id, { status: nextStatus });
      toast.success(nextStatus === 'active' ? 'Member enabled' : 'Member disabled');
      loadMembers();
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to update member');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleDeleteMember = async (member: ClientTeamMember) => {
    const ok = await confirm({
      title: 'Remove member',
      message: `Remove ${member.name} from your portal team? This cannot be undone.`,
      type: 'danger',
      confirmText: 'Remove',
    });
    if (!ok) return;

    try {
      setBusyMemberId(member.id);
      await removeTeamMember(member.id);
      toast.success('Member removed');
      loadMembers();
      if (selectedProjectId) loadProjectRoles(selectedProjectId);
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to remove member');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleAssignRole = async () => {
    if (!selectedProjectId || !assignMemberId) return;

    try {
      setAssigning(true);
      await addProjectTeamRole(selectedProjectId, {
        clientTeamMemberId: assignMemberId,
        role: assignRole,
        ...assignFlags,
      });
      toast.success('Project access granted');
      setAssignMemberId('');
      setAssignFlags(DEFAULT_FLAGS);
      loadProjectRoles(selectedProjectId);
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to grant project access');
    } finally {
      setAssigning(false);
    }
  };

  const handleRoleFlagChange = async (
    role: ProjectClientMember,
    flag: keyof ProjectClientMemberFlags,
    value: boolean
  ) => {
    try {
      setBusyRoleId(role.id);
      const updated = await updateProjectTeamRole(selectedProjectId, role.id, { [flag]: value });
      setProjectRoles((prev) => prev.map((row) => (row.id === role.id ? updated : row)));
      toast.success('Access updated');
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to update access');
    } finally {
      setBusyRoleId(null);
    }
  };

  const handleRoleChange = async (role: ProjectClientMember, value: ProjectClientMemberRole) => {
    try {
      setBusyRoleId(role.id);
      const updated = await updateProjectTeamRole(selectedProjectId, role.id, { role: value });
      setProjectRoles((prev) => prev.map((row) => (row.id === role.id ? updated : row)));
      toast.success('Role updated');
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to update role');
    } finally {
      setBusyRoleId(null);
    }
  };

  const handleRemoveRole = async (role: ProjectClientMember) => {
    const ok = await confirm({
      title: 'Remove project access',
      message: `${role.clientTeamMember?.name || 'This member'} will lose access to this project.`,
      type: 'danger',
      confirmText: 'Remove',
    });
    if (!ok) return;

    try {
      setBusyRoleId(role.id);
      await removeProjectTeamRole(selectedProjectId, role.id);
      toast.success('Project access removed');
      loadProjectRoles(selectedProjectId);
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to remove project access');
    } finally {
      setBusyRoleId(null);
    }
  };

  // Only active members can be granted project access (invited/disabled backend par reject honge).
  const assignableMembers = useMemo(
    () => members.filter((member) => member.status === 'active'),
    [members]
  );

  const roleMembersNotAssigned = useMemo(() => {
    const assigned = new Set(projectRoles.map((row) => row.clientTeamMemberId));
    return assignableMembers.filter((member) => !assigned.has(member.id));
  }, [assignableMembers, projectRoles]);

  if (allowed === null || (allowed && loading && members.length === 0)) {
    return (
      <div className="h-[60vh] flex items-center justify-center">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (!allowed) return null;

  return (
    <div className={`animate-fade-in space-y-6${isGlass ? ' portal-page' : ''}`}>
      <PageHeader
        title="Team"
        subtitle="Invite your colleagues to the portal and control their project access."
        icon={Users}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Team list */}
        <div className="lg:col-span-2 ent-card overflow-hidden">
          <div className="p-4 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
            <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest flex items-center gap-2">
              <Users size={14} className="text-primary-600" />
              Portal Team ({members.length})
            </h3>
          </div>

          <div className="divide-y divide-gray-100">
            {members.length === 0 ? (
              <div className="p-10 text-center text-gray-400 text-xs italic">
                No team members yet. Invite your first colleague to collaborate on projects.
              </div>
            ) : (
              members.map((member) => (
                <div
                  key={member.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-gray-50 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-md bg-white border border-gray-200 text-gray-700 font-black text-sm flex items-center justify-center shadow-sm shrink-0">
                      {member.name?.charAt(0)?.toUpperCase() || 'M'}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-gray-900 truncate">{member.name}</p>
                      <p className="text-[10px] font-bold text-gray-400 truncate">{member.email}</p>
                      <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                        <span className={STATUS_BADGE[member.status] || 'ent-badge ent-badge-neutral'}>
                          {member.status}
                        </span>
                        <span className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">
                          Last login: {member.lastLogin ? formatDate(member.lastLogin) : 'Never'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {member.status === 'invited' && (
                      <button
                        onClick={() => handleResendInvite(member)}
                        disabled={busyMemberId === member.id}
                        className="px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-widest border bg-white text-primary-700 border-primary-200 hover:bg-primary-50 transition-all flex items-center gap-1.5 disabled:opacity-50"
                        title="Resend invite"
                        aria-label={`Resend invite to ${member.name}`}
                      >
                        <Mail size={12} /> Resend
                      </button>
                    )}
                    {member.status !== 'invited' && (
                      <button
                        onClick={() => handleToggleStatus(member)}
                        disabled={busyMemberId === member.id}
                        className={`px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-widest border transition-all flex items-center gap-1.5 disabled:opacity-50 ${member.status === 'disabled'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-100 hover:bg-emerald-100'
                            : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                          }`}
                      >
                        {member.status === 'disabled' ? <CheckCircle2 size={12} /> : <Ban size={12} />}
                        {member.status === 'disabled' ? 'Enable' : 'Disable'}
                      </button>
                    )}
                    <button
                      onClick={() => handleDeleteMember(member)}
                      disabled={busyMemberId === member.id}
                      className="p-2 text-gray-300 hover:text-rose-500 hover:bg-rose-50 rounded transition-all disabled:opacity-50"
                      title="Remove member"
                      aria-label={`Remove ${member.name}`}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Invite */}
        <div className="ent-card p-6 border-t-4 border-t-primary-600 h-fit">
          <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest mb-4 flex items-center gap-2">
            <UserPlus size={14} className="text-primary-600" />
            Invite Member
          </h3>

          <form onSubmit={handleInvite} className="space-y-4">
            <div>
              <label className="ent-label block mb-1" htmlFor="portal-team-invite-name">
                Name
              </label>
              <input
                id="portal-team-invite-name"
                type="text"
                className="ent-input w-full"
                placeholder="e.g. Priya Sharma"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                maxLength={200}
                required
              />
            </div>
            <div>
              <label className="ent-label block mb-1" htmlFor="portal-team-invite-email">
                Email
              </label>
              <input
                id="portal-team-invite-email"
                type="email"
                className="ent-input w-full"
                placeholder="name@company.com"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                required
              />
            </div>
            <button
              type="submit"
              disabled={inviting || !inviteName.trim() || !inviteEmail.trim()}
              className="w-full px-4 py-2 bg-primary-600 text-white rounded-md text-[10px] font-black uppercase tracking-widest hover:bg-primary-700 transition-all disabled:bg-gray-300 disabled:cursor-not-allowed"
            >
              {inviting ? 'Sending...' : 'Send Invite'}
            </button>
          </form>

          <p className="text-[10px] text-gray-500 leading-relaxed mt-4">
            An invite email with a temporary password goes out. Members can log in to the portal,
            see only the projects you grant, and act within their project role flags.
          </p>
        </div>
      </div>

      {/* Per-project access */}
      <div className="ent-card p-6">
        <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest mb-4 flex items-center gap-2">
          <ShieldCheck size={14} className="text-primary-600" />
          Project Access
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-1">
            <label className="ent-label block mb-1">Project</label>
            <CustomSelect
              options={projects.map((project) => ({ value: project.id, label: project.name }))}
              value={selectedProjectId}
              onChange={handleSelectProject}
              placeholder="Select a project..."
            />
          </div>

          <div className="md:col-span-2">
            <label className="ent-label block mb-1">Grant access</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <CustomSelect
                options={roleMembersNotAssigned.map((member) => ({
                  value: member.id,
                  label: member.name,
                  description: member.email,
                }))}
                value={assignMemberId}
                onChange={setAssignMemberId}
                placeholder={selectedProjectId ? 'Select member...' : 'Select a project first'}
                disabled={!selectedProjectId}
              />
              <CustomSelect
                options={ROLE_OPTIONS}
                value={assignRole}
                onChange={(value) => setAssignRole(value as ProjectClientMemberRole)}
                placeholder="Role"
                disabled={!selectedProjectId}
                searchable={false}
              />
            </div>

            <div className="flex flex-wrap gap-x-4 gap-y-2 mt-3">
              {FLAG_FIELDS.map((field) => (
                <label
                  key={field.key}
                  className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-gray-600 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    className="accent-primary-600 h-3.5 w-3.5"
                    checked={assignFlags[field.key]}
                    onChange={(e) =>
                      setAssignFlags((prev) => ({ ...prev, [field.key]: e.target.checked }))
                    }
                    disabled={!selectedProjectId}
                  />
                  {field.label}
                </label>
              ))}
            </div>

            <button
              onClick={handleAssignRole}
              disabled={!selectedProjectId || !assignMemberId || assigning}
              className="mt-3 px-4 py-2 bg-primary-600 text-white rounded-md text-[10px] font-black uppercase tracking-widest hover:bg-primary-700 transition-all disabled:bg-gray-300 disabled:cursor-not-allowed"
            >
              {assigning ? 'Granting...' : 'Grant Project Access'}
            </button>
          </div>
        </div>

        <div className="mt-6 border-t border-gray-100 pt-5">
          {!selectedProjectId ? (
            <div className="p-8 text-center text-gray-400 text-xs italic flex flex-col items-center gap-2">
              <Briefcase size={18} className="text-gray-300" />
              Select a project to see and manage its client team access.
            </div>
          ) : projectRolesLoading ? (
            <div className="p-8 flex justify-center">
              <LoadingSpinner />
            </div>
          ) : projectRoles.length === 0 ? (
            <div className="p-8 text-center text-gray-400 text-xs italic">
              No client team members have access to this project yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="ent-table w-full">
                <thead>
                  <tr>
                    <th className="text-left">Member</th>
                    <th>Role</th>
                    {FLAG_FIELDS.map((field) => (
                      <th key={field.key} className="text-center">
                        {field.label}
                      </th>
                    ))}
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {projectRoles.map((role) => (
                    <tr key={role.id}>
                      <td>
                        <div className="font-bold text-gray-900">
                          {role.clientTeamMember?.name || 'Member'}
                        </div>
                        <div className="text-[10px] text-gray-400">
                          {role.clientTeamMember?.email || ''}
                        </div>
                      </td>
                      <td>
                        <select
                          value={role.role}
                          onChange={(e) =>
                            handleRoleChange(role, e.target.value as ProjectClientMemberRole)
                          }
                          disabled={busyRoleId === role.id}
                          className="text-[9px] font-black uppercase tracking-widest px-2 py-1 rounded border border-gray-200 bg-white cursor-pointer focus:outline-none focus:ring-1 focus:ring-primary-500 disabled:opacity-50"
                          aria-label={`Role for ${role.clientTeamMember?.name || 'member'}`}
                        >
                          {ROLE_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      {FLAG_FIELDS.map((field) => (
                        <td key={field.key} className="text-center">
                          <input
                            type="checkbox"
                            className="accent-primary-600 h-3.5 w-3.5"
                            checked={role.flags[field.key]}
                            onChange={(e) => handleRoleFlagChange(role, field.key, e.target.checked)}
                            disabled={busyRoleId === role.id}
                            aria-label={`${field.label} for ${role.clientTeamMember?.name || 'member'}`}
                          />
                        </td>
                      ))}
                      <td className="text-right">
                        <button
                          onClick={() => handleRemoveRole(role)}
                          disabled={busyRoleId === role.id}
                          className="p-1.5 text-gray-300 hover:text-rose-500 hover:bg-rose-50 rounded transition-all disabled:opacity-50"
                          title="Remove project access"
                          aria-label={`Remove project access for ${role.clientTeamMember?.name || 'member'}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

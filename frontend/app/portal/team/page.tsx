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
  Pencil,
  Eye,
  EyeOff,
} from 'lucide-react';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { EmptyState } from '@/components/ui/EmptyState';
import { Button } from '@/components/ui/Button';
import {
  MobileCard,
  MobileCardActions,
  MobileCardField,
  MobileCardFields,
  MobileCardHeader,
  MobileCardList,
} from '@/components/ui/MobileCardList';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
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
  ROLE_PRESET_FLAGS,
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

const STATUS_LABEL: Record<ClientTeamMemberStatus, string> = {
  invited: 'Invited',
  active: 'Active',
  disabled: 'Disabled',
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

  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [members, setMembers] = useState<ClientTeamMember[]>([]);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);

  // Invite form
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteMode, setInviteMode] = useState<'invite' | 'direct'>('invite');
  const [invitePassword, setInvitePassword] = useState('');
  const [inviteConfirmPassword, setInviteConfirmPassword] = useState('');
  const [showInvitePassword, setShowInvitePassword] = useState(false);
  const [inviting, setInviting] = useState(false);

  // Edit member name modal
  const [editingMember, setEditingMember] = useState<ClientTeamMember | null>(null);
  const [editName, setEditName] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadMembers = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const team = await getMyTeam();
      setMembers(Array.isArray(team) ? team : []);
    } catch (error: any) {
      const msg = error?.response?.data?.error || 'Failed to load team';
      setLoadError(msg);
      toast.error(msg);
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
      setProjectRoles(Array.isArray(rows) ? rows : []);
    } catch (error: any) {
      toast.error(error?.response?.data?.error || 'Failed to load project access');
      setProjectRoles([]);
    } finally {
      setProjectRolesLoading(false);
    }
  };

  const handleSelectProject = (projectId: string) => {
    setSelectedProjectId(projectId);
    setAssignMemberId('');
    setAssignRole('member');
    setAssignFlags({ ...ROLE_PRESET_FLAGS.member });
    loadProjectRoles(projectId);
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteName.trim() || !inviteEmail.trim()) return;
    if (inviteMode === 'direct') {
      if (
        invitePassword.length < 8 ||
        !/[a-zA-Z]/.test(invitePassword) ||
        !/\d/.test(invitePassword)
      ) {
        toast.error('Password must be at least 8 characters with letters and numbers');
        return;
      }
      if (invitePassword !== inviteConfirmPassword) {
        toast.error('Passwords do not match');
        return;
      }
    }

    try {
      setInviting(true);
      await inviteTeamMember({
        name: inviteName.trim(),
        email: inviteEmail.trim(),
        mode: inviteMode,
        ...(inviteMode === 'direct' ? { password: invitePassword } : {}),
      });
      toast.success(
        inviteMode === 'direct'
          ? 'Member profile created directly (active immediately)'
          : 'Invitation sent',
      );
      setInviteName('');
      setInviteEmail('');
      setInvitePassword('');
      setInviteConfirmPassword('');
      loadMembers();
    } catch (error: any) {
      toast.error(error?.response?.data?.error || 'Failed to add member');
    } finally {
      setInviting(false);
    }
  };

  const openEditMember = (member: ClientTeamMember) => {
    setEditingMember(member);
    setEditName(member.name || '');
  };

  const handleSaveEditMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember) return;
    const trimmed = editName.trim();
    if (!trimmed) {
      toast.error('Name is required');
      return;
    }
    try {
      setSavingEdit(true);
      const updated = await updateTeamMember(editingMember.id, { name: trimmed });
      setMembers((prev) => prev.map((m) => (m.id === editingMember.id ? { ...m, ...updated, name: updated?.name || trimmed } : m)));
      toast.success('Member updated');
      setEditingMember(null);
      if (selectedProjectId) loadProjectRoles(selectedProjectId);
    } catch (error: any) {
      toast.error(error?.response?.data?.error || 'Failed to update member name');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleResendInvite = async (member: ClientTeamMember) => {
    try {
      setBusyMemberId(member.id);
      const result = await resendTeamInvite(member.id);
      toast.success(result?.message || `Invite resent to ${member.email}`);
      loadMembers();
    } catch (error: any) {
      toast.error(error?.response?.data?.error || 'Failed to resend invite');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleToggleStatus = async (member: ClientTeamMember) => {
    if (member.status === 'invited') return;

    const nextStatus: Exclude<ClientTeamMemberStatus, 'invited'> =
      member.status === 'disabled' ? 'active' : 'disabled';

    if (nextStatus === 'disabled') {
      const ok = await confirm({
        title: 'Disable member',
        message: `${member.name} will no longer be able to sign in to the portal. Continue?`,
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
      toast.error(error?.response?.data?.error || 'Failed to update member');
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
      toast.error(error?.response?.data?.error || 'Failed to remove member');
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
      toast.error(error?.response?.data?.error || 'Failed to grant project access');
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
      toast.error(error?.response?.data?.error || 'Failed to update access');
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
      toast.error(error?.response?.data?.error || 'Failed to update role');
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
      toast.error(error?.response?.data?.error || 'Failed to remove project access');
    } finally {
      setBusyRoleId(null);
    }
  };

  // Both active and invited members can be pre-assigned to projects (only disabled are excluded).
  const assignableMembers = useMemo(
    () => members.filter((member) => member.status !== 'disabled'),
    [members]
  );

  const roleMembersNotAssigned = useMemo(() => {
    const assigned = new Set(projectRoles.map((row) => row.clientTeamMemberId));
    return assignableMembers.filter((member) => !assigned.has(member.id));
  }, [assignableMembers, projectRoles]);

  if (allowed === null || (allowed && loading && members.length === 0 && !loadError)) {
    return (
      <div className="h-[60vh] flex items-center justify-center">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (!allowed) return null;

  return (
    <div className="portal-page animate-fade-in space-y-6 min-w-0">
      <PageHeader
        title="Team"
        subtitle="Invite your colleagues to the portal and manage their project access."
        icon={Users}
      />

      {loadError && members.length === 0 ? (
        <ErrorState title="Couldn't load team" message={loadError} onRetry={loadMembers} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Team list */}
          <div className="lg:col-span-2 ent-card overflow-hidden min-w-0">
            <div className="px-4 py-3.5 border-b border-slate-100 bg-slate-50/70 flex justify-between items-center gap-2">
              <h2 className="text-[13px] font-semibold text-slate-900 flex items-center gap-2">
                <Users size={15} className="text-primary-600 shrink-0" aria-hidden="true" />
                Portal Team ({members.length})
              </h2>
            </div>

            {members.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={Users}
                  title="No team members yet"
                  description="Invite your first colleague to collaborate on projects."
                  className="border-0 shadow-none py-6"
                />
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {members.map((member) => (
                  <div
                    key={member.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60 transition-colors min-w-0"
                  >
                    <div className="flex items-start sm:items-center gap-3 min-w-0">
                      <div
                        className="w-10 h-10 rounded-lg bg-primary-50 border border-primary-100 text-primary-700 font-semibold text-sm flex items-center justify-center shrink-0"
                        aria-hidden="true"
                      >
                        {member.name?.charAt(0)?.toUpperCase() || 'M'}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[13.5px] font-semibold text-slate-900 break-words">
                          {member.name}
                        </p>
                        <p className="text-[12px] text-slate-500 break-all">{member.email}</p>
                        <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                          <span className={STATUS_BADGE[member.status] || 'ent-badge ent-badge-neutral'}>
                            {STATUS_LABEL[member.status] || member.status}
                          </span>
                          <span className="text-[11px] font-normal text-slate-500">
                            Last login: {member.lastLogin ? formatDate(member.lastLogin) : 'Never'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditMember(member)}
                        disabled={busyMemberId === member.id}
                        className="px-2.5 py-1.5 rounded-lg text-[12px] font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                        aria-label={`Edit ${member.name}`}
                      >
                        <Pencil size={13} aria-hidden="true" />
                        Edit
                      </button>
                      {member.status === 'invited' && (
                        <button
                          type="button"
                          onClick={() => handleResendInvite(member)}
                          disabled={busyMemberId === member.id}
                          className="px-2.5 py-1.5 rounded-lg text-[12px] font-medium border border-primary-200 bg-white text-primary-700 hover:bg-primary-50 transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                          aria-label={`Resend invite to ${member.name}`}
                        >
                          <Mail size={13} aria-hidden="true" />
                          Resend
                        </button>
                      )}
                      {member.status !== 'invited' && (
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(member)}
                          disabled={busyMemberId === member.id}
                          className={`px-2.5 py-1.5 rounded-lg text-[12px] font-medium border transition-colors inline-flex items-center gap-1.5 disabled:opacity-50 ${
                            member.status === 'disabled'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {member.status === 'disabled' ? (
                            <CheckCircle2 size={13} aria-hidden="true" />
                          ) : (
                            <Ban size={13} aria-hidden="true" />
                          )}
                          {member.status === 'disabled' ? 'Enable' : 'Disable'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteMember(member)}
                        disabled={busyMemberId === member.id}
                        className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors disabled:opacity-50"
                        title="Remove member"
                        aria-label={`Remove ${member.name}`}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Add / Invite Member */}
          <div className="ent-card p-5 border-t-2 border-t-primary-600 h-fit min-w-0">
            <h2 className="text-[13px] font-semibold text-slate-900 mb-3 flex items-center gap-2">
              <UserPlus size={15} className="text-primary-600 shrink-0" aria-hidden="true" />
              {inviteMode === 'direct' ? 'Create Team Member' : 'Invite Member'}
            </h2>

            <div className="flex rounded-[10px] border border-slate-900/[0.08] p-1 bg-slate-100/80 gap-1 mb-4">
              <button
                type="button"
                onClick={() => setInviteMode('invite')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  inviteMode === 'invite'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Invite Email
              </button>
              <button
                type="button"
                onClick={() => setInviteMode('direct')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  inviteMode === 'direct'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Direct Profile
              </button>
            </div>

            <form onSubmit={handleInvite} className="space-y-4">
              <div className="ent-form-group">
                <label className="ent-label" htmlFor="portal-team-invite-name">
                  Full name
                </label>
                <input
                  id="portal-team-invite-name"
                  type="text"
                  className="ent-input"
                  placeholder="e.g. Priya Sharma"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  maxLength={200}
                  required
                />
              </div>
              <div className="ent-form-group">
                <label className="ent-label" htmlFor="portal-team-invite-email">
                  Email address
                </label>
                <input
                  id="portal-team-invite-email"
                  type="email"
                  className="ent-input"
                  placeholder="name@company.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  required
                />
              </div>

              {inviteMode === 'direct' && (
                <>
                  <div className="ent-form-group">
                    <label className="ent-label" htmlFor="portal-team-direct-password">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        id="portal-team-direct-password"
                        type={showInvitePassword ? 'text' : 'password'}
                        className="ent-input pr-9"
                        placeholder="Min 8 chars, letters + numbers"
                        value={invitePassword}
                        onChange={(e) => setInvitePassword(e.target.value)}
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowInvitePassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        aria-label={showInvitePassword ? 'Hide password' : 'Show password'}
                      >
                        {showInvitePassword ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </div>
                  </div>
                  <div className="ent-form-group">
                    <label className="ent-label" htmlFor="portal-team-direct-confirm">
                      Confirm password
                    </label>
                    <input
                      id="portal-team-direct-confirm"
                      type={showInvitePassword ? 'text' : 'password'}
                      className="ent-input"
                      placeholder="Re-enter password"
                      value={inviteConfirmPassword}
                      onChange={(e) => setInviteConfirmPassword(e.target.value)}
                      required
                    />
                  </div>
                </>
              )}

              <Button
                type="submit"
                isLoading={inviting}
                disabled={
                  inviting ||
                  !inviteName.trim() ||
                  !inviteEmail.trim() ||
                  (inviteMode === 'direct' && (!invitePassword || !inviteConfirmPassword))
                }
                className="w-full"
              >
                {inviting
                  ? inviteMode === 'direct'
                    ? 'Creating...'
                    : 'Sending...'
                  : inviteMode === 'direct'
                    ? 'Create Active Member'
                    : 'Send Invite'}
              </Button>
            </form>

            <p className="text-[12px] text-slate-500 leading-relaxed mt-4">
              {inviteMode === 'direct'
                ? 'Creates an active profile immediately so they can sign in with this password right away.'
                : 'An invite email with a one-time set-password link will be sent. Once invited, members can be pre-assigned to projects and will only see what you grant.'}
            </p>
          </div>
        </div>
      )}

      {/* Per-project access */}
      <div className="ent-card p-5 min-w-0">
        <h2 className="text-[13px] font-semibold text-slate-900 mb-4 flex items-center gap-2">
          <ShieldCheck size={15} className="text-primary-600 shrink-0" aria-hidden="true" />
          Project Access
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-1 space-y-1.5">
            <label htmlFor="portal-team-project-select" className="ent-label">
              Project
            </label>
            <CustomSelect
              options={projects.map((project) => ({ value: project.id, label: project.name }))}
              value={selectedProjectId}
              onChange={handleSelectProject}
              placeholder="Select a project..."
            />
          </div>

          <div className="md:col-span-2 space-y-3 min-w-0">
            <span className="ent-label">Grant access</span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <CustomSelect
                options={roleMembersNotAssigned.map((member) => ({
                  value: member.id,
                  label: member.status === 'invited' ? `${member.name} (Invited)` : member.name,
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
                onChange={(value) => {
                  const nextRole = value as ProjectClientMemberRole;
                  setAssignRole(nextRole);
                  setAssignFlags({ ...ROLE_PRESET_FLAGS[nextRole] });
                }}
                placeholder="Role"
                disabled={!selectedProjectId}
                searchable={false}
              />
            </div>

            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {FLAG_FIELDS.map((field) => (
                <label
                  key={field.key}
                  className="inline-flex items-center gap-2 text-[12px] font-medium text-slate-700 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    className="accent-primary-600 h-4 w-4 rounded"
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

            <Button
              type="button"
              onClick={handleAssignRole}
              isLoading={assigning}
              disabled={!selectedProjectId || !assignMemberId || assigning}
            >
              {assigning ? 'Granting...' : 'Grant Project Access'}
            </Button>
          </div>
        </div>

        <div className="mt-6 border-t border-slate-100 pt-5">
          {!selectedProjectId ? (
            <div className="p-8 text-center text-slate-500 text-[13px] flex flex-col items-center gap-2">
              <Briefcase size={20} className="text-slate-300" aria-hidden="true" />
              Select a project to view and manage client team access.
            </div>
          ) : projectRolesLoading ? (
            <div className="p-8 flex justify-center">
              <LoadingSpinner />
            </div>
          ) : projectRoles.length === 0 ? (
            <div className="p-8 text-center text-slate-500 text-[13px]">
              No client team members have access to this project yet.
            </div>
          ) : (
            <>
              <div className="ent-table-container hidden md:block">
                <table className="ent-table w-full">
                  <caption className="sr-only">Project team access</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="text-left">Member</th>
                      <th scope="col" className="text-left">Role</th>
                      {FLAG_FIELDS.map((field) => (
                        <th key={field.key} scope="col" className="text-center">
                          {field.label}
                        </th>
                      ))}
                      <th scope="col" className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {projectRoles.map((role) => (
                      <tr key={role.id}>
                        <td>
                          <div className="font-semibold text-slate-900 text-[13px]">
                            {role.clientTeamMember?.name || 'Member'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {role.clientTeamMember?.email || ''}
                            {role.clientTeamMember?.status === 'invited' && ' · Invited'}
                          </div>
                        </td>
                        <td>
                          <CustomSelect
                            searchable={false}
                            portal
                            value={role.role}
                            onChange={(val) =>
                              handleRoleChange(role, val as ProjectClientMemberRole)
                            }
                            disabled={busyRoleId === role.id}
                            className="min-w-[115px]"
                            ariaLabel={`Role for ${role.clientTeamMember?.name || 'member'}`}
                            options={ROLE_OPTIONS.map((option) => ({
                              label: option.label,
                              value: option.value,
                            }))}
                          />
                        </td>
                        {FLAG_FIELDS.map((field) => (
                          <td key={field.key} className="text-center">
                            <input
                              type="checkbox"
                              className="accent-primary-600 h-4 w-4 rounded"
                              checked={role.flags[field.key]}
                              onChange={(e) =>
                                handleRoleFlagChange(role, field.key, e.target.checked)
                              }
                              disabled={busyRoleId === role.id}
                              aria-label={`${field.label} for ${role.clientTeamMember?.name || 'member'}`}
                            />
                          </td>
                        ))}
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() => handleRemoveRole(role)}
                            disabled={busyRoleId === role.id}
                            className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors disabled:opacity-50"
                            title="Remove project access"
                            aria-label={`Remove project access for ${role.clientTeamMember?.name || 'member'}`}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <MobileCardList label="Project team access">
                {projectRoles.map((role) => (
                  <MobileCard key={role.id} className="px-0">
                    <MobileCardHeader
                      primary={role.clientTeamMember?.name || 'Member'}
                      secondary={`${role.clientTeamMember?.email || ''}${
                        role.clientTeamMember?.status === 'invited' ? ' · Invited' : ''
                      }`}
                      right={
                        <CustomSelect
                          searchable={false}
                          portal
                          value={role.role}
                          onChange={(val) =>
                            handleRoleChange(role, val as ProjectClientMemberRole)
                          }
                          disabled={busyRoleId === role.id}
                          className="min-w-[115px]"
                          ariaLabel={`Role for ${role.clientTeamMember?.name || 'member'}`}
                          options={ROLE_OPTIONS.map((option) => ({
                            label: option.label,
                            value: option.value,
                          }))}
                        />
                      }
                    />
                    <MobileCardFields>
                      <MobileCardField
                        label="Permissions"
                        className="col-span-2"
                        value={
                          <div className="flex flex-wrap gap-x-4 gap-y-2 mt-1">
                            {FLAG_FIELDS.map((field) => (
                              <label
                                key={field.key}
                                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-700"
                              >
                                <input
                                  type="checkbox"
                                  className="accent-primary-600 h-4 w-4 rounded"
                                  checked={role.flags[field.key]}
                                  onChange={(e) =>
                                    handleRoleFlagChange(role, field.key, e.target.checked)
                                  }
                                  disabled={busyRoleId === role.id}
                                  aria-label={`${field.label} for ${role.clientTeamMember?.name || 'member'}`}
                                />
                                {field.label}
                              </label>
                            ))}
                          </div>
                        }
                      />
                    </MobileCardFields>
                    <MobileCardActions>
                      <button
                        type="button"
                        onClick={() => handleRemoveRole(role)}
                        disabled={busyRoleId === role.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 text-[12px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 size={13} aria-hidden="true" />
                        Remove access
                      </button>
                    </MobileCardActions>
                  </MobileCard>
                ))}
              </MobileCardList>
            </>
          )}
        </div>
      </div>

      {/* Edit member name modal */}
      <Dialog
        isOpen={Boolean(editingMember)}
        onClose={() => setEditingMember(null)}
        title="Edit team member"
        maxWidth="sm"
      >
        <form onSubmit={handleSaveEditMember} className="space-y-4">
          <div className="ent-form-group">
            <label htmlFor="portal-team-edit-name" className="ent-label">
              Full name
            </label>
            <input
              id="portal-team-edit-name"
              type="text"
              className="ent-input"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              maxLength={200}
              required
            />
          </div>
          {editingMember && (
            <p className="text-[12px] text-slate-500 break-all">
              Email: <span className="font-medium text-slate-700">{editingMember.email}</span>
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEditingMember(null)}
              disabled={savingEdit}
            >
              Cancel
            </Button>
            <Button type="submit" isLoading={savingEdit} disabled={savingEdit || !editName.trim()}>
              {savingEdit ? 'Saving...' : 'Save changes'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

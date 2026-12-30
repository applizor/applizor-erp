import api from '../api';

/**
 * Client Portal Team API (Portal Team feature, plan P6).
 *
 * Staff side endpoints verified against `backend/src/controllers/client-team.controller.ts`
 * and `backend/src/controllers/project.controller.ts` (P5):
 *   GET/POST `/clients/:id/team`, PUT/DELETE `/clients/:id/team/:memberId`
 *   GET/POST `/projects/:id/client-members`, PUT/DELETE `/projects/:id/client-members/:memberId`
 *
 * Portal side (`/portal/team*`) backend `portal-team.controller.ts` ka contract hai
 * (plan P5/P6). Woh abhi mount ho raha hai — isliye saare portal paths sirf isi file me
 * hain taaki backend shape confirm hone par ek hi jagah adjust karni pade.
 */

export type ClientTeamMemberStatus = 'invited' | 'active' | 'disabled';
export type ProjectClientMemberRole = 'manager' | 'member' | 'viewer';

export interface ClientTeamMember {
  id: string;
  companyId?: string;
  clientId?: string;
  name: string;
  email: string;
  status: ClientTeamMemberStatus;
  invitedBy?: string | null;
  lastLogin?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface ProjectClientMemberFlags {
  canManageTasks: boolean;
  canReviewMilestones: boolean;
  canUploadDocuments: boolean;
  canComment: boolean;
  canViewBudget: boolean;
}

export interface ProjectClientMember {
  id: string;
  projectId: string;
  clientTeamMemberId: string;
  role: ProjectClientMemberRole;
  joinedAt: string;
  flags: ProjectClientMemberFlags;
  clientTeamMember?: Pick<ClientTeamMember, 'id' | 'name' | 'email' | 'status'>;
}

export const ROLE_PRESET_FLAGS: Record<ProjectClientMemberRole, ProjectClientMemberFlags> = {
  manager: {
    canManageTasks: true,
    canReviewMilestones: true,
    canUploadDocuments: true,
    canComment: true,
    canViewBudget: true,
  },
  member: {
    canManageTasks: true,
    canReviewMilestones: false,
    canUploadDocuments: true,
    canComment: true,
    canViewBudget: false,
  },
  viewer: {
    canManageTasks: false,
    canReviewMilestones: false,
    canUploadDocuments: false,
    canComment: false,
    canViewBudget: false,
  },
};

/** Portal project-wise role flags (login response `user.projects[]` ka shape). */
export interface PortalProjectRole extends ProjectClientMemberFlags {
  projectId: string;
  role: ProjectClientMemberRole;
}

export interface ProjectClientMemberPayload {
  clientTeamMemberId: string;
  role?: ProjectClientMemberRole;
  canManageTasks?: boolean;
  canReviewMilestones?: boolean;
  canUploadDocuments?: boolean;
  canComment?: boolean;
  canViewBudget?: boolean;
}

export interface ProjectClientMemberUpdatePayload {
  role?: ProjectClientMemberRole;
  canManageTasks?: boolean;
  canReviewMilestones?: boolean;
  canUploadDocuments?: boolean;
  canComment?: boolean;
  canViewBudget?: boolean;
}

/**
 * Backend rows flat flags bhejte hain (`canManageTasks: true` top-level), isliye UI ke
 * liye nested `flags` object me normalize karte hain.
 */
const toProjectClientMember = (row: any): ProjectClientMember => ({
  id: row.id,
  projectId: row.projectId,
  clientTeamMemberId: row.clientTeamMemberId,
  role: row.role,
  joinedAt: row.joinedAt,
  clientTeamMember: row.clientTeamMember,
  flags: {
    canManageTasks: !!row.canManageTasks,
    canReviewMilestones: !!row.canReviewMilestones,
    canUploadDocuments: !!row.canUploadDocuments,
    canComment: !!row.canComment,
    canViewBudget: !!row.canViewBudget,
  },
});

// ---------------------------------------------------------------------------
// Staff side
// ---------------------------------------------------------------------------

export const getClientTeam = async (clientId: string): Promise<ClientTeamMember[]> => {
  const { data } = await api.get(`/clients/${clientId}/team`);
  return data;
};

export const inviteClientTeamMember = async (
  clientId: string,
  payload: { name: string; email: string; mode?: 'invite' | 'direct'; password?: string }
): Promise<{ message: string; member: ClientTeamMember }> => {
  const { data } = await api.post(`/clients/${clientId}/team`, payload);
  return data;
};

export const updateClientTeamMember = async (
  clientId: string,
  memberId: string,
  payload: { status: Exclude<ClientTeamMemberStatus, 'invited'> }
): Promise<ClientTeamMember> => {
  const { data } = await api.put(`/clients/${clientId}/team/${memberId}`, payload);
  return data;
};

export const removeClientTeamMember = async (
  clientId: string,
  memberId: string
): Promise<{ message: string }> => {
  const { data } = await api.delete(`/clients/${clientId}/team/${memberId}`);
  return data;
};

export const getProjectClientMembers = async (projectId: string): Promise<ProjectClientMember[]> => {
  const { data } = await api.get(`/projects/${projectId}/client-members`);
  return (data || []).map(toProjectClientMember);
};

export const addProjectClientMember = async (
  projectId: string,
  payload: ProjectClientMemberPayload
): Promise<ProjectClientMember> => {
  const { data } = await api.post(`/projects/${projectId}/client-members`, payload);
  return toProjectClientMember(data);
};

export const updateProjectClientMember = async (
  projectId: string,
  memberId: string,
  payload: ProjectClientMemberUpdatePayload
): Promise<ProjectClientMember> => {
  const { data } = await api.put(`/projects/${projectId}/client-members/${memberId}`, payload);
  return toProjectClientMember(data);
};

export const removeProjectClientMember = async (
  projectId: string,
  memberId: string
): Promise<{ message: string }> => {
  const { data } = await api.delete(`/projects/${projectId}/client-members/${memberId}`);
  return data;
};

// ---------------------------------------------------------------------------
// Portal side (main client manages apni team; members apne roles padhte hain)
// ---------------------------------------------------------------------------

export const getMyTeam = async (): Promise<ClientTeamMember[]> => {
  const { data } = await api.get('/portal/team');
  return data;
};

export const inviteTeamMember = async (payload: {
  name: string;
  email: string;
  mode?: 'invite' | 'direct';
  password?: string;
}): Promise<{ message: string; member: ClientTeamMember }> => {
  const { data } = await api.post('/portal/team', payload);
  return data;
};

/**
 * Main client: resend a pending invitation (`POST /portal/team/:memberId/resend-invite`).
 * The backend sends a fresh one-time set-password link via email (no password is generated
 * or returned in the response).
 */
export const resendTeamInvite = async (memberId: string): Promise<{ message?: string }> => {
  const { data } = await api.post(`/portal/team/${memberId}/resend-invite`);
  return data;
};

export const updateTeamMember = async (
  memberId: string,
  payload: { name?: string; status?: Exclude<ClientTeamMemberStatus, 'invited'> }
): Promise<ClientTeamMember> => {
  const { data } = await api.put(`/portal/team/${memberId}`, payload);
  return data;
};

export const removeTeamMember = async (memberId: string): Promise<{ message: string }> => {
  const { data } = await api.delete(`/portal/team/${memberId}`);
  return data;
};

/**
 * ⚠️ Main-client only (backend `requireMainClient` guard) — member ke apne flags ka source
 * ye nahi hai. Member ke project-wise role flags login payload `user.projects[]` se aate hain
 * (dekho `lib/portal-access.ts`). Ye endpoint main client ke client ke saare projects deta hai
 * (har row me role + flags, aur `clientMembers[]` team rows jo is type me typed nahi hain).
 */
export const getMyProjectRoles = async (): Promise<PortalProjectRole[]> => {
  const { data } = await api.get('/portal/team/projects');
  return data;
};

/** Main client: ek project par assigned client team members (role + flags ke saath). */
export const getProjectTeamRoles = async (projectId: string): Promise<ProjectClientMember[]> => {
  const { data } = await api.get(`/portal/team/projects/${projectId}/members`);
  return (data || []).map(toProjectClientMember);
};

export const addProjectTeamRole = async (
  projectId: string,
  payload: ProjectClientMemberPayload
): Promise<ProjectClientMember> => {
  const { data } = await api.post(`/portal/team/projects/${projectId}/members`, payload);
  return toProjectClientMember(data);
};

export const updateProjectTeamRole = async (
  projectId: string,
  memberId: string,
  payload: ProjectClientMemberUpdatePayload
): Promise<ProjectClientMember> => {
  const { data } = await api.put(`/portal/team/projects/${projectId}/members/${memberId}`, payload);
  return toProjectClientMember(data);
};

export const removeProjectTeamRole = async (
  projectId: string,
  memberId: string
): Promise<{ message: string }> => {
  const { data } = await api.delete(`/portal/team/projects/${projectId}/members/${memberId}`);
  return data;
};

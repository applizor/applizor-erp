import api from '@/lib/api';
import type {
  CreatableFileType,
  FilePreviewMeta,
  SharePointItemEntry,
} from '@/lib/api/microsoft-workspace';

export interface PortalMicrosoftStatus {
  connected: boolean;
  microsoftEmail: string;
  microsoftUserId: string;
  scopes: string[];
  connectedAt: string | null;
  portalConnectRedirectUri: string;
}

export interface PortalSharePointListResponse {
  configured: boolean;
  connected: boolean;
  microsoftEmail?: string;
  accessScope?: 'root_or_subfolder' | 'shared_subitems';
  config?: {
    rootFolderPath: string;
    driveName?: string | null;
    webUrl?: string | null;
  };
  currentFolderId?: string;
  breadcrumbs: Array<{ id: string; name: string }>;
  items: SharePointItemEntry[];
}

export interface PortalTeamsOverview {
  connected: boolean;
  microsoftEmail: string;
  microsoftUserId?: string;
  teams: Array<{
    id: string;
    name: string;
    description: string;
    webUrl: string;
    channels: Array<{
      id: string;
      name: string;
      membershipType: string;
      webUrl: string;
    }>;
  }>;
  chats: Array<{
    id: string;
    topic: string;
    chatType: string;
    webUrl: string;
    lastUpdatedDateTime: string | null;
  }>;
}

export const portalMicrosoftApi = {
  async getStatus(): Promise<PortalMicrosoftStatus> {
    const res = await api.get('/portal/microsoft/status');
    return res.data;
  },

  async getConnectUrl(
    reconsent = false,
    returnTo = '/portal/microsoft'
  ): Promise<{ authUrl: string; redirectUri: string }> {
    const params: Record<string, string> = {};
    if (reconsent) params.reconsent = '1';
    if (returnTo) params.returnTo = returnTo;
    const res = await api.get('/portal/microsoft/connect', {
      params: Object.keys(params).length > 0 ? params : undefined,
    });
    return res.data;
  },

  async disconnect() {
    const res = await api.delete('/portal/microsoft/connection');
    return res.data;
  },

  async getTeams(): Promise<PortalTeamsOverview> {
    const res = await api.get('/portal/microsoft/teams');
    return res.data;
  },

  async getChannelMessages(teamId: string, channelId: string) {
    const res = await api.get(
      `/portal/microsoft/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages`
    );
    return (res.data?.messages || []) as Array<{
      id: string;
      createdDateTime: string | null;
      fromName: string;
      subject: string;
      bodyText: string;
      webUrl: string;
    }>;
  },

  async listProjectSharePointItems(
    projectId: string,
    folderId?: string
  ): Promise<PortalSharePointListResponse> {
    const res = await api.get(`/portal/projects/${encodeURIComponent(projectId)}/sharepoint/items`, {
      params: folderId ? { folderId } : undefined,
    });
    return res.data;
  },

  async uploadProjectSharePointFile(projectId: string, file: File, folderId?: string) {
    const form = new FormData();
    form.append('file', file);
    if (folderId) form.append('folderId', folderId);
    const res = await api.post(
      `/portal/projects/${encodeURIComponent(projectId)}/sharepoint/upload`,
      form,
      { headers: { 'Content-Type': 'multipart/form-data' } }
    );
    return res.data;
  },

  async createProjectSharePointFile(
    projectId: string,
    payload: { name: string; fileType: CreatableFileType; content?: string; folderId?: string }
  ) {
    const res = await api.post(
      `/portal/projects/${encodeURIComponent(projectId)}/sharepoint/files`,
      payload
    );
    return res.data;
  },

  async downloadProjectSharePointBlob(
    projectId: string,
    itemId: string,
    inline = false
  ): Promise<Blob> {
    const res = await api.get(
      `/portal/projects/${encodeURIComponent(projectId)}/sharepoint/items/${encodeURIComponent(itemId)}/content`,
      { params: inline ? { inline: 1 } : undefined, responseType: 'blob' }
    );
    return res.data as Blob;
  },

  async getProjectSharePointPreview(projectId: string, itemId: string): Promise<FilePreviewMeta> {
    const res = await api.post(
      `/portal/projects/${encodeURIComponent(projectId)}/sharepoint/items/${encodeURIComponent(itemId)}/preview`
    );
    return res.data;
  },

  async fetchProjectSharePointPreviewPdfBlob(projectId: string, itemId: string): Promise<Blob> {
    const res = await api.get(
      `/portal/projects/${encodeURIComponent(projectId)}/sharepoint/items/${encodeURIComponent(itemId)}/preview-pdf`,
      { responseType: 'blob' }
    );
    return res.data as Blob;
  },
};

import api from '@/lib/api';

export type PreviewKind = 'office' | 'pdf' | 'image' | 'text' | 'download';
export type CreatableFileType = 'docx' | 'xlsx' | 'pptx' | 'md' | 'txt' | 'csv' | 'json' | 'html';

export interface SharePointSiteOption {
  id: string;
  name: string;
  webUrl: string;
}

export interface SharePointDriveOption {
  id: string;
  name: string;
  driveType: string;
  webUrl: string;
}

export interface SharePointFolderNode {
  id: string;
  name: string;
  folderPath: string;
  childCount: number;
  webUrl: string;
}

export interface SharePointItemEntry {
  itemId: string;
  parentItemId: string;
  name: string;
  isFolder: boolean;
  size: number | null;
  mimeType: string | null;
  previewKind: PreviewKind | null;
  webUrl: string | null;
  lastModifiedAt: string | null;
  lastModifiedBy?: string | null;
}

export interface ProjectSharePointConfigData {
  configured: boolean;
  config: {
    id: string;
    siteId: string;
    siteName?: string | null;
    driveId: string;
    driveName?: string | null;
    rootItemId: string;
    rootFolderPath: string;
    webUrl?: string | null;
    accessMode: 'company' | 'user_delegated';
    syncMode: 'live' | 'metadata_sync';
    lastSyncedAt?: string | null;
  } | null;
}

export interface SharePointListResponse {
  configured: boolean;
  config?: {
    rootFolderPath: string;
    accessMode: string;
    lastSyncedAt?: string | null;
    webUrl?: string | null;
  };
  currentFolderId?: string;
  breadcrumbs: Array<{ id: string; name: string }>;
  items: SharePointItemEntry[];
}

export interface FilePreviewMeta {
  itemId: string;
  name: string;
  extension: string;
  mimeType: string;
  size: number | null;
  previewKind: PreviewKind;
  supportsPdfConversion: boolean;
  embedUrl?: string;
  webUrl?: string;
}

export interface MyMicrosoftStatus {
  connected: boolean;
  mode: 'delegated' | 'app_only' | 'none';
  canReadInbox: boolean;
  canReadChats: boolean;
  microsoftEmail: string;
  scopes: string[];
  personalFolderPath: string;
  syncOutlookTasks: boolean;
  connectedAt: string | null;
  appOnlyEnabled: boolean;
  userConnectRedirectUri: string;
}

export interface AssignedSharePointProject {
  projectId: string;
  projectName: string;
  rootFolderPath: string;
  driveName: string;
  accessMode: string;
  webUrl: string | null;
}

export const discoveryApi = {
  async listSites(q?: string): Promise<SharePointSiteOption[]> {
    const res = await api.get('/settings/integrations/microsoft/sharepoint/sites', {
      params: q ? { q } : undefined,
    });
    return res.data?.sites || [];
  },

  async listSiteDrives(siteId: string): Promise<SharePointDriveOption[]> {
    const res = await api.get(
      `/settings/integrations/microsoft/sharepoint/sites/${encodeURIComponent(siteId)}/drives`
    );
    return res.data?.drives || [];
  },

  async browseFolders(driveId: string, itemId?: string): Promise<SharePointFolderNode[]> {
    const res = await api.get(
      `/settings/integrations/microsoft/sharepoint/drives/${encodeURIComponent(driveId)}/browse`,
      { params: itemId ? { itemId } : undefined }
    );
    return res.data?.folders || [];
  },

  async listTeams(): Promise<Array<{ id: string; name: string; description: string }>> {
    const res = await api.get('/settings/integrations/microsoft/teams');
    return res.data?.teams || [];
  },

  async listTeamChannels(teamId: string): Promise<Array<{ id: string; name: string; description: string }>> {
    const res = await api.get('/settings/integrations/microsoft/teams', { params: { teamId } });
    return res.data?.channels || [];
  },
};

export const projectSharePointApi = {
  async getConfig(projectId: string): Promise<ProjectSharePointConfigData> {
    const res = await api.get(`/projects/${projectId}/sharepoint/config`);
    return res.data;
  },

  async saveConfig(
    projectId: string,
    payload: {
      mode: 'picker' | 'link' | 'create';
      siteId?: string;
      siteName?: string;
      driveId?: string;
      driveName?: string;
      itemId?: string;
      folderUrl?: string;
      baseFolder?: string;
      newFolderName?: string;
      accessMode?: 'company' | 'user_delegated';
      syncMode?: 'live' | 'metadata_sync';
    }
  ) {
    const res = await api.put(`/projects/${projectId}/sharepoint/config`, payload);
    return res.data;
  },

  async unlinkConfig(projectId: string) {
    const res = await api.delete(`/projects/${projectId}/sharepoint/config`);
    return res.data;
  },

  async listItems(projectId: string, folderId?: string): Promise<SharePointListResponse> {
    const res = await api.get(`/projects/${projectId}/sharepoint/items`, {
      params: folderId ? { folderId } : undefined,
    });
    return res.data;
  },

  async syncDelta(projectId: string): Promise<{ synced: number; removed: number; lastSyncedAt: string }> {
    const res = await api.post(`/projects/${projectId}/sharepoint/sync`);
    return res.data;
  },

  async createFolder(projectId: string, name: string, parentFolderId?: string) {
    const res = await api.post(`/projects/${projectId}/sharepoint/folders`, { name, parentFolderId });
    return res.data;
  },

  async createFile(
    projectId: string,
    payload: { name: string; fileType: CreatableFileType; content?: string; folderId?: string }
  ) {
    const res = await api.post(`/projects/${projectId}/sharepoint/files`, payload);
    return res.data;
  },

  async uploadFile(projectId: string, file: File, folderId?: string) {
    const form = new FormData();
    form.append('file', file);
    if (folderId) form.append('folderId', folderId);
    const res = await api.post(`/projects/${projectId}/sharepoint/upload`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },

  async deleteItem(projectId: string, itemId: string) {
    const res = await api.delete(`/projects/${projectId}/sharepoint/items/${encodeURIComponent(itemId)}`);
    return res.data;
  },

  async downloadItemBlob(projectId: string, itemId: string, inline = false): Promise<Blob> {
    const res = await api.get(
      `/projects/${projectId}/sharepoint/items/${encodeURIComponent(itemId)}/content`,
      { params: inline ? { inline: 1 } : undefined, responseType: 'blob' }
    );
    return res.data as Blob;
  },

  async getPreview(projectId: string, itemId: string): Promise<FilePreviewMeta> {
    const res = await api.post(`/projects/${projectId}/sharepoint/items/${encodeURIComponent(itemId)}/preview`);
    return res.data;
  },

  async fetchPreviewPdfBlob(projectId: string, itemId: string): Promise<Blob> {
    const res = await api.get(
      `/projects/${projectId}/sharepoint/items/${encodeURIComponent(itemId)}/preview-pdf`,
      { responseType: 'blob' }
    );
    return res.data as Blob;
  },
};

export const myMicrosoftApi = {
  async getStatus(): Promise<MyMicrosoftStatus> {
    const res = await api.get('/my-microsoft/status');
    return res.data;
  },

  async getConnectUrl(
    reconsent = false,
    returnTo = '/my-microsoft'
  ): Promise<{ authUrl: string; redirectUri: string }> {
    const res = await api.get('/my-microsoft/connect', {
      params: {
        ...(reconsent ? { reconsent: '1' } : {}),
        ...(returnTo ? { returnTo } : {}),
      },
    });
    return res.data;
  },

  async updatePreferences(payload: { personalFolderPath?: string; syncOutlookTasks?: boolean }) {
    const res = await api.put('/my-microsoft/preferences', payload);
    return res.data;
  },

  async disconnect() {
    const res = await api.delete('/my-microsoft/connection');
    return res.data;
  },

  async getDriveItems(folderId?: string): Promise<{
    connected: boolean;
    mode: 'delegated' | 'app_only' | 'none';
    requiresPersonalConnect?: boolean;
    needsReconsent?: boolean;
    folderLockNotFound?: boolean;
    personalFolderPath: string;
    currentFolderId: string | null;
    breadcrumbs: Array<{ id: string; name: string }>;
    items: SharePointItemEntry[];
    assignedProjects: AssignedSharePointProject[];
  }> {
    const res = await api.get('/my-microsoft/drive/items', {
      params: folderId ? { folderId } : undefined,
    });
    return res.data;
  },

  async createDriveFolder(name: string, parentFolderId?: string) {
    const res = await api.post('/my-microsoft/drive/folders', { name, parentFolderId });
    return res.data;
  },

  async createDriveFile(payload: {
    name: string;
    fileType: CreatableFileType;
    content?: string;
    folderId?: string;
  }) {
    const res = await api.post('/my-microsoft/drive/files', payload);
    return res.data;
  },

  async uploadDriveFile(file: File, folderId?: string) {
    const form = new FormData();
    form.append('file', file);
    if (folderId) form.append('folderId', folderId);
    const res = await api.post('/my-microsoft/drive/upload', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },

  async downloadDriveItemBlob(itemId: string, inline = false): Promise<Blob> {
    const res = await api.get(`/my-microsoft/drive/items/${encodeURIComponent(itemId)}/content`, {
      params: inline ? { inline: 1 } : undefined,
      responseType: 'blob',
    });
    return res.data as Blob;
  },

  async getDrivePreview(itemId: string): Promise<FilePreviewMeta> {
    const res = await api.post(`/my-microsoft/drive/items/${encodeURIComponent(itemId)}/preview`);
    return res.data;
  },

  async fetchDrivePreviewPdfBlob(itemId: string): Promise<Blob> {
    const res = await api.get(`/my-microsoft/drive/items/${encodeURIComponent(itemId)}/preview-pdf`, {
      responseType: 'blob',
    });
    return res.data as Blob;
  },

  async getOutlookEvents(start?: string, end?: string) {
    const res = await api.get('/my-microsoft/outlook/events', {
      params: { ...(start ? { start } : {}), ...(end ? { end } : {}) },
    });
    return res.data as {
      connected: boolean;
      mode?: string;
      requiresPersonalConnect?: boolean;
      needsReconsent?: boolean;
      events: Array<{
        id: string;
        subject: string;
        start: { dateTime: string; timeZone?: string };
        end: { dateTime: string; timeZone?: string };
        isAllDay: boolean;
        location: string;
        webLink: string;
        isOnlineMeeting: boolean;
        joinUrl: string | null;
      }>;
    };
  },

  async syncMyTasks(): Promise<{ synced: number; updated: number; failed: number }> {
    const res = await api.post('/my-microsoft/outlook/sync-tasks');
    return res.data;
  },

  async getOutlookMessages(): Promise<{
    available: boolean;
    reason?: string;
    needsReconsent?: boolean;
    messages: Array<{
      id: string;
      subject: string;
      fromName: string;
      fromEmail: string;
      receivedDateTime: string | null;
      bodyPreview: string;
      isRead: boolean;
      webLink: string;
    }>;
  }> {
    const res = await api.get('/my-microsoft/outlook/messages');
    return res.data;
  },

  async sendMyEmail(payload: { to: string; subject: string; bodyHtml: string }) {
    const res = await api.post('/my-microsoft/outlook/send', payload);
    return res.data;
  },

  async getTeams(): Promise<{
    connected: boolean;
    mode?: string;
    requiresPersonalConnect?: boolean;
    needsReconsent?: boolean;
    canReadChats: boolean;
    teams: Array<{
      id: string;
      name: string;
      description: string;
      webUrl: string;
      channels: Array<{ id: string; name: string; membershipType: string; webUrl: string }>;
    }>;
    chats: Array<{
      id: string;
      topic: string;
      chatType: string;
      lastUpdatedDateTime: string | null;
      webUrl: string;
    }>;
  }> {
    const res = await api.get('/my-microsoft/teams');
    return res.data;
  },

  async getChannelMessages(teamId: string, channelId: string) {
    const res = await api.get(
      `/my-microsoft/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages`
    );
    return (res.data?.messages || []) as Array<{
      id: string;
      from: string;
      createdDateTime: string | null;
      summary: string;
      webUrl: string;
    }>;
  },
};

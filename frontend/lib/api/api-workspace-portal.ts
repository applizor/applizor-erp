/**
 * Client portal API Workspace wrappers (Full parity with backend portalApiWorkspaceRouter).
 */
import api from '@/lib/api';
import {
    filenameFromDisposition,
    normalizeHistoryPage,
    type AccessCandidate,
    type AccessMatrixResponse,
    type ApiAccessGrant,
    type ApiAccessGrantInput,
    type ApiCollectionDetail,
    type ApiCollectionNode,
    type ApiDocInput,
    type ApiDocRecord,
    type ApiEnvironmentRecord,
    type ApiEnvironmentVariable,
    type ApiExecuteInput,
    type ApiExecutionResult,
    type ApiFolderDetail,
    type ApiHistoryEntry,
    type ApiHistoryFilter,
    type ApiHistoryPage,
    type ApiRequestDetail,
    type ApiRequestInput,
    type ApiScripts,
    type ApiTreeFolder,
    type ApiVariablePatchInput,
    type ApiWorkspaceCapabilities,
    type ApiWorkspacePermissionInput,
    type ApiWorkspacePermissionRow,
    type ApiWorkspaceSearchResult,
    type ApiWorkspaceSettings,
    type ApiWorkspaceDefaultLevel,
    type BatchAccessChange,
} from './api-workspace';

export interface PortalApiWorkspaceSettings extends ApiWorkspaceSettings {
    clientApiEnabled?: boolean;
    clientDefaultCollectionLevel?: ApiWorkspaceDefaultLevel;
    clientDefaultDocLevel?: 'none' | 'view' | 'edit' | 'manage';
}

const base = (projectId: string) => `/portal/projects/${projectId}/api`;
const asList = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

export const portalApiWorkspace = {
    // Settings & Pre-Creation Permissions
    getSettings: (projectId: string): Promise<PortalApiWorkspaceSettings> =>
        api.get(`${base(projectId)}/settings`).then((res) => res.data),

    updateSettings: (
        projectId: string,
        input: Partial<PortalApiWorkspaceSettings>
    ): Promise<PortalApiWorkspaceSettings> =>
        api.put(`${base(projectId)}/settings`, input).then((res) => res.data),

    getMyPermissions: (projectId: string): Promise<ApiWorkspaceCapabilities> =>
        api.get(`${base(projectId)}/permissions/me`).then((res) => res.data),

    listPermissions: (projectId: string): Promise<ApiWorkspacePermissionRow[]> =>
        api.get(`${base(projectId)}/permissions`).then((res) => asList<ApiWorkspacePermissionRow>(res.data)),

    upsertPermission: (projectId: string, input: ApiWorkspacePermissionInput): Promise<ApiWorkspacePermissionRow> =>
        api.put(`${base(projectId)}/permissions`, input).then((res) => res.data),

    deletePermission: (projectId: string, permId: string): Promise<void> =>
        api.delete(`${base(projectId)}/permissions/${permId}`).then(() => undefined),

    listCandidates: (
        projectId: string,
        params: { q?: string; type?: 'all' | 'staff' | 'team' | 'client'; page?: number; pageSize?: number } = {}
    ): Promise<{ items: AccessCandidate[]; total: number; page: number; pageSize: number }> =>
        api.get(`${base(projectId)}/candidates`, { params }).then((res) => res.data),

    getAccessMatrix: (
        projectId: string,
        params: { q?: string; type?: 'all' | 'staff' | 'team' | 'client'; scope?: 'all' | 'collections' | 'folders' | 'docs'; page?: number; pageSize?: number } = {}
    ): Promise<AccessMatrixResponse> =>
        api.get(`${base(projectId)}/access-matrix`, { params }).then((res) => res.data),

    batchUpdateAccessMatrix: (projectId: string, changes: BatchAccessChange[]): Promise<{ updated: number }> =>
        api.put(`${base(projectId)}/access-matrix/batch`, { changes }).then((res) => res.data),

    // Reads & execution
    listCollections: (projectId: string): Promise<ApiCollectionNode[]> =>
        api.get(`${base(projectId)}/collections`).then((res) => asList<ApiCollectionNode>(res.data)),

    getCollection: (projectId: string, collectionId: string): Promise<ApiCollectionDetail> =>
        api.get(`${base(projectId)}/collections/${collectionId}`).then((res) => res.data),

    getFolder: (projectId: string, folderId: string): Promise<ApiFolderDetail> =>
        api.get(`${base(projectId)}/folders/${folderId}`).then((res) => res.data),

    getRequest: (projectId: string, requestId: string): Promise<ApiRequestDetail> =>
        api.get(`${base(projectId)}/requests/${requestId}`).then((res) => res.data),

    listDocs: (projectId: string): Promise<ApiDocRecord[]> =>
        api.get(`${base(projectId)}/docs`).then((res) => asList<ApiDocRecord>(res.data)),

    getDoc: (projectId: string, docId: string): Promise<ApiDocRecord> =>
        api.get(`${base(projectId)}/docs/${docId}`).then((res) => res.data),

    listEnvironments: (projectId: string): Promise<ApiEnvironmentRecord[]> =>
        api.get(`${base(projectId)}/environments`).then((res) => asList<ApiEnvironmentRecord>(res.data)),

    listHistoryPage: async (projectId: string, filter: ApiHistoryFilter = {}): Promise<ApiHistoryPage> => {
        const res = await api.get(`${base(projectId)}/history`, { params: filter });
        return normalizeHistoryPage(res.data, filter.page ?? 1);
    },

    listHistory: async (projectId: string): Promise<ApiHistoryEntry[]> => {
        const pageRes = await portalApiWorkspace.listHistoryPage(projectId, { page: 1 });
        return pageRes.items;
    },

    clearHistory: (projectId: string, scope: 'mine' | 'all' = 'mine'): Promise<{ deleted: number }> =>
        api.delete(`${base(projectId)}/history`, { params: { scope } }).then((res) => res.data),

    search: (projectId: string, q: string, method?: string): Promise<ApiWorkspaceSearchResult> =>
        api
            .get(`${base(projectId)}/search`, { params: { q, ...(method ? { method } : {}) } })
            .then((res) => res.data),

    execute: (
        projectId: string,
        requestIdOrInput: string | ApiExecuteInput,
        environmentId?: string | null,
        signal?: AbortSignal
    ): Promise<ApiExecutionResult> => {
        const body: ApiExecuteInput =
            typeof requestIdOrInput === 'string'
                ? { requestId: requestIdOrInput, ...(environmentId !== undefined ? { environmentId } : {}) }
                : requestIdOrInput;
        return api.post(`${base(projectId)}/execute`, body, { signal }).then((res) => res.data);
    },

    // Mutations
    createCollection: (
        projectId: string,
        input: { name: string; description?: string; documentation?: string }
    ): Promise<ApiCollectionNode> =>
        api.post(`${base(projectId)}/collections`, input).then((res) => res.data),

    updateCollection: (
        projectId: string,
        collectionId: string,
        input: { name?: string; description?: string | null; documentation?: string | null; scripts?: ApiScripts | null; expectedVersion?: number }
    ): Promise<ApiCollectionDetail> =>
        api.put(`${base(projectId)}/collections/${collectionId}`, input).then((res) => res.data),

    patchCollectionVariables: (
        projectId: string,
        collectionId: string,
        input: ApiVariablePatchInput
    ): Promise<ApiCollectionDetail> =>
        api.patch(`${base(projectId)}/collections/${collectionId}/variables`, input).then((res) => res.data),

    deleteCollection: (projectId: string, collectionId: string, force = false): Promise<void> =>
        api
            .delete(`${base(projectId)}/collections/${collectionId}`, force ? { params: { force: true } } : undefined)
            .then(() => undefined),

    duplicateCollection: (projectId: string, collectionId: string): Promise<ApiCollectionDetail> =>
        api.post(`${base(projectId)}/collections/${collectionId}/duplicate`).then((res) => res.data),

    createFolder: (
        projectId: string,
        collectionId: string,
        input: { name: string; parentId?: string | null; description?: string; documentation?: string }
    ): Promise<ApiTreeFolder> =>
        api.post(`${base(projectId)}/collections/${collectionId}/folders`, input).then((res) => res.data),

    updateFolder: (
        projectId: string,
        folderId: string,
        input: { name?: string; description?: string | null; documentation?: string | null; scripts?: ApiScripts | null; parentId?: string | null; expectedVersion?: number }
    ): Promise<ApiFolderDetail> =>
        api.put(`${base(projectId)}/folders/${folderId}`, input).then((res) => res.data),

    deleteFolder: (projectId: string, folderId: string, force = false): Promise<void> =>
        api
            .delete(`${base(projectId)}/folders/${folderId}`, force ? { params: { force: true } } : undefined)
            .then(() => undefined),

    duplicateFolder: (projectId: string, folderId: string): Promise<ApiFolderDetail> =>
        api.post(`${base(projectId)}/folders/${folderId}/duplicate`).then((res) => res.data),

    createRequest: (
        projectId: string,
        collectionId: string,
        input: { name: string; folderId?: string | null; method?: string; url?: string }
    ): Promise<ApiRequestDetail> =>
        api.post(`${base(projectId)}/collections/${collectionId}/requests`, input).then((res) => res.data),

    updateRequest: (projectId: string, requestId: string, input: ApiRequestInput): Promise<ApiRequestDetail> =>
        api.put(`${base(projectId)}/requests/${requestId}`, input).then((res) => res.data),

    deleteRequest: (projectId: string, requestId: string): Promise<void> =>
        api.delete(`${base(projectId)}/requests/${requestId}`).then(() => undefined),

    duplicateRequest: (projectId: string, requestId: string): Promise<ApiRequestDetail> =>
        api.post(`${base(projectId)}/requests/${requestId}/duplicate`).then((res) => res.data),

    createDoc: (projectId: string, input: ApiDocInput): Promise<ApiDocRecord> =>
        api.post(`${base(projectId)}/docs`, input).then((res) => res.data),

    updateDoc: (projectId: string, docId: string, input: Partial<ApiDocInput>): Promise<ApiDocRecord> =>
        api.put(`${base(projectId)}/docs/${docId}`, input).then((res) => res.data),

    deleteDoc: (projectId: string, docId: string, force = false): Promise<void> =>
        api
            .delete(`${base(projectId)}/docs/${docId}`, force ? { params: { force: true } } : undefined)
            .then(() => undefined),

    createEnvironment: (
        projectId: string,
        input: { name: string; description?: string; scope?: 'project' | 'personal'; variables: ApiEnvironmentVariable[] }
    ): Promise<ApiEnvironmentRecord> =>
        api.post(`${base(projectId)}/environments`, input).then((res) => res.data),

    updateEnvironment: (
        projectId: string,
        envId: string,
        input: { name?: string; description?: string; variables?: ApiEnvironmentVariable[]; expectedVersion?: number }
    ): Promise<ApiEnvironmentRecord> =>
        api.put(`${base(projectId)}/environments/${envId}`, input).then((res) => res.data),

    patchEnvironmentVariables: (
        projectId: string,
        envId: string,
        input: ApiVariablePatchInput
    ): Promise<ApiEnvironmentRecord> =>
        api.patch(`${base(projectId)}/environments/${envId}/variables`, input).then((res) => res.data),

    duplicateEnvironment: (projectId: string, envId: string, scope?: 'project' | 'personal'): Promise<ApiEnvironmentRecord> =>
        api.post(`${base(projectId)}/environments/${envId}/duplicate`, scope ? { scope } : {}).then((res) => res.data),

    activateEnvironment: (projectId: string, envId: string): Promise<ApiEnvironmentRecord> =>
        api.post(`${base(projectId)}/environments/${envId}/activate`).then((res) => res.data),

    deleteEnvironment: (projectId: string, envId: string): Promise<void> =>
        api.delete(`${base(projectId)}/environments/${envId}`).then(() => undefined),

    // Access grants (collection + folder + doc!)
    listAccess: (projectId: string, collectionId: string): Promise<ApiAccessGrant[]> =>
        api.get(`${base(projectId)}/collections/${collectionId}/access`).then((res) => asList<ApiAccessGrant>(res.data)),

    upsertAccess: (projectId: string, collectionId: string, input: ApiAccessGrantInput): Promise<ApiAccessGrant> =>
        api.put(`${base(projectId)}/collections/${collectionId}/access`, input).then((res) => res.data),

    deleteAccess: (projectId: string, collectionId: string, grantId: string): Promise<void> =>
        api.delete(`${base(projectId)}/collections/${collectionId}/access/${grantId}`).then(() => undefined),

    listFolderAccess: (projectId: string, folderId: string): Promise<ApiAccessGrant[]> =>
        api.get(`${base(projectId)}/folders/${folderId}/access`).then((res) => asList<ApiAccessGrant>(res.data)),

    upsertFolderAccess: (projectId: string, folderId: string, input: ApiAccessGrantInput): Promise<ApiAccessGrant> =>
        api.put(`${base(projectId)}/folders/${folderId}/access`, input).then((res) => res.data),

    deleteFolderAccess: (projectId: string, folderId: string, grantId: string): Promise<void> =>
        api.delete(`${base(projectId)}/folders/${folderId}/access/${grantId}`).then(() => undefined),

    listDocAccess: (projectId: string, docId: string): Promise<ApiAccessGrant[]> =>
        api.get(`${base(projectId)}/docs/${docId}/access`).then((res) => asList<ApiAccessGrant>(res.data)),

    upsertDocAccess: (projectId: string, docId: string, input: ApiAccessGrantInput): Promise<ApiAccessGrant> =>
        api.put(`${base(projectId)}/docs/${docId}/access`, input).then((res) => res.data),

    deleteDocAccess: (projectId: string, docId: string, grantId: string): Promise<void> =>
        api.delete(`${base(projectId)}/docs/${docId}/access/${grantId}`).then(() => undefined),

    // Postman & cURL IO
    importPostman: (projectId: string, file: File): Promise<unknown> => {
        const form = new FormData();
        form.append('file', file);
        return api.post(`${base(projectId)}/import-postman`, form).then((res) => res.data);
    },

    exportPostman: (projectId: string, collectionId: string, includeSecrets = false): Promise<{ blob: Blob; filename: string | null }> =>
        api
            .get(`${base(projectId)}/export-postman`, {
                params: { collectionId, ...(includeSecrets ? { includeSecrets: 'true' } : {}) },
                responseType: 'blob',
            })
            .then((res) => ({
                blob: res.data as Blob,
                filename: filenameFromDisposition(res.headers?.['content-disposition']),
            })),

    exportCurl: (projectId: string, requestId: string): Promise<{ curl: string }> =>
        api.get(`${base(projectId)}/requests/${requestId}/curl`).then((res) => res.data),

    // Per-user tab & workspace session persistence
    getSession: (projectId: string): Promise<{ state: unknown | null; updatedAt: string | null }> =>
        api.get(`${base(projectId)}/session`).then((res) => res.data),

    putSession: (projectId: string, state: unknown): Promise<{ state: unknown; updatedAt: string }> =>
        api.put(`${base(projectId)}/session`, { state }).then((res) => res.data),
};

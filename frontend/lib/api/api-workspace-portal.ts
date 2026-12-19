/**
 * Client portal API Workspace wrappers (Phase A8 part 2 + member permissions).
 *
 * Portal actor = main client ya client team member (token `type` claim
 * `client` / `client_member`). Reads and executions are access-filtered by the
 * backend (`myAccess` per tree node, `myAccessLevel` per doc); mutations are
 * gated by the same ACL levels the staff workspace uses:
 *   - `edit`:    create/update folder (granted scope), request, doc
 *   - `manage`:  create/update/delete collection, delete folder/request/doc,
 *                collection/doc grants
 *   - `view`:    read only; `execute`: run requests
 *
 * Main client keeps `requireClientAdmin` for grant management unless granted
 * manage explicitly. The server re-checks project access + ACL on every
 * mutation; the UI gates below are affordances only.
 *
 * Backend reality (verified 2026-12-16 for reads): the read subset is served by
 * the dual-actor endpoints the staff workspace uses. Dedicated portal mutation
 * routes are mounted under `/portal/projects/:id/api` mirroring the staff
 * handlers; every path lives in `PORTAL_API_PATHS` /
 * `PORTAL_API_MUTATION_PATHS` / `PORTAL_API_ACCESS_PATHS`, so when the final
 * contract lands only the path constants change.
 */
import api from '@/lib/api';
import {
    normalizeHistoryEntries,
    type ApiAccessGrant,
    type ApiAccessGrantInput,
    type ApiCollectionNode,
    type ApiDocRecord,
    type ApiDocInput,
    type ApiEnvironmentRecord,
    type ApiEnvironmentVariable,
    type ApiExecutionResult,
    type ApiHistoryEntry,
    type ApiRequestDetail,
    type ApiRequestInput,
    type ApiTreeFolder,
} from './api-workspace';

export const PORTAL_API_PATHS = {
    /**
     * Dual-actor collection tree (access-filtered by the backend).
     * Expected dedicated portal route: `/portal/projects/${projectId}/api/tree`.
     */
    tree: (projectId: string) => `/projects/${projectId}/api/collections`,
    /**
     * Dual-actor request detail (read for portal actors).
     * Expected dedicated portal route: `/portal/projects/${projectId}/api/requests/${requestId}`.
     */
    request: (requestId: string) => `/api-workspace/requests/${requestId}`,
    /**
     * Dual-actor standalone docs tree.
     * Expected dedicated portal route: `/portal/projects/${projectId}/api/docs`.
     */
    docs: (projectId: string) => `/projects/${projectId}/api/docs`,
    /** Dual-actor doc detail. Expected: `/portal/projects/${projectId}/api/docs/${docId}`. */
    doc: (docId: string) => `/api-workspace/docs/${docId}`,
    /**
     * Dual-actor environment list.
     * Expected dedicated portal route: `/portal/projects/${projectId}/api/environments`.
     */
    environments: (projectId: string) => `/projects/${projectId}/api/environments`,
    /**
     * Dedicated portal history route (backend parity in progress). Until it is
     * mounted this 404s and the history panel degrades with an inline notice.
     */
    history: (projectId: string) => `/portal/projects/${projectId}/api/history`,
    /** Portal-only execution route ({} requestId body). */
    execute: (projectId: string) => `/portal/projects/${projectId}/api/execute`,
};

/**
 * Portal mutation routes (mirror the staff handlers, ACL-gated server-side).
 * The exact sub-paths are the staff ones under the portal project router; when
 * the backend mount is final, only this block changes.
 */
export const PORTAL_API_MUTATION_PATHS = {
    collections: (projectId: string) => `/portal/projects/${projectId}/api/collections`,
    collection: (projectId: string, collectionId: string) =>
        `/portal/projects/${projectId}/api/collections/${collectionId}`,
    folders: (projectId: string, collectionId: string) =>
        `/portal/projects/${projectId}/api/collections/${collectionId}/folders`,
    folder: (projectId: string, folderId: string) =>
        `/portal/projects/${projectId}/api/folders/${folderId}`,
    requests: (projectId: string, collectionId: string) =>
        `/portal/projects/${projectId}/api/collections/${collectionId}/requests`,
    request: (projectId: string, requestId: string) =>
        `/portal/projects/${projectId}/api/requests/${requestId}`,
    docs: (projectId: string) => `/portal/projects/${projectId}/api/docs`,
    doc: (projectId: string, docId: string) =>
        `/portal/projects/${projectId}/api/docs/${docId}`,
    environments: (projectId: string) =>
        `/portal/projects/${projectId}/api/environments`,
    environment: (projectId: string, envId: string) =>
        `/portal/projects/${projectId}/api/environments/${envId}`,
    environmentActivate: (projectId: string, envId: string) =>
        `/portal/projects/${projectId}/api/environments/${envId}/activate`,
};

/**
 * Portal access management. Main client (or an explicitly manage-granted
 * member) manages the client's own team members. Collection grants keep the
 * existing route; folder grants stay with the project team; doc grants mirror
 * the staff doc ACL under the portal project router.
 */
export const PORTAL_API_ACCESS_PATHS = {
    collection: (projectId: string, collectionId: string) =>
        `/portal/projects/${projectId}/api/collections/${collectionId}/access`,
    collectionGrant: (projectId: string, collectionId: string, grantId: string) =>
        `/portal/projects/${projectId}/api/collections/${collectionId}/access/${grantId}`,
    doc: (projectId: string, docId: string) =>
        `/portal/projects/${projectId}/api/docs/${docId}/access`,
    docGrant: (projectId: string, docId: string, grantId: string) =>
        `/portal/projects/${projectId}/api/docs/${docId}/access/${grantId}`,
};

const asList = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

export const portalApiWorkspace = {
    // ------------------------------------------------------------------
    // Reads / execution
    // ------------------------------------------------------------------
    listCollections: (projectId: string): Promise<ApiCollectionNode[]> =>
        api.get(PORTAL_API_PATHS.tree(projectId)).then((res) => asList<ApiCollectionNode>(res.data)),

    getRequest: (requestId: string): Promise<ApiRequestDetail> =>
        api.get(PORTAL_API_PATHS.request(requestId)).then((res) => res.data),

    listDocs: (projectId: string): Promise<ApiDocRecord[]> =>
        api.get(PORTAL_API_PATHS.docs(projectId)).then((res) => asList<ApiDocRecord>(res.data)),

    getDoc: (docId: string): Promise<ApiDocRecord> =>
        api.get(PORTAL_API_PATHS.doc(docId)).then((res) => res.data),

    listEnvironments: (projectId: string): Promise<ApiEnvironmentRecord[]> =>
        api
            .get(PORTAL_API_PATHS.environments(projectId))
            .then((res) => asList<ApiEnvironmentRecord>(res.data)),

    listHistory: (projectId: string): Promise<ApiHistoryEntry[]> =>
        api.get(PORTAL_API_PATHS.history(projectId)).then((res) => normalizeHistoryEntries(res.data)),

    execute: (projectId: string, requestId: string): Promise<ApiExecutionResult> =>
        api.post(PORTAL_API_PATHS.execute(projectId), { requestId }).then((res) => res.data),

    // ------------------------------------------------------------------
    // Mutations (ACL-gated server-side; UI hides/disables by level)
    // ------------------------------------------------------------------
    createCollection: (
        projectId: string,
        input: { name: string; description?: string }
    ): Promise<ApiCollectionNode> =>
        api.post(PORTAL_API_MUTATION_PATHS.collections(projectId), input).then((res) => res.data),

    updateCollection: (
        projectId: string,
        collectionId: string,
        input: { name?: string; description?: string | null; documentation?: string | null }
    ): Promise<unknown> =>
        api
            .put(PORTAL_API_MUTATION_PATHS.collection(projectId, collectionId), input)
            .then((res) => res.data),

    deleteCollection: (projectId: string, collectionId: string, force = false): Promise<void> =>
        api
            .delete(PORTAL_API_MUTATION_PATHS.collection(projectId, collectionId), force ? { params: { force: true } } : undefined)
            .then(() => undefined),

    createFolder: (
        projectId: string,
        collectionId: string,
        input: { name: string; parentId?: string | null; description?: string }
    ): Promise<ApiTreeFolder> =>
        api
            .post(PORTAL_API_MUTATION_PATHS.folders(projectId, collectionId), input)
            .then((res) => res.data),

    updateFolder: (
        projectId: string,
        folderId: string,
        input: { name?: string; description?: string | null; documentation?: string | null }
    ): Promise<unknown> =>
        api.put(PORTAL_API_MUTATION_PATHS.folder(projectId, folderId), input).then((res) => res.data),

    deleteFolder: (projectId: string, folderId: string, force = false): Promise<void> =>
        api
            .delete(PORTAL_API_MUTATION_PATHS.folder(projectId, folderId), force ? { params: { force: true } } : undefined)
            .then(() => undefined),

    createRequest: (
        projectId: string,
        collectionId: string,
        input: { name: string; folderId?: string | null; method?: string; url?: string }
    ): Promise<ApiRequestDetail> =>
        api
            .post(PORTAL_API_MUTATION_PATHS.requests(projectId, collectionId), input)
            .then((res) => res.data),

    updateRequest: (
        projectId: string,
        requestId: string,
        input: ApiRequestInput
    ): Promise<ApiRequestDetail> =>
        api
            .put(PORTAL_API_MUTATION_PATHS.request(projectId, requestId), input)
            .then((res) => res.data),

    deleteRequest: (projectId: string, requestId: string): Promise<void> =>
        api.delete(PORTAL_API_MUTATION_PATHS.request(projectId, requestId)).then(() => undefined),

    createDoc: (projectId: string, input: ApiDocInput): Promise<ApiDocRecord> =>
        api.post(PORTAL_API_MUTATION_PATHS.docs(projectId), input).then((res) => res.data),

    updateDoc: (projectId: string, docId: string, input: Partial<ApiDocInput>): Promise<ApiDocRecord> =>
        api.put(PORTAL_API_MUTATION_PATHS.doc(projectId, docId), input).then((res) => res.data),

    deleteDoc: (projectId: string, docId: string): Promise<void> =>
        api.delete(PORTAL_API_MUTATION_PATHS.doc(projectId, docId)).then(() => undefined),

    createEnvironment: (
        projectId: string,
        input: { name: string; variables: ApiEnvironmentVariable[] }
    ): Promise<ApiEnvironmentRecord> =>
        api.post(PORTAL_API_MUTATION_PATHS.environments(projectId), input).then((res) => res.data),

    updateEnvironment: (
        projectId: string,
        envId: string,
        input: { name?: string; variables?: ApiEnvironmentVariable[] }
    ): Promise<ApiEnvironmentRecord> =>
        api
            .put(PORTAL_API_MUTATION_PATHS.environment(projectId, envId), input)
            .then((res) => res.data),

    activateEnvironment: (projectId: string, envId: string): Promise<unknown> =>
        api.post(PORTAL_API_MUTATION_PATHS.environmentActivate(projectId, envId)).then((res) => res.data),

    deleteEnvironment: (projectId: string, envId: string): Promise<void> =>
        api.delete(PORTAL_API_MUTATION_PATHS.environment(projectId, envId)).then(() => undefined),

    // ------------------------------------------------------------------
    // Access grants (main client / manage-level; server enforces)
    // ------------------------------------------------------------------
    listAccess: (projectId: string, collectionId: string): Promise<ApiAccessGrant[]> =>
        api
            .get(PORTAL_API_ACCESS_PATHS.collection(projectId, collectionId))
            .then((res) => asList<ApiAccessGrant>(res.data)),

    upsertAccess: (
        projectId: string,
        collectionId: string,
        input: ApiAccessGrantInput
    ): Promise<ApiAccessGrant> =>
        api
            .put(PORTAL_API_ACCESS_PATHS.collection(projectId, collectionId), input)
            .then((res) => res.data),

    deleteAccess: (projectId: string, collectionId: string, grantId: string): Promise<void> =>
        api
            .delete(PORTAL_API_ACCESS_PATHS.collectionGrant(projectId, collectionId, grantId))
            .then(() => undefined),

    listDocAccess: (projectId: string, docId: string): Promise<ApiAccessGrant[]> =>
        api
            .get(PORTAL_API_ACCESS_PATHS.doc(projectId, docId))
            .then((res) => asList<ApiAccessGrant>(res.data)),

    upsertDocAccess: (
        projectId: string,
        docId: string,
        input: ApiAccessGrantInput
    ): Promise<ApiAccessGrant> =>
        api.put(PORTAL_API_ACCESS_PATHS.doc(projectId, docId), input).then((res) => res.data),

    deleteDocAccess: (projectId: string, docId: string, grantId: string): Promise<void> =>
        api
            .delete(PORTAL_API_ACCESS_PATHS.docGrant(projectId, docId, grantId))
            .then(() => undefined),
};

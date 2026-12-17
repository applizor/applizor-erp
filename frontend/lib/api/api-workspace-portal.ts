/**
 * Client portal API Workspace wrappers (Phase A8 part 2).
 *
 * Portal actor = main client ya client team member (token `type` claim
 * `client` / `client_member`). Read + execute subset only: no collection /
 * request mutations. Access management is main-client only and scoped to the
 * client's own team members.
 *
 * Backend reality (verified 2026-12-16):
 *   - `POST /portal/projects/:id/api/execute` exists
 *     (backend/src/server.ts mounts `portalApiExecutionRouter`).
 *   - The read subset is served by the same dual-actor endpoints the staff
 *     workspace uses: `authenticateApiWorkspaceActor` accepts client and
 *     client_member tokens, and each controller resolves project access via
 *     `getProjectAccess` (backend/src/routes/api-workspace.routes.ts).
 *     Dedicated `/portal/projects/:id/api/tree|requests|docs|environments|history`
 *     routes are being mounted by the backend; expected paths are noted per
 *     entry below and only this constant changes when they land.
 *
 * Every path lives in `PORTAL_API_PATHS` / `PORTAL_API_ACCESS_PATHS` so the
 * final portal contract is a one-line change per entry.
 */
import api from '@/lib/api';
import {
    normalizeHistoryEntries,
    type ApiAccessGrant,
    type ApiAccessGrantInput,
    type ApiCollectionNode,
    type ApiDocRecord,
    type ApiEnvironmentRecord,
    type ApiExecutionResult,
    type ApiHistoryEntry,
    type ApiRequestDetail,
} from './api-workspace';

export const PORTAL_API_PATHS = {
    /**
     * Dual-actor collection tree (access-filtered by the backend).
     * Expected dedicated portal route: `/portal/projects/${projectId}/api/tree`.
     */
    tree: (projectId: string) => `/projects/${projectId}/api/collections`,
    /**
     * Dual-actor request detail (read-only for portal actors).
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
 * Portal access management (main client only, own client team members).
 * Backend contract: GET/PUT/DELETE
 * `/portal/projects/:id/api/collections/:collectionId/access[/:grantId]`
 * (collection-level only; folder grants stay with the project team).
 */
export const PORTAL_API_ACCESS_PATHS = {
    collection: (projectId: string, collectionId: string) =>
        `/portal/projects/${projectId}/api/collections/${collectionId}/access`,
    collectionGrant: (projectId: string, collectionId: string, grantId: string) =>
        `/portal/projects/${projectId}/api/collections/${collectionId}/access/${grantId}`,
};

export const portalApiWorkspace = {
    listCollections: (projectId: string): Promise<ApiCollectionNode[]> =>
        api
            .get(PORTAL_API_PATHS.tree(projectId))
            .then((res) => (Array.isArray(res.data) ? res.data : [])),

    getRequest: (requestId: string): Promise<ApiRequestDetail> =>
        api.get(PORTAL_API_PATHS.request(requestId)).then((res) => res.data),

    listDocs: (projectId: string): Promise<ApiDocRecord[]> =>
        api.get(PORTAL_API_PATHS.docs(projectId)).then((res) => (Array.isArray(res.data) ? res.data : [])),

    getDoc: (docId: string): Promise<ApiDocRecord> =>
        api.get(PORTAL_API_PATHS.doc(docId)).then((res) => res.data),

    listEnvironments: (projectId: string): Promise<ApiEnvironmentRecord[]> =>
        api
            .get(PORTAL_API_PATHS.environments(projectId))
            .then((res) => (Array.isArray(res.data) ? res.data : [])),

    listHistory: (projectId: string): Promise<ApiHistoryEntry[]> =>
        api.get(PORTAL_API_PATHS.history(projectId)).then((res) => normalizeHistoryEntries(res.data)),

    execute: (projectId: string, requestId: string): Promise<ApiExecutionResult> =>
        api.post(PORTAL_API_PATHS.execute(projectId), { requestId }).then((res) => res.data),

    // Access grants (main client; the server enforces the actor rules).
    listAccess: (projectId: string, collectionId: string): Promise<ApiAccessGrant[]> =>
        api
            .get(PORTAL_API_ACCESS_PATHS.collection(projectId, collectionId))
            .then((res) => (Array.isArray(res.data) ? res.data : [])),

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
};

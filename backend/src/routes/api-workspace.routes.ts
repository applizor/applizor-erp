/**
 * API Workspace routes (Enterprise: Pre-Creation Permissions + Team Grants + Batch Matrix
 * + Collection/Folder Detail + Reorder + Search + Portal Parity + Module Gate).
 */

import { NextFunction, Request, Response, Router } from 'express';
import jwt from 'jsonwebtoken';
import prisma from '../prisma/client';
import { authenticate, checkPermission, AuthRequest } from '../middleware/auth';
import { authenticateClient, ClientAuthRequest } from '../middleware/client.auth';
import { requireModule } from '../middleware/enforcePlanLimit';
import { postmanFileUpload } from '../middleware/upload';
import { JWT_SECRET, TokenPayload } from '../utils/jwt';
import * as apiWorkspaceController from '../controllers/api-workspace.controller';
import * as apiCollectionIoController from '../controllers/api-collection-io.controller';
import { clearRequestHistory, listRequestHistory } from '../controllers/api-execution.controller';

export const authenticateApiWorkspaceActor = async (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
    if (!token) return res.status(401).json({ error: 'Authentication required' });

    let decoded: TokenPayload;
    try {
        decoded = jwt.verify(token, JWT_SECRET) as TokenPayload;
    } catch (error: any) {
        if (error?.name === 'TokenExpiredError') return res.status(401).json({ error: 'Token expired' });
        return res.status(401).json({ error: 'Invalid token' });
    }
    if (!decoded?.userId) return res.status(401).json({ error: 'Invalid token payload' });

    if (decoded.type === 'client' || decoded.type === 'client_member') {
        return authenticateClient(req as ClientAuthRequest, res, next);
    }
    if (decoded.type === 'staff') {
        return authenticate(req as AuthRequest, res, next);
    }

    const staffUser = await prisma.user.findUnique({ where: { id: decoded.userId }, select: { id: true } });
    if (staffUser) return authenticate(req as AuthRequest, res, next);
    return authenticateClient(req as ClientAuthRequest, res, next);
};

const staffProjectPermission = (action: 'read' | 'update') => {
    const check = checkPermission('Project', action);
    return (req: Request, res: Response, next: NextFunction) => {
        if ((req as ClientAuthRequest).portalActor) return next();
        return check(req as AuthRequest, res, next);
    };
};

// Keep project collection/workspace mutations accessible to members who hold
// explicit pre-creation ApiWorkspacePermission grants even without global Project.update!
const staffProjectReadOrApiAccess = staffProjectPermission('read');

/**
 * Project-scoped routes (`/api/projects/:id/api/...`).
 */
export const projectApiCollectionRouter = Router();

projectApiCollectionRouter.get(
    '/:id/api/collections',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.listProjectCollections,
);

projectApiCollectionRouter.post(
    '/:id/api/collections',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.createProjectCollection,
);

projectApiCollectionRouter.get(
    '/:id/api/environments',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.listProjectEnvironments,
);

projectApiCollectionRouter.get(
    '/:id/api/docs',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.listProjectDocs,
);

projectApiCollectionRouter.post(
    '/:id/api/docs',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.createProjectDoc,
);

// Settings, Pre-Creation Permissions, Candidates & Batch Access Matrix
projectApiCollectionRouter.get(
    '/:id/api/settings',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.getWorkspaceSettings,
);
projectApiCollectionRouter.put(
    '/:id/api/settings',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.updateWorkspaceSettings,
);
projectApiCollectionRouter.get(
    '/:id/api/permissions/me',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.getMyWorkspacePermissions,
);
projectApiCollectionRouter.get(
    '/:id/api/permissions',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.listWorkspacePermissions,
);
projectApiCollectionRouter.put(
    '/:id/api/permissions',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.upsertWorkspacePermission,
);
projectApiCollectionRouter.delete(
    '/:id/api/permissions/:permId',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.deleteWorkspacePermission,
);
projectApiCollectionRouter.get(
    '/:id/api/candidates',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.listAccessCandidates,
);
projectApiCollectionRouter.get(
    '/:id/api/access-matrix',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.getAccessMatrix,
);
projectApiCollectionRouter.put(
    '/:id/api/access-matrix/batch',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.batchUpdateAccessMatrix,
);

// Search & Reorder
projectApiCollectionRouter.get(
    '/:id/api/search',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.searchWorkspace,
);
projectApiCollectionRouter.put(
    '/:id/api/reorder',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.reorderWorkspaceItems,
);
projectApiCollectionRouter.get(
    '/:id/api/session',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.getWorkspaceSession,
);
projectApiCollectionRouter.put(
    '/:id/api/session',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiWorkspaceController.putWorkspaceSession,
);

// Postman import/export project-scoped paths
projectApiCollectionRouter.post(
    '/:id/api/import-postman',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    postmanFileUpload('file'),
    apiCollectionIoController.importPostmanCollection,
);

projectApiCollectionRouter.get(
    '/:id/api/export-postman',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    apiCollectionIoController.exportPostmanCollection,
);

projectApiCollectionRouter.get(
    '/:id/api/history',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    listRequestHistory,
);
projectApiCollectionRouter.delete(
    '/:id/api/history',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectReadOrApiAccess,
    clearRequestHistory,
);

// ---------------------------------------------------------------------------
// Default /api/api-workspace router (dual actor + projects module gate)
// ---------------------------------------------------------------------------

const router = Router();
router.use(authenticateApiWorkspaceActor);
router.use(requireModule('projects'));

router.get('/history', listRequestHistory);

// Collections
router.get('/collections/:collectionId', apiWorkspaceController.getCollectionDetail);
router.put('/collections/:collectionId', apiWorkspaceController.updateCollection);
router.patch('/collections/:collectionId/variables', apiWorkspaceController.patchCollectionVariables);
router.delete('/collections/:collectionId', apiWorkspaceController.deleteCollection);
router.post('/collections/:collectionId/duplicate', apiWorkspaceController.duplicateCollection);

// Folders
router.post('/collections/:collectionId/folders', apiWorkspaceController.createFolder);
router.get('/folders/:folderId', apiWorkspaceController.getFolderDetail);
router.put('/folders/:folderId', apiWorkspaceController.updateFolder);
router.delete('/folders/:folderId', apiWorkspaceController.deleteFolder);
router.post('/folders/:folderId/duplicate', apiWorkspaceController.duplicateFolder);

// Requests
router.post('/collections/:collectionId/requests', apiWorkspaceController.createRequest);
router.get('/requests/:requestId', apiWorkspaceController.getRequestDetail);
router.put('/requests/:requestId', apiWorkspaceController.updateRequest);
router.delete('/requests/:requestId', apiWorkspaceController.deleteRequest);
router.post('/requests/:requestId/duplicate', apiWorkspaceController.duplicateRequest);

// Environments
router.post('/environments', apiWorkspaceController.createEnvironment);
router.put('/environments/:envId', apiWorkspaceController.updateEnvironment);
router.patch('/environments/:envId/variables', apiWorkspaceController.patchEnvironmentVariables);
router.delete('/environments/:envId', apiWorkspaceController.deleteEnvironment);
router.post('/environments/:envId/duplicate', apiWorkspaceController.duplicateEnvironment);
router.post('/environments/:envId/activate', apiWorkspaceController.activateEnvironment);

// Docs
router.get('/docs/:docId', apiWorkspaceController.getDoc);
router.put('/docs/:docId', apiWorkspaceController.updateDoc);
router.delete('/docs/:docId', apiWorkspaceController.deleteDoc);

// Access grants
router.get('/collections/:collectionId/access', apiWorkspaceController.listCollectionAccess);
router.put('/collections/:collectionId/access', apiWorkspaceController.grantCollectionAccess);
router.delete('/collections/:collectionId/access/:grantId', apiWorkspaceController.revokeCollectionAccess);
router.get('/folders/:folderId/access', apiWorkspaceController.listFolderAccess);
router.put('/folders/:folderId/access', apiWorkspaceController.grantFolderAccess);
router.delete('/folders/:folderId/access/:grantId', apiWorkspaceController.revokeFolderAccess);

router.get('/docs/:docId/access', apiWorkspaceController.listDocAccess);
router.put('/docs/:docId/access', apiWorkspaceController.grantDocAccess);
router.delete('/docs/:docId/access/:grantId', apiWorkspaceController.revokeDocAccess);

// ---------------------------------------------------------------------------
// Client portal surface: /api/portal/projects/:id/api (mergeParams)
// ---------------------------------------------------------------------------

export const requireClientAdmin = (req: ClientAuthRequest, res: Response, next: NextFunction) => {
    if (req.portalActor?.actorType !== 'client') {
        return res.status(403).json({ error: 'Only the client admin can manage API access' });
    }
    return next();
};

export const requireStaffApiAdmin = (_req: ClientAuthRequest, res: Response) => {
    return res.status(403).json({ error: 'Only project staff administrators can manage API access' });
};

export const portalApiWorkspaceRouter = Router({ mergeParams: true });
portalApiWorkspaceRouter.use(authenticateClient);

portalApiWorkspaceRouter.get('/collections', apiWorkspaceController.listProjectCollections);
portalApiWorkspaceRouter.post('/collections', apiWorkspaceController.createProjectCollection);
portalApiWorkspaceRouter.get('/collections/:collectionId', apiWorkspaceController.getCollectionDetail);
portalApiWorkspaceRouter.put('/collections/:collectionId', apiWorkspaceController.updateCollection);
portalApiWorkspaceRouter.patch('/collections/:collectionId/variables', apiWorkspaceController.patchCollectionVariables);
portalApiWorkspaceRouter.delete('/collections/:collectionId', apiWorkspaceController.deleteCollection);
portalApiWorkspaceRouter.post('/collections/:collectionId/duplicate', apiWorkspaceController.duplicateCollection);

portalApiWorkspaceRouter.post('/collections/:collectionId/folders', apiWorkspaceController.createFolder);
portalApiWorkspaceRouter.get('/folders/:folderId', apiWorkspaceController.getFolderDetail);
portalApiWorkspaceRouter.put('/folders/:folderId', apiWorkspaceController.updateFolder);
portalApiWorkspaceRouter.delete('/folders/:folderId', apiWorkspaceController.deleteFolder);
portalApiWorkspaceRouter.post('/folders/:folderId/duplicate', apiWorkspaceController.duplicateFolder);

portalApiWorkspaceRouter.post('/collections/:collectionId/requests', apiWorkspaceController.createRequest);
portalApiWorkspaceRouter.get('/requests/:requestId', apiWorkspaceController.getRequestDetail);
portalApiWorkspaceRouter.put('/requests/:requestId', apiWorkspaceController.updateRequest);
portalApiWorkspaceRouter.delete('/requests/:requestId', apiWorkspaceController.deleteRequest);
portalApiWorkspaceRouter.post('/requests/:requestId/duplicate', apiWorkspaceController.duplicateRequest);

portalApiWorkspaceRouter.get('/docs', apiWorkspaceController.listProjectDocs);
portalApiWorkspaceRouter.post('/docs', apiWorkspaceController.createProjectDoc);
portalApiWorkspaceRouter.get('/docs/:docId', apiWorkspaceController.getDoc);
portalApiWorkspaceRouter.put('/docs/:docId', apiWorkspaceController.updateDoc);
portalApiWorkspaceRouter.delete('/docs/:docId', apiWorkspaceController.deleteDoc);

portalApiWorkspaceRouter.get('/environments', apiWorkspaceController.listProjectEnvironments);
portalApiWorkspaceRouter.post('/environments', apiWorkspaceController.createEnvironment);
portalApiWorkspaceRouter.put('/environments/:envId', apiWorkspaceController.updateEnvironment);
portalApiWorkspaceRouter.patch('/environments/:envId/variables', apiWorkspaceController.patchEnvironmentVariables);
portalApiWorkspaceRouter.delete('/environments/:envId', apiWorkspaceController.deleteEnvironment);
portalApiWorkspaceRouter.post('/environments/:envId/duplicate', apiWorkspaceController.duplicateEnvironment);
portalApiWorkspaceRouter.post('/environments/:envId/activate', apiWorkspaceController.activateEnvironment);

portalApiWorkspaceRouter.get('/history', listRequestHistory);
portalApiWorkspaceRouter.delete('/history', clearRequestHistory);
portalApiWorkspaceRouter.get('/search', apiWorkspaceController.searchWorkspace);
portalApiWorkspaceRouter.put('/reorder', apiWorkspaceController.reorderWorkspaceItems);
portalApiWorkspaceRouter.get('/session', apiWorkspaceController.getWorkspaceSession);
portalApiWorkspaceRouter.put('/session', apiWorkspaceController.putWorkspaceSession);

// Portal Settings / Pre-Creation Permissions / Batch Access Matrix (staff-controlled; read-only on portal)
portalApiWorkspaceRouter.get('/settings', apiWorkspaceController.getWorkspaceSettings);
portalApiWorkspaceRouter.put('/settings', requireStaffApiAdmin);
portalApiWorkspaceRouter.get('/permissions/me', apiWorkspaceController.getMyWorkspacePermissions);
portalApiWorkspaceRouter.get('/permissions', requireStaffApiAdmin);
portalApiWorkspaceRouter.put('/permissions', requireStaffApiAdmin);
portalApiWorkspaceRouter.delete('/permissions/:permId', requireStaffApiAdmin);
portalApiWorkspaceRouter.get('/candidates', requireStaffApiAdmin);
portalApiWorkspaceRouter.get('/access-matrix', requireStaffApiAdmin);
portalApiWorkspaceRouter.put('/access-matrix/batch', requireStaffApiAdmin);

// Access grants are strictly staff-controlled (403 on portal)
portalApiWorkspaceRouter.get('/collections/:collectionId/access', requireStaffApiAdmin);
portalApiWorkspaceRouter.put('/collections/:collectionId/access', requireStaffApiAdmin);
portalApiWorkspaceRouter.delete('/collections/:collectionId/access/:grantId', requireStaffApiAdmin);
portalApiWorkspaceRouter.get('/folders/:folderId/access', requireStaffApiAdmin);
portalApiWorkspaceRouter.put('/folders/:folderId/access', requireStaffApiAdmin);
portalApiWorkspaceRouter.delete('/folders/:folderId/access/:grantId', requireStaffApiAdmin);

portalApiWorkspaceRouter.get('/docs/:docId/access', apiWorkspaceController.listDocAccessForActor);
portalApiWorkspaceRouter.put('/docs/:docId/access', requireStaffApiAdmin);
portalApiWorkspaceRouter.delete('/docs/:docId/access/:grantId', requireStaffApiAdmin);

// Portal Postman IO
portalApiWorkspaceRouter.post('/import-postman', postmanFileUpload('file'), apiCollectionIoController.importPostmanCollection);
portalApiWorkspaceRouter.get('/export-postman', apiCollectionIoController.exportPostmanCollection);
portalApiWorkspaceRouter.post('/import-postman-environment', postmanFileUpload('file'), apiCollectionIoController.importPostmanEnvironment);
portalApiWorkspaceRouter.get('/environments/:envId/export-postman', apiCollectionIoController.exportPostmanEnvironment);
portalApiWorkspaceRouter.post('/collections/:collectionId/import-curl', apiCollectionIoController.importCurl);
portalApiWorkspaceRouter.get('/requests/:requestId/curl', apiCollectionIoController.exportCurl);

export default router;

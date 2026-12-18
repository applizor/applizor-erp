/**
 * API Workspace routes.
 *
 * Do surfaces:
 * 1. `/api/api-workspace` (default router): collection/folder/request CRUD.
 *    Dual actor auth: staff JWT ya client portal JWT (main client / team member).
 * 2. `projectApiCollectionRouter`: project-scoped list/create collection,
 *    project.routes.ts me staff-only `authenticate` se PEHLE mount hota hai.
 */

import { NextFunction, Request, Response, Router } from 'express';
import jwt from 'jsonwebtoken';
import prisma from '../prisma/client';
import { authenticate, checkPermission, AuthRequest } from '../middleware/auth';
import { authenticateClient, ClientAuthRequest } from '../middleware/client.auth';
import { requireModule } from '../middleware/enforcePlanLimit';
import { upload } from '../middleware/upload';
import { JWT_SECRET, TokenPayload } from '../utils/jwt';
import * as apiWorkspaceController from '../controllers/api-workspace.controller';
import * as apiCollectionIoController from '../controllers/api-collection-io.controller';
import { listRequestHistory } from '../controllers/api-execution.controller';

/**
 * Staff aur client portal dono ke liye auth.
 * Token `type` claim se dispatch hota hai; legacy claim-less token ke liye
 * id lookup se decide hota hai (staff user vs client/member).
 */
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

    // Legacy (claim-less) token: id kiska hai DB se decide karo.
    const staffUser = await prisma.user.findUnique({ where: { id: decoded.userId }, select: { id: true } });
    if (staffUser) return authenticate(req as AuthRequest, res, next);
    return authenticateClient(req as ClientAuthRequest, res, next);
};

/**
 * Staff-only permission check; portal actor ke liye project access controller
 * ke andar getProjectAccess se verify hoti hai.
 */
const staffProjectPermission = (action: 'read' | 'update') => {
    const check = checkPermission('Project', action);
    return (req: Request, res: Response, next: NextFunction) => {
        if ((req as ClientAuthRequest).portalActor) return next();
        return check(req as AuthRequest, res, next);
    };
};

/**
 * Project-scoped routes (`/api/projects/:id/api/collections`).
 * Dual actor hone ki wajah se project.routes ke global staff `authenticate` se
 * pehle register hota hai.
 */
export const projectApiCollectionRouter = Router();

projectApiCollectionRouter.get(
    '/:id/api/collections',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectPermission('read'),
    apiWorkspaceController.listProjectCollections,
);

projectApiCollectionRouter.post(
    '/:id/api/collections',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectPermission('update'),
    apiWorkspaceController.createProjectCollection,
);

// Environments (read) + Docs (read/write). Env mutations collectionless
// `/api/api-workspace/environments` par hain (workspace router neeche).
projectApiCollectionRouter.get(
    '/:id/api/environments',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectPermission('read'),
    apiWorkspaceController.listProjectEnvironments,
);

projectApiCollectionRouter.get(
    '/:id/api/docs',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectPermission('read'),
    apiWorkspaceController.listProjectDocs,
);

projectApiCollectionRouter.post(
    '/:id/api/docs',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectPermission('update'),
    apiWorkspaceController.createProjectDoc,
);

// Postman import/export project-scoped paths (design doc): thin handlers jo
// collection-level IO controller ko hi call karte hain (projectId params.id se).
projectApiCollectionRouter.post(
    '/:id/api/import-postman',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectPermission('update'),
    upload.single('file'),
    apiCollectionIoController.importPostmanCollection,
);

projectApiCollectionRouter.get(
    '/:id/api/export-postman',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectPermission('read'),
    apiCollectionIoController.exportPostmanCollection,
);

projectApiCollectionRouter.get(
    '/:id/api/history',
    authenticateApiWorkspaceActor,
    requireModule('projects'),
    staffProjectPermission('read'),
    listRequestHistory,
);

const router = Router();
router.use(authenticateApiWorkspaceActor);

// Execution history (self-scoped). Project-scoped twin neeche/upar project router par hai.
router.get('/history', listRequestHistory);

// Collections
router.put('/collections/:collectionId', apiWorkspaceController.updateCollection);
router.delete('/collections/:collectionId', apiWorkspaceController.deleteCollection);

// Folders
router.post('/collections/:collectionId/folders', apiWorkspaceController.createFolder);
router.put('/folders/:folderId', apiWorkspaceController.updateFolder);
router.delete('/folders/:folderId', apiWorkspaceController.deleteFolder);

// Requests
router.post('/collections/:collectionId/requests', apiWorkspaceController.createRequest);
router.get('/requests/:requestId', apiWorkspaceController.getRequestDetail);
router.put('/requests/:requestId', apiWorkspaceController.updateRequest);
router.delete('/requests/:requestId', apiWorkspaceController.deleteRequest);
router.post('/requests/:requestId/duplicate', apiWorkspaceController.duplicateRequest);

// Environments (projectId body me; edit = staff manager ya main client)
router.post('/environments', apiWorkspaceController.createEnvironment);
router.put('/environments/:envId', apiWorkspaceController.updateEnvironment);
router.delete('/environments/:envId', apiWorkspaceController.deleteEnvironment);
router.post('/environments/:envId/activate', apiWorkspaceController.activateEnvironment);

// Docs (standalone pages; project-scoped tree/create project router par hai)
router.get('/docs/:docId', apiWorkspaceController.getDoc);
router.put('/docs/:docId', apiWorkspaceController.updateDoc);
router.delete('/docs/:docId', apiWorkspaceController.deleteDoc);

// Access grants (manage level; ACL resolver collection/folder inheritance handle karta hai)
router.get('/collections/:collectionId/access', apiWorkspaceController.listCollectionAccess);
router.put('/collections/:collectionId/access', apiWorkspaceController.grantCollectionAccess);
router.delete('/collections/:collectionId/access/:grantId', apiWorkspaceController.revokeCollectionAccess);
router.get('/folders/:folderId/access', apiWorkspaceController.listFolderAccess);
router.put('/folders/:folderId/access', apiWorkspaceController.grantFolderAccess);
router.delete('/folders/:folderId/access/:grantId', apiWorkspaceController.revokeFolderAccess);

// Doc grants (manage on the doc; docs collection/folder grants inherit nahi karte)
router.get('/docs/:docId/access', apiWorkspaceController.listDocAccess);
router.put('/docs/:docId/access', apiWorkspaceController.grantDocAccess);
router.delete('/docs/:docId/access/:grantId', apiWorkspaceController.revokeDocAccess);

// ---------------------------------------------------------------------------
// Client portal surface: /api/portal/projects/:id/api (mergeParams)
// ---------------------------------------------------------------------------

/**
 * Access management sirf main client ke liye (team member 403). Billing routes
 * yahan kabhi mount nahi hote.
 */
export const requireClientAdmin = (req: ClientAuthRequest, res: Response, next: NextFunction) => {
    if (req.portalActor?.actorType !== 'client') {
        return res.status(403).json({ error: 'Only the client admin can manage API access' });
    }
    return next();
};

/**
 * Portal read surface. Handlers wahi hain jo staff surface par: actor
 * resolveApiActor se portal actor banta hai, project gate getProjectAccess se
 * hota hai, aur tree/docs sirf accessible nodes return karte hain.
 */
export const portalApiWorkspaceRouter = Router({ mergeParams: true });
portalApiWorkspaceRouter.use(authenticateClient);

portalApiWorkspaceRouter.get('/collections', apiWorkspaceController.listProjectCollections);
portalApiWorkspaceRouter.get('/requests/:requestId', apiWorkspaceController.getRequestDetail);
portalApiWorkspaceRouter.get('/docs', apiWorkspaceController.listProjectDocs);
portalApiWorkspaceRouter.get('/docs/:docId', apiWorkspaceController.getDoc);
portalApiWorkspaceRouter.get('/environments', apiWorkspaceController.listProjectEnvironments);
portalApiWorkspaceRouter.get('/history', listRequestHistory);

// Write surface: same handlers as staff, har mutation ACL gate ke andar
// (create/update = edit, delete/grants = manage, environments = manage ya main client).
portalApiWorkspaceRouter.post('/collections/:collectionId/folders', apiWorkspaceController.createFolder);
portalApiWorkspaceRouter.put('/folders/:folderId', apiWorkspaceController.updateFolder);
portalApiWorkspaceRouter.delete('/folders/:folderId', apiWorkspaceController.deleteFolder);
portalApiWorkspaceRouter.post('/collections/:collectionId/requests', apiWorkspaceController.createRequest);
portalApiWorkspaceRouter.put('/requests/:requestId', apiWorkspaceController.updateRequest);
portalApiWorkspaceRouter.delete('/requests/:requestId', apiWorkspaceController.deleteRequest);
portalApiWorkspaceRouter.post('/docs', apiWorkspaceController.createProjectDoc);
portalApiWorkspaceRouter.put('/docs/:docId', apiWorkspaceController.updateDoc);
portalApiWorkspaceRouter.delete('/docs/:docId', apiWorkspaceController.deleteDoc);
portalApiWorkspaceRouter.post('/environments', apiWorkspaceController.createEnvironment);
portalApiWorkspaceRouter.put('/environments/:envId', apiWorkspaceController.updateEnvironment);
portalApiWorkspaceRouter.delete('/environments/:envId', apiWorkspaceController.deleteEnvironment);
portalApiWorkspaceRouter.post('/environments/:envId/activate', apiWorkspaceController.activateEnvironment);

// Access grants: main client apni team ke liye (A6 handlers reuse; folder bhi).
portalApiWorkspaceRouter.get(
    '/collections/:collectionId/access',
    requireClientAdmin,
    apiWorkspaceController.listCollectionAccess,
);
portalApiWorkspaceRouter.put(
    '/collections/:collectionId/access',
    requireClientAdmin,
    apiWorkspaceController.grantCollectionAccess,
);
portalApiWorkspaceRouter.delete(
    '/collections/:collectionId/access/:grantId',
    requireClientAdmin,
    apiWorkspaceController.revokeCollectionAccess,
);
portalApiWorkspaceRouter.get('/folders/:folderId/access', requireClientAdmin, apiWorkspaceController.listFolderAccess);
portalApiWorkspaceRouter.put('/folders/:folderId/access', requireClientAdmin, apiWorkspaceController.grantFolderAccess);
portalApiWorkspaceRouter.delete(
    '/folders/:folderId/access/:grantId',
    requireClientAdmin,
    apiWorkspaceController.revokeFolderAccess,
);

// Doc grants: member apna level dekhta hai; grant/revoke manage par (main client default manage).
portalApiWorkspaceRouter.get('/docs/:docId/access', apiWorkspaceController.listDocAccessForActor);
portalApiWorkspaceRouter.put('/docs/:docId/access', apiWorkspaceController.grantDocAccess);
portalApiWorkspaceRouter.delete('/docs/:docId/access/:grantId', apiWorkspaceController.revokeDocAccess);

export default router;

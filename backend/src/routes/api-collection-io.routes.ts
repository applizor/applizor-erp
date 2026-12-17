/**
 * API Workspace collection IO routes (Phase A7): Postman import / export.
 *
 * Mount (server.ts): `app.use('/api/api-workspace', apiCollectionIoRouter);`
 * existing apiWorkspaceRoutes se PEHLE (uska router-level auth middleware
 * warna pehle chalega). Dual actor auth (staff ya client portal).
 */

import { Router } from 'express';
import { upload } from '../middleware/upload';
import { requireModule } from '../middleware/enforcePlanLimit';
import { authenticateApiWorkspaceActor } from './api-workspace.routes';
import * as apiCollectionIoController from '../controllers/api-collection-io.controller';

export const apiCollectionIoRouter = Router();

apiCollectionIoRouter.use(authenticateApiWorkspaceActor);
apiCollectionIoRouter.use(requireModule('projects'));

// Multipart file (field: `file`) ya raw JSON body; 5MB cap controller me.
apiCollectionIoRouter.post(
    '/import-postman',
    upload.single('file'),
    apiCollectionIoController.importPostmanCollection,
);

apiCollectionIoRouter.get('/export-postman', apiCollectionIoController.exportPostmanCollection);

apiCollectionIoRouter.post(
    '/import-postman-environment',
    apiCollectionIoController.importPostmanEnvironment,
);

export default apiCollectionIoRouter;

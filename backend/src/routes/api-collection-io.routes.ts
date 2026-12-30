/**
 * API Workspace collection IO routes: Postman import/export, environment
 * import/export, and cURL import/export.
 *
 * Mount (server.ts): `app.use('/api/api-workspace', apiCollectionIoRouter);`
 * existing apiWorkspaceRoutes se PEHLE (uska router-level auth middleware
 * warna pehle chalega). Dual actor auth (staff ya client portal).
 */

import { Router } from 'express';
import { postmanFileUpload } from '../middleware/upload';
import { requireModule } from '../middleware/enforcePlanLimit';
import { authenticateApiWorkspaceActor } from './api-workspace.routes';
import * as apiCollectionIoController from '../controllers/api-collection-io.controller';

export const apiCollectionIoRouter = Router();

apiCollectionIoRouter.use(authenticateApiWorkspaceActor);
apiCollectionIoRouter.use(requireModule('projects'));

// Multipart file (field: `file`) ya raw JSON body; 25MB cap.
apiCollectionIoRouter.post(
    '/import-postman',
    postmanFileUpload('file'),
    apiCollectionIoController.importPostmanCollection,
);

apiCollectionIoRouter.get('/export-postman', apiCollectionIoController.exportPostmanCollection);

apiCollectionIoRouter.post(
    '/import-postman-environment',
    postmanFileUpload('file'),
    apiCollectionIoController.importPostmanEnvironment,
);

apiCollectionIoRouter.get(
    '/environments/:envId/export-postman',
    apiCollectionIoController.exportPostmanEnvironment,
);

apiCollectionIoRouter.post(
    '/collections/:collectionId/import-curl',
    apiCollectionIoController.importCurl,
);

apiCollectionIoRouter.get(
    '/requests/:requestId/curl',
    apiCollectionIoController.exportCurl,
);

export default apiCollectionIoRouter;

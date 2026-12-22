import { Router } from 'express';
import { generateDocument, healthCheck } from '../controllers/document.controller';
import { authenticate } from '../middleware/auth';
import { enforcePlanLimit } from '../middleware/enforcePlanLimit';
import { documentUpload } from '../middleware/upload';

const router = Router();
const upload = documentUpload; // 10MB fileSize, 1 file - keep in memory for processing

// Public health check?
router.get('/health', healthCheck);

// Generation endpoint - Protected
// 'file' matches the form-data key
router.post('/generate', authenticate, enforcePlanLimit('maxStorageGb'), upload.single('file'), generateDocument);

import { generateFromTemplate, previewDocument, createDocument, uploadSignedDocument, reviewDocument, deleteDocument, publishDocument, updateDocument } from '../controllers/document.controller';
import { bulkGenerateDocuments } from '../controllers/document-bulk.controller';
router.post('/generate-from-template', authenticate, generateFromTemplate);
router.post('/preview', authenticate, previewDocument);
router.post('/publish', authenticate, createDocument);

// Bulk generation - `/:id` routes se pehle declare (consistency; cap 25 items).
router.post('/bulk-generate', authenticate, enforcePlanLimit('maxStorageGb'), bulkGenerateDocuments);

// Workflow Routes
router.post('/:id/publish', authenticate, publishDocument);
router.post('/:id/sign', authenticate, enforcePlanLimit('maxStorageGb'), upload.single('file'), uploadSignedDocument);
router.post('/:id/review', authenticate, reviewDocument);
router.patch('/:id', authenticate, updateDocument);
router.delete('/:id', authenticate, deleteDocument);

// Generic Upload (Employee Self-Service)
// 'file' key must match frontend FormData
// Generic Upload (Employee Self-Service)
// 'file' key must match frontend FormData
import { uploadGenericDocument, generateInstantDocument } from '../controllers/document.controller';
router.post('/upload', authenticate, enforcePlanLimit('maxStorageGb'), upload.single('file'), uploadGenericDocument);
router.post('/generate-instant', authenticate, generateInstantDocument);

export default router;

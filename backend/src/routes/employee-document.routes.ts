import { Router } from 'express';
import { uploadDocument, getMyDocuments, deleteDocument } from '../controllers/employee-document.controller';
import { authenticate } from '../middleware/auth';
import { documentUpload } from '../middleware/upload';

const router = Router();

router.use(authenticate);

router.get('/mine', getMyDocuments);
router.post('/upload', documentUpload.single('file'), uploadDocument);
router.delete('/:id', deleteDocument);

// Note: Admin routes to view employee docs would go here or in a separate controller

export default router;

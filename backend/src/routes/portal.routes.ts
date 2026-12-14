import express from 'express';
import { login } from '../controllers/client.auth.controller';
import {
    getDashboardSummary,
    getMyInvoices,
    getMyProjects,
    getInvoiceDetails,
    getInvoicePdf,
    exportInvoices,
    getMyQuotations,
    getQuotationDetails,
    getQuotationPdf,
    acceptQuotation,
    rejectQuotation,
    getContractPdf,
    getMyContracts,
    getContractDetails,
    getPortalProjectMilestones,
    reviewPortalMilestone,
    getPortalProjectDocuments,
    downloadPortalDocument
} from '../controllers/portal.controller';
import { uploadEditorAsset } from '../controllers/upload.controller';
import { authenticateClient } from '../middleware/client.auth';
import { authLimiter } from '../middleware/rateLimiter';

const router = express.Router();

// Public routes
router.post('/login', authLimiter, login);

// Protected routes
router.get('/dashboard', authenticateClient, getDashboardSummary);
// Quotations
router.get('/quotations', authenticateClient, getMyQuotations);
router.get('/quotations/:id', authenticateClient, getQuotationDetails);
router.get('/quotations/:id/pdf', authenticateClient, getQuotationPdf);
router.post('/quotations/:id/accept', authenticateClient, acceptQuotation);
router.post('/quotations/:id/reject', authenticateClient, rejectQuotation);

// Contracts
router.get('/contracts', authenticateClient, getMyContracts);
router.get('/contracts/:id', authenticateClient, getContractDetails);
router.get('/contracts/:id/pdf', authenticateClient, getContractPdf);

// Projects & Invoices
router.get('/invoices', authenticateClient, getMyInvoices);
router.get('/invoices/export', authenticateClient, exportInvoices);
router.get('/invoices/:id', authenticateClient, getInvoiceDetails);
router.get('/invoices/:id/pdf', authenticateClient, getInvoicePdf);
router.get('/projects', authenticateClient, getMyProjects);
router.get('/projects/:id/milestones', authenticateClient, getPortalProjectMilestones);
router.post('/milestones/:id/review', authenticateClient, reviewPortalMilestone);
router.get('/projects/:id/documents', authenticateClient, getPortalProjectDocuments);
router.get('/documents/:id/download', authenticateClient, downloadPortalDocument);

// Portal Task Management
import * as portalTaskController from '../controllers/portal.task.controller';
import { upload } from '../middleware/upload';

router.post('/upload/editor-asset', authenticateClient, upload.single('file'), uploadEditorAsset);

router.get('/tasks', authenticateClient, portalTaskController.getPortalTasks);
router.get('/tasks/:id', authenticateClient, portalTaskController.getPortalTaskDetails);
router.put('/tasks/:id', authenticateClient, portalTaskController.updatePortalTask);
router.get('/projects/:projectId/members', authenticateClient, portalTaskController.getPortalProjectMembers);
router.post('/tasks', authenticateClient, upload.array('files'), portalTaskController.createPortalTask);
router.get('/tasks/:id/comments', authenticateClient, portalTaskController.getPortalComments);
router.post('/tasks/:id/comments', authenticateClient, portalTaskController.addPortalComment);
router.post('/tasks/:id/documents', authenticateClient, upload.array('files'), portalTaskController.uploadPortalTaskDocument);
router.put('/tasks/:id/status', authenticateClient, portalTaskController.updatePortalTaskStatus);
router.get('/tasks/:id/history', authenticateClient, portalTaskController.getPortalTaskHistory);

// Documents
import { getDocuments, uploadDocument, deleteDocument } from '../controllers/portal.controller';

router.get('/documents', authenticateClient, getDocuments);
router.post('/documents', authenticateClient, upload.single('file'), uploadDocument);
router.delete('/documents/:id', authenticateClient, deleteDocument);

export default router;

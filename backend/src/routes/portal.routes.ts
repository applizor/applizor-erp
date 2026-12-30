import express from 'express';
import {
    login,
    getMe,
    forgotPassword,
    validateSetPasswordToken,
    setPassword,
    resetPassword,
    changePassword,
} from '../controllers/client.auth.controller';
import {
    getDashboardSummary,
    getMyInvoices,
    getMyProjects,
    getMyProjectById,
    getPortalProjectStatuses,
    payPortalInvoice,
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
import { authenticateClient, requireMainClient } from '../middleware/client.auth';
import { authLimiter } from '../middleware/rateLimiter';
import { documentUpload } from '../middleware/upload';
import * as portalMicrosoftController from '../controllers/portal-microsoft.controller';

const router = express.Router();

// Public routes
router.post('/login', authLimiter, login);

// Identity lifecycle (C1) — public, auth se pehle.
router.post('/forgot-password', authLimiter, forgotPassword);
router.get('/set-password', authLimiter, validateSetPasswordToken);
router.post('/set-password', authLimiter, setPassword);
router.post('/reset-password', authLimiter, resetPassword);

// External Client Microsoft 365 OAuth callback (HMAC signed state validated in controller)
router.get('/microsoft/callback', portalMicrosoftController.handlePortalMicrosoftCallback);

// Protected routes
router.get('/me', authenticateClient, getMe);
router.put('/change-password', authenticateClient, changePassword);
router.get('/dashboard', authenticateClient, getDashboardSummary);
// Quotations (billing → main client only)
router.get('/quotations', authenticateClient, requireMainClient, getMyQuotations);
router.get('/quotations/:id', authenticateClient, requireMainClient, getQuotationDetails);
router.get('/quotations/:id/pdf', authenticateClient, requireMainClient, getQuotationPdf);
router.post('/quotations/:id/accept', authenticateClient, requireMainClient, acceptQuotation);
router.post('/quotations/:id/reject', authenticateClient, requireMainClient, rejectQuotation);

// Contracts (billing → main client only)
router.get('/contracts', authenticateClient, requireMainClient, getMyContracts);
router.get('/contracts/:id', authenticateClient, requireMainClient, getContractDetails);
router.get('/contracts/:id/pdf', authenticateClient, requireMainClient, getContractPdf);

// Projects & Invoices
router.get('/invoices', authenticateClient, requireMainClient, getMyInvoices);
router.get('/invoices/export', authenticateClient, requireMainClient, exportInvoices);
router.get('/invoices/:id', authenticateClient, requireMainClient, getInvoiceDetails);
router.get('/invoices/:id/pdf', authenticateClient, requireMainClient, getInvoicePdf);
router.post('/invoices/:id/pay', authenticateClient, requireMainClient, payPortalInvoice);
router.get('/projects', authenticateClient, getMyProjects);
router.get('/projects/:id', authenticateClient, getMyProjectById);
router.get('/projects/:id/statuses', authenticateClient, getPortalProjectStatuses);
router.get('/projects/:id/milestones', authenticateClient, getPortalProjectMilestones);
router.post('/milestones/:id/review', authenticateClient, reviewPortalMilestone);
router.get('/projects/:id/documents', authenticateClient, getPortalProjectDocuments);
router.get('/documents/:id/download', authenticateClient, downloadPortalDocument);

// Portal Task Management
import * as portalTaskController from '../controllers/portal.task.controller';
import { upload } from '../middleware/upload';

router.post('/upload/editor-asset', authenticateClient, upload.single('file'), uploadEditorAsset);

router.get('/tasks', authenticateClient, portalTaskController.getPortalTasks);
router.get('/tasks/user-order', authenticateClient, portalTaskController.getPortalTaskUserOrder);
router.put('/tasks/user-order', authenticateClient, portalTaskController.putPortalTaskUserOrder);
router.get('/tasks/:id', authenticateClient, portalTaskController.getPortalTaskDetails);
router.put('/tasks/:id', authenticateClient, portalTaskController.updatePortalTask);
router.get('/projects/:projectId/members', authenticateClient, portalTaskController.getPortalProjectMembers);
router.post('/tasks', authenticateClient, upload.array('files'), portalTaskController.createPortalTask);
router.get('/tasks/:id/comments', authenticateClient, portalTaskController.getPortalComments);
router.post('/tasks/:id/comments', authenticateClient, portalTaskController.addPortalComment);
router.post('/tasks/:id/documents', authenticateClient, upload.array('files'), portalTaskController.uploadPortalTaskDocument);
router.put('/tasks/:id/status', authenticateClient, portalTaskController.updatePortalTaskStatus);
router.get('/tasks/:id/history', authenticateClient, portalTaskController.getPortalTaskHistory);

// Checklists (P3 item 27): write sirf main client / canManageTasks member
router.post('/tasks/:id/checklist', authenticateClient, portalTaskController.addPortalChecklistItem);
router.put('/tasks/:id/checklist/:itemId', authenticateClient, portalTaskController.updatePortalChecklistItem);
router.delete('/tasks/:id/checklist/:itemId', authenticateClient, portalTaskController.deletePortalChecklistItem);

// Documents
import { getDocuments, uploadDocument, deleteDocument } from '../controllers/portal.controller';

router.get('/documents', authenticateClient, getDocuments);
router.post('/documents', authenticateClient, upload.single('file'), uploadDocument);
router.delete('/documents/:id', authenticateClient, deleteDocument);

// Portal Team (P5b): sirf main client apni team manage karta hai
import * as portalTeamController from '../controllers/portal-team.controller';

router.get('/team', authenticateClient, portalTeamController.getMyTeam);
router.post('/team', authenticateClient, portalTeamController.inviteTeamMember);
router.get('/team/projects', authenticateClient, portalTeamController.getMyProjectsWithTeam);
router.get('/team/projects/:projectId/members', authenticateClient, portalTeamController.getProjectTeamMembers);
router.post('/team/projects/:projectId/members', authenticateClient, portalTeamController.addProjectTeamMember);
router.put('/team/projects/:projectId/members/:memberId', authenticateClient, portalTeamController.updateProjectTeamMember);
router.delete('/team/projects/:projectId/members/:memberId', authenticateClient, portalTeamController.removeProjectTeamMember);
router.put('/team/:memberId', authenticateClient, portalTeamController.updateTeamMember);
router.post('/team/:memberId/resend-invite', authenticateClient, portalTeamController.resendTeamInvite);
router.delete('/team/:memberId', authenticateClient, portalTeamController.removeTeamMember);

// In-app notifications (Phase 2.5): self-scoped for main client + team members
import * as portalNotificationController from '../controllers/portal-notification.controller';

router.get('/notifications', authenticateClient, portalNotificationController.getPortalNotifications);
router.get('/notifications/unread-count', authenticateClient, portalNotificationController.getPortalUnreadNotificationCount);
router.post('/notifications/mark-all-read', authenticateClient, portalNotificationController.markAllPortalNotificationsRead);
router.put('/notifications/:id/read', authenticateClient, portalNotificationController.markPortalNotificationRead);

// Support Tickets (D6-B8, §5.3): scope har route par authenticateClient ke PortalActor se.
import * as portalTicketController from '../controllers/portal.ticket.controller';
import { uploadTicketFiles } from '../utils/upload';

router.get('/tickets', authenticateClient, portalTicketController.getPortalTickets);
router.post('/tickets', authenticateClient, portalTicketController.createPortalTicket);
router.get('/tickets/:id', authenticateClient, portalTicketController.getPortalTicketById);
router.post('/tickets/:id/reply', authenticateClient, portalTicketController.replyPortalTicket);
router.post('/tickets/:id/attachments', authenticateClient, uploadTicketFiles, portalTicketController.uploadPortalTicketAttachments);
router.get('/tickets/:id/attachments/:attachmentId', authenticateClient, portalTicketController.downloadPortalTicketAttachment);

// Portal Microsoft 365 & Teams (external client / guest delegated OAuth)
router.get('/microsoft/status', authenticateClient, portalMicrosoftController.getPortalMicrosoftStatus);
router.get('/microsoft/connect', authenticateClient, portalMicrosoftController.getPortalMicrosoftConnectUrl);
router.delete('/microsoft/connection', authenticateClient, portalMicrosoftController.disconnectPortalMicrosoft);
router.get('/microsoft/teams', authenticateClient, portalMicrosoftController.getPortalTeams);
router.get('/microsoft/teams/:teamId/channels/:channelId/messages', authenticateClient, portalMicrosoftController.getPortalTeamChannelMessages);
router.get('/projects/:id/sharepoint/items', authenticateClient, portalMicrosoftController.listPortalProjectSharePointItems);
router.post('/projects/:id/sharepoint/upload', authenticateClient, documentUpload.single('file'), portalMicrosoftController.uploadPortalSharePointFile);
router.post('/projects/:id/sharepoint/files', authenticateClient, portalMicrosoftController.createPortalSharePointFile);
router.get('/projects/:id/sharepoint/items/:itemId/content', authenticateClient, portalMicrosoftController.downloadPortalSharePointItem);
router.post('/projects/:id/sharepoint/items/:itemId/preview', authenticateClient, portalMicrosoftController.getPortalSharePointItemPreview);
router.get('/projects/:id/sharepoint/items/:itemId/preview-pdf', authenticateClient, portalMicrosoftController.streamPortalSharePointItemPdf);

export default router;

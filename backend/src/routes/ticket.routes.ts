import express from 'express';
import { authenticate } from '../middleware/auth';
import { checkPermission } from '../middleware/auth';
import * as ticketController from '../controllers/ticket.controller';
import * as ticketAttachmentController from '../controllers/ticket-attachment.controller';
import { uploadTicketFiles } from '../utils/upload';

const router = express.Router();

router.use(authenticate);

// Lifecycle
router.post('/', ticketController.createTicket);
router.get('/', ticketController.getTickets);
// Static routes `/:id` se PEHLE declare hote hain, warna 'export'/'sla-policies' id ban jate hain.
router.get('/export', ticketController.exportTickets);
router.get('/sla-policies', ticketController.getSlaPolicies);
router.put('/sla-policies/:priority', ticketController.updateSlaPolicy);
router.get('/:id', ticketController.getTicketById);
router.put('/:id', ticketController.updateTicket);

// Thread
router.post('/:id/reply', ticketController.addReply);

// Attachments (D6-B4) - private storage, download authorized endpoint se
router.post('/:id/attachments', uploadTicketFiles, ticketAttachmentController.uploadTicketAttachments);
router.get('/:id/attachments/:attachmentId', ticketAttachmentController.downloadTicketAttachment);
router.delete('/:id/attachments/:attachmentId', ticketAttachmentController.deleteTicketAttachment);

export default router;

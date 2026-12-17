import { Router } from 'express';
import {
  createClient,
  getClients,
  getClient,
  getClientSummary,
  updateClient,
  deleteClient,
  getClientDocuments,
  approveDocument,
  rejectDocument,
  downloadDocument,
  deleteDocument
} from '../controllers/client.controller';
import {
  getClientTeam,
  inviteClientTeamMember,
  updateClientTeamMember,
  removeClientTeamMember
} from '../controllers/client-team.controller';
import { authenticate } from '../middleware/auth';
import { requireModule } from '../middleware/enforcePlanLimit';
import { uploadLogo, uploadProfilePicture } from '../utils/upload';

const router = Router();

router.use(authenticate);
router.use(requireModule('crm'));

router.post('/', createClient);
router.get('/', getClients);
router.get('/:id', getClient);
router.get('/:id/summary', getClientSummary);
router.put('/:id', updateClient);
router.delete('/:id', deleteClient);

// Document Approval Routes
router.get('/:id/documents', getClientDocuments);
router.get('/:id/documents/:documentId/download', downloadDocument);
router.post('/:id/documents/:documentId/approve', approveDocument);
router.post('/:id/documents/:documentId/reject', rejectDocument);
router.delete('/:id/documents/:documentId', deleteDocument);
// Client Portal Team (portal sub-identities)
router.get('/:id/team', getClientTeam);
router.post('/:id/team', inviteClientTeamMember);
router.put('/:id/team/:memberId', updateClientTeamMember);
router.delete('/:id/team/:memberId', removeClientTeamMember);

router.post('/upload', uploadLogo.single('image'), (req: any, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }
  const filePath = `/uploads/logos/${req.file.filename}`;
  res.json({ filePath });
});

router.post('/upload-profile', uploadProfilePicture.single('image'), (req: any, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }
  const filePath = `/uploads/profiles/${req.file.filename}`;
  res.json({ filePath });
});

export default router;

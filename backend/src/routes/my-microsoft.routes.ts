import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { documentUpload } from '../middleware/upload';
import {
    createMyDriveFile,
    createMyDriveFolder,
    disconnectMyConnection,
    downloadMyDriveItem,
    getMyConnectUrl,
    getMyDriveItemPreview,
    getMyOutlookEvents,
    getMyOutlookMessages,
    getMyStatus,
    getMyTeamChannelMessages,
    getMyTeams,
    handleMyCallback,
    listMyDriveItems,
    sendMyOutlookEmail,
    streamMyDriveItemPdf,
    syncMyTasks,
    updateMyPreferences,
    uploadMyDriveFile,
} from '../controllers/my-microsoft.controller';

const router = Router();

// Public callback: tied strictly to userId + companyId via HMAC signed state.
router.get('/callback', handleMyCallback);

// Self-service authenticated routes: every endpoint scopes strictly to req.user.
router.use(authenticate);

router.get('/status', getMyStatus);
router.get('/connect', getMyConnectUrl);
router.put('/preferences', updateMyPreferences);
router.delete('/connection', disconnectMyConnection);

// OneDrive & Project SharePoint shortcuts
router.get('/drive/items', listMyDriveItems);
router.post('/drive/folders', createMyDriveFolder);
router.post('/drive/files', createMyDriveFile);
router.post('/drive/upload', documentUpload.single('file'), uploadMyDriveFile);
router.get('/drive/items/:itemId/content', downloadMyDriveItem);
router.post('/drive/items/:itemId/preview', getMyDriveItemPreview);
router.get('/drive/items/:itemId/preview-pdf', streamMyDriveItemPdf);

// Outlook Calendar & Inbox
router.get('/outlook/events', getMyOutlookEvents);
router.post('/outlook/sync-tasks', syncMyTasks);
router.get('/outlook/messages', getMyOutlookMessages);
router.post('/outlook/send', sendMyOutlookEmail);

// Teams
router.get('/teams', getMyTeams);
router.get('/teams/:teamId/channels/:channelId/messages', getMyTeamChannelMessages);

export default router;

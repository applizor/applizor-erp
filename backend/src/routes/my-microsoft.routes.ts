import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import {
    disconnectMyConnection,
    getMyConnectUrl,
    getMyStatus,
    handleMyCallback,
    updateMyPreferences,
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

export default router;

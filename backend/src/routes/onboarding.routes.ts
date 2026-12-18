import express from 'express';
import { authenticate } from '../middleware/auth';
import {
    triggerBGV,
    updateBGVStatus,
    initializeChecklist,
    updateChecklistTask,
    getOnboardingStatus,
    getSetupChecklist,
    dismissSetupChecklist,
    resetSetupChecklist
} from '../controllers/onboarding.controller';

const router = express.Router();

// Enforce authentication
router.use(authenticate);

// BGV endpoints
router.post('/bgv/trigger', triggerBGV);
router.put('/bgv/:id', updateBGVStatus);

// Checklist endpoints
router.post('/checklist', initializeChecklist);
router.put('/checklist/:candidateId/task', updateChecklistTask);

// First-run tenant setup checklist (D2) — per-user dismiss/reset
router.get('/checklist', getSetupChecklist);
router.post('/dismiss', dismissSetupChecklist);
router.post('/reset', resetSetupChecklist);

// Overall status view
router.get('/status/:candidateId', getOnboardingStatus);

export default router;

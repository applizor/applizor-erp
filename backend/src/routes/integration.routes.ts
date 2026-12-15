import { Router } from 'express';
import {
    handleSlackWebhook,
    handleTeamsWebhook,
    replyToSlack,
    replyToTeams,
    getProjectIntegration,
    saveProjectIntegration
} from '../controllers/integration.controller';
import { authenticate, checkPermission } from '../middleware/auth';

const router = Router();

router.post('/integrations/slack/webhook', handleSlackWebhook);
router.post('/integrations/teams/webhook', handleTeamsWebhook);

router.post('/integrations/slack/reply', authenticate, replyToSlack);
router.post('/integrations/teams/reply', authenticate, replyToTeams);

router.get('/projects/:projectId/integrations', authenticate, checkPermission('Project', 'read'), getProjectIntegration);
router.post('/projects/:projectId/integrations', authenticate, checkPermission('Project', 'update'), saveProjectIntegration);

export default router;
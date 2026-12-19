import { Router } from 'express';
import {
  createDeal,
  getDeals,
  getDealKanban,
  getDealMetrics,
  getDeal,
  updateDeal,
  updateDealStage,
  deleteDeal,
  getDealActivities,
  addDealActivity,
  updateDealActivity,
  deleteDealActivity,
  completeDealActivity,
} from '../controllers/deal.controller';
import { authenticate } from '../middleware/auth';
import { requireModule } from '../middleware/enforcePlanLimit';

const router = Router();

router.use(authenticate);
router.use(requireModule('crm'));

// IMPORTANT: specific routes (/kanban, /metrics) MUST come before /:id.
router.post('/', createDeal);
router.get('/', getDeals);
router.get('/kanban', getDealKanban);
router.get('/metrics', getDealMetrics);
router.get('/:id', getDeal);
router.put('/:id', updateDeal);
router.put('/:id/stage', updateDealStage);
router.delete('/:id', deleteDeal);

// Activities (§3.1 rows 9-13) - parent deal scope har handler me.
router.get('/:id/activities', getDealActivities);
router.post('/:id/activities', addDealActivity);
router.put('/:id/activities/:activityId', updateDealActivity);
router.delete('/:id/activities/:activityId', deleteDealActivity);
router.post('/:id/activities/:activityId/complete', completeDealActivity);

export default router;

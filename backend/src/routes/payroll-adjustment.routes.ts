import express from 'express';
import {
    applyRevision,
    cancelArrear,
    cancelBonus,
    createBonus,
    createManualArrear,
    getRevision,
    listArrears,
    listBonuses,
    listRevisions,
    statutoryBonusPreview,
} from '../controllers/payroll-adjustment.controller';
import { authenticate } from '../middleware/auth';
import { requireModule } from '../middleware/enforcePlanLimit';

/**
 * D7-T07: revisions / arrears / bonus router (spec §4.2 + §4.3).
 *
 * T12 me `/api/payroll` par payroll.routes ke BAAD mount hota hai. Isliye
 * `router.use` nahi - har route par authenticate + requireModule('payroll'),
 * taaki baaki payroll requests double-process na hon. Sab paths static hain
 * (koi single-segment `/:id` nahi), isliye payroll.routes se shadow nahi hote.
 */
const router = express.Router();

// Revisions
router.post('/revisions', authenticate, requireModule('payroll'), applyRevision);
router.get('/revisions', authenticate, requireModule('payroll'), listRevisions);
router.get('/revisions/:id', authenticate, requireModule('payroll'), getRevision);

// Arrears
router.get('/arrears', authenticate, requireModule('payroll'), listArrears);
router.post('/arrears', authenticate, requireModule('payroll'), createManualArrear);
router.post('/arrears/:id/cancel', authenticate, requireModule('payroll'), cancelArrear);

// Bonus (static /statutory-preview pehle)
router.get('/bonuses', authenticate, requireModule('payroll'), listBonuses);
router.post('/bonuses/statutory-preview', authenticate, requireModule('payroll'), statutoryBonusPreview);
router.post('/bonuses', authenticate, requireModule('payroll'), createBonus);
router.post('/bonuses/:id/cancel', authenticate, requireModule('payroll'), cancelBonus);

export default router;

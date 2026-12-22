import express from 'express';
import {
    approveFnF,
    cancelFnF,
    createFnF,
    downloadFnFPdf,
    getFnF,
    listFnF,
    payFnF,
    previewFnF,
    updateFnF,
} from '../controllers/payroll-fnf.controller';
import { authenticate } from '../middleware/auth';
import { requireModule } from '../middleware/enforcePlanLimit';

/**
 * D7-T10: FnF settlement router (spec §4.4).
 *
 * T12 me `/api/payroll/fnf` par payroll.routes se PEHLE mount hota hai.
 * `/preview` static route `/:id` se pehle register hota hai.
 */
const router = express.Router();

router.use(authenticate);
router.use(requireModule('payroll'));

router.post('/preview', previewFnF);
router.get('/', listFnF);
router.post('/', createFnF);
router.patch('/:id', updateFnF);
router.post('/:id/approve', approveFnF);
router.post('/:id/pay', payFnF);
router.post('/:id/cancel', cancelFnF);
router.get('/:id/pdf', downloadFnFPdf);
router.get('/:id', getFnF);

export default router;

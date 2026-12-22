import express from 'express';
import {
    downloadForm16Pdf,
    downloadMyForm16Pdf,
    generateForm16,
    getForm16Statement,
    getMyForm16Statements,
    issueForm16Statement,
    listForm16Statements,
    preflightForm16,
} from '../controllers/payroll-tax-forms.controller';
import { authenticate } from '../middleware/auth';
import { requireModule } from '../middleware/enforcePlanLimit';

/**
 * D7-T11: Form-16 router (spec §4.5), `/api/payroll/form16` par mount (T12).
 *
 * Static routes (`/mine`, `/mine/:financialYear/pdf`, `/preflight`) `/:employeeId/...`
 * se PEHLE register hain, warna Express 'mine'/'preflight' ko employeeId samajh leta hai.
 */
const router = express.Router();

router.use(authenticate);
router.use(requireModule('payroll'));

// Self-service + static routes pehle
router.get('/mine', getMyForm16Statements);
router.get('/mine/:financialYear/pdf', downloadMyForm16Pdf);
router.get('/preflight', preflightForm16);

// HR routes
router.get('/', listForm16Statements);
router.post('/generate', generateForm16);
router.get('/:employeeId/:financialYear', getForm16Statement);
router.get('/:employeeId/:financialYear/pdf', downloadForm16Pdf);
router.post('/:employeeId/:financialYear/issue', issueForm16Statement);

export default router;

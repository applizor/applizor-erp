import express from 'express';
import {
    approveLoan,
    cancelLoan,
    createLoan,
    getLoan,
    getMyLoans,
    listLoans,
    settleLoans,
} from '../controllers/payroll-loan.controller';
import { authenticate } from '../middleware/auth';
import { requireModule } from '../middleware/enforcePlanLimit';

/**
 * D7: Loans & advances router (spec §4.1) - server.ts me `/api/payroll/loans`
 * par payroll.routes se PEHLE mount hota hai (wiring T12).
 *
 * Static routes (`/mine`) `/:id` se pehle register hote hain. `/settle` T09 me
 * add hota hai. Per-handler `Loan.*` permission checks controller me hain.
 */
const router = express.Router();

router.use(authenticate);
router.use(requireModule('payroll'));

router.get('/mine', getMyLoans);
router.post('/settle', settleLoans);
router.post('/', createLoan);
router.get('/', listLoans);
router.post('/:id/approve', approveLoan);
router.post('/:id/cancel', cancelLoan);
router.get('/:id', getLoan);

export default router;

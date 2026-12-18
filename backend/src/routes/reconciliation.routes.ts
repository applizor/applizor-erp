import { Router } from 'express';
import {
    getReconciliationReport,
    markReconciled,
    getAgingReport,
    importBankStatement,
    getBankStatements,
    getBankStatementById,
    matchStatementLine,
    unmatchStatementLine,
    deleteBankStatement,
    unmarkReconciled
} from '../controllers/reconciliation.controller';
import { authenticate, checkPermission } from '../middleware/auth';

const router = Router();

router.get('/reconciliation', authenticate, getReconciliationReport);
router.post('/reconciliation/mark', authenticate, checkPermission('Accounting', 'update'), markReconciled);
router.post('/reconciliation/unmark', authenticate, checkPermission('Accounting', 'update'), unmarkReconciled);
router.get('/reports/aging', authenticate, getAgingReport);

// D4: bank statement import + line-level match/unmatch
router.post('/reconciliation/statements', authenticate, checkPermission('Accounting', 'update'), importBankStatement);
router.get('/reconciliation/statements', authenticate, checkPermission('Accounting', 'read'), getBankStatements);
router.get('/reconciliation/statements/:id', authenticate, checkPermission('Accounting', 'read'), getBankStatementById);
router.delete('/reconciliation/statements/:id', authenticate, checkPermission('Accounting', 'update'), deleteBankStatement);
router.post('/reconciliation/statements/lines/:lineId/match', authenticate, checkPermission('Accounting', 'update'), matchStatementLine);
router.post('/reconciliation/statements/lines/:lineId/unmatch', authenticate, checkPermission('Accounting', 'update'), unmatchStatementLine);

export default router;

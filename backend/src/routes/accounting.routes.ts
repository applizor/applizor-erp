
import express from 'express';
import { authenticate } from '../middleware/auth';
import { requireModule } from '../middleware/enforcePlanLimit';
import creditNoteRoutes from './credit-note.routes';
import {
    getChartOfAccounts,
    createManualEntry,
    updateManualEntry,
    getGeneralLedgerReport,
    getBalanceSheetReport,
    getProfitAndLossReport,
    getGstSummaryReport,
    getGstr1Export,
    createAccount,
    updateAccount,
    deleteAccount,
    getJournalEntries,
    reconcileLedger,
    deleteJournalEntry,
    exportReport
} from '../controllers/accounting.controller';
import { getDayBookReport } from '../controllers/reports/day-book.controller';
import { getCashFlowReport } from '../controllers/reports/cash-flow.controller';
import { getStatementReport } from '../controllers/reports/statement.controller';
import { getGstr3bReport } from '../controllers/reports/gstr3b.controller';

const router = express.Router();

router.use(authenticate);
router.use(requireModule('accounting'));

router.get('/accounts', getChartOfAccounts);
router.post('/accounts', createAccount);
router.put('/accounts/:id', updateAccount);
router.patch('/accounts/:id', updateAccount);
router.delete('/accounts/:id', deleteAccount);

router.post('/entries', createManualEntry);
router.put('/journal/:id', updateManualEntry);
router.patch('/journal/:id', updateManualEntry);

// Reports
router.get('/reports/day-book', getDayBookReport);
router.get('/reports/cash-flow', getCashFlowReport);
router.get('/reports/statement/:accountId', getStatementReport);
router.get('/reports/gstr-3b', getGstr3bReport);
router.get('/reports/general-ledger/:accountId', getGeneralLedgerReport);
router.get('/reports/balance-sheet', getBalanceSheetReport);
router.get('/reports/profit-loss', getProfitAndLossReport);
router.get('/journal', getJournalEntries);
router.get('/reports/gst-summary', getGstSummaryReport);
router.get('/reports/gstr-1', getGstr1Export);
router.post('/reconcile', reconcileLedger);
router.delete('/journal/:id', deleteJournalEntry);
router.get('/reports/export', exportReport);

// D4: credit notes (draft CRUD + apply -> GL posting + invoice balance application)
router.use('/credit-notes', creditNoteRoutes);

export default router;

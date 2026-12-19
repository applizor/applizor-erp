import express from 'express';
import {
    processPayroll,
    getMyPayrolls,
    getPayrollList,
    getEmployeeSalaryStructure,
    upsertEmployeeSalaryStructure,
    downloadPayslip,
    approvePayroll,
    getStatutoryConfig,
    updateStatutoryConfig,
    getSalaryTemplates,
    getSalaryTemplate,
    createSalaryTemplate,
    updateSalaryTemplate,
    deleteSalaryTemplate,
    bulkAssignTemplate,
    previewTemplateStructure,
    exportCompliance,
    compliancePreflight,
    emailPayslip,
    bulkEmailPayslips,
    postPayrollToAccounting as handlePayrollPosting,
    disbursePayroll
} from '../controllers/payroll.controller';
import {
    getTaxDeclarations,
    submitTaxDeclaration,
    reviewInvestment,
    getPendingReviews
} from '../controllers/tax-declaration.controller';
import { exportPayrollRegister } from '../controllers/reports/payroll-register.controller';
import { authenticate } from '../middleware/auth';
import { requireModule } from '../middleware/enforcePlanLimit';

const router = express.Router();

router.use(authenticate);
router.use(requireModule('payroll'));

router.post('/process', processPayroll);
router.get('/mine', getMyPayrolls);
router.post('/:id/approve', approvePayroll);
router.get('/list', getPayrollList);
router.get('/statutory-config', getStatutoryConfig);
router.post('/statutory-config', updateStatutoryConfig);

// Salary Components: /api/payroll/components par salary-component.routes mounted hai (server.ts) —
// yahan duplicate routes nahi rakhte.

// Salary Templates
router.get('/templates', getSalaryTemplates);
router.post('/templates', createSalaryTemplate);
router.get('/templates/:id', getSalaryTemplate);
router.put('/templates/:id', updateSalaryTemplate);
router.delete('/templates/:id', deleteSalaryTemplate);
router.post('/templates/preview', previewTemplateStructure);

// Tax Declarations
// NOTE: `/declarations/pending` static route ko `/:employeeId` se PEHLE rakhna zaroori hai,
// warna Express "pending" ko employeeId samajh leta hai.
router.get('/declarations/pending', getPendingReviews);
router.get('/declarations/:employeeId', getTaxDeclarations);
router.post('/declarations/submit', submitTaxDeclaration);
router.post('/declarations/investments/:id/review', reviewInvestment);
router.get('/compliance/export', exportCompliance);
router.get('/compliance/preflight', compliancePreflight);

// D10-T7: payroll register CSV export - `/:id/*` routes se PEHLE register hona zaroori hai.
router.get('/reports/register', exportPayrollRegister);

router.post('/run/post-to-accounting', handlePayrollPosting);
router.post('/run/disburse', disbursePayroll);

// Employee Salary Structure
router.get('/structure/:employeeId', getEmployeeSalaryStructure);
router.post('/structure/:employeeId', upsertEmployeeSalaryStructure);
router.post('/structure/bulk-assign', bulkAssignTemplate);

// Payslip Actions
router.get('/:id/payslip', downloadPayslip);
router.post('/:id/email-payslip', emailPayslip);
router.post('/bulk/email-payslips', bulkEmailPayslips);

export default router;

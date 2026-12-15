import { Router } from 'express';
import {
    triggerMonthlyAccrual,
    triggerProbationConfirmation,
    triggerQuotationReminders
} from '../controllers/automation.controller';
import { getAuthUrl, handleCallback } from '../controllers/microsoft-auth.controller';
import { authenticate, checkPermission } from '../middleware/auth';
import { requireSuperAdmin } from '../middleware/superadmin';

const router = Router();

// Manual triggers for testing — pehle bina auth ke GET par the (koi bhi internet se
// all-tenant accrual/probation chala sakta tha). Ab POST + staff auth + platform-admin
// (system Super Admin) hi chala sakta hai, kyunki ye jobs saare tenants ko affect karte hain.
router.post('/monthly-accrual', authenticate, requireSuperAdmin, triggerMonthlyAccrual);
router.post('/probation-confirmation', authenticate, requireSuperAdmin, triggerProbationConfirmation);
router.post('/quotation-reminders', authenticate, requireSuperAdmin, triggerQuotationReminders);

// Microsoft Auth (email OAuth helper)
// auth-url: staff-only, Company.update permission (it hands out a Microsoft consent URL
// bound to the caller's company via the signed state).
// callback: public by necessity (Microsoft redirects the browser here) — the signed,
// verified state ties the token to the right company.
router.get('/microsoft/auth-url', authenticate, checkPermission('Company', 'update'), getAuthUrl);
router.get('/microsoft/callback', handleCallback);

export default router;

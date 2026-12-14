import { Router } from 'express';
import {
    triggerMonthlyAccrual,
    triggerProbationConfirmation,
    triggerQuotationReminders
} from '../controllers/automation.controller';
import { getAuthUrl, handleCallback } from '../controllers/microsoft-auth.controller';
import { authenticate } from '../middleware/auth';
import { requireSuperAdmin } from '../middleware/superadmin';

const router = Router();

// Manual triggers for testing — pehle bina auth ke GET par the (koi bhi internet se
// all-tenant accrual/probation chala sakta tha). Ab POST + staff auth + platform-admin
// (system Super Admin) hi chala sakta hai, kyunki ye jobs saare tenants ko affect karte hain.
router.post('/monthly-accrual', authenticate, requireSuperAdmin, triggerMonthlyAccrual);
router.post('/probation-confirmation', authenticate, requireSuperAdmin, triggerProbationConfirmation);
router.post('/quotation-reminders', authenticate, requireSuperAdmin, triggerQuotationReminders);

// Microsoft Auth (email OAuth helper — callback public hota hai by design)
router.get('/microsoft/auth-url', getAuthUrl);
router.get('/microsoft/callback', handleCallback);

export default router;

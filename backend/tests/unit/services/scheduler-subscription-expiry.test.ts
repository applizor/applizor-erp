import prisma from '@/prisma/client';
import { SchedulerService } from '@/services/scheduler.service';

// B1b-1c: nightly subscription-expiry job (CronLock key 'subscription_expiry').
jest.mock('node-cron', () => ({ schedule: jest.fn() }));
jest.mock('@/prisma/client', () => ({
    tenantSubscription: { updateMany: jest.fn() },
}));
jest.mock('@/services/email.service', () => ({
    sendQuotationReminder: jest.fn(),
    sendInvoiceEmail: jest.fn(),
    sendEmail: jest.fn(),
    sendContractReminder: jest.fn(),
    notifyStuckTaskReminder: jest.fn(),
}));
jest.mock('@/services/leave-accrual.service', () => ({
    leaveAccrualService: { processMonthlyAccruals: jest.fn(), processProbationConfirmations: jest.fn() },
}));
jest.mock('@/services/invoice.service', () => ({ InvoiceService: { processRecurringInvoices: jest.fn() } }));
jest.mock('@/services/automation.service', () => ({ AutomationService: { executeAction: jest.fn() } }));
jest.mock('@/controllers/quotation-public.controller', () => ({ generatePublicLink: jest.fn() }));
jest.mock('@/services/cron-lock.service', () => ({ CronLockService: { withCronLock: jest.fn() } }));
jest.mock('@/services/notification.service', () => ({ NotificationService: { createNotification: jest.fn() } }));

describe('B1b-1c expireSubscriptions', () => {
    it('expired trial aur active ko expired karta hai (autoRenew ki parwah nahi)', async () => {
        (prisma.tenantSubscription.updateMany as jest.Mock)
            .mockResolvedValueOnce({ count: 2 })
            .mockResolvedValueOnce({ count: 3 });

        const result = await SchedulerService.expireSubscriptions();

        expect(prisma.tenantSubscription.updateMany).toHaveBeenCalledWith({
            where: { status: 'trial', trialEndsAt: { lt: expect.any(Date) } },
            data: { status: 'expired' },
        });
        expect(prisma.tenantSubscription.updateMany).toHaveBeenCalledWith({
            where: { status: 'active', currentPeriodEnd: { lt: expect.any(Date) } },
            data: { status: 'expired' },
        });
        expect(result).toEqual({ trials: 2, actives: 3 });
    });
});

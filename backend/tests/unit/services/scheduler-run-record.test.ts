import prisma from '@/prisma/client';
import { SchedulerService } from '@/services/scheduler.service';

// B3: every cron run is recorded in CronJobRun (create at start, finally update
// to success/failed with finishedAt, rowsProcessed and error message).

jest.mock('node-cron', () => ({ schedule: jest.fn() }));
jest.mock('@/prisma/client', () => ({
    cronJobRun: { create: jest.fn(), update: jest.fn() },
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

const cronJobRun = prisma.cronJobRun as unknown as { create: jest.Mock; update: jest.Mock };

beforeEach(() => {
    cronJobRun.create.mockResolvedValue({ id: 'run-1' });
    cronJobRun.update.mockResolvedValue({ id: 'run-1' });
});

describe('SchedulerService.runTrackedJob (CronJobRun records)', () => {
    it('success: creates a run record and closes it with status success + rows processed', async () => {
        const result = await SchedulerService.runTrackedJob('quotation_reminders', async () => 7);

        expect(result).toBe(7);

        expect(cronJobRun.create).toHaveBeenCalledWith({
            data: { jobKey: 'quotation_reminders', status: 'running' },
        });
        expect(cronJobRun.update).toHaveBeenCalledWith({
            where: { id: 'run-1' },
            data: {
                status: 'success',
                finishedAt: expect.any(Date),
                rowsProcessed: 7,
            },
        });
    });

    it('failure: closes the run record with status failed + error message, then rethrows', async () => {
        await expect(
            SchedulerService.runTrackedJob('daily_crm_alerts', async () => {
                throw new Error('lead query failed');
            })
        ).rejects.toThrow('lead query failed');

        expect(cronJobRun.create).toHaveBeenCalledWith({
            data: { jobKey: 'daily_crm_alerts', status: 'running' },
        });
        expect(cronJobRun.update).toHaveBeenCalledWith({
            where: { id: 'run-1' },
            data: {
                status: 'failed',
                finishedAt: expect.any(Date),
                error: 'lead query failed',
            },
        });
    });

    it('non-numeric job result → rowsProcessed stays null', async () => {
        await SchedulerService.runTrackedJob('monthly_leave_accruals', async () => undefined);

        expect(cronJobRun.update).toHaveBeenCalledWith({
            where: { id: 'run-1' },
            data: {
                status: 'success',
                finishedAt: expect.any(Date),
                rowsProcessed: null,
            },
        });
    });
});

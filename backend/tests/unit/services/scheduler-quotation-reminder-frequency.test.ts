import prisma from '@/prisma/client';
import { SchedulerService } from '@/services/scheduler.service';
import { normalizeReminderFrequency } from '@/utils/reminder-frequency';

// PM-5a item 3: legacy uppercase reminderFrequency ('DAILY') bhi scheduler me
// lowercase canonical values ki tarah match hota hai, series continue rehti hai.

jest.mock('node-cron', () => ({ schedule: jest.fn() }));
jest.mock('@/prisma/client', () => ({
    quotation: { findMany: jest.fn(), update: jest.fn() },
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

const quotationFixture = (overrides: Record<string, any> = {}) => ({
    id: 'q1',
    quotationNumber: 'QUO-1',
    publicToken: 'token-1',
    reminderCount: 0,
    maxReminders: 3,
    reminderFrequency: 'DAILY',
    lead: null,
    company: { name: 'Acme' },
    client: null,
    ...overrides,
});

const runReminders = async (quotation: any) => {
    (prisma.quotation.findMany as jest.Mock).mockResolvedValue([quotation]);
    (prisma.quotation.update as jest.Mock).mockResolvedValue({});

    const sent = await SchedulerService.processQuotationReminders();
    expect(sent).toBe(1);

    const args = (prisma.quotation.update as jest.Mock).mock.calls[0][0];
    return args.data;
};

const hoursFromNow = (date: Date) => (date.getTime() - Date.now()) / (60 * 60 * 1000);

describe('PM-5a item 3: quotation reminder frequency normalization', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('normalizeReminderFrequency legacy uppercase ko lowercase canonical karta hai', () => {
        expect(normalizeReminderFrequency('DAILY')).toBe('daily');
        expect(normalizeReminderFrequency('WEEKLY')).toBe('weekly');
        expect(normalizeReminderFrequency('3_DAYS')).toBe('3_days');
        expect(normalizeReminderFrequency('daily')).toBe('daily');
        expect(normalizeReminderFrequency('')).toBeNull();
        expect(normalizeReminderFrequency('monthly')).toBeNull();
    });

    it('stored DAILY series continue karta hai (+24h)', async () => {
        const data = await runReminders(quotationFixture({ reminderFrequency: 'DAILY' }));
        expect(hoursFromNow(data.nextReminderAt)).toBeGreaterThan(23.9);
        expect(hoursFromNow(data.nextReminderAt)).toBeLessThan(24.1);
        expect(data.reminderCount).toEqual({ increment: 1 });
    });

    it('legacy WEEKLY + 3_DAYS bhi match hote hain', async () => {
        let data = await runReminders(quotationFixture({ reminderFrequency: 'WEEKLY' }));
        expect(hoursFromNow(data.nextReminderAt)).toBeGreaterThan(167.9);
        expect(hoursFromNow(data.nextReminderAt)).toBeLessThan(168.1);

        jest.clearAllMocks();
        data = await runReminders(quotationFixture({ reminderFrequency: '3_DAYS' }));
        expect(hoursFromNow(data.nextReminderAt)).toBeGreaterThan(71.9);
        expect(hoursFromNow(data.nextReminderAt)).toBeLessThan(72.1);
    });

    it('max reminders reach hone par nextReminderAt null (series band)', async () => {
        const data = await runReminders(quotationFixture({ reminderFrequency: 'DAILY', reminderCount: 2, maxReminders: 3 }));
        expect(data.nextReminderAt).toBeNull();
    });
});

import prisma from '@/prisma/client';
import { NotificationService } from '@/services/notification.service';
import {
    notifyLeaveRequested,
    notifyLeaveStatusUpdate,
    notifyNewTicket,
    notifyTicketReply,
    sendEmail,
} from '@/services/email.service';
import {
    DEFAULT_NOTIFICATION_PREFERENCES,
    NOTIFICATION_EVENT_KEYS,
    getNotificationPreferences,
    updateNotificationPreferences,
    shouldNotify,
    notifyUserEvent,
} from '@/services/notification-preference.service';
import {
    getMyNotificationPreferences,
    updateMyNotificationPreferences,
} from '@/controllers/notification-preference.controller';
import { createLeaveRequest, updateLeaveStatus } from '@/controllers/leave.controller';
import { processPayroll } from '@/controllers/payroll.controller';
import { createTicket, addReply } from '@/controllers/ticket.controller';
import { PermissionService } from '@/services/permission.service';
import { PayrollService } from '@/services/payroll.service';

// D1: notification preferences + coverage wiring.

jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    user: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    employee: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
    leaveRequest: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        updateMany: jest.fn(),
        update: jest.fn(),
    },
    leaveType: { findUnique: jest.fn() },
    holiday: { findMany: jest.fn() },
    shift: { findUnique: jest.fn() },
    shiftRoster: { findMany: jest.fn() },
    employeeLeaveBalance: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
    company: { findUnique: jest.fn() },
    payroll: { upsert: jest.fn(), findMany: jest.fn(), findUnique: jest.fn() },
    loanInstallment: { findMany: jest.fn() },
    arrears: { findMany: jest.fn() },
    employeeBonus: { findMany: jest.fn() },
    country: { findFirst: jest.fn(), findUnique: jest.fn() },
    taxDeclaration: { findMany: jest.fn() },
    journalEntry: { findFirst: jest.fn() },
    ticket: { create: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    ticketMessage: { create: jest.fn() },
    helpdeskSlaPolicy: { findUnique: jest.fn() },
}));

jest.mock('@/services/notification.service', () => ({
    NotificationService: { createNotification: jest.fn() },
}));

jest.mock('@/services/email.service', () => ({
    sendEmail: jest.fn(),
    notifyLeaveRequested: jest.fn(),
    notifyLeaveStatusUpdate: jest.fn(),
    notifyNewTicket: jest.fn(),
    notifyTicketReply: jest.fn(),
    sendPayslipEmail: jest.fn(),
}));

jest.mock('@/services/audit.service', () => ({ logAction: jest.fn() }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn(), getScopedWhereClause: jest.fn() },
}));
jest.mock('@/services/leave-balance.service', () => ({
    seedLeaveBalance: jest.fn(),
    computeLopByYear: jest.fn(),
    chargeApprovedLeave: jest.fn(),
    restoreApprovedLeave: jest.fn(),
    isMonthlyAccrualType: jest.fn(() => false),
    roundLeaveDays: jest.fn((n: number) => Math.round(n * 100) / 100),
}));
jest.mock('@/services/leave-day.service', () => ({
    walkLeaveDays: jest.fn(),
    toDateKey: jest.fn((d: Date) => d.toISOString().slice(0, 10)),
    normalizeWorkDays: jest.fn(() => null),
    isHalfDayType: jest.fn(() => false),
    LeaveDayError: class LeaveDayError extends Error {},
}));
jest.mock('@/services/payroll.service', () => ({
    PayrollService: {
        getStatutoryConfig: jest.fn(),
        computeAttendanceStats: jest.fn(),
        isStatutoryDeductionComponent: jest.fn(),
        isBasic: jest.fn(),
        calculateStatutoryDeductions: jest.fn(),
        calculateTDS: jest.fn(),
        normalizeStatutoryCode: jest.fn(() => null),
        isPF: jest.fn(() => false),
        isESI: jest.fn(() => false),
        isPT: jest.fn(() => false),
        isTDS: jest.fn(() => false),
    },
}));
jest.mock('@/services/statutory-rule.service', () => ({
    StatutoryRuleService: {
        getCountryForCompany: jest.fn(),
        getActiveRules: jest.fn(),
        INCOME_TAX_RULE_CODES: [],
    },
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/accounting.service', () => ({ createJournalEntry: jest.fn() }));
jest.mock('@/services/posting-account.service', () => ({ getPostingAccount: jest.fn(), POSTING_ROLES: {} }));
jest.mock('@/services/compliance.service', () => ({ ComplianceService: {} }));
jest.mock('@/services/payroll-accounting.service', () => ({ PayrollAccountingService: {} }));

const flushPromises = () => new Promise(resolve => setImmediate(resolve));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn();
    return res;
};

type StoredUser = {
    id: string;
    email?: string;
    companyId?: string | null;
    isActive?: boolean;
    notificationPreferences?: any;
};

let users: StoredUser[] = [];

/** Prisma user mocks jo where-clause (id/companyId/exclude) ko honour karte hain. */
const setupUsers = (rows: StoredUser[]) => {
    users = rows.map(row => ({ isActive: true, ...row }));
    (prisma.user.findUnique as jest.Mock).mockImplementation(async ({ where, select }: any) => {
        const user = users.find(candidate => candidate.id === where.id);
        if (!user) return null;
        if (!select) return user;
        const picked: any = {};
        for (const key of Object.keys(select)) if (select[key]) picked[key] = (user as any)[key];
        return picked;
    });
    (prisma.user.update as jest.Mock).mockImplementation(async ({ where, data }: any) => {
        const user = users.find(candidate => candidate.id === where.id);
        if (!user) throw new Error('User not found');
        Object.assign(user, data);
        return user;
    });
    (prisma.user.findMany as jest.Mock).mockImplementation(async ({ where }: any) => {
        return users
            .filter(user =>
                (!where?.companyId || user.companyId === where.companyId) &&
                (!where?.isActive || user.isActive !== false) &&
                (!where?.id?.not || user.id !== where.id.not)
            )
            .map(user => ({ id: user.id, email: user.email ?? null }));
    });
};

const preferencesOf = (userId: string) => users.find(user => user.id === userId)?.notificationPreferences;

beforeEach(() => {
    users = [];
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({ companyId: 'comp-1' });
    (NotificationService.createNotification as jest.Mock).mockResolvedValue({ id: 'notif-1' });
    (sendEmail as jest.Mock).mockResolvedValue({ messageId: 'mail-1', status: 'queued' });
});

// ---------------------------------------------------------------------------
// 1. Preferences: defaults, merge, validation
// ---------------------------------------------------------------------------

describe('notification preferences', () => {
    it('helpdesk SLA/assignment event keys defaults me present hain', () => {
        expect(NOTIFICATION_EVENT_KEYS).toEqual(expect.arrayContaining(['ticket_assigned', 'ticket_sla_breach']));
        expect(DEFAULT_NOTIFICATION_PREFERENCES.email.ticket_sla_breach).toBe(true);
        expect(DEFAULT_NOTIFICATION_PREFERENCES.inApp.ticket_assigned).toBe(true);
    });

    it('D7 event keys catalog aur dono channel defaults me present hain', () => {
        const d7Keys = ['loan_status', 'fnf_settlement', 'form16_ready'] as const;

        expect(NOTIFICATION_EVENT_KEYS).toEqual(expect.arrayContaining([...d7Keys]));
        for (const key of d7Keys) {
            expect(DEFAULT_NOTIFICATION_PREFERENCES.email[key]).toBe(true);
            expect(DEFAULT_NOTIFICATION_PREFERENCES.inApp[key]).toBe(true);
        }
    });

    it('unknown event keys abhi bhi ignore hote hain (merge + update + shouldNotify)', async () => {
        setupUsers([{
            id: 'u1',
            notificationPreferences: { email: { made_up_event: false } },
        }]);

        const preferences = await getNotificationPreferences('u1');
        expect(preferences).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
        await expect(updateNotificationPreferences('u1', { email: { made_up_event: true } } as any))
            .rejects.toMatchObject({ status: 400 });
        await expect(shouldNotify('u1', 'made_up_event' as any, 'email')).resolves.toBe(false);
    });

    it('stored preferences null → documented defaults', async () => {
        setupUsers([{ id: 'u1', email: 'u1@x.com', companyId: 'comp-1', notificationPreferences: null }]);

        const preferences = await getNotificationPreferences('u1');

        expect(preferences).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
        expect(preferences.email.leave_requested).toBe(true);
        expect(preferences.inApp.payslip_ready).toBe(true);
    });

    it('stored overrides defaults ke upar merge hote hain (partial rows)', async () => {
        setupUsers([{
            id: 'u1',
            notificationPreferences: {
                email: { leave_requested: false },
                inApp: { ticket_reply: false },
            },
        }]);

        const preferences = await getNotificationPreferences('u1');

        expect(preferences.email.leave_requested).toBe(false);
        expect(preferences.inApp.ticket_reply).toBe(false);
        expect(preferences.email.leave_status).toBe(true);
        expect(preferences.inApp.leave_requested).toBe(true);
    });

    it('corrupt stored values ignore hote hain (non-boolean / unknown keys / bad channel)', async () => {
        setupUsers([{
            id: 'u1',
            notificationPreferences: {
                email: { leave_requested: 'no', made_up_event: false },
                inApp: null,
                sms: { leave_requested: false },
            },
        }]);

        const preferences = await getNotificationPreferences('u1');

        expect(preferences).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    });

    it('user missing → 404', async () => {
        setupUsers([]);
        await expect(getNotificationPreferences('ghost')).rejects.toMatchObject({ status: 404 });
    });

    it.each([
        ['unknown event key', { email: { made_up_event: true } }],
        ['non-boolean value', { email: { leave_requested: 'yes' } }],
        ['unknown channel', { sms: { leave_requested: true } }],
        ['channel not an object', { inApp: true }],
        ['patch is an array', []],
    ])('update validation: %s → 400', async (_label, patch) => {
        setupUsers([{ id: 'u1' }]);
        await expect(updateNotificationPreferences('u1', patch)).rejects.toMatchObject({ status: 400 });
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('update deep merge karta hai aur merged JSON persist karta hai', async () => {
        setupUsers([{
            id: 'u1',
            notificationPreferences: { email: { leave_requested: false } },
        }]);

        const updated = await updateNotificationPreferences('u1', {
            inApp: { payslip_ready: false },
        });

        expect(updated.email.leave_requested).toBe(false);
        expect(updated.inApp.payslip_ready).toBe(false);
        expect(updated.email.payslip_ready).toBe(true);
        expect(prisma.user.update).toHaveBeenCalledWith({
            where: { id: 'u1' },
            data: { notificationPreferences: updated },
        });
        expect(preferencesOf('u1')).toEqual(updated);
    });

    it('shouldNotify event+channel ke hisab se true/false deta hai', async () => {
        setupUsers([{
            id: 'u1',
            notificationPreferences: {
                email: { leave_status: false },
                inApp: { leave_status: true },
            },
        }]);

        await expect(shouldNotify('u1', 'leave_status', 'email')).resolves.toBe(false);
        await expect(shouldNotify('u1', 'leave_status', 'inApp')).resolves.toBe(true);
        await expect(shouldNotify('u1', 'payslip_ready', 'email')).resolves.toBe(true);
        await expect(shouldNotify('u1', 'nope' as any, 'email')).resolves.toBe(false);
    });
});

// ---------------------------------------------------------------------------
// 2. notifyUserEvent: in-app + email gating
// ---------------------------------------------------------------------------

describe('notifyUserEvent', () => {
    it('enabled par in-app createNotification + email dono bhejta hai', async () => {
        setupUsers([{ id: 'u1', email: 'u1@x.com', companyId: 'comp-1' }]);

        await notifyUserEvent('u1', 'leave_status', {
            title: 'Leave approved',
            message: 'Your leave was approved',
            link: '/dashboard/leave',
            emailSubject: 'Leave approved',
            emailBody: '<p>Approved</p>',
        });
        await flushPromises();

        expect(NotificationService.createNotification).toHaveBeenCalledWith({
            companyId: 'comp-1',
            userId: 'u1',
            title: 'Leave approved',
            message: 'Your leave was approved',
            type: 'info',
            link: '/dashboard/leave',
        });
        expect(sendEmail).toHaveBeenCalledWith(
            'u1@x.com', 'Leave approved', '<p>Approved</p>', [], undefined, undefined, undefined, true, 'comp-1'
        );
    });

    it('disabled par kuch bhi nahi bhejta', async () => {
        setupUsers([{
            id: 'u1',
            email: 'u1@x.com',
            companyId: 'comp-1',
            notificationPreferences: {
                email: { leave_status: false },
                inApp: { leave_status: false },
            },
        }]);

        await notifyUserEvent('u1', 'leave_status', { title: 'T', message: 'M' });
        await flushPromises();

        expect(NotificationService.createNotification).not.toHaveBeenCalled();
        expect(sendEmail).not.toHaveBeenCalled();
    });

    it('ek channel disabled → sirf dusra chalta hai', async () => {
        setupUsers([{
            id: 'u1',
            email: 'u1@x.com',
            companyId: 'comp-1',
            notificationPreferences: { email: { ticket_reply: false } },
        }]);

        await notifyUserEvent('u1', 'ticket_reply', { title: 'T', message: 'M' });
        await flushPromises();

        expect(NotificationService.createNotification).toHaveBeenCalled();
        expect(sendEmail).not.toHaveBeenCalled();
    });

    it('emailSender diya ho to generic sendEmail ki jagah wahi chalta hai', async () => {
        setupUsers([{ id: 'u1', email: 'u1@x.com', companyId: 'comp-1' }]);
        const emailSender = jest.fn().mockResolvedValue(undefined);

        await notifyUserEvent('u1', 'leave_requested', { title: 'T', message: 'M', emailSender });
        await flushPromises();

        expect(emailSender).toHaveBeenCalledWith('u1@x.com');
        expect(sendEmail).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// 3. Settings endpoints
// ---------------------------------------------------------------------------

describe('settings notification endpoints', () => {
    it('GET /api/settings/notifications self prefs deta hai', async () => {
        setupUsers([{
            id: 'u1',
            notificationPreferences: { inApp: { offer_created: false } },
        }]);
        const res = mockRes();

        await getMyNotificationPreferences({ userId: 'u1' } as any, res);

        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            inApp: expect.objectContaining({ offer_created: false, leave_requested: true }),
            email: expect.objectContaining({ offer_created: true }),
        }));
    });

    it('PUT /api/settings/notifications merge karke updated prefs deta hai', async () => {
        setupUsers([{ id: 'u1' }]);
        const res = mockRes();

        await updateMyNotificationPreferences({
            userId: 'u1',
            body: { email: { invoice_paid: false } },
        } as any, res);

        expect(res.status).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            email: expect.objectContaining({ invoice_paid: false, invoice_sent: true }),
        }));
        expect(prisma.user.update).toHaveBeenCalled();
    });

    it('PUT invalid body → 400', async () => {
        setupUsers([{ id: 'u1' }]);
        const res = mockRes();

        await updateMyNotificationPreferences({
            userId: 'u1',
            body: { email: { invoice_paid: 'no' } },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
    });
});

// ---------------------------------------------------------------------------
// 4. Coverage wiring
// ---------------------------------------------------------------------------

describe('leave notifications', () => {
    const setupApply = () => {
        setupUsers([
            { id: 'requester', email: 'req@x.com', companyId: 'comp-1' },
            { id: 'mgr1', email: 'mgr@x.com', companyId: 'comp-1' },
            { id: 'other-company', email: 'mgr@y.com', companyId: 'comp-2' },
        ]);
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({
            id: 'emp1', userId: 'requester', companyId: 'comp-1', firstName: 'Aarav', lastName: 'Sharma',
            departmentId: null, positionId: null, dateOfJoining: new Date('2025-01-01'),
            probationEndDate: null, shiftId: null, email: 'req@x.com',
        });
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.leaveType.findUnique as jest.Mock).mockResolvedValue({
            id: 'lt1', name: 'Casual', days: 12, departmentIds: [], positionIds: [],
            minServiceDays: 0, probationQuota: 0, policySettings: {},
            maxConsecutiveDays: 0, monthlyLimit: 0, quarterlyLimit: 0,
            sandwichRule: false, proofRequired: false, accrualType: 'yearly',
        });
        (prisma.leaveRequest.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.leaveRequest.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.leaveRequest.create as jest.Mock).mockImplementation(async ({ data }: any) => ({
            id: 'lr1', ...data,
        }));
        (prisma.employeeLeaveBalance.findFirst as jest.Mock).mockResolvedValue({
            id: 'b1', year: 2026, allocated: 10, carriedOver: 0, used: 0,
        });
        (prisma.holiday.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.shiftRoster.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.shift.findUnique as jest.Mock).mockResolvedValue(null);
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ offDays: 'Saturday, Sunday' });
        const { walkLeaveDays } = require('@/services/leave-day.service');
        (walkLeaveDays as jest.Mock).mockReturnValue({ totalDays: 2, perYear: { 2026: 2 }, perMonth: { '2026-04': 2 } });
        const { computeLopByYear } = require('@/services/leave-balance.service');
        (computeLopByYear as jest.Mock).mockResolvedValue({ totalLopDays: 0, perYear: { 2026: 2 } });
    };

    it('createLeaveRequest → Leave update wale managers/HR ko leave_requested (in-app + rich email)', async () => {
        setupApply();
        const res = mockRes();

        await createLeaveRequest({
            userId: 'requester',
            user: { id: 'requester', companyId: 'comp-1', firstName: 'Aarav', lastName: 'Sharma', roles: [] },
            body: { leaveTypeId: 'lt1', startDate: '2026-04-06', endDate: '2026-04-07' },
        } as any, res);
        await flushPromises();

        expect(res.status).toHaveBeenCalledWith(201);
        // Approver resolution: company-scoped + Leave update permission + requester excluded.
        expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                companyId: 'comp-1',
                id: { not: 'requester' },
                roles: {
                    some: {
                        role: {
                            permissions: {
                                some: { module: 'Leave', updateLevel: { in: ['all', 'added'] } },
                            },
                        },
                    },
                },
            }),
        }));
        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'mgr1',
            companyId: 'comp-1',
            title: 'New Leave Request',
        }));
        expect(notifyLeaveRequested).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'lr1' }),
            expect.objectContaining({ id: 'emp1' }),
            'mgr@x.com'
        );
    });

    it('createLeaveRequest → approver ne email off kiya ho to sirf in-app', async () => {
        setupApply();
        users = users.map(user => user.id === 'mgr1'
            ? { ...user, notificationPreferences: { email: { leave_requested: false } } }
            : user);
        const res = mockRes();

        await createLeaveRequest({
            userId: 'requester',
            user: { id: 'requester', companyId: 'comp-1', firstName: 'Aarav', lastName: 'Sharma', roles: [] },
            body: { leaveTypeId: 'lt1', startDate: '2026-04-06', endDate: '2026-04-07' },
        } as any, res);
        await flushPromises();

        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: 'mgr1' }));
        expect(notifyLeaveRequested).not.toHaveBeenCalled();
    });

    it('updateLeaveStatus → employee ko leave_status (in-app + rich email)', async () => {
        const mockTx: any = {
            leaveRequest: {
                findFirst: jest.fn(),
                findMany: jest.fn().mockResolvedValue([]),
                updateMany: jest.fn().mockResolvedValue({ count: 1 }),
                update: jest.fn(),
                findUnique: jest.fn(),
            },
            employee: { findUnique: jest.fn() },
            employeeLeaveBalance: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
            leaveType: { findUnique: jest.fn() },
            company: { findUnique: jest.fn() },
            holiday: { findMany: jest.fn() },
            shift: { findUnique: jest.fn() },
            shiftRoster: { findMany: jest.fn() },
        };
        const row = {
            id: 'lr1', employeeId: 'emp1', leaveTypeId: 'lt1', status: 'pending',
            startDate: new Date('2026-04-01'), endDate: new Date('2026-04-02'), days: 2, lopDays: 0,
            durationType: 'full', employee: { companyId: 'comp-1', createdById: 'u1' },
        };
        mockTx.leaveRequest.findFirst.mockResolvedValue(row);
        mockTx.leaveRequest.findUnique.mockResolvedValue({ ...row, status: 'approved' });
        (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
        setupUsers([{ id: 'empUser1', email: 'emp@x.com', companyId: 'comp-1' }]);
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({
            email: 'emp@x.com', firstName: 'Aarav', lastName: 'Sharma', userId: 'empUser1', companyId: 'comp-1',
        });
        const res = mockRes();

        await updateLeaveStatus({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'lr1' },
            body: { status: 'approved' },
        } as any, res);
        await flushPromises();

        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'empUser1',
            title: 'Leave approved',
        }));
        expect(notifyLeaveStatusUpdate).toHaveBeenCalled();
    });
});

describe('payroll notifications', () => {
    it('processPayroll → har payslip par employee ko payslip_ready', async () => {
        setupUsers([{ id: 'empUser1', email: 'emp@x.com', companyId: 'comp-1' }]);
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ offDays: 'Saturday, Sunday' });
        (prisma.holiday.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([{
            id: 'emp1', userId: 'empUser1', companyId: 'comp-1', departmentId: null, ptState: 'Maharashtra',
            dateOfBirth: null, nationality: null, residencyStatus: null,
            attendances: [], leaveRequests: [],
            salaryStructureDetails: {
                components: [{ monthlyAmount: 50000, component: { id: 'c1', name: 'Basic', type: 'earning', statutoryCode: null } }],
            },
        }]);
        (PayrollService.getStatutoryConfig as jest.Mock).mockResolvedValue({});
        (PayrollService.computeAttendanceStats as jest.Mock).mockReturnValue({ lopDays: 0 });
        (PayrollService.isBasic as jest.Mock).mockImplementation((name: string) => name === 'Basic');
        (PayrollService.calculateStatutoryDeductions as jest.Mock).mockResolvedValue({ breakdown: {}, employerContributions: {} });
        (PayrollService.calculateTDS as jest.Mock).mockResolvedValue(0);
        (prisma.country.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.taxDeclaration.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.journalEntry.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.loanInstallment.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.arrears.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.employeeBonus.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb({
            payroll: {
                upsert: jest.fn().mockResolvedValue({ id: 'pay1' }),
                // D7-T09: final row update (provisional upsert ke baad).
                update: jest.fn().mockImplementation(async ({ data }: any) => ({
                    id: 'pay1', employeeId: 'emp1', month: 4, year: 2026, status: 'processed', ...data,
                })),
            },
            loanInstallment: { updateMany: jest.fn() },
            arrears: { update: jest.fn(), updateMany: jest.fn() },
            employeeBonus: { updateMany: jest.fn() },
        }));
        const res = mockRes();

        await processPayroll({
            userId: 'admin1',
            user: { companyId: 'comp-1' },
            body: { month: 4, year: 2026 },
        } as any, res);
        await flushPromises();

        expect(res.json).toHaveBeenCalled();
        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'empUser1',
            title: 'Payslip ready',
        }));
        expect(sendEmail).toHaveBeenCalledWith(
            'emp@x.com', 'Payslip ready for 4/2026', expect.any(String),
            [], undefined, undefined, undefined, true, 'comp-1'
        );
    });
});

describe('ticket notifications', () => {
    it('createTicket → support/assignee users ko ticket_created + ticket email', async () => {
        setupUsers([
            { id: 'creator1', email: 'creator@x.com', companyId: 'comp-1' },
            { id: 'agent1', email: 'agent@x.com', companyId: 'comp-1' },
        ]);
        const ticket = { id: 'ticket-1', subject: 'Printer broken', companyId: 'comp-1', createdById: 'creator1' };
        (prisma.ticket.create as jest.Mock).mockResolvedValue(ticket);
        const res = mockRes();

        await createTicket({
            user: { id: 'creator1', companyId: 'comp-1', firstName: 'Aarav', lastName: 'Sharma', roles: [] },
            body: { subject: 'Printer broken', description: 'Not printing' },
        } as any, res);
        await flushPromises();

        expect(res.status).toHaveBeenCalledWith(201);
        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'agent1',
            title: 'New Ticket: Printer broken',
        }));
        expect(notifyNewTicket).toHaveBeenCalledWith(ticket, 'Aarav Sharma', 'agent@x.com');
    });

    it('addReply → creator ko ticket_reply (sender ko chhod kar) + reply email', async () => {
        setupUsers([
            { id: 'creator1', email: 'creator@x.com', companyId: 'comp-1' },
            { id: 'agent1', email: 'agent@x.com', companyId: 'comp-1' },
        ]);
        const ticket = {
            id: 'ticket-1', subject: 'Printer broken', companyId: 'comp-1', createdById: 'creator1',
            creator: { id: 'creator1', email: 'creator@x.com', firstName: 'Aarav' },
            assignee: null,
        };
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(ticket);
        (prisma.ticketMessage.create as jest.Mock).mockResolvedValue({ id: 'msg1', content: 'Fixed it' });
        (prisma.ticket.update as jest.Mock).mockResolvedValue(ticket);
        (prisma.ticket.findUnique as jest.Mock).mockResolvedValue(ticket);
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(prisma));
        const res = mockRes();

        await addReply({
            user: { id: 'agent1', companyId: 'comp-1', firstName: 'Agent', lastName: 'One' },
            params: { id: 'ticket-1' },
            body: { content: 'Fixed it' },
        } as any, res);
        await flushPromises();

        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'creator1',
            title: 'New reply on ticket: Printer broken',
        }));
        expect(notifyTicketReply).toHaveBeenCalledWith(ticket, expect.objectContaining({ id: 'msg1' }), 'creator@x.com');
    });
});

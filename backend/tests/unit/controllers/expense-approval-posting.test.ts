import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { getPostingAccount } from '@/services/posting-account.service';
import { createJournalEntry } from '@/services/accounting.service';
import { createExpense, takeApprovalAction } from '@/controllers/expense.controller';

// PM-5b item 1: expense approval fail-open band + final approval par GL posting.
// - Config match na ho (ya config hi na ho) => expense pending rehta hai (1/1),
//   auto-approve NAHI, admins ko notification.
// - Final approve par Dr expense_default / Cr creditor_default journal (ref EXP-{id},
//   autoPost true); reject par kuch post nahi.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        user: { findUnique: jest.fn(), findMany: jest.fn() },
        expense: { create: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
        expenseApprovalConfig: { findMany: jest.fn() },
        expenseApproval: { update: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
        notification: { createMany: jest.fn() },
        journalEntry: { findFirst: jest.fn() },
        $transaction: jest.fn(),
    },
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getPermissionScope: jest.fn(),
    },
}));

jest.mock('@/services/posting-account.service', () => ({
    getPostingAccount: jest.fn(),
    POSTING_ROLES: {
        EXPENSE_DEFAULT: 'expense_default',
        CREDITOR_DEFAULT: 'creditor_default',
    },
}));

jest.mock('@/services/accounting.service', () => ({
    createJournalEntry: jest.fn(),
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const callerReq = (overrides: any = {}) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    body: {},
    params: {},
    query: {},
    headers: {},
    ...overrides,
} as any);

const createBody = (overrides: any = {}) => ({
    title: 'Taxi to client',
    category: 'Travel',
    amount: 500,
    expenseDate: '2026-12-01',
    ...overrides,
});

const pendingExpense = (overrides: any = {}) => ({
    id: 'exp-1',
    companyId: 'comp-1',
    employeeId: 'emp-1',
    title: 'Taxi to client',
    amount: 500,
    status: 'pending',
    currentLevel: 1,
    totalLevels: 1,
    approvals: [{ id: 'apr-1', level: 1, status: 'pending', approverId: 'emp-1' }],
    ...overrides,
});

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: true, added: true });

    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: 'user-1',
        companyId: 'comp-1',
        employee: { id: 'emp-1' },
    });
    (prisma.user.findMany as jest.Mock).mockResolvedValue([{ id: 'admin-1' }]);
    (prisma.notification.createMany as jest.Mock).mockResolvedValue({ count: 1 });
    (prisma.expenseApprovalConfig.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.expenseApproval.update as jest.Mock).mockResolvedValue({});
    (prisma.expenseApproval.deleteMany as jest.Mock).mockResolvedValue({ count: 0 });
    (prisma.expenseApproval.createMany as jest.Mock).mockResolvedValue({ count: 0 });
    (prisma.expense.update as jest.Mock).mockResolvedValue({});
    (prisma.journalEntry.findFirst as jest.Mock).mockResolvedValue(null);
    (getPostingAccount as jest.Mock).mockImplementation(async (_companyId: string, role: string) => ({
        id: role === 'expense_default' ? 'acct-5200' : 'acct-2000',
        code: role === 'expense_default' ? '5200' : '2000',
    }));
    (createJournalEntry as jest.Mock).mockResolvedValue({ id: 'je-1' });
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(prisma));
});

describe('createExpense approval levels (fail-closed)', () => {
    it('koi approval config na ho to expense pending rehta hai (1/1), auto-approve nahi, admin notify', async () => {
        (prisma.expense.create as jest.Mock).mockImplementation(async ({ data }: any) => ({
            id: 'exp-1', ...data, approvals: [], employee: {},
        }));

        const res = mockRes();
        await createExpense(callerReq({ body: createBody() }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        const data = (prisma.expense.create as jest.Mock).mock.calls[0][0].data;
        expect(data.status).toBe('pending');
        expect(data.currentLevel).toBe(1);
        expect(data.totalLevels).toBe(1);

        expect(prisma.user.findMany).toHaveBeenCalled();
        expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
    });

    it('config ho par amount threshold gap me ho to bhi pending (auto-approve nahi)', async () => {
        (prisma.expenseApprovalConfig.findMany as jest.Mock).mockResolvedValue([
            { level: 1, approverId: 'emp-2', minAmount: 1000, maxAmount: 2000 },
        ]);
        (prisma.expense.create as jest.Mock).mockImplementation(async ({ data }: any) => ({
            id: 'exp-1', ...data, approvals: [], employee: {},
        }));

        const res = mockRes();
        await createExpense(callerReq({ body: createBody({ amount: 500 }) }), res);

        const data = (prisma.expense.create as jest.Mock).mock.calls[0][0].data;
        expect(data.status).toBe('pending');
        expect(data.currentLevel).toBe(1);
        expect(data.totalLevels).toBe(1);
        expect(data.approvals.createMany.data).toEqual([]);
        expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
    });

    it('matching config ho to workflow banega aur auto-approve nahi', async () => {
        (prisma.expenseApprovalConfig.findMany as jest.Mock).mockResolvedValue([
            { level: 1, approverId: 'emp-2', minAmount: null, maxAmount: null },
        ]);
        (prisma.expense.create as jest.Mock).mockImplementation(async ({ data }: any) => ({
            id: 'exp-1', ...data, approvals: [], employee: {},
        }));

        const res = mockRes();
        await createExpense(callerReq({ body: createBody() }), res);

        const data = (prisma.expense.create as jest.Mock).mock.calls[0][0].data;
        expect(data.status).toBe('pending');
        expect(data.totalLevels).toBe(1);
        expect(data.approvals.createMany.data).toHaveLength(1);
        expect(prisma.notification.createMany).not.toHaveBeenCalled();
    });
});

describe('takeApprovalAction final approval posting', () => {
    it('final approve par balanced journal post hota hai (Dr expense_default / Cr creditor_default, ref EXP-id, autoPost)', async () => {
        (prisma.expense.findFirst as jest.Mock).mockResolvedValue(pendingExpense());

        const res = mockRes();
        await takeApprovalAction(callerReq({
            params: { id: 'exp-1' },
            body: { action: 'approve' },
        }), res);

        expect(createJournalEntry).toHaveBeenCalledTimes(1);
        const [companyId, , description, reference, lines, autoPost, userId] =
            (createJournalEntry as jest.Mock).mock.calls[0];

        expect(companyId).toBe('comp-1');
        expect(reference).toBe('EXP-exp-1');
        expect(autoPost).toBe(true);
        expect(userId).toBe('user-1');
        expect(description).toContain('Taxi to client');

        const debitSum = lines.reduce((s: number, l: any) => s + Number(l.debit || 0), 0);
        const creditSum = lines.reduce((s: number, l: any) => s + Number(l.credit || 0), 0);
        expect(debitSum).toBe(500);
        expect(creditSum).toBe(500);
        expect(lines).toEqual(expect.arrayContaining([
            expect.objectContaining({ accountId: 'acct-5200', debit: 500, credit: 0 }),
            expect.objectContaining({ accountId: 'acct-2000', debit: 0, credit: 500 }),
        ]));

        expect(prisma.expense.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'exp-1' },
            data: expect.objectContaining({ status: 'approved' }),
        }));
    });

    it('reject par koi journal post nahi hota', async () => {
        (prisma.expense.findFirst as jest.Mock).mockResolvedValue(pendingExpense());

        const res = mockRes();
        await takeApprovalAction(callerReq({
            params: { id: 'exp-1' },
            body: { action: 'reject', rejectionReason: 'Not valid' },
        }), res);

        expect(createJournalEntry).not.toHaveBeenCalled();
        expect(prisma.expense.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'exp-1' },
            data: expect.objectContaining({ status: 'rejected' }),
        }));
    });

    it('duplicate retry: EXP-id journal pehle se ho to dobara post nahi', async () => {
        (prisma.expense.findFirst as jest.Mock).mockResolvedValue(pendingExpense());
        (prisma.journalEntry.findFirst as jest.Mock).mockResolvedValue({ id: 'je-existing' });

        const res = mockRes();
        await takeApprovalAction(callerReq({
            params: { id: 'exp-1' },
            body: { action: 'approve' },
        }), res);

        expect(createJournalEntry).not.toHaveBeenCalled();
    });

    it('config-less fallback: Expense update permission wala admin (employee profile ke bina) approve kar sakta hai + journal', async () => {
        (prisma.expense.findFirst as jest.Mock).mockResolvedValue(pendingExpense({ approvals: [] }));
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({
            id: 'user-admin', companyId: 'comp-1', employee: null,
        });

        const res = mockRes();
        await takeApprovalAction(callerReq({
            userId: 'user-admin',
            user: { id: 'user-admin', companyId: 'comp-1', roles: [] },
            params: { id: 'exp-1' },
            body: { action: 'approve' },
        }), res);

        expect(res.status).not.toHaveBeenCalledWith(403);
        expect(prisma.expense.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: 'approved' }),
        }));
        expect(createJournalEntry).toHaveBeenCalledTimes(1);
    });

    it('config-less fallback: Expense update permission na ho to 403 aur koi change nahi', async () => {
        (prisma.expense.findFirst as jest.Mock).mockResolvedValue(pendingExpense({ approvals: [] }));
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);

        const res = mockRes();
        await takeApprovalAction(callerReq({
            params: { id: 'exp-1' },
            body: { action: 'approve' },
        }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.expense.update).not.toHaveBeenCalled();
        expect(createJournalEntry).not.toHaveBeenCalled();
    });
});

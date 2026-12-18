import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { getPostingAccount } from '@/services/posting-account.service';
import { createJournalEntry } from '@/services/accounting.service';
import { logAction } from '@/services/audit.service';
import { takeApprovalAction } from '@/controllers/expense.controller';

// D4 item 1: expense approval action audit trail - approve/reject dono log hote
// hain, reject par journal nahi, final approve par journal + audit.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        user: { findUnique: jest.fn(), findMany: jest.fn() },
        expense: { create: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
        expenseApprovalConfig: { findMany: jest.fn() },
        expenseApproval: { update: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
        notification: { createMany: jest.fn() },
        journalEntry: { findFirst: jest.fn() },
        $transaction: jest.fn()
    }
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() }
}));

jest.mock('@/services/posting-account.service', () => ({
    getPostingAccount: jest.fn(),
    POSTING_ROLES: { EXPENSE_DEFAULT: 'expense_default', CREDITOR_DEFAULT: 'creditor_default' }
}));

jest.mock('@/services/accounting.service', () => ({ createJournalEntry: jest.fn() }));

jest.mock('@/services/audit.service', () => ({ logAction: jest.fn() }));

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
    ...overrides
} as any);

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
    ...overrides
});

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: 'user-1', companyId: 'comp-1', employee: { id: 'emp-1' }
    });
    (prisma.expenseApproval.update as jest.Mock).mockResolvedValue({});
    (prisma.expense.update as jest.Mock).mockResolvedValue({});
    (prisma.expense.findUnique as jest.Mock).mockResolvedValue({ id: 'exp-1', status: 'approved' });
    (prisma.journalEntry.findFirst as jest.Mock).mockResolvedValue(null);
    (getPostingAccount as jest.Mock).mockImplementation(async (_c: string, role: string) => ({
        id: role === 'expense_default' ? 'acct-5200' : 'acct-2000'
    }));
    (createJournalEntry as jest.Mock).mockResolvedValue({ id: 'je-1' });
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(prisma));
    (logAction as jest.Mock).mockResolvedValue(undefined);
});

describe('takeApprovalAction audit trail', () => {
    it('logs APPROVE and posts the journal on final approval', async () => {
        (prisma.expense.findFirst as jest.Mock).mockResolvedValue(pendingExpense());

        const res = mockRes();
        await takeApprovalAction(callerReq({ params: { id: 'exp-1' }, body: { action: 'approve' } }), res);

        expect(createJournalEntry).toHaveBeenCalledTimes(1);
        expect(logAction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            action: 'APPROVE',
            module: 'Expense',
            entityType: 'Expense',
            entityId: 'exp-1',
            changes: expect.objectContaining({ action: 'approve', amount: 500 })
        }));
    });

    it('logs REJECT and posts no journal', async () => {
        (prisma.expense.findFirst as jest.Mock).mockResolvedValue(pendingExpense());

        const res = mockRes();
        await takeApprovalAction(callerReq({
            params: { id: 'exp-1' },
            body: { action: 'reject', rejectionReason: 'Invalid receipt' }
        }), res);

        expect(createJournalEntry).not.toHaveBeenCalled();
        expect(logAction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            action: 'REJECT',
            changes: expect.objectContaining({ action: 'reject', rejectionReason: 'Invalid receipt' })
        }));
    });

    it('logs APPROVE without journal on an intermediate level', async () => {
        (prisma.expense.findFirst as jest.Mock).mockResolvedValue(pendingExpense({
            currentLevel: 1,
            totalLevels: 2,
            approvals: [
                { id: 'apr-1', level: 1, status: 'pending', approverId: 'emp-1' },
                { id: 'apr-2', level: 2, status: 'pending', approverId: 'emp-2' }
            ]
        }));

        const res = mockRes();
        await takeApprovalAction(callerReq({ params: { id: 'exp-1' }, body: { action: 'approve' } }), res);

        expect(createJournalEntry).not.toHaveBeenCalled();
        expect(prisma.expense.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ currentLevel: 2 })
        }));
        expect(logAction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'APPROVE' }));
    });

    it('rejects action on an already processed expense without audit or journal', async () => {
        (prisma.expense.findFirst as jest.Mock).mockResolvedValue(pendingExpense({ status: 'approved' }));

        const res = mockRes();
        await takeApprovalAction(callerReq({ params: { id: 'exp-1' }, body: { action: 'approve' } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(createJournalEntry).not.toHaveBeenCalled();
        expect(logAction).not.toHaveBeenCalled();
    });
});

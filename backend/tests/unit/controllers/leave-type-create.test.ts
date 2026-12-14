import prisma from '@/prisma/client';
import { createLeaveType } from '@/controllers/leave.controller';
import { PermissionService } from '@/services/permission.service';

// C-12/C-14: leave type create par employee balances canonical seedLeaveBalance se bante hain
// (DOJ pro-rata / probation quota / monthly => 0), inline "pro-rata from NOW" formula se nahi.

const mockTx: any = {
    employee: { findUnique: jest.fn() },
    employeeLeaveBalance: { findUnique: jest.fn(), create: jest.fn() },
};

jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    leaveType: { create: jest.fn() },
    employee: { findMany: jest.fn() },
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn() },
}));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn() }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/email.service', () => ({
    notifyLeaveRequested: jest.fn(),
    notifyLeaveStatusUpdate: jest.fn(),
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const run = async (body: Record<string, any>) => {
    const res = mockRes();
    await createLeaveType({
        body,
        user: { id: 'user-1', companyId: 'comp-1', roles: [] },
        userId: 'user-1',
    } as any, res);
    return res;
};

const createdBalances = () =>
    (mockTx.employeeLeaveBalance.create as jest.Mock).mock.calls.map(([args]: any[]) => args.data);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
    (prisma.leaveType.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'lt-1', ...data }));
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([{ id: 'emp-1' }, { id: 'emp-2' }]);

    mockTx.employeeLeaveBalance.findUnique.mockResolvedValue(null);
    mockTx.employeeLeaveBalance.create.mockImplementation(async ({ data }: any) => ({ id: `b-${data.employeeId}`, ...data }));
    mockTx.employee.findUnique.mockImplementation(async ({ where }: any) => {
        if (where.id === 'emp-1') return { dateOfJoining: new Date('2026-07-01'), probationEndDate: null };
        if (where.id === 'emp-2') return { dateOfJoining: new Date('2026-01-01'), probationEndDate: new Date('2026-12-31') };
        return null;
    });
});

describe('createLeaveType auto-seed (canonical)', () => {
    it('mid-year joiner ko DOJ se pro-rata milta hai (NOW se purana inline formula nahi)', async () => {
        await run({ name: 'Casual', days: 12, accrualType: 'yearly', probationQuota: 0 });

        const balances = createdBalances();
        const emp1 = balances.find((b: any) => b.employeeId === 'emp-1');
        // July join => 6 remaining months => 12 * 6/12 = 6 (purana "NOW" formula December me 1 deta tha)
        expect(emp1.allocated).toBe(6);
        expect(emp1.allocated).not.toBe(1);
    });

    it('probation employee ko probationQuota milta hai (inline formula isse ignore karta tha)', async () => {
        await run({ name: 'Casual', days: 12, accrualType: 'yearly', probationQuota: 3 });

        const balances = createdBalances();
        const emp2 = balances.find((b: any) => b.employeeId === 'emp-2');
        expect(emp2.allocated).toBe(3);
    });

    it('monthly-accrual type par allocated 0 hota hai', async () => {
        await run({ name: 'Sick', days: 24, accrualType: 'monthly', probationQuota: 0 });

        for (const b of createdBalances()) {
            expect(b.allocated).toBe(0);
        }
    });

    it('seeding transaction ke andar chalti hai', async () => {
        await run({ name: 'Casual', days: 12, accrualType: 'yearly', probationQuota: 0 });

        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(mockTx.employeeLeaveBalance.create).toHaveBeenCalledTimes(2);
    });
});

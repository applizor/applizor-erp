import prisma from '@/prisma/client';
import { leaveAccrualService } from '@/services/leave-accrual.service';

// Item 5: monthly accrual eligibility max(dateOfJoining, accrualStartMonth) se + partial month pro-rata
// + 'monthly' match consistent. Item 6: probation bonus sirf canonical seedLeaveBalance se.

const mockTx: any = {
    leaveAccrual: { create: jest.fn() },
    employeeLeaveBalance: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
    employee: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
};

jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    leaveType: { findMany: jest.fn() },
    employee: { findMany: jest.fn(), updateMany: jest.fn() },
    leaveAccrual: { findUnique: jest.fn(), aggregate: jest.fn(), create: jest.fn() },
    employeeLeaveBalance: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
}));

const monthlyType = (overrides: Record<string, any> = {}) => ({
    id: 'lt-monthly',
    name: 'Casual',
    accrualType: 'monthly',
    accrualRate: 3,
    accrualStartMonth: 1,
    maxAccrual: 0,
    departmentIds: [],
    positionIds: [],
    ...overrides,
});

beforeEach(() => {
    jest.clearAllMocks();
    // 2026-12-01 (cron 1st 00:00) -> completed month = Nov 2026 (30 din)
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 1, 0, 30, 0));

    (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
    (prisma.leaveType.findMany as jest.Mock).mockResolvedValue([monthlyType()]);
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([{
        id: 'emp-1', email: 'a@b.c', departmentId: null, positionId: null,
        dateOfJoining: new Date(2026, 0, 1),
    }]);
    (prisma.leaveAccrual.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.leaveAccrual.aggregate as jest.Mock).mockResolvedValue({ _sum: { accruedDays: 0 } });
    mockTx.leaveAccrual.create.mockResolvedValue({ id: 'acc-1' });
    mockTx.employee.findUnique.mockResolvedValue({ dateOfJoining: new Date(2026, 0, 1), probationEndDate: null });
    mockTx.employeeLeaveBalance.findUnique.mockResolvedValue(null);
    mockTx.employeeLeaveBalance.create.mockImplementation(async ({ data }: any) => ({ id: 'b-1', ...data }));
    mockTx.employeeLeaveBalance.update.mockResolvedValue({});
    mockTx.employee.updateMany.mockResolvedValue({ count: 1 });
});

afterEach(() => {
    jest.useRealTimers();
});

describe('processMonthlyAccruals eligibility', () => {
    it('mid-month joiner ko partial month pro-rata milta hai (Nov 16 join, 30-day month)', async () => {
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([{
            id: 'emp-1', email: 'a@b.c', departmentId: null, positionId: null,
            dateOfJoining: new Date(2026, 10, 16),
        }]);

        await leaveAccrualService.processMonthlyAccruals();

        // 15 eligible din / 30 * 3 = 1.5
        expect(mockTx.leaveAccrual.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ accruedDays: 1.5 }),
        });
    });

    it('accrualStartMonth se pehle wale month ka accrual nahi hota', async () => {
        (prisma.leaveType.findMany as jest.Mock).mockResolvedValue([monthlyType({ accrualStartMonth: 12 })]);

        await leaveAccrualService.processMonthlyAccruals();

        // Nov (completed month) < Dec (accrual start) -> kuch nahi
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(mockTx.leaveAccrual.create).not.toHaveBeenCalled();
    });

    it("'Monthly' (case) bhi monthly maana jata hai (match consistent)", async () => {
        (prisma.leaveType.findMany as jest.Mock).mockResolvedValue([monthlyType({ accrualType: 'Monthly' })]);

        await leaveAccrualService.processMonthlyAccruals();

        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
});

describe('processProbationConfirmations canonical seeding', () => {
    it('probation bonus sirf seedLeaveBalance canonical path se aata hai', async () => {
        (prisma.leaveType.findMany as jest.Mock).mockResolvedValue([
            { id: 'lt-earned', name: 'Earned', confirmationBonus: 2, departmentIds: [], positionIds: [] },
        ]);
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([
            { id: 'emp-1', email: 'a@b.c', departmentId: null, positionId: null },
        ]);

        await leaveAccrualService.processProbationConfirmations();

        expect(mockTx.employeeLeaveBalance.findUnique).toHaveBeenCalledWith({
            where: {
                employeeId_leaveTypeId_year: { employeeId: 'emp-1', leaveTypeId: 'lt-earned', year: 2026 },
            },
        });
        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'b-1' },
            data: { allocated: { increment: 2 } },
        });
    });
});

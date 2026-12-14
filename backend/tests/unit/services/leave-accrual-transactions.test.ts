import prisma from '@/prisma/client';
import { leaveAccrualService } from '@/services/leave-accrual.service';

// C-14: accrual row + balance update ek hi transaction me; probation bonuses + flag ek hi tx me.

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

const monthlyType = {
    id: 'lt-monthly',
    name: 'Casual',
    accrualType: 'monthly',
    accrualRate: 1.5,
    maxAccrual: 0,
    departmentIds: [],
    positionIds: [],
};

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
    (prisma.leaveType.findMany as jest.Mock).mockResolvedValue([monthlyType]);
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([{ id: 'emp-1', email: 'a@b.c', departmentId: null, positionId: null }]);
    (prisma.leaveAccrual.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.leaveAccrual.aggregate as jest.Mock).mockResolvedValue({ _sum: { accruedDays: 0 } });
    mockTx.leaveAccrual.create.mockResolvedValue({ id: 'acc-1' });
    mockTx.employee.findUnique.mockResolvedValue({ dateOfJoining: new Date('2026-01-01'), probationEndDate: null });
    mockTx.employeeLeaveBalance.findUnique.mockResolvedValue(null);
    mockTx.employeeLeaveBalance.create.mockImplementation(async ({ data }: any) => ({ id: 'b-1', ...data }));
    mockTx.employeeLeaveBalance.update.mockResolvedValue({});
    mockTx.employee.updateMany.mockResolvedValue({ count: 1 });
});

describe('processMonthlyAccruals (C-14)', () => {
    it('accrual row create aur balance update ek hi $transaction ke andar hote hain', async () => {
        await leaveAccrualService.processMonthlyAccruals();

        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        // Dono calls tx client par (direct prisma par nahi)
        expect(mockTx.leaveAccrual.create).toHaveBeenCalledTimes(1);
        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'b-1' },
            data: { allocated: { increment: 1.5 } },
        });
        expect(prisma.leaveAccrual.create).not.toHaveBeenCalled();
        expect(prisma.employeeLeaveBalance.update).not.toHaveBeenCalled();
    });

    it('is mahine ka accrual pehle se ho to tx hi nahi chalta (idempotent)', async () => {
        (prisma.leaveAccrual.findUnique as jest.Mock).mockResolvedValue({ id: 'acc-existing' });

        await leaveAccrualService.processMonthlyAccruals();

        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(mockTx.leaveAccrual.create).not.toHaveBeenCalled();
    });
});

describe('processProbationConfirmations (C-14)', () => {
    const probationEmployee = { id: 'emp-1', email: 'a@b.c', departmentId: null, positionId: null };

    beforeEach(() => {
        (prisma.leaveType.findMany as jest.Mock).mockResolvedValue([
            { id: 'lt-earned', name: 'Earned', confirmationBonus: 2, departmentIds: [], positionIds: [] },
        ]);
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([probationEmployee]);
        mockTx.employee.updateMany.mockResolvedValue({ count: 1 });
    });

    it('saare bonuses aur probationProcessed flag ek hi $transaction me set hote hain', async () => {
        await leaveAccrualService.processProbationConfirmations();

        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        // Flag claim same tx par
        expect(mockTx.employee.updateMany).toHaveBeenCalledWith({
            where: { id: 'emp-1', probationProcessed: false },
            data: { probationProcessed: true },
        });
        // Bonus bhi same tx par
        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'b-1' },
            data: { allocated: { increment: 2 } },
        });
        expect(prisma.employee.updateMany).not.toHaveBeenCalled();
        expect(prisma.employeeLeaveBalance.create).not.toHaveBeenCalled();
    });

    it('flag pehle se claimed ho (count 0) to bonus apply nahi hota', async () => {
        mockTx.employee.updateMany.mockResolvedValue({ count: 0 });

        await leaveAccrualService.processProbationConfirmations();

        expect(mockTx.employeeLeaveBalance.create).not.toHaveBeenCalled();
    });
});

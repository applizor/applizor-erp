import prisma from '@/prisma/client';
import { processCarryForward } from '@/controllers/leave-carry-forward.controller';
import { PermissionService } from '@/services/permission.service';

// C-13: carry-forward math prior-year balance rows se (allocated + carriedOver - used),
// maxCarryForward cap, aur current-year allocated kabhi reset nahi hota.

const mockTx: any = {
    employee: { findMany: jest.fn(), findUnique: jest.fn() },
    leaveType: { findMany: jest.fn() },
    employeeLeaveBalance: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
    },
};

jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const run = async (year = 2026) => {
    const res = mockRes();
    await processCarryForward({ user: { companyId: 'comp-1', roles: [] }, body: { year } } as any, res);
    return res;
};

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
    mockTx.employee.findMany.mockResolvedValue([{ id: 'emp-1', firstName: 'Asha' }]);
    mockTx.employee.findUnique.mockResolvedValue({ dateOfJoining: new Date('2025-01-01'), probationEndDate: null });
    mockTx.leaveType.findMany.mockResolvedValue([
        { id: 'lt-1', name: 'Earned', days: 12, carryForward: true, maxCarryForward: 0 },
    ]);
    mockTx.employeeLeaveBalance.findMany.mockResolvedValue([
        { allocated: 15, carriedOver: 2, used: 10 },
    ]);
    mockTx.employeeLeaveBalance.findUnique.mockResolvedValue({ id: 'cur-1', allocated: 12, carriedOver: 0, used: 0 });
    mockTx.employeeLeaveBalance.update.mockResolvedValue({ id: 'cur-1', allocated: 12, carriedOver: 7 });
    mockTx.employeeLeaveBalance.create.mockImplementation(async ({ data }: any) => ({ id: 'cur-new', ...data }));
});

describe('processCarryForward math (C-13)', () => {
    it('prior-year allocated 15, carriedOver 2, used 10 => carriedOver 7', async () => {
        await run();

        expect(mockTx.employeeLeaveBalance.findMany).toHaveBeenCalledWith({
            where: { employeeId: 'emp-1', leaveTypeId: 'lt-1', year: 2025 },
        });
        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'cur-1' },
            data: { carriedOver: 7 },
        });
    });

    it('current-year allocated 12 pehle se ho to update me allocated nahi jaata (12 hi rehta hai)', async () => {
        await run();

        const updateArgs = (mockTx.employeeLeaveBalance.update as jest.Mock).mock.calls[0][0];
        expect(updateArgs.data).toEqual({ carriedOver: 7 });
        expect(updateArgs.data.allocated).toBeUndefined();
    });

    it('maxCarryForward cap apply hota hai (remaining 7, cap 5 => 5)', async () => {
        mockTx.leaveType.findMany.mockResolvedValue([
            { id: 'lt-1', name: 'Earned', days: 12, carryForward: true, maxCarryForward: 5 },
        ]);

        await run();

        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'cur-1' },
            data: { carriedOver: 5 },
        });
    });

    it('remaining negative ho to 0 par clamp hota hai', async () => {
        mockTx.employeeLeaveBalance.findMany.mockResolvedValue([
            { allocated: 5, carriedOver: 0, used: 9 },
        ]);

        await run();

        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'cur-1' },
            data: { carriedOver: 0 },
        });
    });

    it('current-year row na ho to create canonical seeding se hota hai (allocatedOverride nahi)', async () => {
        mockTx.employeeLeaveBalance.findUnique.mockResolvedValue(null);

        await run();

        expect(mockTx.employeeLeaveBalance.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ employeeId: 'emp-1', leaveTypeId: 'lt-1', year: 2026, allocated: 12 }),
        });
        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'cur-new' },
            data: { carriedOver: 7 },
        });
    });

    it('monthly-accrual type par naya current-year row allocated 0 se banta hai (type.days se nahi)', async () => {
        mockTx.leaveType.findMany.mockResolvedValue([
            { id: 'lt-1', name: 'Casual', days: 24, carryForward: true, maxCarryForward: 0, accrualType: 'monthly', probationQuota: 0 },
        ]);
        mockTx.employeeLeaveBalance.findUnique.mockResolvedValue(null);

        await run();

        expect(mockTx.employeeLeaveBalance.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ employeeId: 'emp-1', leaveTypeId: 'lt-1', year: 2026, allocated: 0 }),
        });
    });

    it('probation employee par probationQuota allocate hota hai', async () => {
        mockTx.employee.findUnique.mockResolvedValue({
            dateOfJoining: new Date('2026-01-01'),
            probationEndDate: new Date('2026-12-31'),
        });
        mockTx.leaveType.findMany.mockResolvedValue([
            { id: 'lt-1', name: 'Earned', days: 12, carryForward: true, maxCarryForward: 0, accrualType: 'yearly', probationQuota: 3 },
        ]);
        mockTx.employeeLeaveBalance.findUnique.mockResolvedValue(null);

        await run();

        expect(mockTx.employeeLeaveBalance.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ employeeId: 'emp-1', leaveTypeId: 'lt-1', year: 2026, allocated: 3 }),
        });
    });
});

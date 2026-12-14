import { seedLeaveBalance } from '@/services/leave-balance.service';

// C-12: ek hi canonical seeding function — pro-rata from dateOfJoining, probation quota,
// monthly accrual types start at 0, aur existing row hamesha preserve.

const mockTx: any = {
    employee: { findUnique: jest.fn() },
    employeeLeaveBalance: { findUnique: jest.fn(), create: jest.fn() },
};

const leaveType = (overrides: Record<string, any> = {}) => ({
    id: 'lt-1',
    days: 12,
    accrualType: 'yearly',
    probationQuota: 0,
    ...overrides,
});

beforeEach(() => {
    jest.clearAllMocks();
    mockTx.employeeLeaveBalance.findUnique.mockResolvedValue(null);
    mockTx.employee.findUnique.mockResolvedValue({
        dateOfJoining: new Date('2026-01-01'),
        probationEndDate: null,
    });
    mockTx.employeeLeaveBalance.create.mockImplementation(async ({ data }: any) => ({ id: 'b-new', ...data }));
});

describe('seedLeaveBalance (C-12)', () => {
    it('monthly-accrual type par pehla seed poora saal invent nahi karta (allocated 0)', async () => {
        const row = await seedLeaveBalance(mockTx, {
            employeeId: 'emp-1',
            leaveType: leaveType({ accrualType: 'monthly', days: 24 }),
            year: 2026,
        });

        expect(row.allocated).toBe(0);
        expect(mockTx.employeeLeaveBalance.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ employeeId: 'emp-1', leaveTypeId: 'lt-1', year: 2026, allocated: 0, used: 0, carriedOver: 0 }),
        });
    });

    it('dobara seed idempotent: existing row preserve hoti hai, create nahi hota', async () => {
        const existing = { id: 'b-1', allocated: 5, used: 2, carriedOver: 1 };
        mockTx.employeeLeaveBalance.findUnique.mockResolvedValue(existing);

        const row = await seedLeaveBalance(mockTx, {
            employeeId: 'emp-1',
            leaveType: leaveType(),
            year: 2026,
        });

        expect(row).toBe(existing);
        expect(mockTx.employeeLeaveBalance.create).not.toHaveBeenCalled();
    });

    it('yearly type pro-rata: mid-year joiner ko joining month se pro-rata milta hai', async () => {
        // July join (month index 6) => 12 - 6 = 6 remaining months; 12 days * 6/12 = 6
        mockTx.employee.findUnique.mockResolvedValue({
            dateOfJoining: new Date('2026-07-01'),
            probationEndDate: null,
        });

        const row = await seedLeaveBalance(mockTx, {
            employeeId: 'emp-1',
            leaveType: leaveType({ days: 12 }),
            year: 2026,
        });

        expect(row.allocated).toBe(6);
    });

    it('yearly type: pichle saal joiner ko poora quota milta hai', async () => {
        mockTx.employee.findUnique.mockResolvedValue({
            dateOfJoining: new Date('2025-07-01'),
            probationEndDate: null,
        });

        const row = await seedLeaveBalance(mockTx, {
            employeeId: 'emp-1',
            leaveType: leaveType({ days: 12 }),
            year: 2026,
        });

        expect(row.allocated).toBe(12);
    });

    it('probation me probationQuota priority leta hai', async () => {
        mockTx.employee.findUnique.mockResolvedValue({
            dateOfJoining: new Date('2026-01-01'),
            probationEndDate: new Date('2026-12-31'),
        });

        const row = await seedLeaveBalance(mockTx, {
            employeeId: 'emp-1',
            leaveType: leaveType({ days: 12, probationQuota: 3 }),
            year: 2026,
        });

        expect(row.allocated).toBe(3);
    });

    it('allocatedOverride create par use hota hai', async () => {
        const row = await seedLeaveBalance(mockTx, {
            employeeId: 'emp-1',
            leaveType: leaveType({ accrualType: 'monthly' }),
            year: 2026,
            allocatedOverride: 1.5,
        });

        expect(row.allocated).toBe(1.5);
    });
});

import prisma from '@/prisma/client';
import { PerformanceService } from '@/services/performance.service';

// HRMS item 7: FnF edges — exitDate/lastWorkingDay (aaj nahi), latest PAID payroll ka
// gross, current unearned year ka allocation chhodo, encashment cap 30 din.
jest.mock('@/prisma/client', () => ({
    employee: { findFirst: jest.fn() },
    employeeLeaveBalance: { findMany: jest.fn() },
}));

beforeEach(() => {
    jest.clearAllMocks();
});

const employeeRow = (overrides: Record<string, any> = {}) => ({
    id: 'emp-1',
    dateOfJoining: new Date(2019, 0, 15),
    exitDate: null,
    salary: 20000,
    exitDetail: { lastWorkingDay: new Date(2025, 0, 10) },
    payrolls: [{ id: 'p-1', grossSalary: 26000, status: 'paid', month: 12, year: 2024 }],
    ...overrides,
});

describe('PerformanceService.calculateFnF (HRMS item 7)', () => {
    it('exitDate na ho to lastWorkingDay use hota hai aur payroll sirf PAID', async () => {
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue(employeeRow());
        (prisma.employeeLeaveBalance.findMany as jest.Mock).mockResolvedValue([]);

        const fnf = await PerformanceService.calculateFnF('emp-1', 'comp-1');

        expect(prisma.employee.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            include: expect.objectContaining({
                exitDetail: expect.anything(),
                payrolls: expect.objectContaining({ where: { status: 'paid' } }),
            }),
        }));
        // 2019-01-15 → 2025-01-10 = 5 completed years (6 nahi)
        expect(fnf.tenureYears).toBe(5);
        expect(fnf.gratuity).toBe(Math.floor(26000 * (15 / 26) * 5));
    });

    it('exitDate diya ho to wahi prefer hota hai (aaj nahi)', async () => {
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue(employeeRow({
            exitDate: new Date(2025, 2, 1),
            exitDetail: { lastWorkingDay: new Date(2024, 11, 31) },
        }));
        (prisma.employeeLeaveBalance.findMany as jest.Mock).mockResolvedValue([]);

        const fnf = await PerformanceService.calculateFnF('emp-1', 'comp-1');
        expect(fnf.tenureYears).toBe(6); // 2025-03-01 par 6 saal poore
    });

    it('current (unearned) year ka balance encash nahi hota, cap 30 din', async () => {
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue(employeeRow());
        (prisma.employeeLeaveBalance.findMany as jest.Mock).mockResolvedValue([
            { year: 2024, allocated: 20, carriedOver: 0, used: 0 },
            { year: 2025, allocated: 25, carriedOver: 0, used: 0 }, // exit year (2025) → unearned
        ]);

        const fnf = await PerformanceService.calculateFnF('emp-1', 'comp-1');

        expect(prisma.employeeLeaveBalance.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ year: { lt: 2025 } }),
        }));
        expect(fnf.earnedLeaveBalance).toBe(20);
        expect(fnf.leaveEncashment).toBe(Math.floor(20 * (26000 / 30)));
    });

    it('encashment 30 din par cap hota hai', async () => {
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue(employeeRow());
        (prisma.employeeLeaveBalance.findMany as jest.Mock).mockResolvedValue([
            { year: 2023, allocated: 20, carriedOver: 0, used: 0 },
            { year: 2024, allocated: 25, carriedOver: 0, used: 0 },
        ]);

        const fnf = await PerformanceService.calculateFnF('emp-1', 'comp-1');
        expect(fnf.leaveEncashment).toBe(Math.floor(30 * (26000 / 30)));
    });
});

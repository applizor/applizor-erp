import prisma from '@/prisma/client';
import { createLeaveRequest, updateLeaveStatus } from '@/controllers/leave.controller';
import { PermissionService } from '@/services/permission.service';

// Item 2: cross-month/year leaves.
// - monthly/quarterly limits har touched month/quarter par lagu
// - balance year-wise split: Dec 29 - Jan 2 approval dono saal ke rows ko touch karta hai

const mockTx: any = {
    leaveRequest: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        updateMany: jest.fn(),
        update: jest.fn(),
        findUnique: jest.fn(),
    },
    employee: { findUnique: jest.fn() },
    employeeLeaveBalance: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
    },
    leaveType: { findUnique: jest.fn() },
    company: { findUnique: jest.fn() },
    holiday: { findMany: jest.fn() },
    shift: { findUnique: jest.fn() },
    shiftRoster: { findMany: jest.fn() },
};

jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    leaveRequest: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn() },
    employee: { findUnique: jest.fn() },
    leaveType: { findUnique: jest.fn() },
    holiday: { findMany: jest.fn() },
    shift: { findUnique: jest.fn() },
    shiftRoster: { findMany: jest.fn() },
    company: { findUnique: jest.fn() },
    employeeLeaveBalance: { findFirst: jest.fn() },
}));

jest.mock('@/services/email.service', () => ({
    notifyLeaveRequested: jest.fn(),
    notifyLeaveStatusUpdate: jest.fn(),
}));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn() }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getPermissionScope: jest.fn(),
    },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({
        id: 'emp1', companyId: 'comp-1', departmentId: null, positionId: null,
        dateOfJoining: new Date('2025-01-01'), probationEndDate: null, shiftId: null, email: null,
    });
    (prisma.holiday.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.shiftRoster.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.shift.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ offDays: 'Saturday, Sunday' });
});

describe('cross-month limit checks (apply)', () => {
    it('Dec 29 - Jan 2 leave Jan ke monthly limit par bhi lagu hoti hai', async () => {
        const existingJanRequest = {
            id: 'lr-jan', employeeId: 'emp1', leaveTypeId: 'lt1',
            startDate: new Date(2026, 0, 5), endDate: new Date(2026, 0, 8), // Mon-Thu = 4 days
            days: 4, lopDays: 0, status: 'approved', durationType: 'full',
        };

        (prisma.leaveType.findUnique as jest.Mock).mockResolvedValue({
            id: 'lt1', name: 'Casual', days: 12, departmentIds: [], positionIds: [],
            minServiceDays: 0, probationQuota: 0, policySettings: {},
            maxConsecutiveDays: 0, monthlyLimit: 5, quarterlyLimit: 0,
            sandwichRule: false, proofRequired: false, accrualType: 'yearly',
        });
        (prisma.leaveRequest.findFirst as jest.Mock).mockImplementation(async ({ where }: any) => {
            // overlap guard: existing Jan 5-8 vs new Dec 29-Jan 2 -> koi overlap nahi
            const overlap = existingJanRequest.startDate <= where.startDate.lte && existingJanRequest.endDate >= where.endDate.gte;
            return overlap ? existingJanRequest : null;
        });
        (prisma.leaveRequest.findMany as jest.Mock).mockImplementation(async ({ where }: any) => {
            if (where.status === 'pending') return [];
            if (where.startDate?.lte && where.endDate?.gte) {
                return [existingJanRequest].filter(r =>
                    r.startDate <= where.startDate.lte && r.endDate >= where.endDate.gte
                );
            }
            return [];
        });
        (prisma.employeeLeaveBalance.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
            where.year === 2025
                ? { id: 'b25', year: 2025, allocated: 10, carriedOver: 0, used: 0 }
                : { id: 'b26', year: 2026, allocated: 10, carriedOver: 0, used: 0 }
        );

        const res = mockRes();
        await createLeaveRequest({
            userId: 'u1',
            user: { companyId: 'comp-1', roles: [] },
            body: { leaveTypeId: 'lt1', startDate: '2025-12-29', endDate: '2026-01-02' },
        } as any, res);

        // Jan portion (2 days) + existing Jan (4) = 6 > 5 -> 400
        expect(res.status).toHaveBeenCalledWith(400);
        expect((res.json as jest.Mock).mock.calls[0][0].error).toContain('Monthly limit');
        expect(prisma.leaveRequest.create).not.toHaveBeenCalled();
        // limit query union range me Jan tak dekhti hai
        expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                startDate: { lte: expect.any(Date) },
                endDate: { gte: expect.any(Date) },
            }),
        }));
    });
});

describe('cross-year balance split (approval)', () => {
    it('Dec 29 - Jan 2 approval dono saal ke balance rows par charge karti hai', async () => {
        const balanceRows: Record<number, any> = {
            2025: { id: 'b25', year: 2025, allocated: 10, carriedOver: 0, used: 0 },
            2026: { id: 'b26', year: 2026, allocated: 10, carriedOver: 0, used: 0 },
        };
        let dbRequest: any = {
            id: 'lr-cross', employeeId: 'emp1', leaveTypeId: 'lt1',
            startDate: new Date(2025, 11, 29), endDate: new Date(2026, 0, 2), // 3 + 2 working days
            days: 5, lopDays: 0, status: 'pending', durationType: 'full',
            employee: { companyId: 'comp-1', createdById: 'u1' },
        };

        (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
        (mockTx.leaveRequest.findFirst as jest.Mock).mockResolvedValue(dbRequest);
        (mockTx.leaveRequest.findMany as jest.Mock).mockResolvedValue([]);
        (mockTx.leaveRequest.updateMany as jest.Mock).mockImplementation(async ({ where, data }: any) => {
            if (dbRequest.id === where.id && dbRequest.status === where.status) {
                dbRequest = { ...dbRequest, ...data };
                return { count: 1 };
            }
            return { count: 0 };
        });
        (mockTx.leaveRequest.update as jest.Mock).mockImplementation(async ({ where, data }: any) => {
            if (where.id === dbRequest.id) dbRequest = { ...dbRequest, ...data };
            return dbRequest;
        });
        (mockTx.leaveRequest.findUnique as jest.Mock).mockImplementation(async () => dbRequest);
        (mockTx.employeeLeaveBalance.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
            balanceRows[where.year] ?? null
        );
        (mockTx.employeeLeaveBalance.findUnique as jest.Mock).mockResolvedValue(null);
        (mockTx.employeeLeaveBalance.update as jest.Mock).mockImplementation(async ({ where, data }: any) => {
            const row = Object.values(balanceRows).find((r: any) => r.id === where.id);
            if (row && data.used?.increment) row.used += data.used.increment;
            return row;
        });
        (mockTx.leaveType.findUnique as jest.Mock).mockResolvedValue({
            id: 'lt1', days: 20, accrualType: 'yearly', probationQuota: 0,
            sandwichRule: false, policySettings: {},
        });
        (mockTx.company.findUnique as jest.Mock).mockResolvedValue({ offDays: 'Saturday, Sunday' });
        (mockTx.holiday.findMany as jest.Mock).mockResolvedValue([]);
        (mockTx.shift.findUnique as jest.Mock).mockResolvedValue(null);
        (mockTx.shiftRoster.findMany as jest.Mock).mockResolvedValue([]);
        (mockTx.employee.findUnique as jest.Mock).mockResolvedValue({
            dateOfJoining: new Date('2025-01-01'), probationEndDate: null,
        });

        const res = mockRes();
        await updateLeaveStatus({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'lr-cross' },
            body: { status: 'approved' },
        } as any, res);

        // 2025: Dec29,30,31 = 3 ; 2026: Jan1,2 = 2
        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'b25' },
            data: { used: { increment: 3 } },
        });
        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'b26' },
            data: { used: { increment: 2 } },
        });
        expect(balanceRows[2025].used).toBe(3);
        expect(balanceRows[2026].used).toBe(2);
    });
});

describe('cross-year restore cap (QA reject fix)', () => {
    it('LOP ek saal me concentrated ho to reject par dono rows used 0 par end hoti hain (na negative, na leak)', async () => {
        const balanceRows: Record<number, any> = {
            // 2025 me 10 available; 2026 row missing -> approval par seed (allocated 0)
            2025: { id: 'b25', year: 2025, allocated: 10, carriedOver: 0, used: 0 },
        };
        let dbRequest: any = {
            id: 'lr-rej', employeeId: 'emp1', leaveTypeId: 'lt1',
            startDate: new Date(2025, 11, 29), endDate: new Date(2026, 0, 2), // 3 + 2 working days
            days: 5, lopDays: 0, status: 'pending', durationType: 'full',
            employee: { companyId: 'comp-1', createdById: 'u1' },
        };

        (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
        (mockTx.leaveRequest.findFirst as jest.Mock).mockImplementation(async () => dbRequest);
        (mockTx.leaveRequest.findMany as jest.Mock).mockResolvedValue([]);
        (mockTx.leaveRequest.updateMany as jest.Mock).mockImplementation(async ({ where, data }: any) => {
            if (dbRequest.id === where.id && dbRequest.status === where.status) {
                dbRequest = { ...dbRequest, ...data };
                return { count: 1 };
            }
            return { count: 0 };
        });
        (mockTx.leaveRequest.update as jest.Mock).mockImplementation(async ({ data }: any) => {
            dbRequest = { ...dbRequest, ...data };
            return dbRequest;
        });
        (mockTx.leaveRequest.findUnique as jest.Mock).mockImplementation(async () => dbRequest);
        (mockTx.employeeLeaveBalance.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
            balanceRows[where.year] ?? null
        );
        (mockTx.employeeLeaveBalance.findUnique as jest.Mock).mockImplementation(async ({ where }: any) =>
            balanceRows[where.employeeId_leaveTypeId_year.year] ?? null
        );
        (mockTx.employeeLeaveBalance.create as jest.Mock).mockImplementation(async ({ data }: any) => {
            const row = { id: `b-${data.year}`, ...data };
            balanceRows[data.year] = row;
            return row;
        });
        (mockTx.employeeLeaveBalance.update as jest.Mock).mockImplementation(async ({ where, data }: any) => {
            const row: any = Object.values(balanceRows).find((r: any) => r.id === where.id);
            if (row && data.used?.increment !== undefined) row.used = (row.used ?? 0) + data.used.increment;
            if (row && data.used?.decrement !== undefined) row.used = (row.used ?? 0) - data.used.decrement;
            return row;
        });
        (mockTx.leaveType.findUnique as jest.Mock).mockResolvedValue({
            id: 'lt1', days: 20, accrualType: 'yearly', probationQuota: 0,
            sandwichRule: false, policySettings: {},
        });
        (mockTx.company.findUnique as jest.Mock).mockResolvedValue({ offDays: 'Saturday, Sunday' });
        (mockTx.holiday.findMany as jest.Mock).mockResolvedValue([]);
        (mockTx.shift.findUnique as jest.Mock).mockResolvedValue(null);
        (mockTx.shiftRoster.findMany as jest.Mock).mockResolvedValue([]);
        (mockTx.employee.findUnique as jest.Mock).mockResolvedValue({
            dateOfJoining: new Date('2025-01-01'), probationEndDate: null,
        });

        // approve: 2025 par 3 charge, 2026 me LOP 2 (row seed hoti hai, used 0)
        await updateLeaveStatus({
            userId: 'admin1', user: { companyId: 'comp-1', roles: [] },
            params: { id: 'lr-rej' }, body: { status: 'approved' },
        } as any, mockRes());

        expect(balanceRows[2025].used).toBe(3);
        expect(balanceRows[2026].used).toBe(0);
        expect(dbRequest.lopDays).toBe(2);

        // reject: restore ka total 3 hai, lekin 2026 row me used 0 hai
        await updateLeaveStatus({
            userId: 'admin1', user: { companyId: 'comp-1', roles: [] },
            params: { id: 'lr-rej' }, body: { status: 'rejected' },
        } as any, mockRes());

        expect(balanceRows[2025].used).toBe(0);
        expect(balanceRows[2026].used).toBe(0);
    });
});

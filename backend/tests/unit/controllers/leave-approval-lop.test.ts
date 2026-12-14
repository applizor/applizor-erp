import prisma from '@/prisma/client';
import { updateLeaveStatus } from '@/controllers/leave.controller';
import { PermissionService } from '@/services/permission.service';

// Item 1: approval-time LOP recompute.
// - approve transaction me balance availability dobara check hoti hai (apply-time frozen lopDays par bharosa nahi)
// - pending requests ka sirf PAID portion subtract hota hai (pending LOP double-count nahi)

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
    leaveRequest: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn() },
    employee: { findUnique: jest.fn() },
    leaveType: { findUnique: jest.fn() },
    holiday: { findMany: jest.fn() },
    shift: { findUnique: jest.fn() },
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

interface SetupOptions {
    request: any;
    pendingRequests?: any[];
    balances?: Record<number, any>;
}

const setup = ({ request, pendingRequests = [], balances = {} }: SetupOptions) => {
    let dbRequest = { ...request };
    const balanceRows: Record<number, any> = balances;

    (mockTx.leaveRequest.findFirst as jest.Mock).mockImplementation(async ({ where }: any) => {
        if (where.id !== request.id) return null;
        const companyId = where.employee?.companyId;
        if (companyId && request.employee?.companyId !== companyId) return null;
        return dbRequest;
    });
    (mockTx.leaveRequest.findMany as jest.Mock).mockImplementation(async ({ where }: any) => {
        // where-honouring: sirf pending, aur exclude id
        return pendingRequests.filter((r) =>
            (!where.status || r.status === where.status) &&
            (!where.id?.not || r.id !== where.id.not)
        );
    });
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

    (mockTx.employeeLeaveBalance.findFirst as jest.Mock).mockImplementation(async ({ where }: any) => {
        return balanceRows[where.year] ?? null;
    });
    (mockTx.employeeLeaveBalance.findUnique as jest.Mock).mockResolvedValue(null);
    (mockTx.employeeLeaveBalance.create as jest.Mock).mockImplementation(async ({ data }: any) => {
        const row = { id: `b-${data.year}`, ...data };
        balanceRows[data.year] = row;
        return row;
    });
    (mockTx.employeeLeaveBalance.update as jest.Mock).mockImplementation(async ({ where, data }: any) => {
        const row = Object.values(balanceRows).find((r: any) => r.id === where.id);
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
        dateOfJoining: new Date('2026-01-01'), probationEndDate: null,
    });

    return { getRequest: () => dbRequest, balanceRows };
};

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp1', email: null, companyId: 'comp-1' });
});

describe('approval-time LOP recompute', () => {
    it('approve par current availability se lopDays recompute hota hai (frozen 0 par bharosa nahi)', async () => {
        const { balanceRows } = setup({
            request: {
                id: 'lr1', employeeId: 'emp1', leaveTypeId: 'lt1',
                startDate: new Date(2026, 5, 1), endDate: new Date(2026, 5, 3), // Mon-Wed = 3 days
                days: 3, lopDays: 0, status: 'pending',
                durationType: 'full',
                employee: { companyId: 'comp-1', createdById: 'u1' },
            },
            balances: { 2026: { id: 'b-2026', year: 2026, allocated: 2, carriedOver: 0, used: 0 } },
        });

        const res = mockRes();
        await updateLeaveStatus({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'lr1' },
            body: { status: 'approved' },
        } as any, res);

        // available 2, request 3 -> lop 1, paid 2
        expect(mockTx.leaveRequest.update).toHaveBeenCalledWith({
            where: { id: 'lr1' },
            data: { lopDays: 1 },
        });
        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'b-2026' },
            data: { used: { increment: 2 } },
        });
        expect(balanceRows[2026].used).toBe(2);
    });

    it('pending LOP double-count nahi hota: pending ka sirf paid portion subtract hota hai', async () => {
        setup({
            request: {
                id: 'lr2', employeeId: 'emp1', leaveTypeId: 'lt1',
                startDate: new Date(2026, 5, 1), endDate: new Date(2026, 5, 3), // 3 days
                days: 3, lopDays: 0, status: 'pending',
                durationType: 'full',
                employee: { companyId: 'comp-1', createdById: 'u1' },
            },
            pendingRequests: [{
                id: 'lr-other', employeeId: 'emp1', leaveTypeId: 'lt1',
                startDate: new Date(2026, 5, 8), endDate: new Date(2026, 5, 9), // 2 days
                days: 2, lopDays: 1, status: 'pending', durationType: 'full',
            }],
            balances: { 2026: { id: 'b-2026', year: 2026, allocated: 2, carriedOver: 0, used: 0 } },
        });

        const res = mockRes();
        await updateLeaveStatus({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'lr2' },
            body: { status: 'approved' },
        } as any, res);

        // available 2 - pending paid (2-1)=1 => net 1; request 3 -> lop 2, paid 1
        // (agar poora pending 2 subtract hota to net 0 -> lop 3, paid 0)
        expect(mockTx.leaveRequest.update).toHaveBeenCalledWith({
            where: { id: 'lr2' },
            data: { lopDays: 2 },
        });
        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'b-2026' },
            data: { used: { increment: 1 } },
        });
    });
});

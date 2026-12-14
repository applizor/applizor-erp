import prisma from '@/prisma/client';
import { updateLeaveStatus, createLeaveRequest, deleteLeaveRequest } from '@/controllers/leave.controller';
import { processCarryForward } from '@/controllers/leave-carry-forward.controller';
import { PermissionService } from '@/services/permission.service';

// T7 (Phase A): leave integrity fixes — C-09 (atomic transition), C-10 (reject-from-approved
// restore), C-11 (admin-assign cross-tenant/target-eligibility), overlap, carry-forward guards.

const mockTx: any = {
    leaveRequest: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
        delete: jest.fn(),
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
    employee: { findUnique: jest.fn(), findFirst: jest.fn() },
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

// Minimal in-memory LeaveRequest row so updateMany honours its where-clause like the real DB.
const setupTransition = (request: any, balance: any = { id: 'b1', used: 0, allocated: 10, carriedOver: 0 }) => {
    let dbRequest = { ...request };
    (mockTx.leaveRequest.findFirst as jest.Mock).mockImplementation(async ({ where }: any) => {
        if (where.id !== request.id) return null;
        const companyId = where.employee?.companyId;
        if (companyId && request.employee?.companyId !== companyId) return null;
        return dbRequest;
    });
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
        balance && (where.year === undefined || balance.year === undefined || balance.year === where.year) ? balance : null
    );
    (mockTx.employeeLeaveBalance.update as jest.Mock).mockResolvedValue({});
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
    return () => dbRequest;
};

beforeEach(() => {
    (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp1', email: null, companyId: 'comp-1' });
});

describe('updateLeaveStatus transitions (C-09/C-10)', () => {
    it('approved → rejected par balance decrement hota hai (reject-from-approved leak fix)', async () => {
        setupTransition({
            id: 'lr1',
            employeeId: 'emp1',
            leaveTypeId: 'lt1',
            startDate: new Date('2026-03-02'),
            endDate: new Date('2026-03-04'),
            days: 3,
            lopDays: 1,
            status: 'approved',
            employee: { companyId: 'comp-1', createdById: 'u1' },
        }, { id: 'b1', used: 2, allocated: 10, carriedOver: 0 });
        const res = mockRes();
        await updateLeaveStatus({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'lr1' },
            body: { status: 'rejected' },
        } as any, res);

        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'b1' },
            data: { used: { decrement: 2 } },
        });
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'rejected' }));
    });

    it('pending → approved par balance increment hota hai', async () => {
        setupTransition({
            id: 'lr2',
            employeeId: 'emp1',
            leaveTypeId: 'lt1',
            startDate: new Date('2026-04-01'),
            endDate: new Date('2026-04-02'),
            days: 2,
            lopDays: 0,
            status: 'pending',
            employee: { companyId: 'comp-1', createdById: 'u1' },
        });
        const res = mockRes();
        await updateLeaveStatus({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'lr2' },
            body: { status: 'approved' },
        } as any, res);

        expect(mockTx.leaveRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'lr2', status: 'pending' },
        }));
        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'b1' },
            data: { used: { increment: 2 } },
        });
    });

    it('race: status pehle hi badal chuka ho to 409 aur koi balance change nahi', async () => {
        (mockTx.leaveRequest.findFirst as jest.Mock).mockResolvedValue({
            id: 'lr3',
            employeeId: 'emp1',
            leaveTypeId: 'lt1',
            startDate: new Date('2026-01-01'),
            days: 1,
            lopDays: 0,
            status: 'approved',
            employee: { companyId: 'comp-1', createdById: 'u1' },
        });
        (mockTx.leaveRequest.updateMany as jest.Mock).mockResolvedValue({ count: 0 });
        const res = mockRes();
        await updateLeaveStatus({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'lr3' },
            body: { status: 'rejected' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(409);
        expect(res.json).toHaveBeenCalledWith({ error: 'Leave request was already updated' });
        expect(mockTx.employeeLeaveBalance.update).not.toHaveBeenCalled();
    });

    it('unknown status par 400 aur koi transaction nahi', async () => {
        const res = mockRes();
        await updateLeaveStatus({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'lr1' },
            body: { status: 'cancelled' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid status' });
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });
});

describe('createLeaveRequest guards (C-11 + overlap)', () => {
    it('overlapping approved request par 400 aur leaveRequest.create nahi hota', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({
            id: 'emp1', companyId: 'comp-1', departmentId: null, positionId: null,
            dateOfJoining: new Date('2025-01-01'), probationEndDate: null, shiftId: null,
        });
        (prisma.leaveType.findUnique as jest.Mock).mockResolvedValue({
            id: 'lt1', name: 'Casual', days: 12, departmentIds: [], positionIds: [],
            minServiceDays: 0, probationQuota: 0, policySettings: {},
            maxConsecutiveDays: 0, monthlyLimit: 0, quarterlyLimit: 0,
            sandwichRule: false, proofRequired: false,
        });
        (prisma.leaveRequest.findFirst as jest.Mock).mockResolvedValue({
            id: 'lr-existing', status: 'approved',
            startDate: new Date('2026-03-01'), endDate: new Date('2026-03-05'),
        });

        const res = mockRes();
        await createLeaveRequest({
            userId: 'u1',
            user: { companyId: 'comp-1', roles: [] },
            body: { leaveTypeId: 'lt1', startDate: '2026-03-03', endDate: '2026-03-04' },
        } as any, res);

        expect(prisma.leaveRequest.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                employeeId: 'emp1',
                status: { in: ['pending', 'approved'] },
                startDate: { lte: new Date('2026-03-04') },
                endDate: { gte: new Date('2026-03-03') },
            }),
        }));
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Overlapping leave request exists' });
        expect(prisma.leaveRequest.create).not.toHaveBeenCalled();
    });

    it('admin-assign dusri company ke target employee par 404', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({
            id: 'emp1', companyId: 'comp-1', dateOfJoining: new Date('2025-01-01'),
        });
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await createLeaveRequest({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            body: { employeeId: 'emp-other', leaveTypeId: 'lt1', startDate: '2026-03-03', endDate: '2026-03-04' },
        } as any, res);

        expect(prisma.employee.findFirst).toHaveBeenCalledWith({
            where: { id: 'emp-other', companyId: 'comp-1' },
        });
        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Target employee record not found.' });
    });
});

describe('deleteLeaveRequest balance restore', () => {
    it('approved request delete par balance same transaction me decrement hota hai', async () => {
        (prisma.leaveRequest.findUnique as jest.Mock).mockResolvedValue({
            id: 'lr9',
            employeeId: 'emp1',
            leaveTypeId: 'lt1',
            startDate: new Date('2026-02-01'),
            days: 2,
            lopDays: 0,
            status: 'approved',
            employee: { companyId: 'comp-1', createdById: 'u1' },
        });
        (mockTx.employeeLeaveBalance.findFirst as jest.Mock).mockResolvedValue({ id: 'b9', used: 4 });
        (mockTx.employeeLeaveBalance.update as jest.Mock).mockResolvedValue({});
        (mockTx.leaveRequest.delete as jest.Mock).mockResolvedValue({});

        const res = mockRes();
        await deleteLeaveRequest({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'lr9' },
        } as any, res);

        expect(prisma.$transaction).toHaveBeenCalled();
        expect(mockTx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'b9' },
            data: { used: { decrement: 2 } },
        });
        expect(mockTx.leaveRequest.delete).toHaveBeenCalledWith({ where: { id: 'lr9' } });
    });
});

describe('C-12 approval missing-row seeding', () => {
    it('monthly-accrual type par missing balance full-year invent nahi karta (allocated 0)', async () => {
        setupTransition({
            id: 'lr4',
            employeeId: 'emp1',
            leaveTypeId: 'lt1',
            startDate: new Date('2026-05-02'),
            endDate: new Date('2026-05-03'),
            days: 2,
            lopDays: 0,
            status: 'pending',
            employee: { companyId: 'comp-1', createdById: 'u1' },
        }, null);
        (mockTx.leaveType.findUnique as jest.Mock).mockResolvedValue({
            id: 'lt1', days: 20, accrualType: 'monthly', probationQuota: 0,
        });
        (mockTx.employeeLeaveBalance.findUnique as jest.Mock).mockResolvedValue(null);
        (mockTx.employee.findUnique as jest.Mock).mockResolvedValue({
            dateOfJoining: new Date('2026-01-01'), probationEndDate: null,
        });
        (mockTx.employeeLeaveBalance.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'b-new', ...data }));

        const res = mockRes();
        await updateLeaveStatus({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'lr4' },
            body: { status: 'approved' },
        } as any, res);

        expect(mockTx.employeeLeaveBalance.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ employeeId: 'emp1', leaveTypeId: 'lt1', allocated: 0 }),
        });
        // Approval par availability 0 hai -> poora 2 din LOP, koi paid increment nahi
        expect(mockTx.leaveRequest.update).toHaveBeenCalledWith({
            where: { id: 'lr4' },
            data: { lopDays: 2 },
        });
        expect(mockTx.employeeLeaveBalance.update).not.toHaveBeenCalled();
    });
});

describe('carry-forward permission guard', () => {
    it('bina Leave/update permission par 403 aur koi transaction nahi', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();
        await processCarryForward({
            user: { companyId: 'comp-1', roles: [] },
            body: { year: 2026 },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });
});

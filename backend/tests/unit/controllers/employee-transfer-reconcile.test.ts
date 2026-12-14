import prisma from '@/prisma/client';
import { updateEmployee } from '@/controllers/employee.controller';
import { PermissionService } from '@/services/permission.service';
import { reconcileLeaveBalancesForEmployee, seedLeaveBalance } from '@/services/leave-balance.service';
import { logAction } from '@/services/audit.service';

// HRMS item 8: department/position transfer par leave balances reconcile hote hain.
jest.mock('@/prisma/client', () => ({
    employee: { findFirst: jest.fn(), update: jest.fn() },
    department: { findUnique: jest.fn() },
    position: { findUnique: jest.fn() },
    role: { findUnique: jest.fn() },
    user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    userRole: { deleteMany: jest.fn(), create: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/services/permission.service', () => ({ PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true) } }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn() }));
jest.mock('@/services/leave-balance.service', () => ({
    seedLeaveBalance: jest.fn(),
    reconcileLeaveBalancesForEmployee: jest.fn(),
}));
jest.mock('@/utils/crypto.util', () => ({ encryptPII: (v: any) => v, decryptPII: (v: any) => v }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (body: any) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    params: { id: 'emp-1' },
    body,
}) as any;

const existingEmp = { id: 'emp-1', companyId: 'comp-1', departmentId: 'd-old', positionId: null };

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue(existingEmp);
    (prisma.department.findUnique as jest.Mock).mockResolvedValue({ id: 'd-new', companyId: 'comp-1' });
    const tx = {
        employee: { update: jest.fn().mockResolvedValue({ ...existingEmp, departmentId: 'd-new', userId: null, email: 'a@x.com', firstName: 'A', lastName: 'B', phone: null }) },
        user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
        userRole: { deleteMany: jest.fn(), create: jest.fn() },
    };
    (prisma as any).$transaction.mockImplementation((fn: any) => fn(tx));
});

describe('updateEmployee transfer reconcile (HRMS item 8)', () => {
    it('department change par reconcile chalta hai', async () => {
        const res = mockRes();
        await updateEmployee(req({ departmentId: 'd-new' }), res);

        expect(reconcileLeaveBalancesForEmployee).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ id: 'emp-1', departmentId: 'd-new' }),
            2026
        );
        expect(res.json).toHaveBeenCalled();
    });

    it('department same ho to reconcile nahi chalta', async () => {
        (prisma.department.findUnique as jest.Mock).mockResolvedValue({ id: 'd-old', companyId: 'comp-1' });
        const res = mockRes();
        await updateEmployee(req({ departmentId: 'd-old' }), res);

        expect(reconcileLeaveBalancesForEmployee).not.toHaveBeenCalled();
    });
});

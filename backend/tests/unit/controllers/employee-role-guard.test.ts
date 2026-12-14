import prisma from '@/prisma/client';
import { createEmployee } from '@/controllers/employee.controller';

// T1 (Phase A): employee create par caller-supplied roleId/departmentId/positionId/candidateId
// caller ki company ke hi hone chahiye — warna 400 aur transaction shuru hi na ho.
jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn() },
    role: { findUnique: jest.fn() },
    department: { findUnique: jest.fn() },
    position: { findUnique: jest.fn() },
    candidate: { findUnique: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/permission.service', () => ({ PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true) } }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'admin1', companyId: 'comp-1' });
});

const baseBody = { firstName: 'A', lastName: 'B', email: 'a@x.com', dateOfJoining: '2026-01-01' };

describe('createEmployee reference guards (T1)', () => {
    it('dusri company ki roleId par 400, transaction nahi chalta', async () => {
        (prisma.role.findUnique as jest.Mock).mockResolvedValue({ id: 'r-other', name: 'Manager', companyId: 'comp-2', isSystem: false });
        const res = mockRes();
        await createEmployee({ userId: 'admin1', user: { companyId: 'comp-1', roles: [] }, body: { ...baseBody, roleId: 'r-other' } } as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect((prisma as any).$transaction).not.toHaveBeenCalled();
    });

    it('system Super Admin roleId par 400 (tenant caller)', async () => {
        (prisma.role.findUnique as jest.Mock).mockResolvedValue({ id: 'r-sys', name: 'Super Admin', companyId: null, isSystem: true });
        const res = mockRes();
        await createEmployee({ userId: 'admin1', user: { companyId: 'comp-1', roles: [] }, body: { ...baseBody, roleId: 'r-sys' } } as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect((prisma as any).$transaction).not.toHaveBeenCalled();
    });

    it('dusri company ka departmentId par 400', async () => {
        (prisma.department.findUnique as jest.Mock).mockResolvedValue({ id: 'd-other', companyId: 'comp-2' });
        const res = mockRes();
        await createEmployee({ userId: 'admin1', user: { companyId: 'comp-1', roles: [] }, body: { ...baseBody, departmentId: 'd-other' } } as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect((prisma as any).$transaction).not.toHaveBeenCalled();
    });
});

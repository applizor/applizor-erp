import prisma from '@/prisma/client';
import { getEmployees } from '@/controllers/employee.controller';
import { PermissionService } from '@/services/permission.service';

// HRMS item 6: user include query me, system-admin filter DB-side, total count
// findMany ke SAME where par (short pages / inflated totalPages khatm).
jest.mock('@/prisma/client', () => ({
    employee: { findMany: jest.fn(), count: jest.fn() },
    user: { findMany: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { getScopedWhereClause: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/utils/crypto.util', () => ({ encryptPII: (v: any) => v, decryptPII: (v: any) => v }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (query: any = {}) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    query,
}) as any;

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({ companyId: 'comp-1' });
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([
        { id: 'emp-1', userId: 'u-1', firstName: 'A', lastName: 'B', user: { id: 'u-1', roles: [] } },
    ]);
    (prisma.employee.count as jest.Mock).mockResolvedValue(3);
});

describe('getEmployees pagination (HRMS item 6)', () => {
    it('user include hota hai aur count findMany ke same where par', async () => {
        const res = mockRes();
        await getEmployees(req({ page: '1', limit: '1' }), res);

        const findArgs = (prisma.employee.findMany as jest.Mock).mock.calls[0][0];
        expect(findArgs.include).toEqual(expect.objectContaining({ user: expect.anything() }));

        const countArgs = (prisma.employee.count as jest.Mock).mock.calls[0][0];
        expect(countArgs.where).toEqual(findArgs.where);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.pagination.total).toBe(3);
        expect(payload.pagination.totalPages).toBe(3);
    });

    it('non-super-admin par system admin exclusion DB where me hai', async () => {
        const res = mockRes();
        await getEmployees(req({ page: '1', limit: '10' }), res);

        const findArgs = (prisma.employee.findMany as jest.Mock).mock.calls[0][0];
        expect(JSON.stringify(findArgs.where)).toContain('isSystem');
    });
});

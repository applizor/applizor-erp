import { PermissionService } from '@/services/permission.service';

// T4d (Phase A): getScopedWhereClause ko companyId hamesha AND karna chahiye jab
// model me companyId field ho — warna scope.all par dusre tenant ke records khul jate hain (C-17).
// B3: permission.service ab shared extended client use karta hai; dmmf ke liye @prisma/client
// aur raw query ke liye @/prisma/client alag-alag mock hote hain.
jest.mock('@prisma/client', () => ({
    Prisma: {
        dmmf: {
            datamodel: {
                models: [
                    { name: 'Lead', fields: [{ name: 'companyId' }] },
                    { name: 'Quotation', fields: [{ name: 'companyId' }] },
                    { name: 'Employee', fields: [{ name: 'companyId' }] },
                    { name: 'LeaveRequest', fields: [{ name: 'id' }] },
                ],
            },
        },
    },
}));
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { $queryRawUnsafe: jest.fn().mockResolvedValue([]) },
}));

const adminUser = { id: 'u1', companyId: 'comp-1', roles: [{ role: { name: 'Admin', permissions: [] } }] };
const ownedUser = {
    id: 'u1', companyId: 'comp-1',
    roles: [{ role: { name: 'Sales', permissions: [{ module: 'Lead', createLevel: 'none', readLevel: 'owned', updateLevel: 'none', deleteLevel: 'none' }] } }],
};
const platformUser = { id: 'u9', companyId: null, roles: [{ role: { name: 'Admin', permissions: [] } }] };

describe('getScopedWhereClause company scoping (T4d)', () => {
    it('scope.all par bhi companyId filter milti hai (Lead)', async () => {
        const where = await PermissionService.getScopedWhereClause(adminUser, 'Lead', 'read', 'Lead', 'createdById', 'assignedToId');
        expect(where).toEqual({ companyId: 'comp-1' });
    });

    it('scope.all par Quotation par bhi companyId milti hai', async () => {
        const where = await PermissionService.getScopedWhereClause(adminUser, 'Quotation', 'read', 'Quotation', 'createdById', 'assignedToId');
        expect(where.companyId).toBe('comp-1');
    });

    it('owned scope par companyId + OR dono milte hain', async () => {
        const where = await PermissionService.getScopedWhereClause(ownedUser, 'Lead', 'read', 'Lead', 'createdById', 'assignedToId');
        expect(where.companyId).toBe('comp-1');
        expect(where.OR).toEqual([{ assignedToId: 'u1' }]);
    });

    it('bina companyId field wale model (LeaveRequest) par filter nahi judta', async () => {
        const where = await PermissionService.getScopedWhereClause(adminUser, 'Leave', 'read', 'LeaveRequest', 'employeeId', 'employeeId');
        expect(where.companyId).toBeUndefined();
    });

    it('company-less platform user par koi company filter nahi', async () => {
        const where = await PermissionService.getScopedWhereClause(platformUser, 'Lead', 'read', 'Lead', 'createdById', 'assignedToId');
        expect(where).toEqual({});
    });
});

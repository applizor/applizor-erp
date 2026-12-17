import prisma from '@/prisma/client';
import { createRole, updateRole, syncPermissions } from '@/controllers/role.controller';
import { PermissionService } from '@/services/permission.service';

// PM-6 item 3: module/level validation + system roles sirf platform admin ke liye.
jest.mock('@/prisma/client', () => ({
    role: { create: jest.fn(), update: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
    rolePermission: { create: jest.fn(), findUnique: jest.fn(), upsert: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({ PermissionService: { hasBasicPermission: jest.fn() } }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const tenantAdmin = { companyId: 'c1', roles: [{ role: { name: 'Admin', isSystem: true, companyId: 'c1' } }] };
const platformAdmin = { companyId: 'c1', roles: [{ role: { name: 'Super Admin', isSystem: true, companyId: null } }] };

const req = (user: any, extra: any = {}) => ({ userId: 'u1', user, body: {}, params: {}, ...extra } as any);

beforeEach(() => {
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.role.create as jest.Mock).mockResolvedValue({ id: 'r1', name: 'Custom' });
    (prisma.role.update as jest.Mock).mockResolvedValue({ id: 'r1', name: 'Custom' });
    (prisma.role.findFirst as jest.Mock).mockResolvedValue({ id: 'r-sys', name: 'Admin', isSystem: true, companyId: null });
    (prisma.rolePermission.findUnique as jest.Mock).mockResolvedValue({ id: 'existing' });
    (prisma.rolePermission.create as jest.Mock).mockResolvedValue({});
    (prisma.rolePermission.upsert as jest.Mock).mockResolvedValue({});
});

describe('createRole validation', () => {
    it('unknown module 400 (silently skip nahi)', async () => {
        const res = mockRes();
        await createRole(req(tenantAdmin, { body: { name: 'Ops', permissions: [{ module: 'HackerModule', createLevel: 'all' }] } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.role.create).not.toHaveBeenCalled();
    });

    it('invalid access level 400', async () => {
        const res = mockRes();
        await createRole(req(tenantAdmin, { body: { name: 'Ops', permissions: [{ module: 'User', createLevel: 'superuser' }] } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.role.create).not.toHaveBeenCalled();
    });

    it('valid module + level accept', async () => {
        const res = mockRes();
        await createRole(req(tenantAdmin, { body: { name: 'Ops', permissions: [{ module: 'User', createLevel: 'all', readLevel: 'added_owned' }] } }), res);

        expect(prisma.role.create).toHaveBeenCalledTimes(1);
    });
});

describe('updateRole validation + system role protection', () => {
    it('invalid module 400', async () => {
        const res = mockRes();
        await updateRole(req(tenantAdmin, { params: { id: 'r1' }, body: { permissions: [{ module: 'Nope', readLevel: 'all' }] } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.rolePermission.upsert).not.toHaveBeenCalled();
    });

    it('tenant Admin system role edit nahi kar sakta', async () => {
        const res = mockRes();
        await updateRole(req(tenantAdmin, { params: { id: 'r-sys' }, body: { name: 'Admin2' } }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.role.update).not.toHaveBeenCalled();
    });

    it('platform admin system role edit kar sakta hai', async () => {
        const res = mockRes();
        await updateRole(req(platformAdmin, { params: { id: 'r-sys' }, body: { name: 'Admin2' } }), res);

        expect(prisma.role.update).toHaveBeenCalledTimes(1);
    });
});

describe('syncPermissions system role protection', () => {
    const roles = [
        { id: 'r-tenant', name: 'Ops', isSystem: false, companyId: 'c1' },
        { id: 'r-sys', name: 'Admin', isSystem: true, companyId: null },
    ];

    beforeEach(() => {
        (prisma.role.findMany as jest.Mock).mockResolvedValue(roles);
        (prisma.rolePermission.findUnique as jest.Mock).mockResolvedValue(null);
    });

    it('tenant Admin sirf apni company ke roles sync karta hai', async () => {
        const res = mockRes();
        await syncPermissions(req(tenantAdmin), res);

        const roleIds = (prisma.rolePermission.create as jest.Mock).mock.calls.map((c) => c[0].data.roleId);
        expect(roleIds.length).toBeGreaterThan(0);
        expect(new Set(roleIds)).toEqual(new Set(['r-tenant']));
    });

    it('platform admin system roles bhi sync karta hai', async () => {
        const res = mockRes();
        await syncPermissions(req(platformAdmin), res);

        const roleIds = (prisma.rolePermission.create as jest.Mock).mock.calls.map((c) => c[0].data.roleId);
        expect(new Set(roleIds)).toEqual(new Set(['r-tenant', 'r-sys']));
    });
});

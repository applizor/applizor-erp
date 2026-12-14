import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';

// Flow-fix batch: checkProjectAccess/isProjectManager must honour role permissions
// and use the real module name 'Project' (not 'Projects').
jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn() },
    employee: { findUnique: jest.fn() },
    projectMember: { findUnique: jest.fn() },
}));

const userWith = (permissions: any[]) => ({
    id: 'u1',
    companyId: 'comp-1',
    roles: [{ role: { name: 'Staff', permissions } }],
});

describe('PermissionService project access', () => {
    beforeEach(() => jest.clearAllMocks());

    it('checkProjectAccess: non-member with Project.update permission gets edit access', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(userWith([{ module: 'Project', updateLevel: 'all' }]));
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(null);

        await expect(PermissionService.checkProjectAccess('u1', 'p1', 'edit')).resolves.toBe(true);
    });

    it("checkProjectAccess: legacy 'Projects' module name does not grant", async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(userWith([{ module: 'Projects', updateLevel: 'all' }]));
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(null);

        await expect(PermissionService.checkProjectAccess('u1', 'p1', 'edit')).resolves.toBe(false);
    });

    it('isProjectManager: non-member with Project.update permission is a manager', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(userWith([{ module: 'Project', updateLevel: 'owned' }]));
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp-1' });
        (prisma.projectMember.findUnique as jest.Mock).mockResolvedValue(null);

        await expect(PermissionService.isProjectManager('u1', 'p1')).resolves.toBe(true);
    });

    it('isProjectManager: project manager membership still works without global permission', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(userWith([]));
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp-1' });
        (prisma.projectMember.findUnique as jest.Mock).mockResolvedValue({ role: 'manager' });

        await expect(PermissionService.isProjectManager('u1', 'p1')).resolves.toBe(true);
    });

    it('user lookup includes role permissions (regression: permissions include nahi hote the)', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(userWith([]));
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(null);

        await PermissionService.checkProjectAccess('u1', 'p1', 'view');

        const args = (prisma.user.findUnique as jest.Mock).mock.calls[0][0];
        expect(args.include.roles.include.role.include.permissions).toBe(true);
    });
});

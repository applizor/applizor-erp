import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import {
    getProjects,
    createMilestone,
    removeProjectMember,
    addProjectMember,
    updateSprint,
} from '@/controllers/project.controller';

// T4a (Phase A): project sub-resources par company-scope + financial masking.
// Mock DB where-clauses ko honor karta hai (companyId filter asal me apply hota hai).
jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn(), findMany: jest.fn() },
    projectMember: { findFirst: jest.fn(), create: jest.fn(), delete: jest.fn(), update: jest.fn() },
    employee: { findUnique: jest.fn(), findFirst: jest.fn() },
    employeeTeam: { findFirst: jest.fn() },
    employeeTeamMember: { findMany: jest.fn() },
    milestone: { create: jest.fn() },
    sprint: { findFirst: jest.fn(), update: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: { uploadFile: jest.fn(), deleteFile: jest.fn() } }));
jest.mock('@/services/notification.service', () => ({ NotificationService: { emitProjectUpdate: jest.fn() } }));

const PROJECT = { id: 'p1', companyId: 'comp-1', name: 'Proj', budget: 100000, actualRevenue: 5000, actualExpenses: 1000 };
const SPRINT = { id: 's1', projectId: 'p1', project: { companyId: 'comp-1' } };

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const caller = (extra: any = {}) => ({
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1', roles: [], employee: { id: 'emp-caller' }, ...extra },
    params: {}, query: {}, body: {},
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false });
    (prisma.project.findFirst as jest.Mock).mockImplementation(async ({ where }: any) => {
        if (where.id !== PROJECT.id) return null;
        if (where.companyId && where.companyId !== PROJECT.companyId) return null;
        return { ...PROJECT };
    });
    (prisma.sprint.findFirst as jest.Mock).mockImplementation(async ({ where }: any) => {
        if (where.id !== SPRINT.id) return null;
        if (where.project?.companyId && where.project.companyId !== 'comp-1') return null;
        return { ...SPRINT };
    });
    (prisma.sprint.update as jest.Mock).mockResolvedValue({ ...SPRINT, name: 'new' });
    (prisma.milestone.create as jest.Mock).mockResolvedValue({ id: 'm1' });
});

describe('T4a project scope guards', () => {
    it('removeProjectMember: dusri company ke project ka member delete nahi hota (404)', async () => {
        const res = mockRes();
        const req = caller(); req.params = { id: 'p-other', memberId: 'mem1' };
        await removeProjectMember(req, res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.projectMember.delete).not.toHaveBeenCalled();
    });

    it('createMilestone: foreign project par 404, create nahi hota', async () => {
        const res = mockRes();
        const req = caller(); req.params = { id: 'p-other' }; req.body = { title: 'X' };
        await createMilestone(req, res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.milestone.create).not.toHaveBeenCalled();
    });

    it('updateSprint: foreign sprint par 404, update nahi hota', async () => {
        const res = mockRes();
        const req = caller(); req.params = { sprintId: 's-other' }; req.body = { name: 'N' };
        await updateSprint(req, res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.sprint.update).not.toHaveBeenCalled();
    });

    it('addProjectMember: non-manager caller 403 (self-escalation band)', async () => {
        (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue({ id: 'mem-self', projectId: 'p1', employeeId: 'emp-caller', role: 'member', canManageTeam: false });
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-target', companyId: 'comp-1' });
        const res = mockRes();
        const req = caller(); req.params = { id: 'p1' }; req.body = { employeeId: 'emp-target', role: 'manager' };
        await addProjectMember(req, res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.projectMember.create).not.toHaveBeenCalled();
    });

    it('getProjects: non-all scope par money fields mask (0) hoti hain', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp-caller' });
        (prisma.project.findMany as jest.Mock).mockResolvedValue([{ ...PROJECT }]);
        const res = mockRes();
        const req = caller();
        await getProjects(req, res);
        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body[0].budget).toBe(0);
        expect(body[0].actualRevenue).toBe(0);
        expect(body[0].actualExpenses).toBe(0);
        expect(body[0].name).toBe('Proj');
    });
});

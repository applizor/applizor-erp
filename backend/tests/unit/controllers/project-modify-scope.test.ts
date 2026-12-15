import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { updateProject, deleteProject, createProject } from '@/controllers/project.controller';

// PM-1 fix 2: project update/delete basic permission ke saath scope/membership bhi check karte hain.
// PM-1 fix 8: project create par clientId caller company ka hona chahiye.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    project: { findFirst: jest.fn(), update: jest.fn(), delete: jest.fn(), create: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    employee: { findUnique: jest.fn() },
    client: { findFirst: jest.fn() },
    subscriptionPlan: { findFirst: jest.fn() },
    // Custom workflows: createProject default statuses seed karta hai.
    projectStatus: { createMany: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: { uploadFile: jest.fn(), deleteFile: jest.fn() } }));
jest.mock('@/services/notification.service', () => ({ NotificationService: { emitProjectUpdate: jest.fn() } }));

const PROJECT = { id: 'p1', companyId: 'comp-1', name: 'Proj', budget: 100000 };
const OTHER_PROJECT = { id: 'p-other', companyId: 'comp-1', name: 'Other', budget: 5000 };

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
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: true });
    // Callback-style transaction: mock tx = prisma.
    (prisma.$transaction as jest.Mock).mockImplementation(async (arg: any) => {
        if (typeof arg === 'function') return arg(prisma);
        return Promise.all(arg);
    });
    (prisma.project.findFirst as jest.Mock).mockImplementation(async ({ where }: any) => {
        if (where.companyId && where.companyId !== 'comp-1') return null;
        if (where.id === PROJECT.id) return { ...PROJECT };
        if (where.id === OTHER_PROJECT.id) return { ...OTHER_PROJECT };
        return null;
    });
    (prisma.project.update as jest.Mock).mockResolvedValue({ ...PROJECT, name: 'new' });
    (prisma.project.delete as jest.Mock).mockResolvedValue({});
    (prisma.project.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'p-new', ...data }));
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp-caller' });
    (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue(null);
});

describe('project update/delete scope (PM-1 fix 2)', () => {
    it('updateProject: owned-scope non-member dusre project ko update nahi kar sakta (403)', async () => {
        const res = mockRes();
        const req = caller(); req.params = { id: 'p-other' }; req.body = { name: 'hacked' };
        await updateProject(req, res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.project.update).not.toHaveBeenCalled();
    });

    it('updateProject: owned-scope non-member apne non-member project ko bhi update nahi kar sakta chahe wo doosra ho', async () => {
        const res = mockRes();
        const req = caller(); req.params = { id: 'p1' }; req.body = { budget: 1 };
        await updateProject(req, res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.project.update).not.toHaveBeenCalled();
    });

    it('updateProject: manager membership wala owned-scope user update kar sakta hai', async () => {
        (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue({ id: 'mem1', role: 'manager', canManageTeam: false });
        const res = mockRes();
        const req = caller(); req.params = { id: 'p1' }; req.body = { name: 'ok' };
        await updateProject(req, res);

        expect(res.status).not.toHaveBeenCalledWith(403);
        expect(prisma.project.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p1' } }));
    });

    it('updateProject: all-scope user bina membership update kar sakta hai', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
        const res = mockRes();
        const req = caller(); req.params = { id: 'p-other' }; req.body = { name: 'ok' };
        await updateProject(req, res);

        expect(res.status).not.toHaveBeenCalledWith(403);
        expect(prisma.project.update).toHaveBeenCalled();
    });

    it('deleteProject: owned-scope non-member project delete nahi kar sakta (403)', async () => {
        const res = mockRes();
        const req = caller(); req.params = { id: 'p-other' };
        await deleteProject(req, res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.project.delete).not.toHaveBeenCalled();
    });

    it('deleteProject: manager membership wala owned-scope user delete kar sakta hai', async () => {
        (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue({ id: 'mem1', role: 'manager', canManageTeam: false });
        const res = mockRes();
        const req = caller(); req.params = { id: 'p1' };
        await deleteProject(req, res);

        expect(prisma.project.delete).toHaveBeenCalledWith({ where: { id: 'p1' } });
    });
});

describe('project create client validation (PM-1 fix 8)', () => {
    it('dusri company ka clientId 400 deta hai, project create nahi hota', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(null);
        (prisma.client.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        const req = caller(); req.body = { name: 'X', clientId: 'client-foreign' };
        await createProject(req, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.project.create).not.toHaveBeenCalled();
        expect(prisma.client.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'client-foreign', companyId: 'comp-1' },
        }));
    });

    it('same-company clientId ke saath project create hota hai', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(null);
        (prisma.client.findFirst as jest.Mock).mockResolvedValue({ id: 'client-1' });

        const res = mockRes();
        const req = caller(); req.body = { name: 'X', clientId: 'client-1' };
        await createProject(req, res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.project.create).toHaveBeenCalled();
    });
});

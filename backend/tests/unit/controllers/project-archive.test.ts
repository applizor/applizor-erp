import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { getProjects, archiveProject } from '@/controllers/project.controller';

// PM P3a item 5: Project soft archive.
jest.mock('@/prisma/client', () => ({
    project: { findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    employee: { findUnique: jest.fn() },
    projectMember: { findFirst: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn().mockReturnValue(true),
        getPermissionScope: jest.fn(),
    },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/utils/role-validation', () => ({ userIsPlatformAdmin: jest.fn().mockReturnValue(false) }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const req = (params: any = {}, body: any = {}, query: any = {}) => ({
    params, body, query,
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1' }, roles: [] },
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.project.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ id: 'p1', companyId: 'comp-1' });
    (prisma.project.update as jest.Mock).mockResolvedValue({ id: 'p1', archivedAt: new Date() });
});

describe('PM P3a item 5: project soft archive', () => {
    it('getProjects default: sirf non-archived projects (archivedAt: null)', async () => {
        const res = mockRes();
        await getProjects(req(), res);

        expect(prisma.project.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ archivedAt: null }),
        }));
    });

    it('getProjects ?includeArchived=true: archivedAt filter nahi lagta', async () => {
        const res = mockRes();
        await getProjects(req({}, {}, { includeArchived: 'true' }), res);

        const where = (prisma.project.findMany as jest.Mock).mock.calls[0][0].where;
        expect(where.archivedAt).toBeUndefined();
    });

    it('PATCH archive: archived=true par archivedAt set hota hai', async () => {
        const res = mockRes();
        await archiveProject(req({ id: 'p1' }, { archived: true }), res);

        expect(prisma.project.update).toHaveBeenCalledWith({
            where: { id: 'p1' },
            data: { archivedAt: expect.any(Date) },
        });
        expect(res.json).toHaveBeenCalled();
    });

    it('PATCH archive: archived=false par archivedAt clear hota hai', async () => {
        const res = mockRes();
        await archiveProject(req({ id: 'p1' }, { archived: false }), res);

        expect(prisma.project.update).toHaveBeenCalledWith({
            where: { id: 'p1' },
            data: { archivedAt: null },
        });
    });

    it('PATCH archive: non-boolean body 400', async () => {
        const res = mockRes();
        await archiveProject(req({ id: 'p1' }, { archived: 'yes' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.project.update).not.toHaveBeenCalled();
    });

    it('PATCH archive: foreign project 404', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await archiveProject(req({ id: 'pf' }, { archived: true }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.project.update).not.toHaveBeenCalled();
    });

    it('PATCH archive: caller project manager nahi to 403', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false });
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await archiveProject(req({ id: 'p1' }, { archived: true }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.project.update).not.toHaveBeenCalled();
    });
});

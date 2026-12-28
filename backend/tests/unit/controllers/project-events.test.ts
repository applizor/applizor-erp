import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { NotificationService } from '@/services/notification.service';
import {
    addProjectMember,
    removeProjectMember,
    updateProjectMember,
    updateProjectNote,
    deleteProjectNote,
} from '@/controllers/project.controller';

// Flow-fix batch: project note/member mutations par socket events.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    project: { findFirst: jest.fn() },
    projectMember: { findFirst: jest.fn(), create: jest.fn(), delete: jest.fn(), update: jest.fn() },
    projectNote: { findUnique: jest.fn(), update: jest.fn(), delete: jest.fn() },
    employee: { findFirst: jest.fn(), findUnique: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true), getPermissionScope: jest.fn().mockReturnValue({ all: true }) },
}));
jest.mock('@/services/notification.service', () => ({ NotificationService: { emitProjectUpdate: jest.fn() } }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const caller = () => ({
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1', roles: [], employee: { id: 'emp-caller' } },
    params: {}, query: {}, body: {},
} as any);

const PROJECT = { id: 'p1', companyId: 'comp-1', name: 'Proj' };

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ ...PROJECT });
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-target', companyId: 'comp-1' });
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ userId: 'u-target' });
    (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue({ id: 'mem1', projectId: 'p1', employeeId: 'emp-target', role: 'member' });
    (prisma.projectMember.create as jest.Mock).mockResolvedValue({ id: 'mem1', projectId: 'p1', employeeId: 'emp-target' });
    (prisma.projectMember.delete as jest.Mock).mockResolvedValue({ id: 'mem1' });
    (prisma.projectMember.update as jest.Mock).mockResolvedValue({ id: 'mem1', role: 'lead' });
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) =>
        cb({
            projectMember: prisma.projectMember,
            apiCollectionAccess: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
            apiFolderAccess: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
            apiDocAccess: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
            apiWorkspacePermission: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        }),
    );
    (prisma.projectNote.findUnique as jest.Mock).mockResolvedValue({ id: 'n1', projectId: 'p1' });
    (prisma.projectNote.update as jest.Mock).mockResolvedValue({ id: 'n1', projectId: 'p1', title: 'T2' });
    (prisma.projectNote.delete as jest.Mock).mockResolvedValue({ id: 'n1' });
});

describe('project note/member socket events', () => {
    it('updateProjectNote NOTE_UPDATED emit karta hai', async () => {
        const res = mockRes();
        const req = caller(); req.params = { noteId: 'n1' }; req.body = { title: 'T2' };
        await updateProjectNote(req, res);

        expect(NotificationService.emitProjectUpdate).toHaveBeenCalledWith('p1', 'NOTE_UPDATED', expect.objectContaining({ id: 'n1' }), 'comp-1');
    });

    it('deleteProjectNote NOTE_DELETED emit karta hai', async () => {
        const res = mockRes();
        const req = caller(); req.params = { noteId: 'n1' };
        await deleteProjectNote(req, res);

        expect(NotificationService.emitProjectUpdate).toHaveBeenCalledWith('p1', 'NOTE_DELETED', expect.objectContaining({ id: 'n1' }), 'comp-1');
    });

    it('addProjectMember MEMBER_ADDED emit karta hai', async () => {
        const res = mockRes();
        const req = caller(); req.params = { id: 'p1' }; req.body = { employeeId: 'emp-target' };
        await addProjectMember(req, res);

        expect(NotificationService.emitProjectUpdate).toHaveBeenCalledWith('p1', 'MEMBER_ADDED', expect.objectContaining({ id: 'mem1' }), 'comp-1');
    });

    it('removeProjectMember MEMBER_REMOVED emit karta hai', async () => {
        const res = mockRes();
        const req = caller(); req.params = { id: 'p1', memberId: 'mem1' };
        await removeProjectMember(req, res);

        expect(NotificationService.emitProjectUpdate).toHaveBeenCalledWith('p1', 'MEMBER_REMOVED', expect.objectContaining({ id: 'mem1' }), 'comp-1');
    });

    it('updateProjectMember MEMBER_UPDATED emit karta hai', async () => {
        const res = mockRes();
        const req = caller(); req.params = { id: 'p1', memberId: 'mem1' }; req.body = { role: 'lead' };
        await updateProjectMember(req, res);

        expect(NotificationService.emitProjectUpdate).toHaveBeenCalledWith('p1', 'MEMBER_UPDATED', expect.objectContaining({ id: 'mem1' }), 'comp-1');
    });
});

import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import {
    getProjectActivity,
    createMilestone,
    createSprint,
    updateSprint,
    deleteSprint,
    createEpic,
    updateEpic,
    deleteEpic,
    addProjectMember,
    removeProjectMember,
    updateProjectMember,
} from '@/controllers/project.controller';
import {
    createProjectStatus,
    updateProjectStatus,
    deleteProjectStatus,
    reorderProjectStatuses,
} from '@/controllers/project-status.controller';

// PM batch item 3: ProjectActivity trail + paginated activity endpoint.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    project: { findFirst: jest.fn() },
    projectActivity: { findMany: jest.fn(), count: jest.fn(), create: jest.fn() },
    milestone: { create: jest.fn() },
    sprint: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    epic: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    projectMember: {
        findFirst: jest.fn(), create: jest.fn(), createMany: jest.fn(), delete: jest.fn(), update: jest.fn(),
    },
    projectStatus: {
        findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(),
        update: jest.fn(), delete: jest.fn(), count: jest.fn(),
    },
    task: { count: jest.fn(), updateMany: jest.fn() },
    employee: { findFirst: jest.fn(), findUnique: jest.fn() },
    employeeTeam: { findFirst: jest.fn() },
    employeeTeamMember: { findMany: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getPermissionScope: jest.fn(),
        isProjectManager: jest.fn(),
        checkProjectAccess: jest.fn(),
    },
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { emitProjectUpdate: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/invoice.service', () => ({ InvoiceService: { createInvoice: jest.fn(), deleteInvoice: jest.fn() } }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const req = (params: any = {}, body: any = {}, query: any = {}) => ({
    params, body, query,
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-caller' }, roles: [] },
} as any);

const activityTypes = () =>
    (prisma.projectActivity.create as jest.Mock).mock.calls.map((call: any[]) => call[0].data.type);

const PROJECT = { id: 'p1', companyId: 'comp-1', name: 'Proj' };

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ ...PROJECT });
    (prisma.projectActivity.create as jest.Mock).mockResolvedValue({ id: 'a1' });
    (prisma.projectActivity.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.projectActivity.count as jest.Mock).mockResolvedValue(0);
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-target', companyId: 'comp-1' });
    (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue({ id: 'mem1', projectId: 'p1', employeeId: 'emp-target', role: 'member' });
    (prisma.projectMember.create as jest.Mock).mockResolvedValue({ id: 'mem1', projectId: 'p1', employeeId: 'emp-target' });
    (prisma.projectMember.delete as jest.Mock).mockResolvedValue({ id: 'mem1' });
    (prisma.projectMember.update as jest.Mock).mockResolvedValue({ id: 'mem1', role: 'lead' });
});

describe('GET /api/projects/:id/activity', () => {
    it('page/limit se paginated { activities, total, pages } deta hai', async () => {
        (prisma.projectActivity.findMany as jest.Mock).mockResolvedValue([{ id: 'a1' }, { id: 'a2' }]);
        (prisma.projectActivity.count as jest.Mock).mockResolvedValue(21);

        const res = mockRes();
        await getProjectActivity(req({ id: 'p1' }, {}, { page: '2', limit: '10' }), res);

        expect(prisma.projectActivity.findMany).toHaveBeenCalledWith({
            where: { projectId: 'p1' },
            orderBy: { createdAt: 'desc' },
            skip: 10,
            take: 10,
        });
        expect(prisma.projectActivity.count).toHaveBeenCalledWith({ where: { projectId: 'p1' } });
        expect(res.json).toHaveBeenCalledWith({
            activities: [{ id: 'a1' }, { id: 'a2' }],
            total: 21,
            pages: 3,
        });
    });

    it('default page 1 limit 20 aur invalid values ignore hoti hain', async () => {
        const res = mockRes();
        await getProjectActivity(req({ id: 'p1' }, {}, { page: '-2', limit: 'abc' }), res);

        expect(prisma.projectActivity.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 20 }));
    });

    it('limit 100 par cap hota hai', async () => {
        const res = mockRes();
        await getProjectActivity(req({ id: 'p1' }, {}, { limit: '9999' }), res);

        expect(prisma.projectActivity.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100 }));
    });

    it('dusri company ka project 404 aur activity query nahi chalti', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await getProjectActivity(req({ id: 'p-foreign' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.projectActivity.findMany).not.toHaveBeenCalled();
    });
});

describe('ProjectActivity rows from project handlers', () => {
    it('milestone create activity record karta hai', async () => {
        (prisma.milestone.create as jest.Mock).mockResolvedValue({ id: 'm1', projectId: 'p1', title: 'Phase 1' });

        const res = mockRes();
        await createMilestone(req({ id: 'p1' }, { title: 'Phase 1' }), res);

        expect(prisma.projectActivity.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                projectId: 'p1', userId: 'u1', taskId: null, type: 'milestone_created',
                metadata: expect.objectContaining({ milestoneId: 'm1' }),
            }),
        });
    });

    it('sprint create/update/delete activity record karte hain', async () => {
        (prisma.sprint.create as jest.Mock).mockResolvedValue({ id: 's1', projectId: 'p1', name: 'S1' });
        (prisma.sprint.findFirst as jest.Mock).mockResolvedValue({ id: 's1', projectId: 'p1', name: 'S1' });
        (prisma.sprint.update as jest.Mock).mockResolvedValue({ id: 's1', projectId: 'p1', name: 'S1b' });
        (prisma.sprint.delete as jest.Mock).mockResolvedValue({ id: 's1' });
        (prisma.task.updateMany as jest.Mock).mockResolvedValue({ count: 0 });

        await createSprint(req({ id: 'p1' }, { name: 'S1' }), mockRes());
        await updateSprint(req({ sprintId: 's1' }, { name: 'S1b' }), mockRes());
        await deleteSprint(req({ sprintId: 's1' }), mockRes());

        expect(activityTypes()).toEqual(['sprint_created', 'sprint_updated', 'sprint_deleted']);
    });

    it('epic create/update/delete activity record karte hain', async () => {
        (prisma.epic.create as jest.Mock).mockResolvedValue({ id: 'e1', projectId: 'p1', title: 'E1' });
        (prisma.epic.findFirst as jest.Mock).mockResolvedValue({ id: 'e1', projectId: 'p1', title: 'E1' });
        (prisma.epic.update as jest.Mock).mockResolvedValue({ id: 'e1', projectId: 'p1', title: 'E1b' });
        (prisma.epic.delete as jest.Mock).mockResolvedValue({ id: 'e1' });

        await createEpic(req({ id: 'p1' }, { title: 'E1' }), mockRes());
        await updateEpic(req({ epicId: 'e1' }, { title: 'E1b' }), mockRes());
        await deleteEpic(req({ epicId: 'e1' }), mockRes());

        expect(activityTypes()).toEqual(['epic_created', 'epic_updated', 'epic_deleted']);
    });

    it('member add/remove/update activity record karte hain', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ userId: 'u-target' });
        (prisma.$transaction as jest.Mock).mockImplementationOnce(async (cb: any) =>
            cb({
                projectMember: prisma.projectMember,
                apiCollectionAccess: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
                apiFolderAccess: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
                apiDocAccess: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
                apiWorkspacePermission: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
            }),
        );
        await addProjectMember(req({ id: 'p1' }, { employeeId: 'emp-target' }), mockRes());
        await removeProjectMember(req({ id: 'p1', memberId: 'mem1' }), mockRes());
        await updateProjectMember(req({ id: 'p1', memberId: 'mem1' }, { role: 'lead' }), mockRes());

        expect(activityTypes()).toEqual(['member_added', 'member_removed', 'member_updated']);
    });

    it('team bulk add bhi activity record karta hai', async () => {
        (prisma.employeeTeam.findFirst as jest.Mock).mockResolvedValue({ id: 'team-1', companyId: 'comp-1' });
        (prisma.employeeTeamMember.findMany as jest.Mock).mockResolvedValue([
            { employeeId: 'emp-1' }, { employeeId: 'emp-2' },
        ]);
        (prisma.projectMember.createMany as jest.Mock).mockResolvedValue({ count: 2 });

        const res = mockRes();
        await addProjectMember(req({ id: 'p1' }, { teamId: 'team-1' }), res);

        expect(prisma.projectActivity.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                projectId: 'p1',
                type: 'member_added',
                metadata: expect.objectContaining({ count: 2 }),
            }),
        });
    });
});

describe('ProjectActivity rows from status workflow CRUD', () => {
    const STATUS = {
        id: 's1', projectId: 'p1', name: 'QA', key: 'qa', category: 'todo', isDefault: false,
        project: { id: 'p1', companyId: 'comp-1' },
    };

    it('create/update/delete activity record karte hain', async () => {
        (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.projectStatus.create as jest.Mock).mockResolvedValue(STATUS);
        (prisma.projectStatus.findUnique as jest.Mock).mockResolvedValue(STATUS);
        const tx = {
            projectStatus: { update: jest.fn().mockResolvedValue(STATUS), delete: jest.fn().mockResolvedValue(STATUS), count: jest.fn().mockResolvedValue(1) },
            task: { count: jest.fn().mockResolvedValue(0) },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));

        await createProjectStatus(req({ id: 'p1' }, { name: 'QA', category: 'todo' }), mockRes());
        await updateProjectStatus(req({ statusId: 's1' }, { name: 'QA 2' }), mockRes());
        await deleteProjectStatus(req({ statusId: 's1' }), mockRes());

        expect(activityTypes()).toEqual(['status_created', 'status_updated', 'status_deleted']);
    });

    it('reorder bhi activity record karta hai', async () => {
        (prisma.projectStatus.findMany as jest.Mock)
            .mockResolvedValueOnce([{ id: 's1' }, { id: 's2' }]) // own ids validation
            .mockResolvedValueOnce([{ id: 's2' }, { id: 's1' }]); // ordered response
        (prisma.$transaction as jest.Mock).mockResolvedValue([]);

        const res = mockRes();
        await reorderProjectStatuses(req({ id: 'p1' }, { ids: ['s2', 's1'] }), res);

        expect(prisma.projectActivity.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                projectId: 'p1',
                type: 'statuses_reordered',
                metadata: { ids: ['s2', 's1'] },
            }),
        });
    });
});

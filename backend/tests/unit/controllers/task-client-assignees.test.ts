import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { AutomationService } from '@/services/automation.service';
import { createTask, updateTask } from '@/controllers/task.controller';

// PM-4 fix: staff task create/update par clientAssigneeIds persist.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    task: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    taskClientAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    projectClientMember: { findMany: jest.fn() },
    user: { findMany: jest.fn() },
    project: { findFirst: jest.fn() },
    projectStatus: { findMany: jest.fn() },
    employee: { findUnique: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn().mockReturnValue(true),
        getPermissionScope: jest.fn(),
        isProjectManager: jest.fn().mockResolvedValue(false),
        checkProjectAccess: jest.fn().mockResolvedValue(true),
    },
}));
jest.mock('@/services/automation.service', () => ({
    AutomationService: { evaluateRules: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { emitProjectUpdate: jest.fn(), handleMentions: jest.fn(), createNotification: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/email.service', () => ({ notifyTaskAssigned: jest.fn().mockResolvedValue(undefined) }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const req = (params: any, body: any = {}) => ({
    params, body, query: {},
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-caller' }, roles: [] },
    ip: '127.0.0.1', headers: {},
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (PermissionService.checkProjectAccess as jest.Mock).mockResolvedValue(true);
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ id: 'p1' });
    (prisma.user.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.projectClientMember.findMany as jest.Mock).mockResolvedValue([
        { clientTeamMemberId: 'tm1' },
        { clientTeamMemberId: 'tm2' },
    ]);
    (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
});

describe('staff task client assignees', () => {
    it('create: JSON string clientAssigneeIds persist hote hain aur response me clientAssignees aata hai', async () => {
        (prisma.task.create as jest.Mock).mockResolvedValue({
            id: 't1', projectId: 'p1',
            clientAssignees: [{ clientTeamMemberId: 'tm1' }, { clientTeamMemberId: 'tm2' }],
        });

        const res = mockRes();
        await createTask(req({}, { projectId: 'p1', title: 'X', clientAssigneeIds: JSON.stringify(['tm1', 'tm2']) }), res);

        // projectId match + client team member company check
        expect(prisma.projectClientMember.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                projectId: 'p1',
                clientTeamMemberId: { in: ['tm1', 'tm2'] },
                clientTeamMember: { companyId: 'comp-1' },
            }),
        }));
        expect(prisma.task.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                clientAssignees: {
                    createMany: { data: [{ clientTeamMemberId: 'tm1' }, { clientTeamMemberId: 'tm2' }] },
                },
            }),
            include: expect.objectContaining({ clientAssignees: expect.anything() }),
        }));
        expect(res.status).toHaveBeenCalledWith(201);
        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.clientAssignees).toHaveLength(2);
    });

    it('create: dusre project/company ka member 400 deta hai, task create nahi hota', async () => {
        (prisma.projectClientMember.findMany as jest.Mock).mockResolvedValue([{ clientTeamMemberId: 'tm1' }]);

        const res = mockRes();
        await createTask(req({}, { projectId: 'p1', title: 'X', clientAssigneeIds: ['tm1', 'tm-foreign'] }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it('create: project ke bina client assignee 400', async () => {
        const res = mockRes();
        await createTask(req({}, { title: 'Standalone', clientAssigneeIds: ['tm1'] }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it('update: replaced set $transaction me deleteMany + createMany hota hai', async () => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue({ id: 't1', projectId: 'p1' });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            status: 'todo', assignedToId: null, createdById: 'u1', projectId: 'p1',
            assignee: null, assignees: [],
        });
        const updated = { id: 't1', projectId: 'p1', clientAssignees: [{ clientTeamMemberId: 'tm2' }] };
        const tx = {
            taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
            taskClientAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
            task: { update: jest.fn().mockResolvedValue(updated) },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));

        const res = mockRes();
        await updateTask(req({ id: 't1' }, { clientAssigneeIds: ['tm2'] }), res);

        expect(tx.taskClientAssignee.deleteMany).toHaveBeenCalledWith({ where: { taskId: 't1' } });
        expect(tx.taskClientAssignee.createMany).toHaveBeenCalledWith({
            data: [{ taskId: 't1', clientTeamMemberId: 'tm2' }],
        });
        expect(tx.task.update).toHaveBeenCalledWith(expect.objectContaining({
            include: expect.objectContaining({ clientAssignees: expect.anything() }),
        }));
        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.clientAssignees).toEqual([{ clientTeamMemberId: 'tm2' }]);
    });

    it('update: empty array set clear karta hai (sirf deleteMany)', async () => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue({ id: 't1', projectId: 'p1' });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            status: 'todo', assignedToId: null, createdById: 'u1', projectId: 'p1',
            assignee: null, assignees: [],
        });
        const tx = {
            taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
            taskClientAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
            task: { update: jest.fn().mockResolvedValue({ id: 't1', clientAssignees: [] }) },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));

        const res = mockRes();
        await updateTask(req({ id: 't1' }, { clientAssigneeIds: [] }), res);

        expect(tx.taskClientAssignee.deleteMany).toHaveBeenCalledWith({ where: { taskId: 't1' } });
        expect(tx.taskClientAssignee.createMany).not.toHaveBeenCalled();
    });
});

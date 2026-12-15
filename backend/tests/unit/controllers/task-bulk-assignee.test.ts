import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { AutomationService } from '@/services/automation.service';
import { NotificationService } from '@/services/notification.service';
import { bulkUpdateTasks, createTask, updateTask, deleteTask } from '@/controllers/task.controller';

// Flow-fix batch: bulk update side effects + secondary assignee handling.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    task: { findMany: jest.fn(), updateMany: jest.fn(), findUnique: jest.fn(), update: jest.fn(), create: jest.fn(), delete: jest.fn(), findFirst: jest.fn() },
    taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn(), findFirst: jest.fn() },
    taskHistory: { createMany: jest.fn() },
    projectStatus: { findMany: jest.fn() },
    user: { findMany: jest.fn() },
    employee: { findUnique: jest.fn() },
    project: { findFirst: jest.fn() },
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
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-caller' }, roles: [] },
    ip: '127.0.0.1', headers: {},
} as any);

const taskRow = (over: any = {}) => ({
    id: 't1', projectId: 'p1', status: 'todo', title: 'Task A', assignedToId: null,
    createdById: 'u1', priority: 'high', type: 'task', description: null,
    assignee: null, creator: { firstName: 'C', lastName: 'D' }, assignees: [], ...over,
});

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: false, added: false });
    (PermissionService.isProjectManager as jest.Mock).mockResolvedValue(false);
    (PermissionService.checkProjectAccess as jest.Mock).mockResolvedValue(true);
    (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
    (prisma.project.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taskHistory.createMany as jest.Mock).mockResolvedValue({ count: 0 });
});

describe('bulkUpdateTasks side effects', () => {
    it('har affected task ke liye status automation, socket emit aur TaskHistory record hota hai', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
        (prisma.task.findMany as jest.Mock).mockResolvedValue([
            taskRow({ id: 't1', projectId: 'p1', status: 'todo' }),
            taskRow({ id: 't2', projectId: 'p1', status: 'done' }),
            taskRow({ id: 't3', projectId: 'p2', status: 'in-progress' }),
            taskRow({ id: 't4', projectId: 'p2', status: 'review' }), // already target — no side effects
        ]);
        (prisma.task.updateMany as jest.Mock).mockResolvedValue({ count: 3 });

        const res = mockRes();
        await bulkUpdateTasks(req({}, { taskIds: ['t1', 't2', 't3', 't4'], status: 'review' }), res);

        expect(prisma.task.updateMany).toHaveBeenCalled();
        expect(prisma.taskHistory.createMany).toHaveBeenCalledWith({
            data: expect.arrayContaining([
                { taskId: 't1', userId: 'u1', field: 'status', oldValue: 'todo', newValue: 'review' },
                { taskId: 't2', userId: 'u1', field: 'status', oldValue: 'done', newValue: 'review' },
                { taskId: 't3', userId: 'u1', field: 'status', oldValue: 'in-progress', newValue: 'review' },
            ]),
        });
        const historyData = (prisma.taskHistory.createMany as jest.Mock).mock.calls[0][0].data;
        expect(historyData).toHaveLength(3); // t4 unchanged

        const statusCalls = (AutomationService.evaluateRules as jest.Mock).mock.calls.filter((c: any[]) => c[1] === 'TASK_STATUS_CHANGE');
        expect(statusCalls).toHaveLength(3);
        expect(statusCalls.map((c: any[]) => c[2].projectId)).toEqual(['p1', 'p1', 'p2']);
        expect(statusCalls[0][2]).toEqual(expect.objectContaining({ taskId: 't1', oldStatus: 'todo', newStatus: 'review' }));

        expect(NotificationService.emitProjectUpdate).toHaveBeenCalledTimes(3);
        expect(NotificationService.emitProjectUpdate).toHaveBeenCalledWith('p1', 'TASK_UPDATED', expect.objectContaining({ id: 't1', status: 'review' }), 'comp-1');
    });

    it('invalid status par 400 aur koi update nahi', async () => {
        (prisma.task.findMany as jest.Mock).mockResolvedValue([taskRow({ id: 't1', projectId: 'p1' })]);
        const res = mockRes();
        await bulkUpdateTasks(req({}, { taskIds: ['t1'], status: 'completed' }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.updateMany).not.toHaveBeenCalled();
    });
});

describe('secondary assignees', () => {
    it('createTask: dusri company ka assignee id 400 deta hai, 500 FK nahi', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
        (prisma.user.findMany as jest.Mock).mockResolvedValue([]); // koi valid user nahi

        const res = mockRes();
        await createTask(req({}, { title: 'X', assigneeIds: ['u-foreign'] }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it('updateTask: TaskAssignee join me naya assignee TASK_ASSIGNED automation fire karta hai (ek hi baar)', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
        (prisma.task.findFirst as jest.Mock).mockResolvedValue(taskRow());
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            status: 'todo', assignedToId: null, createdById: 'u1', projectId: 'p1',
            assignee: null, assignees: [{ userId: 'u-old' }],
        });
        (prisma.user.findMany as jest.Mock).mockResolvedValue([{ id: 'u-new' }]);

        const updated = taskRow({
            assignedToId: 'u-new',
            assignees: [{ user: { id: 'u-new', email: 'new@x.com', firstName: 'N', lastName: 'U' } }],
            assignee: { email: 'new@x.com', firstName: 'N', lastName: 'U' },
        });
        const tx = {
            taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
            task: { update: jest.fn().mockResolvedValue(updated) },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));

        const res = mockRes();
        await updateTask(req({ id: 't1' }, { assigneeIds: ['u-new'] }), res);

        expect(res.status).not.toHaveBeenCalledWith(403);
        const assignedCalls = (AutomationService.evaluateRules as jest.Mock).mock.calls.filter((c: any[]) => c[1] === 'TASK_ASSIGNED');
        expect(assignedCalls).toHaveLength(1);
        expect(assignedCalls[0][2]).toEqual(expect.objectContaining({ assigneeId: 'u-new' }));
    });

    it('updateTask: secondary assignee (owned scope) update kar sakta hai, primary assignee null hone par bhi', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: true, added: false });
        (prisma.task.findFirst as jest.Mock).mockResolvedValue(taskRow());
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            status: 'todo', assignedToId: null, createdById: 'u-other', projectId: 'p1',
            assignee: null, assignees: [{ userId: 'u1' }],
        });
        const updated = taskRow({ assignees: [{ user: { id: 'u1' } }] });
        const tx = { taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() }, task: { update: jest.fn().mockResolvedValue(updated) } };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));

        const res = mockRes();
        await updateTask(req({ id: 't1' }, { title: 'Renamed' }), res);

        expect(res.status).not.toHaveBeenCalledWith(403);
        expect(tx.task.update).toHaveBeenCalled();
    });

    it('deleteTask: secondary assignee (owned scope) delete kar sakta hai', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: true, added: false });
        (prisma.task.findFirst as jest.Mock).mockResolvedValue(taskRow());
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't1', projectId: 'p1', assignedToId: null, createdById: 'u-other',
            assignees: [{ userId: 'u1' }],
        });
        (prisma.task.delete as jest.Mock).mockResolvedValue({ id: 't1' });

        const res = mockRes();
        await deleteTask(req({ id: 't1' }), res);

        expect(res.status).not.toHaveBeenCalledWith(403);
        expect(prisma.task.delete).toHaveBeenCalledWith({ where: { id: 't1' } });
    });
});

import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { AutomationService } from '@/services/automation.service';
import { createTask, updateTask, deleteTask, bulkUpdateTasks, getTaskById } from '@/controllers/task.controller';

// PM batch: Task.visibility (internal|client) + task-side ProjectActivity rows.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    task: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        delete: jest.fn(),
    },
    taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    taskClientAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    taskHistory: { createMany: jest.fn() },
    projectClientMember: { findMany: jest.fn() },
    projectActivity: { create: jest.fn() },
    user: { findMany: jest.fn() },
    project: { findFirst: jest.fn() },
    projectStatus: { findMany: jest.fn() },
    employee: { findUnique: jest.fn() },
    timesheet: { aggregate: jest.fn() },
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
jest.mock('@/services/storage.service', () => ({
    StorageService: { getFileUrl: jest.fn(async (p: string) => p) },
}));
jest.mock('@/services/email.service', () => ({ notifyTaskAssigned: jest.fn().mockResolvedValue(undefined) }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const req = (params: any, body: any = {}) => ({
    params, body, query: {},
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1' }, roles: [] },
    ip: '127.0.0.1', headers: {},
} as any);

const TASK = {
    id: 't1', projectId: 'p1', createdById: 'u1', assignedToId: 'u1',
    project: { companyId: 'comp-1', members: [] },
    assignees: [], watchers: [], creator: null,
};

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ id: 'p1', companyId: 'comp-1' });
    (prisma.user.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.projectClientMember.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.projectActivity.create as jest.Mock).mockResolvedValue({ id: 'a1' });
    (prisma.task.create as jest.Mock).mockResolvedValue({ id: 't1', title: 'X', projectId: 'p1', status: 'todo' });
    (prisma.timesheet.aggregate as jest.Mock).mockResolvedValue({ _sum: { hours: 0 } });
    (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
});

describe('Task visibility: create', () => {
    it('visibility "client" whitelist se persist hoti hai', async () => {
        const res = mockRes();
        await createTask(req({}, { projectId: 'p1', title: 'X', visibility: 'client' }), res);

        expect(prisma.task.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ visibility: 'client' }),
        }));
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('invalid visibility 400 deta hai aur task create nahi hota', async () => {
        const res = mockRes();
        await createTask(req({}, { projectId: 'p1', title: 'X', visibility: 'public' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid visibility. Allowed: internal, client' });
        expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it('visibility omitted par prisma default (internal) apply hota hai', async () => {
        const res = mockRes();
        await createTask(req({}, { projectId: 'p1', title: 'X' }), res);

        expect((prisma.task.create as jest.Mock).mock.calls[0][0].data.visibility).toBeUndefined();
    });

    it('create par ProjectActivity row record hoti hai', async () => {
        const res = mockRes();
        await createTask(req({}, { projectId: 'p1', title: 'X', visibility: 'client' }), res);

        expect(prisma.projectActivity.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                projectId: 'p1',
                userId: 'u1',
                taskId: 't1',
                type: 'task_created',
                message: expect.stringContaining('X'),
            }),
        });
    });
});

describe('Task visibility: update', () => {
    const mockUpdateTx = (updated: any) => {
        const tx = {
            taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
            taskClientAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
            task: { update: jest.fn().mockResolvedValue(updated) },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));
        return tx;
    };

    beforeEach(() => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue({ ...TASK });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            status: 'todo', assignedToId: null, createdById: 'u1', projectId: 'p1',
            assignee: null, assignees: [],
        });
    });

    it('visibility "client" tak update hoti hai', async () => {
        const tx = mockUpdateTx({ id: 't1', projectId: 'p1', status: 'todo' });
        const res = mockRes();
        await updateTask(req({ id: 't1' }, { visibility: 'client' }), res);

        expect(tx.task.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ visibility: 'client' }),
        }));
    });

    it('invalid visibility 400 aur transaction nahi chalti', async () => {
        const res = mockRes();
        await updateTask(req({ id: 't1' }, { visibility: 'external' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('update activity me status change metadata aata hai', async () => {
        mockUpdateTx({ id: 't1', projectId: 'p1', status: 'done' });
        const res = mockRes();
        await updateTask(req({ id: 't1' }, { status: 'done' }), res);

        expect(prisma.projectActivity.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                projectId: 'p1',
                taskId: 't1',
                type: 'task_updated',
                metadata: expect.objectContaining({ status: 'done', previousStatus: 'todo' }),
            }),
        });
    });
});

describe('Task visibility: delete + bulk', () => {
    it('delete par task_deleted activity record hoti hai', async () => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue({ ...TASK });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't1', title: 'X', projectId: 'p1', assignedToId: null, createdById: 'u1', assignees: [],
        });
        (prisma.task.delete as jest.Mock).mockResolvedValue({ id: 't1' });

        const res = mockRes();
        await deleteTask(req({ id: 't1' }), res);

        expect(prisma.projectActivity.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ projectId: 'p1', taskId: 't1', type: 'task_deleted' }),
        });
    });

    it('bulk status update par project ke liye ek activity row (taskIds metadata)', async () => {
        (prisma.task.findMany as jest.Mock).mockResolvedValue([
            {
                id: 't1', projectId: 'p1', status: 'todo', assignedToId: null, createdById: 'u1',
                title: 'A', priority: 'medium', type: 'task', description: null,
                assignee: null, creator: null, assignees: [],
            },
        ]);
        (prisma.task.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
        (prisma.taskHistory.createMany as jest.Mock).mockResolvedValue({ count: 1 });

        const res = mockRes();
        await bulkUpdateTasks(req({}, { taskIds: ['t1'], status: 'done' }), res);

        expect(prisma.projectActivity.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                projectId: 'p1',
                type: 'tasks_bulk_status_updated',
                metadata: expect.objectContaining({ status: 'done', taskIds: ['t1'], count: 1 }),
            }),
        });
    });
});

describe('Task documents: version visible in detail', () => {
    it('getTaskById documents ka version + metadata versions return karta hai', async () => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue({
            ...TASK,
            documents: [{
                id: 'd1',
                version: 3,
                filePath: 'tasks/t1/new.pdf',
                metadata: { versions: [{ version: 2, filePath: 'tasks/t1/old.pdf' }] },
            }],
            comments: [], linksAsSource: [], linksAsTarget: [], watchers: [],
        });

        const res = mockRes();
        await getTaskById(req({ id: 't1' }), res);

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.documents[0].version).toBe(3);
        expect(body.documents[0].metadata.versions[0].filePath).toBe('tasks/t1/old.pdf');
    });
});

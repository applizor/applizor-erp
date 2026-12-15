import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { NotificationService } from '@/services/notification.service';
import { AutomationService } from '@/services/automation.service';
import { notifyTaskAssigned } from '@/services/email.service';
import { createTask, updateTask } from '@/controllers/task.controller';

// PM-4 item 3: assignment par default in-app + email notifications
// (automation rule ki zaroorat ke bina), saare newly assigned staff ko,
// same set dobara par duplicate nahi.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    task: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn() },
    taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    user: { findMany: jest.fn() },
    employee: { findUnique: jest.fn() },
    project: { findFirst: jest.fn() },
    projectStatus: { findMany: jest.fn() },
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
    NotificationService: { emitProjectUpdate: jest.fn(), createNotification: jest.fn().mockResolvedValue({ id: 'n1' }) },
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

const PROJECT = { id: 'p1', name: 'Proj', companyId: 'comp-1' };

const visibleTask = () => ({
    id: 't1', projectId: 'p1', createdById: 'u1', assignedToId: null,
    project: { companyId: 'comp-1', members: [] },
    assignees: [], watchers: [], creator: { companyId: 'comp-1' },
});

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
    (NotificationService.createNotification as jest.Mock).mockResolvedValue({ id: 'n1' });
    (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (PermissionService.isProjectManager as jest.Mock).mockResolvedValue(false);
    (PermissionService.checkProjectAccess as jest.Mock).mockResolvedValue(true);
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ ...PROJECT });
    (prisma.task.findFirst as jest.Mock).mockResolvedValue(visibleTask());
    (notifyTaskAssigned as jest.Mock).mockResolvedValue(undefined);
});

describe('PM-4 item 3: default task assignment notifications', () => {
    it('createTask: har assignee ko in-app notification + email milta hai', async () => {
        (prisma.user.findMany as jest.Mock).mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]);
        (prisma.task.create as jest.Mock).mockResolvedValue({
            id: 't1', title: 'Fix login', projectId: 'p1', status: 'todo', priority: 'high',
            assignedToId: 'u1', description: null, dueDate: null,
            assignee: { email: 'a@x.com', firstName: 'A', lastName: 'B' },
            assignees: [
                { user: { id: 'u1', email: 'a@x.com', firstName: 'A', lastName: 'B' } },
                { user: { id: 'u2', email: 'b@x.com', firstName: 'C', lastName: 'D' } },
            ],
        });

        const res = mockRes();
        await createTask(req({}, { title: 'Fix login', projectId: 'p1', assigneeIds: ['u1', 'u2'] }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(NotificationService.createNotification).toHaveBeenCalledTimes(2);
        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({
            companyId: 'comp-1', userId: 'u1', type: 'task_assigned',
            link: '/projects/p1/tasks?taskId=t1',
        }));
        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u2' }));
        expect(notifyTaskAssigned).toHaveBeenCalledTimes(2);
        expect(notifyTaskAssigned).toHaveBeenCalledWith('b@x.com', expect.objectContaining({ id: 't1', title: 'Fix login' }), expect.objectContaining({ id: 'p1' }));
    });

    it('createTask standalone (project ke bina) par bhi email bhejta hai', async () => {
        (prisma.user.findMany as jest.Mock).mockResolvedValue([{ id: 'u1' }]);
        (prisma.task.create as jest.Mock).mockResolvedValue({
            id: 't9', title: 'Standalone', projectId: null, status: 'todo', priority: 'low',
            assignedToId: 'u1', description: null, dueDate: null,
            assignee: { email: 'a@x.com', firstName: 'A', lastName: 'B' },
            assignees: [{ user: { id: 'u1', email: 'a@x.com', firstName: 'A', lastName: 'B' } }],
        });

        const res = mockRes();
        await createTask(req({}, { title: 'Standalone', assigneeIds: ['u1'] }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.project.findFirst).not.toHaveBeenCalled();
        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'u1', link: '/tasks?taskId=t9',
        }));
        expect(notifyTaskAssigned).toHaveBeenCalledWith('a@x.com', expect.any(Object), expect.objectContaining({ id: '', companyId: 'comp-1' }));
    });

    it('updateTask: naya assignee notify hota hai, purana nahi', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            status: 'todo', assignedToId: 'u-old', createdById: 'u1', projectId: 'p1',
            assignee: null, assignees: [{ userId: 'u-old' }],
        });
        (prisma.user.findMany as jest.Mock).mockResolvedValue([{ id: 'u2' }]);
        const updated = {
            id: 't1', title: 'Fix login', projectId: 'p1', status: 'todo', priority: 'medium',
            assignedToId: 'u2', description: null, dueDate: null,
            assignee: { email: 'b@x.com', firstName: 'C', lastName: 'D' },
            assignees: [{ user: { id: 'u2', email: 'b@x.com', firstName: 'C', lastName: 'D' } }],
            creator: { firstName: 'A', lastName: 'B' },
        };
        const tx = {
            taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
            task: { update: jest.fn().mockResolvedValue(updated) },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));

        const res = mockRes();
        await updateTask(req({ id: 't1' }, { assigneeIds: ['u2'] }), res);

        expect(NotificationService.createNotification).toHaveBeenCalledTimes(1);
        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u2', type: 'task_assigned' }));
        expect(notifyTaskAssigned).toHaveBeenCalledTimes(1);
        expect(notifyTaskAssigned).toHaveBeenCalledWith('b@x.com', expect.any(Object), expect.any(Object));
    });

    it('updateTask: same assignee set dobara bhejne par duplicate notification nahi', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            status: 'todo', assignedToId: 'u2', createdById: 'u1', projectId: 'p1',
            assignee: { email: 'b@x.com' }, assignees: [{ userId: 'u2' }],
        });
        (prisma.user.findMany as jest.Mock).mockResolvedValue([{ id: 'u2' }]);
        const updated = {
            id: 't1', title: 'Fix login', projectId: 'p1', status: 'todo', priority: 'medium',
            assignedToId: 'u2', description: null, dueDate: null,
            assignee: { email: 'b@x.com', firstName: 'C', lastName: 'D' },
            assignees: [{ user: { id: 'u2', email: 'b@x.com', firstName: 'C', lastName: 'D' } }],
            creator: { firstName: 'A', lastName: 'B' },
        };
        const tx = {
            taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
            task: { update: jest.fn().mockResolvedValue(updated) },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));

        const res = mockRes();
        await updateTask(req({ id: 't1' }, { assigneeIds: ['u2'] }), res);

        expect(NotificationService.createNotification).not.toHaveBeenCalled();
        expect(notifyTaskAssigned).not.toHaveBeenCalled();
    });
});

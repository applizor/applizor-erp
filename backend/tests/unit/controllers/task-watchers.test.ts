import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { NotificationService } from '@/services/notification.service';
import { addComment, getTaskById, watchTask, unwatchTask } from '@/controllers/task.controller';

// PM P3a item 3: TaskWatcher API + watcher notifications.
jest.mock('@/prisma/client', () => ({
    task: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    taskLink: { findFirst: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), delete: jest.fn() },
    taskWatcher: { findMany: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn(), count: jest.fn() },
    taskComment: { create: jest.fn(), findFirst: jest.fn() },
    timesheet: { aggregate: jest.fn() },
    employee: { findUnique: jest.fn() },
    projectMember: { findFirst: jest.fn() },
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
    NotificationService: {
        emitProjectUpdate: jest.fn(),
        handleMentions: jest.fn(),
        createNotification: jest.fn().mockResolvedValue(null),
    },
}));
jest.mock('@/services/storage.service', () => ({
    StorageService: { getFileUrl: jest.fn(async (p: string) => p) },
}));
jest.mock('@/services/teams.service', () => ({ TeamsService: {} }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const req = (params: any, body: any = {}) => ({
    params, body, query: {},
    user: {
        id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1' }, roles: [],
        firstName: 'Aarav', lastName: 'Shah',
    },
    ip: '127.0.0.1', headers: {},
} as any);

const visibleTask = () => ({
    id: 't1', projectId: 'p1', title: 'Task one',
    project: { companyId: 'comp-1', members: [] },
    assignees: [], watchers: [], creator: null, createdById: 'u1', assignedToId: 'u1',
});

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.task.findFirst as jest.Mock).mockResolvedValue(visibleTask());
    (prisma.taskWatcher.count as jest.Mock).mockResolvedValue(0);
    (NotificationService.createNotification as jest.Mock).mockResolvedValue(null);
});

describe('PM P3a item 3: task watchers', () => {
    it('POST watch: upsert (taskId_userId) aur watcherCount return karta hai', async () => {
        (prisma.taskWatcher.upsert as jest.Mock).mockResolvedValue({ id: 'w1' });
        (prisma.taskWatcher.count as jest.Mock).mockResolvedValue(3);

        const res = mockRes();
        await watchTask(req({ id: 't1' }), res);

        expect(prisma.taskWatcher.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: { taskId_userId: { taskId: 't1', userId: 'u1' } },
            create: { taskId: 't1', userId: 'u1' },
        }));
        expect(res.json).toHaveBeenCalledWith({ watching: true, watcherCount: 3 });
    });

    it('DELETE watch: sirf caller ka watcher hatata hai', async () => {
        (prisma.taskWatcher.deleteMany as jest.Mock).mockResolvedValue({ count: 1 });
        (prisma.taskWatcher.count as jest.Mock).mockResolvedValue(2);

        const res = mockRes();
        await unwatchTask(req({ id: 't1' }), res);

        expect(prisma.taskWatcher.deleteMany).toHaveBeenCalledWith({ where: { taskId: 't1', userId: 'u1' } });
        expect(res.json).toHaveBeenCalledWith({ watching: false, watcherCount: 2 });
    });

    it('watch foreign task 404', async () => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await watchTask(req({ id: 'tf' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.taskWatcher.upsert).not.toHaveBeenCalled();
    });

    it('getTaskById: isWatching caller ke watcher se aur watcherCount total', async () => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue({
            ...visibleTask(), status: 'todo', documents: [], comments: [],
            linksAsSource: [], linksAsTarget: [],
            watchers: [
                { userId: 'u1', user: { id: 'u1', firstName: 'A', lastName: 'B' } },
                { userId: 'u2', user: { id: 'u2', firstName: 'C', lastName: 'D' } },
            ],
        });
        (prisma.timesheet.aggregate as jest.Mock).mockResolvedValue({ _sum: { hours: 0 } });

        const res = mockRes();
        await getTaskById(req({ id: 't1' }), res);

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.isWatching).toBe(true);
        expect(body.watcherCount).toBe(2);
        expect(body.watchers).toBeUndefined(); // raw rows strip
    });

    it('naya comment par baaki watchers ko in-app notification (commenter ko nahi)', async () => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue(visibleTask());
        (prisma.taskComment.create as jest.Mock).mockResolvedValue({ id: 'c1', taskId: 't1', content: 'hello' });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't1', projectId: null, title: 'Task one', project: null,
            assignee: null, assignees: [], creator: null, watchers: [{ userId: 'u1' }, { userId: 'u2' }],
        });

        const res = mockRes();
        await addComment(req({ id: 't1' }, { content: 'hello' }), res);
        await Promise.resolve();
        await Promise.resolve();

        expect(res.status).toHaveBeenCalledWith(201);
        expect(NotificationService.createNotification).toHaveBeenCalledTimes(1);
        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({
            companyId: 'comp-1',
            userId: 'u2',
        }));
    });
});

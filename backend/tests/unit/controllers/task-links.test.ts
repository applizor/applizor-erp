import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import {
    createTaskLink,
    deleteTaskLink,
    getTaskLinks,
    getTaskById,
    getTasks,
} from '@/controllers/task.controller';

// PM P3a item 1: Task dependencies/blockers API.
jest.mock('@/prisma/client', () => ({
    task: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn(), aggregate: jest.fn() },
    taskLink: { findFirst: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), delete: jest.fn() },
    taskWatcher: { findMany: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn(), count: jest.fn() },
    timesheet: { aggregate: jest.fn() },
    employee: { findUnique: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    user: { findMany: jest.fn() },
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
    id: 't1', projectId: 'p1',
    project: { companyId: 'comp-1', members: [] },
    assignees: [], watchers: [], creator: null, createdById: 'u1', assignedToId: 'u1',
});

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.task.findFirst as jest.Mock).mockResolvedValue(visibleTask());
    (prisma.taskLink.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.taskLink.findMany as jest.Mock).mockResolvedValue([]);
});

describe('PM P3a item 1: task dependencies / blockers', () => {
    it('POST link create: source/target same company, row source=:id target=targetId', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't2', projectId: 'p1', project: { companyId: 'comp-1' }, creator: null,
        });
        (prisma.taskLink.create as jest.Mock).mockResolvedValue({ id: 'l1', sourceId: 't1', targetId: 't2', relationType: 'blocks' });

        const res = mockRes();
        await createTaskLink(req({ id: 't1' }, { targetId: 't2', relationType: 'blocks' }), res);

        expect(prisma.taskLink.create).toHaveBeenCalledWith(expect.objectContaining({
            data: { sourceId: 't1', targetId: 't2', relationType: 'blocks' },
        }));
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('relationType whitelist: unknown type 400, koi row create nahi', async () => {
        const res = mockRes();
        await createTaskLink(req({ id: 't1' }, { targetId: 't2', relationType: 'depends_on' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.taskLink.create).not.toHaveBeenCalled();
    });

    it('self link 400', async () => {
        const res = mockRes();
        await createTaskLink(req({ id: 't1' }, { targetId: 't1', relationType: 'relates_to' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.taskLink.create).not.toHaveBeenCalled();
    });

    it('blocks cycle: A blocks B hone par B blocks A reject (400)', async () => {
        // POST /tasks/t2/links {targetId: t1, blocks}; BFS from t1 finds t1 -> t2 edge.
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't1', projectId: 'p1', project: { companyId: 'comp-1' }, creator: null,
        });
        (prisma.task.findFirst as jest.Mock).mockResolvedValue({ ...visibleTask(), id: 't2' });
        (prisma.taskLink.findMany as jest.Mock).mockResolvedValue([{ targetId: 't2' }]);

        const res = mockRes();
        await createTaskLink(req({ id: 't2' }, { targetId: 't1', relationType: 'blocks' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.taskLink.create).not.toHaveBeenCalled();
    });

    it('foreign task target 400 (dusri company)', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't9', projectId: null, project: null, creator: { companyId: 'other-comp' },
        });

        const res = mockRes();
        await createTaskLink(req({ id: 't1' }, { targetId: 't9', relationType: 'relates_to' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.taskLink.create).not.toHaveBeenCalled();
    });

    it('GET links: source ya target dono taraf ke links return hote hain', async () => {
        const rows = [
            { id: 'l1', sourceId: 't1', targetId: 't2', relationType: 'blocks', sourceTask: { id: 't1' }, targetTask: { id: 't2' } },
            { id: 'l2', sourceId: 't3', targetId: 't1', relationType: 'blocked_by', sourceTask: { id: 't3' }, targetTask: { id: 't1' } },
        ];
        (prisma.taskLink.findMany as jest.Mock).mockResolvedValue(rows);

        const res = mockRes();
        await getTaskLinks(req({ id: 't1' }), res);

        expect(prisma.taskLink.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { OR: [{ sourceId: 't1' }, { targetId: 't1' }] },
        }));
        expect((res.json as jest.Mock).mock.calls[0][0]).toHaveLength(2);
    });

    it('DELETE link: foreign/unknown task ka link 404 aur delete nahi hota', async () => {
        (prisma.taskLink.findUnique as jest.Mock).mockResolvedValue({ id: 'l1', sourceId: 'tf', targetId: 't1' });
        (prisma.task.findFirst as jest.Mock).mockResolvedValue(null); // foreign task invisible

        const res = mockRes();
        await deleteTaskLink(req({ linkId: 'l1' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.taskLink.delete).not.toHaveBeenCalled();
    });

    it('DELETE link: visible source task ka link delete hota hai', async () => {
        (prisma.taskLink.findUnique as jest.Mock).mockResolvedValue({ id: 'l1', sourceId: 't1', targetId: 't2' });
        (prisma.taskLink.delete as jest.Mock).mockResolvedValue({ id: 'l1' });

        const res = mockRes();
        await deleteTaskLink(req({ linkId: 'l1' }), res);

        expect(prisma.taskLink.delete).toHaveBeenCalledWith({ where: { id: 'l1' } });
        expect(res.json).toHaveBeenCalled();
    });

    it('getTaskById: isBlocked/blockerCount (done blocker count nahi hota), links normalized', async () => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue({
            id: 't1', projectId: 'p1', status: 'todo', assignedToId: 'u1', createdById: 'u1',
            documents: [], estimateHours: 8, comments: [],
            linksAsSource: [
                { id: 'l1', relationType: 'blocked_by', targetTask: { id: 't2', title: 'Blocker', status: 'todo' } },
            ],
            linksAsTarget: [
                { id: 'l2', relationType: 'blocks', sourceTask: { id: 't3', title: 'Done blocker', status: 'done' } },
                { id: 'l3', relationType: 'blocks', sourceTask: { id: 't4', title: 'Active blocker', status: 'in-progress' } },
            ],
            watchers: [],
        });
        (prisma.timesheet.aggregate as jest.Mock).mockResolvedValue({ _sum: { hours: 0 } });

        const res = mockRes();
        await getTaskById(req({ id: 't1' }), res);

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.isBlocked).toBe(true);
        expect(body.blockerCount).toBe(2);
        expect(body.links).toEqual(expect.arrayContaining([
            expect.objectContaining({ id: 'l1', relationType: 'blocked_by', direction: 'outgoing', task: expect.objectContaining({ id: 't2' }) }),
            expect.objectContaining({ id: 'l2', relationType: 'blocks', direction: 'incoming', task: expect.objectContaining({ id: 't3' }) }),
        ]));
    });

    it('getTasks: har task par isBlocked/blockerCount map hote hain', async () => {
        (prisma.task.count as jest.Mock).mockResolvedValue(1);
        (prisma.task.findMany as jest.Mock).mockResolvedValue([
            {
                id: 't1', status: 'todo', comments: [],
                linksAsSource: [{ relationType: 'blocked_by', targetTask: { status: 'review' } }],
                linksAsTarget: [{ relationType: 'blocks', sourceTask: { status: 'done' } }],
            },
        ]);

        const res = mockRes();
        await getTasks(req({}), res);

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.tasks[0].isBlocked).toBe(true);
        expect(body.tasks[0].blockerCount).toBe(1);
    });

    // --- QA REJECT fixes ---

    it('normalized cycle: A blocks B ke baad A blocked_by B → 400', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't2', projectId: 'p1', project: { companyId: 'comp-1' }, creator: null,
        });
        // BFS start t1: blocks row t1 -> t2 (goal). blocked_by inverse query empty.
        (prisma.taskLink.findMany as jest.Mock)
            .mockResolvedValueOnce([{ targetId: 't2' }])
            .mockResolvedValueOnce([]);

        const res = mockRes();
        await createTaskLink(req({ id: 't1' }, { targetId: 't2', relationType: 'blocked_by' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.taskLink.create).not.toHaveBeenCalled();
    });

    it('reverse duplicate: A blocks B ho to B blocked_by A 409 (same semantic edge)', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't1', projectId: 'p1', project: { companyId: 'comp-1' }, creator: null,
        });
        (prisma.taskLink.findFirst as jest.Mock).mockResolvedValue({ id: 'l1' });

        const res = mockRes();
        await createTaskLink(req({ id: 't2' }, { targetId: 't1', relationType: 'blocked_by' }), res);

        expect(prisma.taskLink.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: {
                OR: expect.arrayContaining([
                    { sourceId: 't2', targetId: 't1', relationType: 'blocked_by' },
                    { sourceId: 't1', targetId: 't2', relationType: 'blocks' },
                ]),
            },
        }));
        expect(res.status).toHaveBeenCalledWith(409);
        expect(prisma.taskLink.create).not.toHaveBeenCalled();
    });

    it('target task caller ko visible nahi to 400 (same message, existence oracle nahi)', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't2', projectId: 'p1', project: { companyId: 'comp-1' }, creator: null,
        });
        (prisma.task.findFirst as jest.Mock)
            .mockResolvedValueOnce(visibleTask())
            .mockResolvedValueOnce(null);

        const res = mockRes();
        await createTaskLink(req({ id: 't1' }, { targetId: 't2', relationType: 'relates_to' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect((res.json as jest.Mock).mock.calls[0][0]).toEqual({ error: 'Invalid target task' });
    });

    it('link create par update scope enforce hota hai (read-only caller 403)', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockImplementation(
            (_u: any, _m: any, action: string) => action === 'read'
                ? { all: true }
                : { all: false, owned: false, added: false },
        );
        (PermissionService.isProjectManager as jest.Mock).mockResolvedValue(false);
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't2', projectId: 'p1', project: { companyId: 'comp-1' }, creator: null,
        });

        const res = mockRes();
        await createTaskLink(req({ id: 't1' }, { targetId: 't2', relationType: 'relates_to' }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.taskLink.create).not.toHaveBeenCalled();
    });

    it('link delete par update scope enforce hota hai', async () => {
        (prisma.taskLink.findUnique as jest.Mock).mockResolvedValue({ id: 'l1', sourceId: 't1', targetId: 't2' });
        (PermissionService.getPermissionScope as jest.Mock).mockImplementation(
            (_u: any, _m: any, action: string) => action === 'read'
                ? { all: true }
                : { all: false, owned: false, added: false },
        );
        (PermissionService.isProjectManager as jest.Mock).mockResolvedValue(false);

        const res = mockRes();
        await deleteTaskLink(req({ linkId: 'l1' }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.taskLink.delete).not.toHaveBeenCalled();
    });
});

import fs from 'fs';
import path from 'path';
import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { AutomationService } from '@/services/automation.service';
import { createProject } from '@/controllers/project.controller';
import {
    getProjectStatuses,
    createProjectStatus,
    updateProjectStatus,
    deleteProjectStatus,
    reorderProjectStatuses,
} from '@/controllers/project-status.controller';
import { createTask, updateTask, bulkUpdateTasks } from '@/controllers/task.controller';
import { getPortalTasks, getPortalTaskDetails, getPortalComments, updatePortalTask } from '@/controllers/portal.task.controller';
import { getProjectAccess } from '@/utils/portal-access';

// Custom per-project task workflows (ProjectStatus) + task/portal wiring.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    project: { findFirst: jest.fn(), create: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    // Activity trail: status mutations record karte hain (fire-and-forget).
    projectActivity: { create: jest.fn() },
    projectStatus: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        count: jest.fn(),
        createMany: jest.fn(),
    },
    task: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
    },
    taskHistory: { createMany: jest.fn(), findMany: jest.fn() },
    taskComment: { findMany: jest.fn() },
    taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    taskClientAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    projectClientMember: { findMany: jest.fn() },
    user: { findMany: jest.fn() },
    employee: { findUnique: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getPermissionScope: jest.fn(),
        isProjectManager: jest.fn(),
        checkProjectAccess: jest.fn(),
    },
}));
jest.mock('@/services/automation.service', () => ({
    AutomationService: { evaluateRules: jest.fn() },
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: {
        emitProjectUpdate: jest.fn(),
        handleMentions: jest.fn(),
        createNotification: jest.fn(),
    },
}));
jest.mock('@/services/storage.service', () => ({
    StorageService: { uploadFile: jest.fn(), deleteFile: jest.fn(), getFileUrl: jest.fn() },
}));
jest.mock('@/services/email.service', () => ({
    notifyTaskAssigned: jest.fn().mockResolvedValue(undefined),
    sendClientMemberTaskAssigned: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/services/history.service', () => ({
    HistoryService: { recordTaskChanges: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('@/utils/portal-access', () => ({
    getProjectAccess: jest.fn(),
    accessibleProjectWhere: jest.fn(),
    isMainClient: jest.fn(),
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (params: any = {}, body: any = {}, query: any = {}, extra: any = {}) => ({
    params,
    body,
    query,
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-caller' }, roles: [] },
    ip: '127.0.0.1',
    headers: {},
    ...extra,
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (PermissionService.isProjectManager as jest.Mock).mockResolvedValue(false);
    (PermissionService.checkProjectAccess as jest.Mock).mockResolvedValue(true);
    (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ id: 'p1', companyId: 'comp-1' });
    (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.user.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.projectClientMember.findMany as jest.Mock).mockResolvedValue([]);
    // Callback-style transactions (Serializable) mock tx ke roop me prisma pass karte hain.
    (prisma.$transaction as jest.Mock).mockImplementation(async (arg: any) => {
        if (typeof arg === 'function') return arg(prisma);
        return Promise.all(arg);
    });
});

// ---------------------------------------------------------------------------
// 1. Schema + migration artifact guard (no DB)
// ---------------------------------------------------------------------------
describe('ProjectStatus schema + migration', () => {
    const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
    const migration = fs.readFileSync(
        path.join(process.cwd(), 'prisma/migrations/20261215130000_project_status_workflows/migration.sql'),
        'utf8'
    );

    it('ProjectStatus model required fields, unique aur index ke saath schema me hai', () => {
        expect(schema).toMatch(/model ProjectStatus \{/);
        expect(schema).toMatch(/projectId\s+String/);
        expect(schema).toMatch(/category\s+String\s+@default\("todo"\)/);
        expect(schema).toMatch(/color\s+String\s+@default\("#64748b"\)/);
        expect(schema).toMatch(/isDefault\s+Boolean\s+@default\(false\)/);
        expect(schema).toMatch(/portalVisible\s+Boolean\s+@default\(true\)/);
        expect(schema).toMatch(/@@unique\(\[projectId, key\]\)/);
        expect(schema).toMatch(/@@index\(\[projectId\]\)/);
        expect(schema).toMatch(/onDelete: Cascade/);
    });

    it('migration table + backfill 4 defaults 2 idempotent insert ke saath', () => {
        expect(migration).toContain('CREATE TABLE "ProjectStatus"');
        expect(migration).toContain('CREATE UNIQUE INDEX "ProjectStatus_projectId_key_key"');
        expect(migration).toContain('ON CONFLICT ("projectId", "key") DO NOTHING');
        expect(migration).toContain("('Todo', 'todo', 'todo', 0, true)");
        expect(migration).toContain("('In Progress', 'in-progress', 'in_progress', 1, false)");
        expect(migration).toContain("('In Review', 'review', 'review', 2, false)");
        expect(migration).toContain("('Done', 'done', 'done', 3, false)");
    });
});

// ---------------------------------------------------------------------------
// 2. createProject defaults seed
// ---------------------------------------------------------------------------
describe('createProject: default workflow seed', () => {
    it('project create ke baad 4 default statuses seed hote hain (todo isDefault)', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(null);
        (prisma.project.create as jest.Mock).mockResolvedValue({ id: 'p-new', name: 'New' });
        (prisma.projectStatus.createMany as jest.Mock).mockResolvedValue({ count: 4 });

        const res = mockRes();
        await createProject(req({}, { name: 'New' }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.$transaction).toHaveBeenCalled();
        expect(prisma.projectStatus.createMany).toHaveBeenCalledWith({
            data: [
                expect.objectContaining({ projectId: 'p-new', key: 'todo', category: 'todo', order: 0, isDefault: true }),
                expect.objectContaining({ projectId: 'p-new', key: 'in-progress', category: 'in_progress', order: 1, isDefault: false }),
                expect.objectContaining({ projectId: 'p-new', key: 'review', category: 'review', order: 2, isDefault: false }),
                expect.objectContaining({ projectId: 'p-new', key: 'done', category: 'done', order: 3, isDefault: false }),
            ],
        });
    });
});

// ---------------------------------------------------------------------------
// 3. Status CRUD
// ---------------------------------------------------------------------------
describe('project status CRUD', () => {
    const STATUS = {
        id: 's1',
        projectId: 'p1',
        name: 'QA',
        key: 'qa',
        category: 'review',
        color: '#64748b',
        order: 2,
        isDefault: false,
        portalVisible: true,
    };

    it('GET list project-scoped, order se sorted', async () => {
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([STATUS]);
        const res = mockRes();
        await getProjectStatuses(req({ id: 'p1' }), res);

        expect(prisma.projectStatus.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { projectId: 'p1' },
            orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        }));
        expect(res.json).toHaveBeenCalledWith([STATUS]);
    });

    it('GET unknown project 404', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();
        await getProjectStatuses(req({ id: 'p-x' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
    });

    it('POST name se key slugify + order auto-increment + defaults', async () => {
        (prisma.projectStatus.findFirst as jest.Mock)
            .mockResolvedValueOnce(null)          // uniqueness check
            .mockResolvedValueOnce({ order: 3 }); // last order
        (prisma.projectStatus.create as jest.Mock).mockResolvedValue({ ...STATUS, id: 's-new' });

        const res = mockRes();
        await createProjectStatus(req({ id: 'p1' }, { name: 'In QA', category: 'review' }), res);

        expect(prisma.projectStatus.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                projectId: 'p1',
                name: 'In QA',
                key: 'in-qa',
                category: 'review',
                color: '#64748b',
                order: 4,
                portalVisible: true,
            }),
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('POST duplicate key 409', async () => {
        (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue({ id: 's1' });
        const res = mockRes();
        await createProjectStatus(req({ id: 'p1' }, { name: 'Todo', category: 'todo' }), res);

        expect(res.status).toHaveBeenCalledWith(409);
        expect(prisma.projectStatus.create).not.toHaveBeenCalled();
    });

    it('POST invalid category 400, name required 400', async () => {
        let res = mockRes();
        await createProjectStatus(req({ id: 'p1' }, { name: 'X', category: 'nope' }), res);
        expect(res.status).toHaveBeenCalledWith(400);

        res = mockRes();
        await createProjectStatus(req({ id: 'p1' }, { category: 'todo' }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.projectStatus.create).not.toHaveBeenCalled();
    });

    it('POST project update permission na ho to 403', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: true, added: false });
        (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();
        await createProjectStatus(req({ id: 'p1' }, { name: 'X', category: 'todo' }), res);

        expect(res.status).toHaveBeenCalledWith(403);
    });

    it('PUT status project-scoped; dusri company 404', async () => {
        (prisma.projectStatus.findUnique as jest.Mock).mockResolvedValue({
            ...STATUS,
            project: { id: 'p1', companyId: 'comp-other' },
        });
        const res = mockRes();
        await updateProjectStatus(req({ statusId: 's1' }, { name: 'Renamed' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.projectStatus.update).not.toHaveBeenCalled();
    });

    it('PUT fields update karta hai', async () => {
        (prisma.projectStatus.findUnique as jest.Mock).mockResolvedValue({
            ...STATUS,
            project: { id: 'p1', companyId: 'comp-1' },
        });
        (prisma.projectStatus.update as jest.Mock).mockResolvedValue({ ...STATUS, name: 'QA 2', color: '#ffffff' });

        const res = mockRes();
        await updateProjectStatus(req({ statusId: 's1' }, { name: 'QA 2', color: '#ffffff' }), res);

        expect(prisma.projectStatus.update).toHaveBeenCalledWith({
            where: { id: 's1' },
            data: expect.objectContaining({ name: 'QA 2', color: '#ffffff' }),
        });
        expect(res.json).toHaveBeenCalled();
    });

    it('PUT last done status ko non-done category me nahi badla ja sakta', async () => {
        (prisma.projectStatus.findUnique as jest.Mock).mockResolvedValue({
            ...STATUS,
            key: 'done',
            category: 'done',
            project: { id: 'p1', companyId: 'comp-1' },
        });
        (prisma.projectStatus.count as jest.Mock).mockResolvedValue(0);

        const res = mockRes();
        await updateProjectStatus(req({ statusId: 's1' }, { category: 'review' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.projectStatus.update).not.toHaveBeenCalled();
    });

    it('DELETE in-use status 400 "Status is in use by N tasks"', async () => {
        (prisma.projectStatus.findUnique as jest.Mock).mockResolvedValue({
            ...STATUS,
            project: { id: 'p1', companyId: 'comp-1' },
        });
        (prisma.task.count as jest.Mock).mockResolvedValue(3);

        const res = mockRes();
        await deleteProjectStatus(req({ statusId: 's1' }), res);

        expect(prisma.task.count).toHaveBeenCalledWith({ where: { projectId: 'p1', status: 'qa' } });
        expect(res.status).toHaveBeenCalledWith(400);
        expect((res.json as jest.Mock).mock.calls[0][0].error).toContain('Status is in use by 3 tasks');
        expect(prisma.projectStatus.delete).not.toHaveBeenCalled();
    });

    it('DELETE last done status protection', async () => {
        (prisma.projectStatus.findUnique as jest.Mock).mockResolvedValue({
            ...STATUS,
            key: 'done',
            category: 'done',
            project: { id: 'p1', companyId: 'comp-1' },
        });
        (prisma.task.count as jest.Mock).mockResolvedValue(0);
        (prisma.projectStatus.count as jest.Mock).mockResolvedValue(0);

        const res = mockRes();
        await deleteProjectStatus(req({ statusId: 's1' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.projectStatus.delete).not.toHaveBeenCalled();
    });

    it('DELETE unused status delete karta hai', async () => {
        (prisma.projectStatus.findUnique as jest.Mock).mockResolvedValue({
            ...STATUS,
            project: { id: 'p1', companyId: 'comp-1' },
        });
        (prisma.task.count as jest.Mock).mockResolvedValue(0);
        (prisma.projectStatus.delete as jest.Mock).mockResolvedValue(STATUS);

        const res = mockRes();
        await deleteProjectStatus(req({ statusId: 's1' }), res);

        expect(prisma.projectStatus.delete).toHaveBeenCalledWith({ where: { id: 's1' } });
        expect(res.json).toHaveBeenCalled();
    });

    it('reorder ids ko order 0..n me set karta hai', async () => {
        (prisma.projectStatus.findMany as jest.Mock)
            .mockResolvedValueOnce([{ id: 's1' }, { id: 's2' }, { id: 's3' }]) // ownership
            .mockResolvedValueOnce([{ id: 's2', order: 0 }, { id: 's3', order: 1 }, { id: 's1', order: 2 }]);
        (prisma.$transaction as jest.Mock).mockImplementation(async (ops: any) => Promise.all(ops));
        (prisma.projectStatus.update as jest.Mock).mockResolvedValue({});

        const res = mockRes();
        await reorderProjectStatuses(req({ id: 'p1' }, { ids: ['s2', 's3', 's1'] }), res);

        expect((prisma.projectStatus.update as jest.Mock).mock.calls.map((c: any[]) => [c[0].where.id, c[0].data.order]))
            .toEqual([['s2', 0], ['s3', 1], ['s1', 2]]);
        expect(res.json).toHaveBeenCalled();
    });

    it('reorder foreign id 400', async () => {
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([{ id: 's1' }]);
        const res = mockRes();
        await reorderProjectStatuses(req({ id: 'p1' }, { ids: ['s1', 's-foreign'] }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('DELETE isDefault status 400', async () => {
        (prisma.projectStatus.findUnique as jest.Mock).mockResolvedValue({
            ...STATUS,
            key: 'todo',
            category: 'todo',
            isDefault: true,
            project: { id: 'p1', companyId: 'comp-1' },
        });

        const res = mockRes();
        await deleteProjectStatus(req({ statusId: 's1' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.projectStatus.delete).not.toHaveBeenCalled();
    });

    it('PUT isDefault status ka category change 400', async () => {
        (prisma.projectStatus.findUnique as jest.Mock).mockResolvedValue({
            ...STATUS,
            key: 'todo',
            category: 'todo',
            isDefault: true,
            project: { id: 'p1', companyId: 'comp-1' },
        });

        const res = mockRes();
        await updateProjectStatus(req({ statusId: 's1' }, { category: 'done' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('DELETE count + delete Serializable transaction ke andar hote hain', async () => {
        (prisma.projectStatus.findUnique as jest.Mock).mockResolvedValue({
            ...STATUS,
            project: { id: 'p1', companyId: 'comp-1' },
        });
        const tx = {
            task: { count: jest.fn().mockResolvedValue(0) },
            projectStatus: { count: jest.fn().mockResolvedValue(1), delete: jest.fn().mockResolvedValue({}) },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (fn: any, opts: any) => {
            expect(opts).toEqual({ isolationLevel: 'Serializable' });
            return fn(tx);
        });

        const res = mockRes();
        await deleteProjectStatus(req({ statusId: 's1' }), res);

        expect(tx.task.count).toHaveBeenCalledWith({ where: { projectId: 'p1', status: 'qa' } });
        expect(tx.projectStatus.delete).toHaveBeenCalledWith({ where: { id: 's1' } });
        expect(prisma.projectStatus.delete).not.toHaveBeenCalled();
    });

    it('PUT category change count + update Serializable transaction ke andar hote hain', async () => {
        (prisma.projectStatus.findUnique as jest.Mock).mockResolvedValue({
            ...STATUS,
            key: 'done',
            category: 'done',
            project: { id: 'p1', companyId: 'comp-1' },
        });
        const tx = {
            projectStatus: {
                count: jest.fn().mockResolvedValue(1),
                update: jest.fn().mockResolvedValue({ ...STATUS, category: 'review' }),
            },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (fn: any, opts: any) => {
            expect(opts).toEqual({ isolationLevel: 'Serializable' });
            return fn(tx);
        });

        const res = mockRes();
        await updateProjectStatus(req({ statusId: 's1' }, { category: 'review' }), res);

        expect(tx.projectStatus.count).toHaveBeenCalled();
        expect(tx.projectStatus.update).toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// 4. Task status validation against project workflow
// ---------------------------------------------------------------------------
describe('task status validation', () => {
    const createdTask = {
        id: 't1',
        projectId: 'p1',
        title: 'X',
        status: 'qa',
        priority: 'medium',
        type: 'task',
        assignedToId: null,
        assignees: [],
        clientAssignees: [],
        epic: null,
        parent: null,
    };

    it('create: project ka custom status allowed', async () => {
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([{ key: 'todo' }, { key: 'qa' }]);
        (prisma.task.create as jest.Mock).mockResolvedValue(createdTask);

        const res = mockRes();
        await createTask(req({}, { projectId: 'p1', title: 'X', status: 'qa' }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.task.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: 'qa' }),
        }));
    });

    it('create: project workflow me na ho to 400 with allowed list', async () => {
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([{ key: 'todo' }, { key: 'qa' }]);

        const res = mockRes();
        await createTask(req({}, { projectId: 'p1', title: 'X', status: 'review' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect((res.json as jest.Mock).mock.calls[0][0].error).toBe('Invalid status. Allowed: todo, qa');
        expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it('create: standalone task par TASK_STATUSES fallback', async () => {
        (prisma.task.create as jest.Mock).mockResolvedValue({ ...createdTask, projectId: null, status: 'review' });

        const res = mockRes();
        await createTask(req({}, { title: 'Standalone', status: 'review' }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.projectStatus.findMany).not.toHaveBeenCalled();
    });

    it('create: standalone invalid status 400', async () => {
        const res = mockRes();
        await createTask(req({}, { title: 'Standalone', status: 'bogus' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it('update: project workflow ke baahar status 400', async () => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue({ id: 't1', projectId: 'p1' });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            status: 'todo', assignedToId: null, createdById: 'u1', projectId: 'p1',
            assignee: null, assignees: [],
        });
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([{ key: 'todo' }, { key: 'qa' }]);

        const res = mockRes();
        await updateTask(req({ id: 't1' }, { status: 'review' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.update).not.toHaveBeenCalled();
    });

    it('bulk: project workflow ke baahar status 400', async () => {
        (prisma.task.findMany as jest.Mock).mockResolvedValue([
            { id: 't1', projectId: 'p1', assignedToId: null, createdById: 'u1', status: 'todo', assignees: [] },
        ]);
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([{ key: 'todo' }, { key: 'qa' }]);

        const res = mockRes();
        await bulkUpdateTasks(req({}, { taskIds: ['t1'], status: 'review' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.updateMany).not.toHaveBeenCalled();
    });

    it('bulk: project ka custom status allowed', async () => {
        (prisma.task.findMany as jest.Mock).mockResolvedValue([
            { id: 't1', projectId: 'p1', assignedToId: null, createdById: 'u1', status: 'todo', assignees: [] },
        ]);
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([{ key: 'todo' }, { key: 'qa' }]);
        (prisma.taskHistory.createMany as jest.Mock).mockResolvedValue({ count: 1 });
        (prisma.task.updateMany as jest.Mock).mockResolvedValue({ count: 1 });

        const res = mockRes();
        await bulkUpdateTasks(req({}, { taskIds: ['t1'], status: 'qa' }), res);

        expect(res.status).not.toHaveBeenCalledWith(400);
        expect(prisma.task.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'qa' } }));
    });

    it('create: status omitted par isDefault status use hota hai', async () => {
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([
            { key: 'backlog', category: 'todo', isDefault: false },
            { key: 'doing', category: 'in_progress', isDefault: true },
        ]);
        (prisma.task.create as jest.Mock).mockResolvedValue({ ...createdTask, status: 'doing' });

        const res = mockRes();
        await createTask(req({}, { projectId: 'p1', title: 'X' }), res);

        expect(prisma.task.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: 'doing' }),
        }));
    });

    it('create: default todo delete hone par first todo-category fallback', async () => {
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([
            { key: 'backlog', category: 'todo', isDefault: false },
            { key: 'doing', category: 'in_progress', isDefault: false },
        ]);
        (prisma.task.create as jest.Mock).mockResolvedValue({ ...createdTask, status: 'backlog' });

        const res = mockRes();
        await createTask(req({}, { projectId: 'p1', title: 'X' }), res);

        expect(prisma.task.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: 'backlog' }),
        }));
    });
});

// ---------------------------------------------------------------------------
// 5. Portal: visibility + status mapping
// ---------------------------------------------------------------------------
describe('portal status mapping + visibility', () => {
    const PROJECT = { id: 'p1', companyId: 'comp-1', name: 'Proj' };

    it('portal board hidden (portalVisible=false) statuses ke tasks nahi dikhata', async () => {
        (getProjectAccess as jest.Mock).mockResolvedValue({ project: PROJECT, isMainClient: true });
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([
            { key: 'todo', portalVisible: true },
            { key: 'secret', portalVisible: false },
        ]);
        (prisma.task.findMany as jest.Mock).mockResolvedValue([]);

        const res = mockRes();
        await getPortalTasks(req({}, {}, { projectId: 'p1' }), res);

        expect(prisma.task.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                projectId: 'p1',
                status: { notIn: ['secret'] },
            }),
        }));
    });

    it('portal status update done -> project ke done category ka first status key', async () => {
        (getProjectAccess as jest.Mock).mockResolvedValue({ project: PROJECT, isMainClient: true });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({ id: 't1', projectId: 'p1', status: 'in-progress', visibility: 'client', createdClientId: null, project: PROJECT });
        (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue({ portalVisible: true });
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([
            { key: 'in-progress', category: 'in_progress', portalVisible: true },
            { key: 'done-custom', category: 'done', portalVisible: true },
        ]);
        (prisma.task.update as jest.Mock).mockResolvedValue({ id: 't1', status: 'done-custom' });

        const res = mockRes();
        await updatePortalTask(
            req({ id: 't1' }, { status: 'done' }, {}, {
                clientId: 'c1',
                client: { name: 'Client', companyId: 'comp-1' },
                portalActor: { actorType: 'client', clientId: 'c1', companyId: 'comp-1' },
            }),
            res
        );

        expect(prisma.projectStatus.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { projectId: 'p1' },
            orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        }));
        expect(prisma.task.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: 'done-custom' }),
        }));
    });

    const PORTAL_REQ = {
        clientId: 'c1',
        client: { name: 'Client', companyId: 'comp-1' },
        portalActor: { actorType: 'client', clientId: 'c1', companyId: 'comp-1' },
    };

    it('portal mapping hidden first-by-order status skip karta hai', async () => {
        (getProjectAccess as jest.Mock).mockResolvedValue({ project: PROJECT, isMainClient: true });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({ id: 't1', projectId: 'p1', status: 'todo', visibility: 'client', createdClientId: null, project: PROJECT });
        (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue({ portalVisible: true });
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([
            { key: 'todo-hidden', category: 'todo', portalVisible: false },
            { key: 'todo-visible', category: 'todo', portalVisible: true },
        ]);
        (prisma.task.update as jest.Mock).mockResolvedValue({ id: 't1', status: 'todo-visible' });

        const res = mockRes();
        await updatePortalTask(req({ id: 't1' }, { status: 'todo' }, {}, PORTAL_REQ), res);

        expect(prisma.task.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: 'todo-visible' }),
        }));
    });

    it('portal mapping visible na mile to usi category ka pehla status fallback', async () => {
        (getProjectAccess as jest.Mock).mockResolvedValue({ project: PROJECT, isMainClient: true });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({ id: 't1', projectId: 'p1', status: 'todo', visibility: 'client', createdClientId: null, project: PROJECT });
        (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([
            { key: 'hidden-done', category: 'done' },
            { key: 'also-done', category: 'done' },
        ]);
        (prisma.task.update as jest.Mock).mockResolvedValue({ id: 't1', status: 'hidden-done' });

        const res = mockRes();
        await updatePortalTask(req({ id: 't1' }, { status: 'done' }, {}, PORTAL_REQ), res);

        expect(prisma.task.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: 'hidden-done' }),
        }));
    });

    it('portal mapping zero ProjectStatus rows par legacy raw status', async () => {
        (getProjectAccess as jest.Mock).mockResolvedValue({ project: PROJECT, isMainClient: true });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({ id: 't1', projectId: 'p1', status: 'todo', visibility: 'client', createdClientId: null, project: PROJECT });
        (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.task.update as jest.Mock).mockResolvedValue({ id: 't1', status: 'in-progress' });

        const res = mockRes();
        await updatePortalTask(req({ id: 't1' }, { status: 'in-progress' }, {}, PORTAL_REQ), res);

        expect(prisma.task.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: 'in-progress' }),
        }));
    });

    it('hidden-status task by id 404', async () => {
        (getProjectAccess as jest.Mock).mockResolvedValue({ project: PROJECT, isMainClient: true });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({ id: 't1', projectId: 'p1', status: 'secret', project: PROJECT });
        (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue({ portalVisible: false });

        const res = mockRes();
        await getPortalTaskDetails(req({ id: 't1' }, {}, {}, PORTAL_REQ), res);

        expect(prisma.projectStatus.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { projectId: 'p1', key: 'secret' },
        }));
        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Task not found' });
    });

    it('visible status task by id 200', async () => {
        (getProjectAccess as jest.Mock).mockResolvedValue({ project: PROJECT, isMainClient: true });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({ id: 't1', projectId: 'p1', status: 'todo', visibility: 'client', createdClientId: null, project: PROJECT });
        (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue({ portalVisible: true });

        const res = mockRes();
        await getPortalTaskDetails(req({ id: 't1' }, {}, {}, PORTAL_REQ), res);

        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
    });

    it('hidden-status task ke comments 404', async () => {
        (getProjectAccess as jest.Mock).mockResolvedValue({ project: PROJECT, isMainClient: true });
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({ id: 't1', projectId: 'p1', status: 'secret', project: PROJECT });
        (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue({ portalVisible: false });

        const res = mockRes();
        await getPortalComments(req({ id: 't1' }, {}, {}, PORTAL_REQ), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.taskComment.findMany).not.toHaveBeenCalled();
    });
});

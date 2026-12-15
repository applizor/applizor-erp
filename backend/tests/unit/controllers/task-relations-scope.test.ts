import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { AutomationService } from '@/services/automation.service';
import { createTask, updateTask, getTaskCounts } from '@/controllers/task.controller';

// PM-1 fix 3: task create/update relation ids (parent/epic/sprint/milestone) company+project
// ke andar validate hote hain aur parent cycle detect hota hai.
// PM-1 fix 4: getTaskCounts me projectId company/membership filter ko replace nahi karta.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    project: { findFirst: jest.fn() },
    task: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), groupBy: jest.fn() },
    taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    taskHistory: { create: jest.fn() },
    epic: { findFirst: jest.fn() },
    sprint: { findFirst: jest.fn() },
    milestone: { findFirst: jest.fn() },
    employee: { findUnique: jest.fn() },
    projectMember: { findFirst: jest.fn(), findMany: jest.fn() },
    projectStatus: { findMany: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getPermissionScope: jest.fn(),
        checkProjectAccess: jest.fn(),
        isProjectManager: jest.fn(),
    },
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { emitProjectUpdate: jest.fn(), createNotification: jest.fn(), handleMentions: jest.fn() },
}));
jest.mock('@/services/automation.service', () => ({ AutomationService: { evaluateRules: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('@/services/storage.service', () => ({ StorageService: { uploadFile: jest.fn() } }));
jest.mock('@/services/history.service', () => ({ HistoryService: { logTaskHistory: jest.fn() } }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const caller = (params: any = {}, body: any = {}) => ({
    params, body, query: {},
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-caller' }, roles: [] },
    ip: '127.0.0.1', headers: {}, files: undefined,
} as any);

// --- where-honouring fixtures ---
const projects = [
    { id: 'p1', companyId: 'comp-1' },
    { id: 'p2', companyId: 'comp-1' },
    { id: 'p-foreign', companyId: 'comp-2' },
];
const withProject = (id: string, projectId: string) => ({ id, projectId, project: projects.find(p => p.id === projectId) });
const epics = [withProject('e1', 'p1'), withProject('e-foreign', 'p-foreign')];
const sprints = [withProject('s1', 'p1'), withProject('s-foreign', 'p-foreign')];
const milestones = [withProject('m1', 'p1'), withProject('m-foreign', 'p-foreign')];
const parentTasks: any[] = [
    { id: 'tk-parent', projectId: 'p1', parentId: null, project: projects[0], creator: null },
    { id: 'tk-other-project', projectId: 'p2', parentId: null, project: projects[1], creator: null },
    { id: 'tk-b', projectId: 'p1', parentId: 'tk-a', project: projects[0], creator: null },
];

const projectMatches = (row: any, where: any = {}) => {
    if (where.id !== undefined && row.id !== where.id) return false;
    if (where.companyId !== undefined && row.companyId !== where.companyId) return false;
    return true;
};
const relatedMatches = (row: any, where: any = {}) => {
    if (where.id !== undefined && row.id !== where.id) return false;
    if (where.project && !projectMatches(row.project, where.project)) return false;
    return true;
};

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
    (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (PermissionService.checkProjectAccess as jest.Mock).mockResolvedValue(true);
    (PermissionService.isProjectManager as jest.Mock).mockResolvedValue(false);

    (prisma.project.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        projects.find(p => projectMatches(p, where)) || null);
    (prisma.epic.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        epics.find(e => relatedMatches(e, where)) || null);
    (prisma.sprint.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        sprints.find(s => relatedMatches(s, where)) || null);
    (prisma.milestone.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        milestones.find(m => relatedMatches(m, where)) || null);
    (prisma.task.findFirst as jest.Mock).mockImplementation(async ({ where, select }: any) => {
        if (where.id && select?.project) {
            return parentTasks.find(t => t.id === where.id) || null;
        }
        // assertTaskVisible
        return { id: 'tk-a', projectId: 'p1', createdById: 'u1', assignedToId: null,
            project: { companyId: 'comp-1', members: [] }, assignees: [], watchers: [], creator: { companyId: 'comp-1' } };
    });
    (prisma.task.findUnique as jest.Mock).mockImplementation(async ({ where }: any) => {
        if (where.id === 'tk-a') return { id: 'tk-a', status: 'todo', assignedToId: null, createdById: 'u1', projectId: 'p1', parentId: null, assignee: null, assignees: [] };
        return parentTasks.find(t => t.id === where.id) || null;
    });
    (prisma.task.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'tk-new', ...data }));
    (prisma.task.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'tk-a', ...data }));
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb({
        taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
        task: { update: prisma.task.update },
    }));
});

describe('task create relation scope (PM-1 fix 3)', () => {
    it('global task-create scope me bhi foreign company ka projectId 400 deta hai', async () => {
        const res = mockRes();
        await createTask(caller({}, { projectId: 'p-foreign', title: 'X' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it('foreign company ka epicId 400 deta hai', async () => {
        const res = mockRes();
        await createTask(caller({}, { projectId: 'p1', title: 'X', epicId: 'e-foreign' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it('dusre project ka parentId 400 deta hai', async () => {
        const res = mockRes();
        await createTask(caller({}, { projectId: 'p1', title: 'X', parentId: 'tk-other-project' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it('valid relations ke saath create hota hai', async () => {
        const res = mockRes();
        await createTask(caller({}, {
            projectId: 'p1', title: 'X', parentId: 'tk-parent', epicId: 'e1', sprintId: 's1', milestoneId: 'm1',
        }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.task.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ parentId: 'tk-parent', epicId: 'e1', sprintId: 's1', milestoneId: 'm1' }),
        }));
    });
});

describe('task update relation scope + cycle (PM-1 fix 3)', () => {
    it('parent cycle (naya parent task ka descendant) 400 deta hai, update nahi hota', async () => {
        const res = mockRes();
        await updateTask(caller({ id: 'tk-a' }, { parentId: 'tk-b' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.update).not.toHaveBeenCalled();
    });

    it('foreign company ka milestoneId 400 deta hai, update nahi hota', async () => {
        const res = mockRes();
        await updateTask(caller({ id: 'tk-a' }, { milestoneId: 'm-foreign' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.update).not.toHaveBeenCalled();
    });

    it('relation change na hone par validation skip hoti hai', async () => {
        const res = mockRes();
        await updateTask(caller({ id: 'tk-a' }, { title: 'renamed' }), res);

        expect(prisma.epic.findFirst).not.toHaveBeenCalled();
        expect(prisma.milestone.findFirst).not.toHaveBeenCalled();
        expect(prisma.task.update).toHaveBeenCalled();
    });
});

describe('task counts company filter (PM-1 fix 4)', () => {
    it('dusri company ka projectId counts me 0 deta hai', async () => {
        const tasks = [
            { id: 't1', projectId: 'p1', status: 'todo', project: projects[0] },
            { id: 't2', projectId: 'p-foreign', status: 'todo', project: projects[2] },
        ];
        (prisma.task.groupBy as jest.Mock).mockImplementation(async ({ where }: any) => {
            const matches = (t: any): boolean => {
                if (where.AND) return where.AND.every((clause: any) => matchesClause(t, clause));
                return matchesClause(t, where);
            };
            const matchesClause = (t: any, clause: any): boolean => {
                if (clause.OR) return clause.OR.some((branch: any) => matchesClause(t, branch));
                if (clause.projectId !== undefined) return t.projectId === clause.projectId;
                if (clause.project) return t.project.companyId === clause.project.companyId;
                if (clause.createdById !== undefined) return t.createdById === clause.createdById;
                return true;
            };
            const filtered = tasks.filter(matches);
            const byStatus: Record<string, number> = {};
            filtered.forEach(t => { byStatus[t.status] = (byStatus[t.status] || 0) + 1; });
            return Object.entries(byStatus).map(([status, count]) => ({ status, _count: { id: count } }));
        });

        const res = mockRes();
        const req = { ...caller(), query: { projectId: 'p-foreign' } } as any;
        await getTaskCounts(req, res);

        expect(res.json).toHaveBeenCalledWith({});
    });

    it('same company ka projectId existing counts deta hai', async () => {
        (prisma.task.groupBy as jest.Mock).mockImplementation(async ({ where }: any) => {
            const projectId = where.AND?.[1]?.projectId ?? where.projectId;
            if (projectId === 'p1') return [{ status: 'todo', _count: { id: 3 } }];
            return [];
        });

        const res = mockRes();
        const req = { ...caller(), query: { projectId: 'p1' } } as any;
        await getTaskCounts(req, res);

        expect(res.json).toHaveBeenCalledWith({ todo: 3 });
    });
});

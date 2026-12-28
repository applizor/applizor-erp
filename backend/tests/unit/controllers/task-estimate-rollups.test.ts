import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { createTask, getTaskById } from '@/controllers/task.controller';
import { getProjectById } from '@/controllers/project.controller';

// PM P3a item 2: Task.estimateHours + logged/remaining rollups.
jest.mock('@/prisma/client', () => ({
    task: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn(), aggregate: jest.fn(), groupBy: jest.fn(), create: jest.fn() },
    taskLink: { findFirst: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), delete: jest.fn() },
    taskAssignee: { groupBy: jest.fn() },
    taskWatcher: { findMany: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn(), count: jest.fn() },
    timesheet: { aggregate: jest.fn(), groupBy: jest.fn() },
    employee: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    project: { findFirst: jest.fn() },
    user: { findMany: jest.fn() },
    taskHistory: { findMany: jest.fn() },
    taskComment: { findMany: jest.fn() },
    milestone: { findMany: jest.fn() },
    projectActivity: { findMany: jest.fn() },
    invoice: { aggregate: jest.fn(), findMany: jest.fn() },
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
const req = (params: any, body: any = {}, roles: any[] = []) => ({
    params, body, query: {},
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1' }, roles },
    ip: '127.0.0.1', headers: {},
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.task.count as jest.Mock).mockResolvedValue(0);
    (prisma.taskAssignee.groupBy as jest.Mock).mockResolvedValue([]);
    (prisma.user.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.task.findFirst as jest.Mock).mockResolvedValue({
        id: 't1', projectId: 'p1', status: 'todo', documents: [], comments: [],
        linksAsSource: [], linksAsTarget: [], watchers: [],
        project: { companyId: 'comp-1', members: [] },
        assignees: [], creator: null, createdById: 'u1', assignedToId: 'u1',
    });
    (prisma.timesheet.aggregate as jest.Mock).mockResolvedValue({ _sum: { hours: 0 } });
});

describe('PM P3a item 2: estimate hours + rollups', () => {
    it('createTask estimateHours persist karta hai (decimal 2dp)', async () => {
        (prisma.task.create as jest.Mock).mockResolvedValue({ id: 't1', title: 'X' });

        const res = mockRes();
        await createTask(req({}, { title: 'X', estimateHours: '5.5' }), res);

        expect(prisma.task.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ estimateHours: 5.5 }),
        }));
    });

    it('createTask invalid estimateHours (negative / NaN) 400', async () => {
        const res = mockRes();
        await createTask(req({}, { title: 'X', estimateHours: '-1' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it('getTaskById: loggedHours approved timesheets sum, remainingEstimate = estimate - logged', async () => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue({
            id: 't1', projectId: 'p1', status: 'todo', documents: [], comments: [],
            linksAsSource: [], linksAsTarget: [], watchers: [],
            estimateHours: 8,
            project: { companyId: 'comp-1', members: [] },
            assignees: [], creator: null, createdById: 'u1', assignedToId: 'u1',
        });
        (prisma.timesheet.aggregate as jest.Mock).mockResolvedValue({ _sum: { hours: 3.25 } });

        const res = mockRes();
        await getTaskById(req({ id: 't1' }), res);

        expect(prisma.timesheet.aggregate).toHaveBeenCalledWith({
            where: { taskId: 't1', status: 'approved' },
            _sum: { hours: true },
        });
        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.loggedHours).toBe(3.25);
        expect(body.remainingEstimate).toBe(4.75);
    });

    it('getProjectById stats: estimatedHours aggregate query se aata hai (full load nahi)', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue({
            id: 'p1', companyId: 'comp-1', name: 'Proj', budget: 100000, currency: 'INR',
            actualRevenue: 0, actualExpenses: 0, settings: {}, members: [], milestones: [],
            _count: { tasks: 0 },
        });
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.invoice.aggregate as jest.Mock).mockResolvedValue({ _sum: {} });
        (prisma.invoice.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.timesheet.aggregate as jest.Mock).mockResolvedValue({ _sum: { hours: 12.5 } });
        (prisma.timesheet.groupBy as jest.Mock).mockResolvedValue([]);
        (prisma.task.groupBy as jest.Mock).mockResolvedValue([]);
        (prisma.task.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.task.aggregate as jest.Mock).mockResolvedValue({ _sum: { estimateHours: 20 } });
        (prisma.taskHistory.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.taskComment.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.milestone.findMany as jest.Mock).mockResolvedValue([]);

        const res = mockRes();
        await getProjectById(req({ id: 'p1' }, {}, [{ role: { name: 'Admin' } }]), res);

        expect(prisma.task.aggregate).toHaveBeenCalledWith({
            where: { projectId: 'p1' },
            _sum: { estimateHours: true },
        });
        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.stats.efficiency.estimatedHours).toBe(20);
        expect(body.stats.efficiency.loggedHours).toBe(12.5);
    });
});

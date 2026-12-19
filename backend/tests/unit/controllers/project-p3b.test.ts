import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { getSprintMetrics, getProjectWorkload, exportProjectsCsv } from '@/controllers/project.controller';
import { CSV_BOM, stripCsvBom } from '@/utils/csv';

// P3b (audit 2026-12-14, P3 items 22/23/30): sprint metrics, workload, portfolio CSV.
jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn(), findMany: jest.fn() },
    sprint: { findFirst: jest.fn() },
    task: { findMany: jest.fn() },
    taskHistory: { findMany: jest.fn() },
    user: { findMany: jest.fn() },
    timesheet: { groupBy: jest.fn() },
    employee: { findMany: jest.fn(), findUnique: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/notification.service', () => ({ NotificationService: { emitProjectUpdate: jest.fn() } }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn().mockReturnValue(res);
    return res;
};

const req = (params: any = {}, query: any = {}) => ({
    params, query, body: {},
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1' }, roles: [] },
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ id: 'p1', companyId: 'comp-1' });
});

describe('P3b item 1: sprint metrics (velocity/burndown/capacity)', () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(new Date('2026-01-05T10:00:00Z'));
        (prisma.sprint.findFirst as jest.Mock).mockResolvedValue({
            id: 's1', projectId: 'p1',
            startDate: new Date('2026-01-01T00:00:00Z'),
            endDate: new Date('2026-01-31T00:00:00Z'),
            createdAt: new Date('2025-12-20T00:00:00Z'),
        });
        (prisma.task.findMany as jest.Mock).mockResolvedValue([
            { id: 't1', status: 'done', storyPoints: 5, updatedAt: new Date('2026-01-02T12:00:00Z') },
            { id: 't2', status: 'done', storyPoints: 3, updatedAt: new Date('2026-01-04T12:00:00Z') },
            { id: 't3', status: 'todo', storyPoints: 2, updatedAt: new Date('2026-01-03T12:00:00Z') },
        ]);
        (prisma.taskHistory.findMany as jest.Mock).mockResolvedValue([
            { taskId: 't2', createdAt: new Date('2026-01-03T09:00:00Z') },
        ]);
    });

    afterEach(() => jest.useRealTimers());

    it('capacity/completed/velocity + daily burndown (history se, warna updatedAt fallback)', async () => {
        const res = mockRes();
        await getSprintMetrics(req({ id: 'p1', sprintId: 's1' }), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload).toEqual(expect.objectContaining({
            capacityPoints: 10,
            completedPoints: 8,
            velocity: 8,
            approximate: true,
        }));
        expect(payload.burndown).toEqual([
            { date: '2026-01-01', remainingPoints: 10 },
            { date: '2026-01-02', remainingPoints: 5 },
            { date: '2026-01-03', remainingPoints: 2 },
            { date: '2026-01-04', remainingPoints: 2 },
            { date: '2026-01-05', remainingPoints: 2 },
        ]);
    });

    it('future start date par burndown khaali rehta hai', async () => {
        (prisma.sprint.findFirst as jest.Mock).mockResolvedValue({
            id: 's1', projectId: 'p1',
            startDate: new Date('2026-02-01T00:00:00Z'),
            endDate: null,
            createdAt: new Date('2026-01-10T00:00:00Z'),
        });
        const res = mockRes();
        await getSprintMetrics(req({ id: 'p1', sprintId: 's1' }), res);
        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.burndown).toEqual([]);
        expect(payload.approximate).toBe(true);
    });

    it('dusre project ka sprint 404 deta hai', async () => {
        (prisma.sprint.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();
        await getSprintMetrics(req({ id: 'p1', sprintId: 's-other' }), res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.task.findMany).not.toHaveBeenCalled();
    });
});

describe('P3b item 2: project workload', () => {
    it('multi-assignee dedupe + approved timesheet loggedHours', async () => {
        (prisma.task.findMany as jest.Mock).mockResolvedValue([
            { id: 't1', status: 'todo', storyPoints: 5, assignedToId: 'u1', assignees: [{ userId: 'u1' }, { userId: 'u2' }] },
            { id: 't2', status: 'done', storyPoints: 3, assignedToId: 'u1', assignees: [] },
            { id: 't3', status: 'in-progress', storyPoints: 2, assignedToId: null, assignees: [{ userId: 'u2' }] },
        ]);
        (prisma.user.findMany as jest.Mock).mockResolvedValue([
            { id: 'u1', firstName: 'Asha', lastName: 'Verma' },
            { id: 'u2', firstName: 'Ravi', lastName: 'Kumar' },
        ]);
        (prisma.timesheet.groupBy as jest.Mock).mockResolvedValue([
            { employeeId: 'e1', _sum: { hours: 7.5 } },
            { employeeId: 'e2', _sum: { hours: 2 } },
        ]);
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([
            { id: 'e1', userId: 'u1' }, { id: 'e2', userId: 'u2' },
        ]);

        const res = mockRes();
        await getProjectWorkload(req({ id: 'p1' }), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload).toEqual([
            { userId: 'u2', name: 'Ravi Kumar', openTasks: 2, openPoints: 7, loggedHours: 2 },
            { userId: 'u1', name: 'Asha Verma', openTasks: 1, openPoints: 5, loggedHours: 7.5 },
        ]);
        expect(prisma.timesheet.groupBy).toHaveBeenCalledWith(expect.objectContaining({
            by: ['employeeId'],
            where: expect.objectContaining({ projectId: 'p1', status: 'approved' }),
        }));
    });

    it('project dusri company ka ho to 404', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();
        await getProjectWorkload(req({ id: 'p-other' }), res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.task.findMany).not.toHaveBeenCalled();
    });
});

describe('P3b item 30: portfolio CSV export', () => {
    it('scope ke saath safe columns export karta hai (koi money column nahi)', async () => {
        (prisma.project.findMany as jest.Mock).mockResolvedValue([
            {
                id: 'p1', name: 'Alpha', status: 'active', priority: 'high',
                startDate: new Date('2026-01-01T00:00:00Z'), endDate: null, currency: 'INR',
                client: { name: 'Acme' }, _count: { tasks: 4, members: 2 },
            },
        ]);

        const res = mockRes();
        await exportProjectsCsv(req({}, {}), res);

        const csv: string = (res.send as jest.Mock).mock.calls[0][0];
        expect(csv.startsWith(CSV_BOM)).toBe(true);
        const body = stripCsvBom(csv);
        expect(body.split(/\r?\n/)[0]).toBe('id,name,client,status,priority,startDate,endDate,currency,members,tasks');
        expect(body).toContain('p1,Alpha,Acme,active,high,2026-01-01,,INR,2,4');
        expect(body).not.toContain('budget');
    });

    it('5000 cap hit hone par X-Export-Truncated header set hota hai', async () => {
        (prisma.project.findMany as jest.Mock).mockResolvedValue(
            Array.from({ length: 5000 }, (_, i) => ({
                id: `p${i}`, name: `Project ${i}`, status: 'active', priority: 'low',
                startDate: null, endDate: null, currency: 'INR', client: null, _count: { tasks: 0, members: 0 },
            })),
        );

        const res = mockRes();
        await exportProjectsCsv(req({}, {}), res);

        expect(res.setHeader).toHaveBeenCalledWith('X-Export-Truncated', 'true');
    });

    it('non-all scope par sirf membership wale projects query hote hain', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false });
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp-1' });
        (prisma.project.findMany as jest.Mock).mockResolvedValue([]);

        const res = mockRes();
        await exportProjectsCsv(req({}, {}), res);

        expect(prisma.project.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                companyId: 'comp-1',
                members: { some: { employeeId: 'emp-1' } },
            }),
        }));
    });
});

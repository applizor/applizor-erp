import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { exportTasksCsv, importTasksCsv } from '@/controllers/task.controller';

// P3b (audit P3 item 30): task CSV export/import.
jest.mock('@/prisma/client', () => ({
    task: { findMany: jest.fn(), create: jest.fn() },
    taskAssignee: { createMany: jest.fn() },
    project: { findMany: jest.fn() },
    user: { findMany: jest.fn() },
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
jest.mock('@/services/automation.service', () => ({ AutomationService: { evaluateRules: jest.fn() } }));
jest.mock('@/services/history.service', () => ({ HistoryService: {} }));
jest.mock('@/services/notification.service', () => ({ NotificationService: { emitProjectUpdate: jest.fn(), handleMentions: jest.fn() } }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/teams.service', () => ({ TeamsService: {} }));
jest.mock('@/services/email.service', () => ({ notifyTaskAssigned: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn().mockReturnValue(res);
    return res;
};

const req = (params: any = {}, query: any = {}, body: any = {}, extra: any = {}) => ({
    params, query, body,
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1' }, roles: [] },
    ...extra,
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
});

describe('P3b item 30: task CSV export', () => {
    it('list ke same filters use karta hai aur sirf saf columns deta hai', async () => {
        (prisma.task.findMany as jest.Mock).mockResolvedValue([
            {
                id: 't1', title: 'Fix "login"', status: 'todo', priority: 'high', type: 'task',
                storyPoints: 3, dueDate: new Date('2026-02-01T00:00:00Z'),
                project: { name: 'Alpha' },
                assignee: { email: 'a@x.com' },
                assignees: [{ user: { email: 'b@x.com' } }, { user: { email: 'a@x.com' } }],
            },
        ]);

        const res = mockRes();
        await exportTasksCsv(req({}, { projectId: 'p1', status: 'todo,in-progress' }), res);

        expect(prisma.task.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                projectId: 'p1',
                status: { in: ['todo', 'in-progress'] },
            }),
        }));
        const csv: string = (res.send as jest.Mock).mock.calls[0][0];
        expect(csv.split(/\r?\n/)[0]).toBe('id,title,status,priority,type,assignees,estimate,dueDate,project');
        expect(csv).toContain('t1,"Fix ""login""",todo,high,task,a@x.com;b@x.com,3,2026-02-01,Alpha');
    });

    it('koi task na mile to bhi header row wapas aati hai', async () => {
        (prisma.task.findMany as jest.Mock).mockResolvedValue([]);
        const res = mockRes();
        await exportTasksCsv(req({}, {}), res);
        const csv: string = (res.send as jest.Mock).mock.calls[0][0];
        expect(csv).toBe('id,title,status,priority,type,assignees,estimate,dueDate,project\n');
    });
});

describe('P3b item 30: task CSV import', () => {
    const csv = [
        'title,status,projectId,assignees,estimate,dueDate',
        'Valid task,todo,p1,a@x.com;b@x.com,3,2026-02-01',
        'Missing project,todo,p404,,,',
        'Bad status,blocked,p1,,,',
        ',todo,p1,,,',
        'Unknown assignee,todo,p1,zz@x.com,,',
    ].join('\n');

    beforeEach(() => {
        (prisma.project.findMany as jest.Mock).mockImplementation(async ({ where }: any) => {
            if (where.id) return where.id.in.includes('p1') ? [{ id: 'p1', name: 'Alpha' }] : [];
            return [];
        });
        (prisma.user.findMany as jest.Mock).mockResolvedValue([
            { id: 'u1', email: 'a@x.com' },
            { id: 'u2', email: 'b@x.com' },
        ]);
        (prisma.task.create as jest.Mock).mockResolvedValue({ id: 'new-task' });
    });

    it('valid rows create hoti hain aur invalid rows row-number ke saath report hoti hain', async () => {
        const res = mockRes();
        await importTasksCsv(req({}, {}, {}, { file: { buffer: Buffer.from(csv) } }), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.successCount).toBe(1);
        expect(payload.failureCount).toBe(4);
        expect(payload.failures).toEqual([
            { row: 3, error: 'Project not found in your company' },
            { row: 4, error: "Invalid status 'blocked' (allowed: todo, in-progress, review, done)" },
            { row: 5, error: 'title is required' },
            { row: 6, error: 'Assignee not found: zz@x.com' },
        ]);
        expect(prisma.task.create).toHaveBeenCalledTimes(1);
        expect(prisma.task.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                title: 'Valid task',
                status: 'todo',
                projectId: 'p1',
                createdById: 'u1',
                storyPoints: 3,
                assignedToId: 'u1',
            }),
        }));
        expect(prisma.taskAssignee.createMany).toHaveBeenCalledWith({
            data: [{ taskId: 'new-task', userId: 'u1' }, { taskId: 'new-task', userId: 'u2' }],
            skipDuplicates: true,
        });
    });

    it('file missing ho to 400 deta hai', async () => {
        const res = mockRes();
        await importTasksCsv(req({}, {}, {}), res);
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('title column missing ho to 400 deta hai', async () => {
        const res = mockRes();
        await importTasksCsv(req({}, {}, {}, { file: { buffer: Buffer.from('status,priority\ntodo,high') } }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect((res.json as jest.Mock).mock.calls[0][0]).toEqual({ error: 'Missing required CSV column: title' });
    });
});

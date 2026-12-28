import prisma from '@/prisma/client';
import { getProjectById } from '@/controllers/project.controller';

// Flow-fix batch: project detail unbounded loads → aggregates + bounded recent items.
jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn(), findMany: jest.fn() },
    employee: { findFirst: jest.fn(), findMany: jest.fn() },
    task: { groupBy: jest.fn(), findMany: jest.fn(), aggregate: jest.fn(), count: jest.fn() },
    taskAssignee: { groupBy: jest.fn() },
    user: { findMany: jest.fn() },
    taskHistory: { findMany: jest.fn() },
    taskComment: { findMany: jest.fn() },
    milestone: { findMany: jest.fn() },
    projectActivity: { findMany: jest.fn() },
    invoice: { aggregate: jest.fn(), findMany: jest.fn() },
    timesheet: { aggregate: jest.fn(), groupBy: jest.fn() },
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
    return res;
};

const PROJECT = {
    id: 'p1', companyId: 'comp-1', name: 'Proj', budget: 100000, actualRevenue: 0, actualExpenses: 1000,
    settings: {}, members: [{ employeeId: 'emp-1', role: 'manager', canViewBudget: true }],
    milestones: [{ id: 'm1', title: 'M1', status: 'pending', dueDate: new Date('2027-01-01'), amount: 500 }],
    _count: { tasks: 3 },
};

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.task.aggregate as jest.Mock).mockResolvedValue({ _sum: { estimateHours: 0 } });
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ ...PROJECT });
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1' });
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.invoice.aggregate as jest.Mock).mockResolvedValue({
        _sum: { total: 1000, paidAmount: 400, subtotal: 900, tax: 100 },
    });
    (prisma.timesheet.aggregate as jest.Mock).mockResolvedValue({ _sum: { hours: 12.5 } });
    (prisma.timesheet.groupBy as jest.Mock).mockResolvedValue([]);
    (prisma.task.groupBy as jest.Mock).mockImplementation(async ({ by }: any) => {
        if (by[0] === 'status') return [{ status: 'done', _count: { id: 2 } }];
        if (by[0] === 'priority') return [{ priority: 'high', _count: { id: 1 } }];
        if (by[0] === 'milestoneId') return [{ milestoneId: 'm1', _count: { id: 4 } }];
        return [];
    });
    (prisma.task.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.task.count as jest.Mock).mockResolvedValue(0);
    (prisma.taskAssignee.groupBy as jest.Mock).mockResolvedValue([]);
    (prisma.user.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taskHistory.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taskComment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.milestone.findMany as jest.Mock).mockResolvedValue([{ id: 'm1', title: 'M1', status: 'pending', updatedAt: new Date() }]);
    (prisma.projectActivity.findMany as jest.Mock).mockResolvedValue([
        { id: 'a1', projectId: 'p1', type: 'task_created', message: 'Task "X" created', createdAt: new Date('2026-12-15T10:00:00Z') },
    ]);
    (prisma.invoice.findMany as jest.Mock).mockResolvedValue([
        { id: 'inv1', invoiceNumber: 'INV-1', invoiceDate: new Date(), total: 1000, paidAmount: 400, status: 'sent', subtotal: 900, tax: 100 },
    ]);
});

describe('getProjectById performance', () => {
    it('invoices/timesheets aggregates se aate hain, unbounded list include nahi hoti', async () => {
        const res = mockRes();
        await getProjectById({ params: { id: 'p1' }, user: { id: 'u1', companyId: 'comp-1', roles: [] } } as any, res);

        expect(prisma.invoice.aggregate).toHaveBeenCalledWith(expect.objectContaining({
            where: { projectId: 'p1', status: { in: ['sent', 'paid', 'partial', 'overdue'] } },
        }));
        expect(prisma.timesheet.aggregate).toHaveBeenCalledWith(expect.objectContaining({
            where: { projectId: 'p1', status: 'approved' }, _sum: { hours: true },
        }));

        const projectArgs = (prisma.project.findFirst as jest.Mock).mock.calls[0][0];
        expect(projectArgs.include.invoices).toBeUndefined();
        expect(projectArgs.include.timesheets).toBeUndefined();
        expect(projectArgs.include.milestones.tasks).toBeUndefined();

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.stats.financials.revenue).toBe(1000);
        expect(body.stats.financials.paidAmount).toBe(400);
        expect(body.stats.efficiency.totalLoggedHours).toBe(12.5);
    });

    it('recent invoices paginated (take 5) aur milestone task counts grouped hote hain', async () => {
        const res = mockRes();
        await getProjectById({ params: { id: 'p1' }, user: { id: 'u1', companyId: 'comp-1', roles: [] } } as any, res);

        expect(prisma.invoice.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 5, where: { projectId: 'p1' } }));
        expect(prisma.task.groupBy).toHaveBeenCalledWith(expect.objectContaining({ by: ['milestoneId'] }));

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.milestones[0].taskCount).toBe(4);
        expect(body.stats.financials.recentTransactions).toHaveLength(1);
    });

    it('activityFeed ProjectActivity table se recent 15 aata hai (purana history/comment/milestone merge nahi)', async () => {
        const res = mockRes();
        await getProjectById({ params: { id: 'p1' }, user: { id: 'u1', companyId: 'comp-1', roles: [] } } as any, res);

        expect(prisma.projectActivity.findMany).toHaveBeenCalledWith({
            where: { projectId: 'p1' },
            orderBy: { createdAt: 'desc' },
            take: 15,
        });
        expect(prisma.taskHistory.findMany).not.toHaveBeenCalled();
        expect(prisma.taskComment.findMany).not.toHaveBeenCalled();
        expect(prisma.milestone.findMany).not.toHaveBeenCalled();
        expect(prisma.task.findMany).not.toHaveBeenCalled();
        expect(prisma.taskAssignee.groupBy).toHaveBeenCalledWith({
            by: ['userId'],
            where: { task: { projectId: 'p1' } },
            _count: { taskId: true },
        });

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.activityFeed).toEqual([
            expect.objectContaining({ id: 'a1', type: 'task_created' }),
        ]);
    });
});

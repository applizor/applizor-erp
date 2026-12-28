import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { getProjectById } from '@/controllers/project.controller';

// PM-4 item 1: project financials sachchai.
// - Invoice aggregate sirf revenue statuses (draft/cancelled kabhi nahi).
// - Expenses = approved timesheet hours x employee.hourlyRate (Expense model me
//   projectId nahi hota, isliye sirf timesheet cost) + explicit breakdown.
jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn() },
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
    id: 'p1', companyId: 'comp-1', name: 'Proj', budget: 100000, currency: 'INR',
    actualRevenue: 0, actualExpenses: 999, settings: {}, members: [], milestones: [],
    _count: { tasks: 0 },
};

const caller = (roles: any[] = []) => ({
    params: { id: 'p1' },
    user: { id: 'u1', companyId: 'comp-1', roles },
} as any);

const asAdmin = () => caller([{ role: { name: 'Admin' } }]);

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.task.aggregate as jest.Mock).mockResolvedValue({ _sum: { estimateHours: 0 } });
    (prisma.task.count as jest.Mock).mockResolvedValue(0);
    (prisma.taskAssignee.groupBy as jest.Mock).mockResolvedValue([]);
    (prisma.user.findMany as jest.Mock).mockResolvedValue([]);
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ ...PROJECT });
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([
        { id: 'e1', hourlyRate: 100 },
        { id: 'e2', hourlyRate: null },
    ]);
    (prisma.invoice.aggregate as jest.Mock).mockResolvedValue({
        _sum: { total: 10000, paidAmount: 4000, subtotal: 8000, tax: 2000 },
    });
    (prisma.invoice.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.timesheet.aggregate as jest.Mock).mockResolvedValue({ _sum: { hours: 12.5 } });
    (prisma.timesheet.groupBy as jest.Mock).mockResolvedValue([
        { employeeId: 'e1', _sum: { hours: 10 } },
        { employeeId: 'e2', _sum: { hours: 2.5 } },
    ]);
    (prisma.task.groupBy as jest.Mock).mockResolvedValue([]);
    (prisma.task.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taskHistory.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taskComment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.milestone.findMany as jest.Mock).mockResolvedValue([]);
});

describe('PM-4 item 1: project financials truth', () => {
    it('invoice aggregate sirf sent/paid/partial/overdue statuses par hota hai', async () => {
        const res = mockRes();
        await getProjectById(asAdmin(), res);

        expect(prisma.invoice.aggregate).toHaveBeenCalledWith(expect.objectContaining({
            where: { projectId: 'p1', status: { in: ['sent', 'paid', 'partial', 'overdue'] } },
        }));
    });

    it('expenses approved timesheet hours x hourlyRate se derive hote hain aur breakdown milta hai', async () => {
        const res = mockRes();
        await getProjectById(asAdmin(), res);

        expect(prisma.timesheet.groupBy).toHaveBeenCalledWith(expect.objectContaining({
            by: ['employeeId'],
            where: { projectId: 'p1', status: 'approved' },
            _sum: { hours: true },
        }));

        const body = (res.json as jest.Mock).mock.calls[0][0];
        const fin = body.stats.financials;
        // 10h * 100 + 2.5h * (null -> 0) = 1000
        expect(fin.expenses).toBe(1000);
        expect(fin.expensesBreakdown).toEqual({ timesheetCost: 1000 });
        expect(fin.netProfit).toBe(7000); // baseAmount 8000 - 1000
        expect(fin.remainingBudget).toBe(92000); // budget 100000 - invoiced base 8000
        expect(body.actualExpenses).toBe(1000); // purana stale column nahi
    });

    it('budget permission na ho to financials masked aur timesheet cost query hi nahi hoti', async () => {
        const res = mockRes();
        await getProjectById(caller([]), res);

        expect(prisma.timesheet.groupBy).not.toHaveBeenCalled();

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.stats.financials.masked).toBe(true);
        expect(body.stats.financials.expenses).toBe(0);
        expect(body.stats.financials.expensesBreakdown).toEqual({ timesheetCost: 0 });
        expect(body.actualExpenses).toBe(0);
    });
});

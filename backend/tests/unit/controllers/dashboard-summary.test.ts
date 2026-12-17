import prisma from '@/prisma/client';
import { getDashboardSummary } from '@/controllers/dashboard.controller';
import { getPostingAccount } from '@/services/posting-account.service';

jest.mock('@/prisma/client', () => ({
    project: { groupBy: jest.fn() },
    task: { groupBy: jest.fn() },
    invoice: { aggregate: jest.fn(), findMany: jest.fn(), groupBy: jest.fn() },
    payment: { findMany: jest.fn() },
    client: { count: jest.fn(), findMany: jest.fn() },
    employee: { count: jest.fn() },
    lead: { count: jest.fn(), groupBy: jest.fn() },
}));
jest.mock('@/services/posting-account.service', () => ({
    POSTING_ROLES: {
        DEBTOR: 'debtor',
        SALES: 'sales',
        SERVICE_INCOME: 'service_income',
        SALARY_EXPENSE: 'salary_expense',
        EMPLOYER_STATUTORY_EXPENSE: 'employer_statutory_expense',
        DISCOUNT_ALLOWED: 'discount_allowed',
        EXPENSE_DEFAULT: 'expense_default',
        TAX_OUTPUT_CGST: 'tax_output_cgst',
        TAX_OUTPUT_SGST: 'tax_output_sgst',
        TAX_OUTPUT_IGST: 'tax_output_igst',
        TAX_OUTPUT_DEFAULT: 'tax_output_default',
        TAX_INPUT_CGST: 'tax_input_cgst',
        TAX_INPUT_SGST: 'tax_input_sgst',
        TAX_INPUT_IGST: 'tax_input_igst',
    },
    getPostingAccount: jest.fn(),
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (companyId: string | null = 'comp-1', query: Record<string, any> = {}) => ({
    query,
    user: { id: 'u1', companyId },
    userId: 'u1',
} as any);

const monthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

const periodStartMonthsAgo = (months: number) => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    start.setMonth(start.getMonth() - (months - 1));
    return start;
};

const pulseAccounts: Record<string, any> = {
    debtor: { id: 'acc-d', balance: 1500 },
    sales: { id: 'acc-s', balance: 1000 },
    service_income: { id: 'acc-si', balance: 200 },
    salary_expense: { id: 'acc-se', balance: 500 },
    employer_statutory_expense: { id: 'acc-ese', balance: 0 },
    discount_allowed: { id: 'acc-da', balance: 0 },
    expense_default: { id: 'acc-ed', balance: 0 },
    tax_output_cgst: { id: 'acc-oc', balance: 100 },
    tax_output_sgst: { id: 'acc-os', balance: 80 },
    tax_output_igst: { id: 'acc-oi', balance: 0 },
    // Legacy default CGST account hi hai: double count nahi hona chahiye.
    tax_output_default: { id: 'acc-oc', balance: 100 },
    tax_input_cgst: { id: 'acc-ic', balance: 0 },
    tax_input_sgst: { id: 'acc-is', balance: 0 },
    tax_input_igst: { id: 'acc-ii', balance: 0 },
};

const now = new Date();
const thisMonth = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 5));
const twoMonthsAgo = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 2, 10));

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.project.groupBy as jest.Mock).mockResolvedValue([
        { status: 'planning', _count: { id: 1 } },
        { status: 'active', _count: { id: 2 } },
    ]);
    (prisma.task.groupBy as jest.Mock).mockResolvedValue([
        { status: 'todo', _count: { id: 3 } },
        { status: 'in_progress', _count: { id: 1 } },
    ]);
    (prisma.invoice.aggregate as jest.Mock).mockResolvedValue({
        _sum: { total: 1000, paidAmount: 400 },
        _count: { id: 2 },
    });
    (prisma.invoice.findMany as jest.Mock).mockImplementation(async (args: any) => {
        if (args.select?.invoiceDate) {
            return [
                { invoiceDate: thisMonth, total: 1000 },
                { invoiceDate: twoMonthsAgo, total: 500 },
            ];
        }
        if (args.select?.dueDate) {
            const day = 24 * 60 * 60 * 1000;
            const due = (daysAgo: number) => new Date(Date.now() - daysAgo * day);
            return [
                { total: 100, paidAmount: 0, dueDate: due(10) },   // 0-30
                { total: 250, paidAmount: 50, dueDate: due(45) },  // 31-60
                { total: 400, paidAmount: 0, dueDate: due(100) },  // 91+
                { total: 999, paidAmount: 999, dueDate: due(80) }, // outstanding 0 => skip
            ];
        }
        return [];
    });
    (prisma.invoice.groupBy as jest.Mock).mockImplementation(async ({ by }: any) => {
        if (Array.isArray(by) && by.includes('status')) {
            return [
                { status: 'paid', _count: { id: 2 } },
                { status: 'sent', _count: { id: 1 } },
            ];
        }
        return [
            { clientId: 'cl-2', _sum: { total: 900 } },
            { clientId: 'cl-1', _sum: { total: 800 } },
        ];
    });
    (prisma.payment.findMany as jest.Mock).mockResolvedValue([
        { paymentDate: thisMonth, amount: 400 },
    ]);
    (prisma.client.count as jest.Mock).mockResolvedValue(5);
    (prisma.client.findMany as jest.Mock).mockResolvedValue([
        { id: 'cl-2', name: 'Beta' },
        { id: 'cl-1', name: 'Acme' },
    ]);
    (prisma.employee.count as jest.Mock).mockResolvedValue(8);
    (prisma.lead.count as jest.Mock).mockResolvedValue(4);
    (prisma.lead.groupBy as jest.Mock).mockResolvedValue([
        { stage: 'qualified', status: 'new', _count: { id: 1 } },
        { stage: 'lead', status: 'new', _count: { id: 2 } },
        { stage: 'closed', status: 'won', _count: { id: 1 } },
    ]);
    (getPostingAccount as jest.Mock).mockImplementation(async (_companyId: string, role: string) => pulseAccounts[role]);
});

describe('getDashboardSummary', () => {
    it('company scope ke saath saare aggregates return karta hai', async () => {
        const res = mockRes();
        await getDashboardSummary(req(), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.projects).toEqual({ total: 3, byStatus: { planning: 1, active: 2 } });
        expect(payload.tasks).toEqual({ open: 4, byStatus: { todo: 3, in_progress: 1 } });
        expect(payload.invoices).toEqual({ pendingCount: 2, totalDue: 600, byStatus: { paid: 2, sent: 1 } });
        expect(payload.clients).toBe(5);
        expect(payload.employeesActive).toBe(8);
        expect(payload.leadsOpen).toBe(4);
    });

    it('har query companyId se scoped hai', async () => {
        const res = mockRes();
        await getDashboardSummary(req(), res);

        expect((prisma.project.groupBy as jest.Mock).mock.calls[0][0].where).toEqual({ companyId: 'comp-1' });
        expect((prisma.invoice.aggregate as jest.Mock).mock.calls[0][0].where).toEqual({
            companyId: 'comp-1',
            status: { in: ['sent', 'partial', 'overdue'] },
        });
        expect((prisma.client.count as jest.Mock).mock.calls[0][0]).toEqual({ where: { companyId: 'comp-1' } });
        expect((prisma.employee.count as jest.Mock).mock.calls[0][0]).toEqual({
            where: { companyId: 'comp-1', status: 'active' },
        });
        expect((prisma.lead.count as jest.Mock).mock.calls[0][0]).toEqual({
            where: { companyId: 'comp-1', status: { notIn: ['won', 'lost'] } },
        });
    });

    it('task counts sirf open tasks ke hain aur project/creator se company-scoped', async () => {
        const res = mockRes();
        await getDashboardSummary(req(), res);

        const taskWhere = (prisma.task.groupBy as jest.Mock).mock.calls[0][0].where;
        expect(taskWhere.status).toEqual({ notIn: ['done', 'completed', 'cancelled'] });
        expect(taskWhere.OR).toEqual([
            { project: { companyId: 'comp-1' } },
            { projectId: null, creator: { companyId: 'comp-1' } },
        ]);
    });

    it('company ke bina 400 deta hai, koi query nahi', async () => {
        const res = mockRes();
        await getDashboardSummary(req(null), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.project.groupBy).not.toHaveBeenCalled();
    });
});

describe('getDashboardSummary period', () => {
    const invoiceWhere = () => (prisma.invoice.findMany as jest.Mock).mock.calls.find((c: any[]) => c[0].select?.invoiceDate)[0];
    const paymentWhere = () => (prisma.payment.findMany as jest.Mock).mock.calls[0][0];

    it('default period 12m hai (invoiceDate/paymentDate >= 12 months window)', async () => {
        const res = mockRes();
        await getDashboardSummary(req(), res);

        const expected = periodStartMonthsAgo(12);
        expect(invoiceWhere().where.invoiceDate.gte.getTime()).toBe(expected.getTime());
        expect(paymentWhere().where.paymentDate.gte.getTime()).toBe(expected.getTime());
    });

    it('period=6m chhota window use karta hai', async () => {
        const res = mockRes();
        await getDashboardSummary(req('comp-1', { period: '6m' }), res);

        const expected = periodStartMonthsAgo(6);
        expect(invoiceWhere().where.invoiceDate.gte.getTime()).toBe(expected.getTime());
        expect(paymentWhere().where.paymentDate.gte.getTime()).toBe(expected.getTime());
    });

    it('period=ytd 1 Jan se shuru hota hai', async () => {
        const res = mockRes();
        await getDashboardSummary(req('comp-1', { period: 'ytd' }), res);

        const expected = new Date(new Date().getFullYear(), 0, 1);
        expect(invoiceWhere().where.invoiceDate.gte.getTime()).toBe(expected.getTime());
        expect(paymentWhere().where.paymentDate.gte.getTime()).toBe(expected.getTime());
    });

    it('invalid period default 12m par girta hai', async () => {
        const res = mockRes();
        await getDashboardSummary(req('comp-1', { period: 'bogus' }), res);

        expect(invoiceWhere().where.invoiceDate.gte.getTime()).toBe(periodStartMonthsAgo(12).getTime());
    });

    it('revenue/collections rows month-wise bucket hote hain aur poore period ke months zero-filled hain', async () => {
        const res = mockRes();
        await getDashboardSummary(req('comp-1', { period: '6m' }), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.revenueByMonth).toHaveLength(6);
        const byMonth = Object.fromEntries(payload.revenueByMonth.map((r: any) => [r.month, r]));
        expect(byMonth[monthKey(thisMonth)]).toEqual({ month: monthKey(thisMonth), revenue: 1000, collections: 400 });
        expect(byMonth[monthKey(twoMonthsAgo)]).toEqual({ month: monthKey(twoMonthsAgo), revenue: 500, collections: 0 });
    });

    it('revenue query status filtered aur company scoped hai; payments successful + company scoped', async () => {
        const res = mockRes();
        await getDashboardSummary(req(), res);

        const invoiceArgs = invoiceWhere();
        expect(invoiceArgs.where.companyId).toBe('comp-1');
        expect(invoiceArgs.where.status).toEqual({ in: ['sent', 'partial', 'paid'] });
        const paymentArgs = paymentWhere();
        expect(paymentArgs.where.status).toBe('success');
        expect(paymentArgs.where.invoice).toEqual({ companyId: 'comp-1' });
    });
});

describe('getDashboardSummary extra charts', () => {
    it('leadPipeline stage/status se bucket hota hai, pipeline order me', async () => {
        const res = mockRes();
        await getDashboardSummary(req(), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.leadPipeline).toEqual([
            { stage: 'lead', count: 2 },
            { stage: 'qualified', count: 1 },
            { stage: 'won', count: 1 },
        ]);
        expect((prisma.lead.groupBy as jest.Mock).mock.calls[0][0].where).toEqual({ companyId: 'comp-1' });
    });

    it('topClients top 5 by invoice total hai, order preserve, names joined', async () => {
        const res = mockRes();
        await getDashboardSummary(req(), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.topClients).toEqual([
            { clientId: 'cl-2', name: 'Beta', billed: 900 },
            { clientId: 'cl-1', name: 'Acme', billed: 800 },
        ]);

        const topClientCall = (prisma.invoice.groupBy as jest.Mock).mock.calls.find(
            (call: any[]) => Array.isArray(call[0]?.by) && call[0].by.includes('clientId'),
        );
        expect(topClientCall![0].take).toBe(5);
        expect(topClientCall![0].orderBy).toEqual({ _sum: { total: 'desc' } });
        expect(topClientCall![0].where.companyId).toBe('comp-1');
        expect(topClientCall![0].where.status).toEqual({ in: ['sent', 'partial', 'paid', 'overdue'] });
    });

    it('receivablesAging outstanding se 4 fixed buckets deta hai', async () => {
        const res = mockRes();
        await getDashboardSummary(req(), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.receivablesAging).toEqual([
            { bucket: '0-30', amount: 100, count: 1 },
            { bucket: '31-60', amount: 200, count: 1 },
            { bucket: '61-90', amount: 0, count: 0 },
            { bucket: '91+', amount: 400, count: 1 },
        ]);

        const args = (prisma.invoice.findMany as jest.Mock).mock.calls.find((c: any[]) => c[0].select?.dueDate)[0];
        expect(args.where).toEqual({ companyId: 'comp-1', status: { in: ['sent', 'partial', 'overdue'] } });
    });

    it('financialPulse roles se resolve hota hai; GST output accounts dedupe hote hain', async () => {
        const res = mockRes();
        await getDashboardSummary(req(), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.financialPulse).toEqual({
            receivables: 1500,
            netIncome: 700,   // (1000 + 200) - 500
            gstPayable: 180, // (100 + 80 + 0) - 0, default CGST same account => dedupe
        });
        expect(getPostingAccount).toHaveBeenCalledWith('comp-1', 'debtor');
        expect(getPostingAccount).toHaveBeenCalledWith('comp-1', 'tax_output_cgst');
        expect(getPostingAccount).toHaveBeenCalledWith('comp-1', 'tax_input_igst');
    });
});

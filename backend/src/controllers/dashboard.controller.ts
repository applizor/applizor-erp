import { Response } from 'express';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { getPostingAccount, POSTING_ROLES } from '../services/posting-account.service';

const DAY_MS = 24 * 60 * 60 * 1000;

const INVOICE_PENDING_STATUSES = ['sent', 'partial', 'overdue'];
const INVOICE_REVENUE_STATUSES = ['sent', 'partial', 'paid'];
const INVOICE_BILLED_STATUSES = ['sent', 'partial', 'paid', 'overdue'];
const CLOSED_TASK_STATUSES = ['done', 'completed', 'cancelled'];
const CLOSED_LEAD_STATUSES = ['won', 'lost'];
const LEAD_PIPELINE_ORDER = ['lead', 'contacted', 'qualified', 'proposal', 'negotiation', 'won', 'lost'];
const AGING_BUCKETS = ['0-30', '31-60', '61-90', '91+'] as const;
type AgingBucket = typeof AGING_BUCKETS[number];

/** dueDate/invoiceDate @db.Date hain, isliye din boundary (local midnight) chahiye. */
const startOfToday = () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return today;
};

/** period=6m|12m|ytd (default 12m) ka start; invalid value default par girti hai. */
const periodStart = (period?: unknown): Date => {
    const now = new Date();
    const value = String(period || '12m');
    if (value === 'ytd') return new Date(now.getFullYear(), 0, 1);
    const months = value === '6m' ? 6 : 12;
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    start.setMonth(start.getMonth() - (months - 1));
    return start;
};

/** DB @db.Date values UTC midnight hote hain, isliye month key bhi UTC se. */
const monthKey = (date: Date): string =>
    `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

/** periodStart se aaj tak ke saare months (chart ke liye zero-filled). */
const monthKeysBetween = (start: Date): string[] => {
    const now = new Date();
    const keys: string[] = [];
    const cursor = new Date(Date.UTC(start.getFullYear(), start.getMonth(), 1));
    const end = Date.UTC(now.getFullYear(), now.getMonth(), 1);
    while (cursor.getTime() <= end) {
        keys.push(monthKey(cursor));
        cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    return keys;
};

const statusCountMap = (rows: Array<{ status: string; _count: { id: number } }>): Record<string, number> =>
    rows.reduce((acc, row) => {
        acc[row.status] = row._count.id;
        return acc;
    }, {} as Record<string, number>);

const sumCounts = (rows: Array<{ _count: { id: number } }>): number =>
    rows.reduce((sum, row) => sum + row._count.id, 0);

const buildRevenueByMonth = (
    months: string[],
    invoiceRows: Array<{ invoiceDate: Date; total: Decimal }>,
    paymentRows: Array<{ paymentDate: Date; amount: Decimal }>,
) => {
    const buckets = new Map(months.map((month) => [month, { revenue: new Decimal(0), collections: new Decimal(0) }]));

    for (const row of invoiceRows) {
        const bucket = buckets.get(monthKey(new Date(row.invoiceDate)));
        if (bucket) bucket.revenue = bucket.revenue.plus(row.total ?? 0);
    }
    for (const row of paymentRows) {
        const bucket = buckets.get(monthKey(new Date(row.paymentDate)));
        if (bucket) bucket.collections = bucket.collections.plus(row.amount ?? 0);
    }

    return months.map((month) => ({
        month,
        revenue: buckets.get(month)!.revenue.toNumber(),
        collections: buckets.get(month)!.collections.toNumber(),
    }));
};

/** Outstanding (total - paidAmount) ko dueDate age se bucket karta hai. */
const buildAging = (rows: Array<{ total: Decimal; paidAmount: Decimal; dueDate: Date }>) => {
    const today = startOfToday();
    const buckets = new Map(AGING_BUCKETS.map((bucket) => [bucket, { amount: new Decimal(0), count: 0 }]));

    for (const row of rows) {
        const outstanding = new Decimal(row.total ?? 0).minus(row.paidAmount ?? 0);
        if (outstanding.lte(0)) continue;

        // Future dueDate (negative age) bhi 0-30 me aata hai.
        const ageDays = Math.floor((today.getTime() - new Date(row.dueDate).getTime()) / DAY_MS);
        const bucket: AgingBucket = ageDays <= 30 ? '0-30' : ageDays <= 60 ? '31-60' : ageDays <= 90 ? '61-90' : '91+';

        const entry = buckets.get(bucket)!;
        entry.amount = entry.amount.plus(outstanding);
        entry.count += 1;
    }

    return AGING_BUCKETS.map((bucket) => ({
        bucket,
        amount: buckets.get(bucket)!.amount.toNumber(),
        count: buckets.get(bucket)!.count,
    }));
};

/** won/lost status se, baaki stage se (kanban jaisa). Pipeline order fixed. */
const buildLeadPipeline = (rows: Array<{ stage: string; status: string; _count: { id: number } }>) => {
    const counts = new Map<string, number>();
    for (const row of rows) {
        const key = CLOSED_LEAD_STATUSES.includes(row.status) ? row.status : row.stage;
        counts.set(key, (counts.get(key) ?? 0) + row._count.id);
    }

    const orderIndex = (stage: string) => {
        const index = LEAD_PIPELINE_ORDER.indexOf(stage);
        return index === -1 ? LEAD_PIPELINE_ORDER.length : index;
    };

    return [...counts.entries()]
        .sort(([a], [b]) => orderIndex(a) - orderIndex(b) || a.localeCompare(b))
        .map(([stage, count]) => ({ stage, count }));
};

const PULSE_INCOME_ROLES = [POSTING_ROLES.SALES, POSTING_ROLES.SERVICE_INCOME];
const PULSE_EXPENSE_ROLES = [
    POSTING_ROLES.SALARY_EXPENSE,
    POSTING_ROLES.EMPLOYER_STATUTORY_EXPENSE,
    POSTING_ROLES.DISCOUNT_ALLOWED,
    POSTING_ROLES.EXPENSE_DEFAULT,
];
const PULSE_GST_OUTPUT_ROLES = [
    POSTING_ROLES.TAX_OUTPUT_CGST,
    POSTING_ROLES.TAX_OUTPUT_SGST,
    POSTING_ROLES.TAX_OUTPUT_IGST,
    POSTING_ROLES.TAX_OUTPUT_DEFAULT,
];
const PULSE_GST_INPUT_ROLES = [
    POSTING_ROLES.TAX_INPUT_CGST,
    POSTING_ROLES.TAX_INPUT_SGST,
    POSTING_ROLES.TAX_INPUT_IGST,
];

/**
 * Ledger pulse: roles posting-account mapping se resolve hote hain.
 * Ek hi account multiple roles par mapped ho sakta hai (legacy: default CGST = CGST),
 * isliye account id se dedupe karke sum karte hain.
 */
const getFinancialPulse = async (companyId: string) => {
    const roles = [
        POSTING_ROLES.DEBTOR,
        ...PULSE_INCOME_ROLES,
        ...PULSE_EXPENSE_ROLES,
        ...PULSE_GST_OUTPUT_ROLES,
        ...PULSE_GST_INPUT_ROLES,
    ];
    const accounts = await Promise.all(roles.map((role) => getPostingAccount(companyId, role)));
    const byRole: Map<string, any> = new Map(roles.map((role, index) => [role, accounts[index]]));

    const uniqueBalance = (roleList: string[]): Decimal => {
        const seen = new Map<string, any>();
        for (const role of roleList) {
            const account = byRole.get(role);
            if (account && !seen.has(account.id)) seen.set(account.id, account);
        }
        return [...seen.values()].reduce((sum, account) => sum.plus(account.balance ?? 0), new Decimal(0));
    };

    return {
        receivables: uniqueBalance([POSTING_ROLES.DEBTOR]).toNumber(),
        netIncome: uniqueBalance(PULSE_INCOME_ROLES).minus(uniqueBalance(PULSE_EXPENSE_ROLES)).toNumber(),
        gstPayable: uniqueBalance(PULSE_GST_OUTPUT_ROLES).minus(uniqueBalance(PULSE_GST_INPUT_ROLES)).toNumber(),
    };
};

/**
 * GET /api/dashboard/summary?period=6m|12m|ytd (default 12m)
 * Company-scoped dashboard payload: counters, revenue/collections by month,
 * lead pipeline, top clients, receivables aging and ledger pulse.
 */
export const getDashboardSummary = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) {
            return res.status(400).json({ error: 'User must belong to a company' });
        }

        const from = periodStart(req.query?.period);
        const months = monthKeysBetween(from);

        const [
            projectRows,
            taskRows,
            invoiceAgg,
            invoiceStatusRows,
            clientCount,
            activeEmployees,
            openLeads,
            revenueInvoices,
            collectionPayments,
            leadRows,
            topInvoiceRows,
            agingRows,
            financialPulse,
        ] = await Promise.all([
            prisma.project.groupBy({
                by: ['status'],
                where: { companyId },
                _count: { id: true },
            }),
            // Open tasks only (done/completed/cancelled chhod ke). Company scope tasks
            // par project se lagta hai; project-less tasks creator company se.
            prisma.task.groupBy({
                by: ['status'],
                where: {
                    status: { notIn: CLOSED_TASK_STATUSES },
                    OR: [
                        { project: { companyId } },
                        { projectId: null, creator: { companyId } },
                    ],
                },
                _count: { id: true },
            }),
            prisma.invoice.aggregate({
                where: { companyId, status: { in: INVOICE_PENDING_STATUSES } },
                _sum: { total: true, paidAmount: true },
                _count: { id: true },
            }),
            prisma.invoice.groupBy({
                by: ['status'],
                where: { companyId },
                _count: { id: true },
            }),
            prisma.client.count({ where: { companyId } }),
            prisma.employee.count({ where: { companyId, status: 'active' } }),
            // won/lost terminal hain; baaki sab open.
            prisma.lead.count({ where: { companyId, status: { notIn: CLOSED_LEAD_STATUSES } } }),
            prisma.invoice.findMany({
                where: { companyId, status: { in: INVOICE_REVENUE_STATUSES }, invoiceDate: { gte: from } },
                select: { invoiceDate: true, total: true },
            }),
            prisma.payment.findMany({
                where: { status: 'success', paymentDate: { gte: from }, invoice: { companyId } },
                select: { paymentDate: true, amount: true },
            }),
            prisma.lead.groupBy({
                by: ['stage', 'status'],
                where: { companyId },
                _count: { id: true },
            }),
            prisma.invoice.groupBy({
                by: ['clientId'],
                where: { companyId, status: { in: INVOICE_BILLED_STATUSES } },
                _sum: { total: true },
                orderBy: { _sum: { total: 'desc' } },
                take: 5,
            }),
            prisma.invoice.findMany({
                where: { companyId, status: { in: INVOICE_PENDING_STATUSES } },
                select: { total: true, paidAmount: true, dueDate: true },
            }),
            getFinancialPulse(companyId),
        ]);

        const topClientIds = topInvoiceRows.map((row) => row.clientId);
        const topClientRows = topClientIds.length > 0
            ? await prisma.client.findMany({
                where: { id: { in: topClientIds }, companyId },
                select: { id: true, name: true },
            })
            : [];
        const clientNames = new Map(topClientRows.map((client) => [client.id, client.name]));

        const totalDue = new Decimal(invoiceAgg._sum.total ?? 0)
            .minus(invoiceAgg._sum.paidAmount ?? 0);

        res.json({
            projects: { total: sumCounts(projectRows), byStatus: statusCountMap(projectRows) },
            tasks: { open: sumCounts(taskRows), byStatus: statusCountMap(taskRows) },
            invoices: {
                pendingCount: invoiceAgg._count.id,
                totalDue: totalDue.toNumber(),
                byStatus: statusCountMap(invoiceStatusRows),
            },
            clients: clientCount,
            employeesActive: activeEmployees,
            leadsOpen: openLeads,
            revenueByMonth: buildRevenueByMonth(months, revenueInvoices, collectionPayments),
            leadPipeline: buildLeadPipeline(leadRows),
            topClients: topInvoiceRows.map((row) => ({
                clientId: row.clientId,
                name: clientNames.get(row.clientId) ?? 'Unknown',
                billed: Number(row._sum.total ?? 0),
            })),
            receivablesAging: buildAging(agingRows),
            financialPulse,
        });
    } catch (error: any) {
        console.error('Dashboard summary error:', error);
        res.status(500).json({ error: 'Failed to fetch dashboard summary' });
    }
};

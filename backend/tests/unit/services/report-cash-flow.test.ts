// D10-T3: Cash-flow statement - classification, cash account resolution,
// allocation rounding, invariants, CSV rows, controller RBAC.
// Prisma mocked hai (real DB integration test alag file me hai).

import {
    CASH_FLOW_CSV_HEADERS,
    CASH_FLOW_MAX_ENTRIES,
    cashFlowCsvRows,
    classifyCashFlowCounterpart,
    generateCashFlowCsv,
    getCashFlow,
    parseCashFlowQuery,
    resolveCashAccounts,
} from '@/services/reports/cash-flow.service';
import { getCashFlowReport } from '@/controllers/reports/cash-flow.controller';
import prisma from '@/prisma/client';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        postingAccountMapping: { findMany: jest.fn() },
        ledgerAccount: { findFirst: jest.fn() },
        journalEntry: { count: jest.fn(), findMany: jest.fn() },
        journalEntryLine: { groupBy: jest.fn() },
    },
}));

const cash = { id: 'cash', code: '1000', name: 'Cash', type: 'asset' };
const bank = { id: 'bank', code: '1001', name: 'Bank', type: 'asset' };
const debtor = { id: 'debtor', code: '1200', name: 'Sundry Debtors', type: 'asset' };
const sales = { id: 'sales', code: '4000', name: 'Sales Revenue', type: 'income' };
const rent = { id: 'rent', code: '5000', name: 'Rent Expense', type: 'expense' };
const equipment = { id: 'equip', code: '1500', name: 'Equipment', type: 'asset' };
const capital = { id: 'capital', code: '3000', name: 'Share Capital', type: 'equity' };
const loan = { id: 'loan', code: '2500', name: 'Long Term Loan', type: 'liability' };
const gstInput = { id: 'gst', code: '1300', name: 'Input CGST', type: 'asset' };

interface LineInput {
    account: { id: string; code: string; name: string; type: string };
    debit?: number;
    credit?: number;
}

const makeEntry = (id: string, lines: LineInput[], date = '2026-12-02') => ({
    id,
    companyId: 'company-1',
    date: new Date(`${date}T00:00:00.000Z`),
    createdAt: new Date(`${date}T10:00:00.000Z`),
    reference: id.toUpperCase(),
    description: `Entry ${id}`,
    status: 'posted',
    lines: lines.map((line, index) => ({
        id: `${id}-l${index}`,
        journalEntryId: id,
        accountId: line.account.id,
        debit: line.debit ?? 0,
        credit: line.credit ?? 0,
        description: null,
        account: line.account,
    })),
});

const q = (overrides: Record<string, unknown> = {}) =>
    parseCashFlowQuery({ startDate: '2026-12-01', endDate: '2026-12-31', ...overrides });

const makeRes = () => {
    const res: any = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    res.setHeader = jest.fn();
    res.send = jest.fn(() => res);
    return res;
};

const makeReq = (query: Record<string, unknown> = {}, user: any = { companyId: 'company-1' }) =>
    ({ user, query }) as any;

const adminUser = {
    id: 'user-1',
    companyId: 'company-1',
    roles: [{ role: { name: 'Admin', permissions: [] } }],
};

// Main fixture: receipt, rent, equipment, capital, transfer (opening balances ke baad).
const mainEntries = [
    makeEntry('e1', [{ account: cash, debit: 1000 }, { account: debtor, credit: 1000 }], '2026-12-02'),
    makeEntry('e2', [{ account: rent, debit: 400 }, { account: cash, credit: 400 }], '2026-12-03'),
    makeEntry('e3', [{ account: equipment, debit: 500 }, { account: cash, credit: 500 }], '2026-12-04'),
    makeEntry('e4', [{ account: cash, debit: 2000 }, { account: capital, credit: 2000 }], '2026-12-05'),
    makeEntry('e5', [{ account: bank, debit: 300 }, { account: cash, credit: 300 }], '2026-12-06'),
];

beforeEach(() => {
    (prisma.postingAccountMapping.findMany as jest.Mock).mockResolvedValue([
        { role: 'cash', ledgerAccount: cash },
        { role: 'bank', ledgerAccount: bank },
    ]);
    (prisma.ledgerAccount.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.journalEntry.count as jest.Mock).mockResolvedValue(mainEntries.length);
    (prisma.journalEntry.findMany as jest.Mock).mockResolvedValue(mainEntries);
    (prisma.journalEntryLine.groupBy as jest.Mock).mockResolvedValue([
        { accountId: cash.id, _sum: { debit: 100, credit: 0 } },
        { accountId: bank.id, _sum: { debit: 50, credit: 0 } },
    ]);
});

describe('parseCashFlowQuery', () => {
    it('default json; valid format accept', () => {
        expect(q()).toMatchObject({
            startDateKey: '2026-12-01',
            endDateKey: '2026-12-31',
            format: 'json',
        });
        expect(q({ format: 'csv' }).format).toBe('csv');
    });

    it('shared date validation ke exact messages', () => {
        expect(() => parseCashFlowQuery({})).toThrow('startDate and endDate are required');
        expect(() => parseCashFlowQuery({ startDate: '2026-02-30', endDate: '2026-03-01' })).toThrow(
            'startDate and endDate must be valid dates'
        );
        expect(() =>
            parseCashFlowQuery({ startDate: '2026-12-31', endDate: '2026-12-01' })
        ).toThrow('startDate must be before or equal to endDate');
        expect(() =>
            parseCashFlowQuery({ startDate: '2026-01-01', endDate: '2027-01-03' })
        ).toThrow('Date range must not exceed 366 days');
    });

    it('invalid format → exact message', () => {
        expect(() => q({ format: 'xml' })).toThrow("format must be 'json' or 'csv'");
    });
});

describe('classifyCashFlowCounterpart', () => {
    it('income/expense → operating', () => {
        expect(classifyCashFlowCounterpart(sales)).toBe('operating');
        expect(classifyCashFlowCounterpart(rent)).toBe('operating');
    });

    it('operating naam asset ko bhi operating banata hai (rule 1 pehle)', () => {
        expect(classifyCashFlowCounterpart(gstInput)).toBe('operating');
        expect(
            classifyCashFlowCounterpart({ type: 'liability', name: 'Professional Tax Payable' })
        ).toBe('operating');
    });

    it('equity/liability → financing', () => {
        expect(classifyCashFlowCounterpart(capital)).toBe('financing');
        expect(classifyCashFlowCounterpart(loan)).toBe('financing');
    });

    it('asset → investing, unknown → unclassified', () => {
        expect(classifyCashFlowCounterpart(equipment)).toBe('investing');
        expect(classifyCashFlowCounterpart({ type: 'other', name: 'Misc' })).toBe('unclassified');
    });
});

describe('resolveCashAccounts', () => {
    it('posting-role mappings pehle use hote hain (fallback nahi)', async () => {
        const accounts = await resolveCashAccounts('company-1');

        expect(accounts).toEqual([cash, bank]);
        expect(prisma.ledgerAccount.findFirst).not.toHaveBeenCalled();
        expect(prisma.postingAccountMapping.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { companyId: 'company-1', role: { in: ['cash', 'bank'] } },
            })
        );
    });

    it('missing role ke liye legacy code fallback (cash 1000, bank 1001)', async () => {
        (prisma.postingAccountMapping.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.ledgerAccount.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
            where.code === '1000' ? cash : where.code === '1001' ? bank : null
        );

        const accounts = await resolveCashAccounts('company-1');

        expect(accounts).toEqual([cash, bank]);
        expect(prisma.ledgerAccount.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({ where: { companyId: 'company-1', code: '1000' } })
        );
        expect(prisma.ledgerAccount.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({ where: { companyId: 'company-1', code: '1001' } })
        );
    });

    it('cash aur bank same account par map hon to dedupe', async () => {
        (prisma.postingAccountMapping.findMany as jest.Mock).mockResolvedValue([
            { role: 'cash', ledgerAccount: cash },
            { role: 'bank', ledgerAccount: cash },
        ]);

        expect(await resolveCashAccounts('company-1')).toEqual([cash]);
    });

    it('koi account na mile to empty', async () => {
        (prisma.postingAccountMapping.findMany as jest.Mock).mockResolvedValue([]);

        expect(await resolveCashAccounts('company-1')).toEqual([]);
    });
});

describe('getCashFlow', () => {
    it('koi cash account nahi → zeroed report, koi journal query nahi', async () => {
        (prisma.postingAccountMapping.findMany as jest.Mock).mockResolvedValue([]);

        const report = await getCashFlow('company-1', q());

        expect(report.cashAccounts).toEqual([]);
        expect(report.summary).toEqual({
            openingBalance: 0,
            totalInflow: 0,
            totalOutflow: 0,
            netChange: 0,
            closingBalance: 0,
        });
        expect(report.sections.operating).toEqual({ inflow: 0, outflow: 0, net: 0, lines: [] });
        expect(report.meta.entryCount).toBe(0);
        expect(prisma.journalEntry.count).not.toHaveBeenCalled();
        expect(prisma.journalEntryLine.groupBy).not.toHaveBeenCalled();
    });

    it('fixture ledger sections me sahi classify hota hai aur invariants hold karte hain', async () => {
        const report = await getCashFlow('company-1', q());

        expect(report.sections.operating.inflow).toBe(1000);
        expect(report.sections.operating.outflow).toBe(400);
        expect(report.sections.operating.net).toBe(600);
        expect(report.sections.investing).toMatchObject({ inflow: 0, outflow: 500, net: -500 });
        expect(report.sections.financing).toMatchObject({ inflow: 2000, outflow: 0, net: 2000 });
        expect(report.sections.unclassified).toMatchObject({ inflow: 0, outflow: 0, net: 0 });

        // Lines: counterpart account ke hisaab se aggregated, code asc.
        expect(report.sections.operating.lines).toEqual([
            expect.objectContaining({ accountId: debtor.id, code: '1200', inflow: 1000, outflow: 0, net: 1000 }),
            expect.objectContaining({ accountId: rent.id, code: '5000', inflow: 0, outflow: 400, net: -400 }),
        ]);

        // Invariants (spec §3.2).
        const sectionNet = Object.values(report.sections).reduce((sum, s) => sum + s.net, 0);
        expect(sectionNet).toBe(report.summary.netChange);
        expect(report.summary.openingBalance + report.summary.netChange).toBe(
            report.summary.closingBalance
        );
        expect(report.summary.totalInflow - report.summary.totalOutflow).toBe(
            report.summary.netChange
        );
    });

    it('cash accounts opening/closing balances (transfer dono taraf reflect hota hai)', async () => {
        const report = await getCashFlow('company-1', q());

        expect(report.cashAccounts).toEqual([
            { id: cash.id, code: '1000', name: 'Cash', openingBalance: 100, closingBalance: 1900 },
            { id: bank.id, code: '1001', name: 'Bank', openingBalance: 50, closingBalance: 350 },
        ]);
        expect(report.summary).toEqual({
            openingBalance: 150,
            totalInflow: 3000,
            totalOutflow: 900,
            netChange: 2100,
            closingBalance: 2250,
        });
        expect(report.meta.entryCount).toBe(5);
    });

    it('opening balance query: sirf start se pehle posted lines', async () => {
        await getCashFlow('company-1', q());

        expect(prisma.journalEntryLine.groupBy).toHaveBeenCalledWith(
            expect.objectContaining({
                by: ['accountId'],
                where: {
                    accountId: { in: [cash.id, bank.id] },
                    journalEntry: {
                        companyId: 'company-1',
                        date: { lt: new Date('2026-12-01T00:00:00.000Z') },
                        status: 'posted',
                    },
                },
            })
        );
    });

    it('entry query: company + range + posted + cash-touching', async () => {
        await getCashFlow('company-1', q());

        expect(prisma.journalEntry.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: 'company-1',
                    date: {
                        gte: new Date('2026-12-01T00:00:00.000Z'),
                        lte: new Date('2026-12-31T00:00:00.000Z'),
                    },
                    status: 'posted',
                    lines: { some: { accountId: { in: [cash.id, bank.id] } } },
                },
                orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
            })
        );
    });

    it('pure cash<->bank transfer sections me kuch nahi daalta', async () => {
        (prisma.journalEntryLine.groupBy as jest.Mock).mockResolvedValue([]);
        (prisma.journalEntry.findMany as jest.Mock).mockResolvedValue([
            makeEntry('transfer', [{ account: bank, debit: 300 }, { account: cash, credit: 300 }]),
        ]);
        (prisma.journalEntry.count as jest.Mock).mockResolvedValue(1);

        const report = await getCashFlow('company-1', q());

        for (const section of Object.values(report.sections)) {
            expect(section).toEqual({ inflow: 0, outflow: 0, net: 0, lines: [] });
        }
        expect(report.summary.netChange).toBe(0);
        expect(report.summary.closingBalance).toBe(report.summary.openingBalance);
        // Per-account balances transfer reflect karte hain.
        expect(report.cashAccounts).toEqual([
            expect.objectContaining({ id: cash.id, closingBalance: -300 }),
            expect.objectContaining({ id: bank.id, closingBalance: 300 }),
        ]);
    });

    it('allocation remainder: 100 → 33.33/33.33/33.34 (largest weight, tie par lowest code)', async () => {
        const exp1 = { id: 'exp1', code: '5000', name: 'Expense One', type: 'expense' };
        const exp2 = { id: 'exp2', code: '5100', name: 'Expense Two', type: 'expense' };
        const exp3 = { id: 'exp3', code: '5200', name: 'Expense Three', type: 'expense' };
        (prisma.journalEntryLine.groupBy as jest.Mock).mockResolvedValue([]);
        (prisma.journalEntry.count as jest.Mock).mockResolvedValue(1);
        (prisma.journalEntry.findMany as jest.Mock).mockResolvedValue([
            makeEntry('e-alloc', [
                { account: cash, debit: 100 },
                { account: exp1, credit: 100 },
                { account: exp2, credit: 100 },
                { account: exp3, credit: 100 },
            ]),
        ]);

        const report = await getCashFlow('company-1', q());

        expect(report.sections.operating.lines).toEqual([
            expect.objectContaining({ code: '5000', inflow: 33.34, net: 33.34 }),
            expect.objectContaining({ code: '5100', inflow: 33.33, net: 33.33 }),
            expect.objectContaining({ code: '5200', inflow: 33.33, net: 33.33 }),
        ]);
        expect(report.sections.operating.inflow).toBe(100); // sum exact
        expect(report.summary.netChange).toBe(100);
    });

    it('weight 0 → poora cashDelta unclassified me (line ke bina)', async () => {
        (prisma.journalEntryLine.groupBy as jest.Mock).mockResolvedValue([]);
        (prisma.journalEntry.count as jest.Mock).mockResolvedValue(1);
        (prisma.journalEntry.findMany as jest.Mock).mockResolvedValue([
            makeEntry('e-cash-only', [{ account: cash, debit: 100 }, { account: cash, credit: 40 }]),
        ]);

        const report = await getCashFlow('company-1', q());

        expect(report.sections.unclassified).toEqual({
            inflow: 60,
            outflow: 0,
            net: 60,
            lines: [],
        });
        expect(report.summary.netChange).toBe(60);
    });

    it('cash-touching entries guard: > 20000 → exact 400 message', async () => {
        (prisma.journalEntry.count as jest.Mock).mockResolvedValue(CASH_FLOW_MAX_ENTRIES + 1);

        await expect(getCashFlow('company-1', q())).rejects.toThrow(
            'Date range too large for cash flow report; narrow the date range'
        );
        expect(prisma.journalEntry.findMany).not.toHaveBeenCalled();
    });

    it('exactly 20000 entries allowed', async () => {
        (prisma.journalEntry.count as jest.Mock).mockResolvedValue(CASH_FLOW_MAX_ENTRIES);

        await expect(getCashFlow('company-1', q())).resolves.toBeDefined();
    });
});

describe('CSV', () => {
    it('exact header, line rows, section total rows, summary rows (Net column), filename', async () => {
        const report = await getCashFlow('company-1', q());
        const { filename, rows } = generateCashFlowCsv(report);

        expect(CASH_FLOW_CSV_HEADERS).toEqual([
            'Section',
            'Account Code',
            'Account Name',
            'Inflow',
            'Outflow',
            'Net',
        ]);
        expect(filename).toBe('cash-flow_2026-12-01_2026-12-31.csv');
        expect(rows).toEqual([
            ['Operating Activities', '1200', 'Sundry Debtors', 1000, 0, 1000],
            ['Operating Activities', '5000', 'Rent Expense', 0, 400, -400],
            ['Operating Activities Total', '', '', 1000, 400, 600],
            ['Investing Activities', '1500', 'Equipment', 0, 500, -500],
            ['Investing Activities Total', '', '', 0, 500, -500],
            ['Financing Activities', '3000', 'Share Capital', 2000, 0, 2000],
            ['Financing Activities Total', '', '', 2000, 0, 2000],
            ['Unclassified Total', '', '', 0, 0, 0],
            ['Summary', 'Opening Cash Balance', '', '', '', 150],
            ['Summary', 'Net Change', '', '', '', 2100],
            ['Summary', 'Closing Cash Balance', '', '', '', 2250],
        ]);
    });

    it('zeroed report: chaar total rows + teen summary rows', () => {
        const rows = cashFlowCsvRows({
            period: { startDate: '2026-12-01', endDate: '2026-12-31' },
            cashAccounts: [],
            summary: {
                openingBalance: 0,
                totalInflow: 0,
                totalOutflow: 0,
                netChange: 0,
                closingBalance: 0,
            },
            sections: {
                operating: { inflow: 0, outflow: 0, net: 0, lines: [] },
                investing: { inflow: 0, outflow: 0, net: 0, lines: [] },
                financing: { inflow: 0, outflow: 0, net: 0, lines: [] },
                unclassified: { inflow: 0, outflow: 0, net: 0, lines: [] },
            },
            meta: { entryCount: 0, generatedAt: '2026-12-19T00:00:00.000Z' },
        });

        expect(rows).toHaveLength(7);
        expect(rows[0]).toEqual(['Operating Activities Total', '', '', 0, 0, 0]);
        expect(rows[6]).toEqual(['Summary', 'Closing Cash Balance', '', '', '', 0]);
    });
});

describe('getCashFlowReport (controller)', () => {
    it('Accounting.read ke bina 403 Access denied', async () => {
        const res = makeRes();

        await getCashFlowReport(makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }, { companyId: 'company-1', roles: [] }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'Access denied' });
        expect(prisma.postingAccountMapping.findMany).not.toHaveBeenCalled();
    });

    it('missing dates → 400 exact message', async () => {
        const res = makeRes();

        await getCashFlowReport(makeReq({}, adminUser), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'startDate and endDate are required' });
    });

    it('guard trip → 400 exact message', async () => {
        (prisma.journalEntry.count as jest.Mock).mockResolvedValue(CASH_FLOW_MAX_ENTRIES + 1);
        const res = makeRes();

        await getCashFlowReport(makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }, adminUser), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({
            error: 'Date range too large for cash flow report; narrow the date range',
        });
    });

    it('JSON success path report deta hai', async () => {
        const res = makeRes();

        await getCashFlowReport(makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }, adminUser), res);

        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                period: { startDate: '2026-12-01', endDate: '2026-12-31' },
                summary: expect.objectContaining({ netChange: 2100 }),
            })
        );
    });

    it('format=csv par BOM + filename + section rows', async () => {
        const res = makeRes();

        await getCashFlowReport(
            makeReq({ startDate: '2026-12-01', endDate: '2026-12-31', format: 'csv' }, adminUser),
            res
        );

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Disposition',
            expect.stringContaining('cash-flow_2026-12-01_2026-12-31.csv')
        );
        const body = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(body.startsWith('\uFEFF')).toBe(true);
        expect(body).toContain('"Operating Activities Total","","","1000","400","600"');
        expect(body).toContain('"Summary","Closing Cash Balance","","","","2250"');
    });

    it('unexpected DB error par 500 generic message', async () => {
        (prisma.journalEntry.count as jest.Mock).mockRejectedValue(new Error('db down'));
        const res = makeRes();

        await getCashFlowReport(makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }, adminUser), res);

        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith({ error: 'Failed to generate cash flow report' });
    });
});

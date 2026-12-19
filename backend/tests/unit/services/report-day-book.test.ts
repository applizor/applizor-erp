// D10-T2: Day book report - query validation, JSON shape, CSV rows, controller RBAC.
// Prisma mocked hai (real DB integration test alag file me hai).

import {
    buildDayBookCsv,
    DAY_BOOK_CSV_HEADERS,
    getDayBook,
    parseDayBookQuery,
} from '@/services/reports/day-book.service';
import { getDayBookReport } from '@/controllers/reports/day-book.controller';
import prisma from '@/prisma/client';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        journalEntry: { findMany: jest.fn(), count: jest.fn() },
        journalEntryLine: { aggregate: jest.fn(), findMany: jest.fn() },
    },
}));

const START = '2026-12-01';
const END = '2026-12-31';
const START_DATE = new Date('2026-12-01T00:00:00.000Z');
const END_DATE = new Date('2026-12-31T00:00:00.000Z');

const defaultQuery = () => parseDayBookQuery({ startDate: START, endDate: END });

const adminUser = {
    id: 'user-1',
    companyId: 'company-1',
    roles: [{ role: { name: 'Admin', permissions: [] } }],
};

const entryFixture = {
    id: 'entry-1',
    companyId: 'company-1',
    date: new Date('2026-12-01T00:00:00.000Z'),
    reference: 'INV-2026-00001',
    description: 'Cash sale',
    status: 'posted',
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    lines: [
        {
            id: 'line-1',
            accountId: 'acc-1',
            debit: 500,
            credit: 0,
            description: '=SUM(A1:A2)',
            account: { id: 'acc-1', code: '1000', name: 'Cash' },
        },
        {
            id: 'line-2',
            accountId: 'acc-2',
            debit: 0,
            credit: 500,
            description: null,
            account: { id: 'acc-2', code: '4000', name: 'Sales' },
        },
    ],
};

const csvLineFixture = {
    id: 'line-1',
    accountId: 'acc-1',
    debit: 500,
    credit: 0,
    description: '=SUM(A1:A2)',
    account: { code: '1000', name: 'Cash' },
    journalEntry: {
        id: 'entry-1',
        date: new Date('2026-12-01T00:00:00.000Z'),
        reference: 'INV-2026-00001',
        description: 'Cash sale',
        status: 'posted',
    },
};

const makeRes = () => {
    const res: any = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    res.setHeader = jest.fn();
    res.send = jest.fn(() => res);
    return res;
};

const makeReq = (query: Record<string, unknown> = {}, user: any = adminUser) =>
    ({ user, query }) as any;

beforeEach(() => {
    (prisma.journalEntry.count as jest.Mock).mockResolvedValue(3);
    (prisma.journalEntry.findMany as jest.Mock).mockResolvedValue([entryFixture]);
    (prisma.journalEntryLine.aggregate as jest.Mock).mockResolvedValue({
        _sum: { debit: 1234.567, credit: 499.999 },
        _count: 4,
    });
    (prisma.journalEntryLine.findMany as jest.Mock).mockResolvedValue([csvLineFixture]);
});

describe('parseDayBookQuery', () => {
    it('defaults: posted, page 1, limit 50, json, no filters', () => {
        expect(defaultQuery()).toEqual({
            startDate: START_DATE,
            endDate: END_DATE,
            startDateKey: START,
            endDateKey: END,
            accountId: null,
            search: null,
            status: 'posted',
            page: 1,
            limit: 50,
            format: 'json',
        });
    });

    it('shared date validation ke exact messages propagate hote hain', () => {
        expect(() => parseDayBookQuery({})).toThrow('startDate and endDate are required');
        expect(() => parseDayBookQuery({ startDate: '01/12/2026', endDate: END })).toThrow(
            'startDate and endDate must be valid dates'
        );
        expect(() => parseDayBookQuery({ startDate: END, endDate: START })).toThrow(
            'startDate must be before or equal to endDate'
        );
        expect(() =>
            parseDayBookQuery({ startDate: '2026-01-01', endDate: '2027-01-03' })
        ).toThrow('Date range must not exceed 366 days');
    });

    it('invalid status → exact message', () => {
        expect(() => parseDayBookQuery({ startDate: START, endDate: END, status: 'bogus' })).toThrow(
            'status must be one of posted, draft, all'
        );
        // Repeated query param (array) bhi invalid hai.
        expect(() =>
            parseDayBookQuery({ startDate: START, endDate: END, status: ['posted', 'draft'] })
        ).toThrow('status must be one of posted, draft, all');
    });

    it('invalid format → exact message', () => {
        expect(() => parseDayBookQuery({ startDate: START, endDate: END, format: 'xml' })).toThrow(
            "format must be 'json' or 'csv'"
        );
    });

    it('status/format valid values accept hote hain', () => {
        expect(
            parseDayBookQuery({ startDate: START, endDate: END, status: 'all', format: 'csv' })
        ).toMatchObject({ status: 'all', format: 'csv' });
    });

    it('limit 1-200 me clamp hota hai, page >= 1', () => {
        const q = (overrides: Record<string, unknown>) =>
            parseDayBookQuery({ startDate: START, endDate: END, ...overrides });

        expect(q({ limit: '0' }).limit).toBe(1);
        expect(q({ limit: '500' }).limit).toBe(200);
        expect(q({ limit: '25' }).limit).toBe(25);
        expect(q({ limit: 'abc' }).limit).toBe(50);
        expect(q({ page: '0' }).page).toBe(1);
        expect(q({ page: '-4' }).page).toBe(1);
        expect(q({ page: '3' }).page).toBe(3);
        expect(q({ page: 'abc' }).page).toBe(1);
    });

    it('search trim + 100 chars par cut hota hai; empty search null', () => {
        const q = (search: unknown) =>
            parseDayBookQuery({ startDate: START, endDate: END, search });

        expect(q('  invoice  ').search).toBe('invoice');
        expect(q('   ').search).toBeNull();
        expect(q('x'.repeat(150)).search).toHaveLength(100);
    });

    it('accountId trim hota hai, whitespace-only null', () => {
        expect(
            parseDayBookQuery({ startDate: START, endDate: END, accountId: ' acc-1 ' }).accountId
        ).toBe('acc-1');
        expect(
            parseDayBookQuery({ startDate: START, endDate: END, accountId: '   ' }).accountId
        ).toBeNull();
    });
});

describe('getDayBook (JSON)', () => {
    it('entry where: company + date range + default posted; totals DB aggregate se; pagination', async () => {
        const report = await getDayBook('company-1', defaultQuery());

        const findManyArgs = (prisma.journalEntry.findMany as jest.Mock).mock.calls[0][0];
        expect(findManyArgs.where).toEqual({
            companyId: 'company-1',
            date: { gte: START_DATE, lte: END_DATE },
            status: 'posted',
        });
        expect(findManyArgs.orderBy).toEqual([{ date: 'asc' }, { createdAt: 'asc' }]);
        expect(findManyArgs.skip).toBe(0);
        expect(findManyArgs.take).toBe(50);

        expect(report.totals).toEqual({
            debit: 1234.57, // round2 aggregate, page se nahi
            credit: 500,
            entryCount: 3,
            lineCount: 4,
        });
        expect(report.pagination).toEqual({ page: 1, limit: 50, total: 3, totalPages: 1 });
        expect(report.period).toEqual({ startDate: START, endDate: END });
        expect(report.filters).toEqual({ accountId: null, search: null, status: 'posted' });
    });

    it('entries map: date key, per-entry totals, line fields', async () => {
        const report = await getDayBook('company-1', defaultQuery());

        expect(report.entries).toEqual([
            {
                id: 'entry-1',
                date: '2026-12-01',
                reference: 'INV-2026-00001',
                description: 'Cash sale',
                status: 'posted',
                totalDebit: 500,
                totalCredit: 500,
                lines: [
                    {
                        id: 'line-1',
                        accountId: 'acc-1',
                        code: '1000',
                        name: 'Cash',
                        description: '=SUM(A1:A2)',
                        debit: 500,
                        credit: 0,
                    },
                    {
                        id: 'line-2',
                        accountId: 'acc-2',
                        code: '4000',
                        name: 'Sales',
                        description: null,
                        debit: 0,
                        credit: 500,
                    },
                ],
            },
        ]);
    });

    it('accountId filter entry where, lines where aur totals aggregate dono ko narrow karta hai', async () => {
        await getDayBook('company-1', parseDayBookQuery({ startDate: START, endDate: END, accountId: 'acc-1' }));

        const findManyArgs = (prisma.journalEntry.findMany as jest.Mock).mock.calls[0][0];
        expect(findManyArgs.where).toMatchObject({
            companyId: 'company-1',
            lines: { some: { accountId: 'acc-1' } },
        });
        expect(findManyArgs.include.lines.where).toEqual({ accountId: 'acc-1' });

        const aggregateArgs = (prisma.journalEntryLine.aggregate as jest.Mock).mock.calls[0][0];
        expect(aggregateArgs.where.accountId).toBe('acc-1');
        // Nested entry scope me lines.some repeat nahi hota.
        expect(aggregateArgs.where.journalEntry).toEqual({
            companyId: 'company-1',
            date: { gte: START_DATE, lte: END_DATE },
            status: 'posted',
        });
    });

    it('search case-insensitive contains OR reference/description', async () => {
        await getDayBook('company-1', parseDayBookQuery({ startDate: START, endDate: END, search: 'inv' }));

        const findManyArgs = (prisma.journalEntry.findMany as jest.Mock).mock.calls[0][0];
        expect(findManyArgs.where.OR).toEqual([
            { reference: { contains: 'inv', mode: 'insensitive' } },
            { description: { contains: 'inv', mode: 'insensitive' } },
        ]);
    });

    it("status=all par entry where me status key nahi hoti; draft bhi include", async () => {
        await getDayBook('company-1', parseDayBookQuery({ startDate: START, endDate: END, status: 'all' }));

        const findManyArgs = (prisma.journalEntry.findMany as jest.Mock).mock.calls[0][0];
        expect(findManyArgs.where).not.toHaveProperty('status');
    });

    it('page 2 par skip/take sahi, totals page se independent', async () => {
        (prisma.journalEntry.count as jest.Mock).mockResolvedValue(3);
        const report = await getDayBook(
            'company-1',
            parseDayBookQuery({ startDate: START, endDate: END, page: '2', limit: '2' })
        );

        const findManyArgs = (prisma.journalEntry.findMany as jest.Mock).mock.calls[0][0];
        expect(findManyArgs.skip).toBe(2);
        expect(findManyArgs.take).toBe(2);
        expect(report.pagination).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });
        expect(report.totals.debit).toBe(1234.57);
    });

    it('empty range: zero totals, empty entries, totalPages 0', async () => {
        (prisma.journalEntry.count as jest.Mock).mockResolvedValue(0);
        (prisma.journalEntry.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.journalEntryLine.aggregate as jest.Mock).mockResolvedValue({
            _sum: { debit: null, credit: null },
            _count: 0,
        });

        const report = await getDayBook('company-1', defaultQuery());

        expect(report.totals).toEqual({ debit: 0, credit: 0, entryCount: 0, lineCount: 0 });
        expect(report.entries).toEqual([]);
        expect(report.pagination).toEqual({ page: 1, limit: 50, total: 0, totalPages: 0 });
    });
});

describe('buildDayBookCsv', () => {
    it('exact header, row mapping, filename, cap+1 fetch aur sort', async () => {
        const { filename, rows } = await buildDayBookCsv('company-1', defaultQuery());

        expect(filename).toBe('day-book_2026-12-01_2026-12-31.csv');
        expect(DAY_BOOK_CSV_HEADERS).toEqual([
            'Date',
            'Entry ID',
            'Reference',
            'Description',
            'Status',
            'Account Code',
            'Account Name',
            'Line Description',
            'Debit',
            'Credit',
        ]);
        expect(rows).toEqual([
            [
                '2026-12-01',
                'entry-1',
                'INV-2026-00001',
                'Cash sale',
                'posted',
                '1000',
                'Cash',
                '=SUM(A1:A2)',
                500,
                0,
            ],
        ]);

        const findManyArgs = (prisma.journalEntryLine.findMany as jest.Mock).mock.calls[0][0];
        expect(findManyArgs.take).toBe(5001); // cap + 1 → truncation detect
        expect(findManyArgs.orderBy).toEqual([
            { journalEntry: { date: 'asc' } },
            { journalEntry: { createdAt: 'asc' } },
            { account: { code: 'asc' } },
            { id: 'asc' },
        ]);
    });

    it('null reference/description empty string bante hain', async () => {
        (prisma.journalEntryLine.findMany as jest.Mock).mockResolvedValue([
            {
                ...csvLineFixture,
                description: null,
                journalEntry: { ...csvLineFixture.journalEntry, reference: null, description: null },
            },
        ]);

        const { rows } = await buildDayBookCsv('company-1', defaultQuery());

        expect(rows[0][2]).toBe('');
        expect(rows[0][3]).toBe('');
        expect(rows[0][7]).toBe('');
    });

    it('empty range: zero rows (header-only CSV ka input)', async () => {
        (prisma.journalEntryLine.findMany as jest.Mock).mockResolvedValue([]);

        const { rows } = await buildDayBookCsv('company-1', defaultQuery());

        expect(rows).toEqual([]);
    });
});

describe('getDayBookReport (controller)', () => {
    it('Accounting.read ke bina 403 Access denied, koi query nahi chalti', async () => {
        const res = makeRes();

        await getDayBookReport(
            makeReq({ startDate: START, endDate: END }, { companyId: 'company-1', roles: [] }),
            res
        );

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'Access denied' });
        expect(prisma.journalEntry.count).not.toHaveBeenCalled();
    });

    it('invalid query → 400 exact message', async () => {
        const res = makeRes();

        await getDayBookReport(makeReq({ startDate: START, endDate: END, status: 'bogus' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'status must be one of posted, draft, all' });
    });

    it('JSON success path report return karta hai', async () => {
        const res = makeRes();

        await getDayBookReport(makeReq({ startDate: START, endDate: END }), res);

        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                period: { startDate: START, endDate: END },
                totals: expect.objectContaining({ entryCount: 3 }),
            })
        );
    });

    it('format=csv par BOM + quoted CSV with formula-escaped description', async () => {
        const res = makeRes();

        await getDayBookReport(makeReq({ startDate: START, endDate: END, format: 'csv' }), res);

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Disposition',
            expect.stringContaining('day-book_2026-12-01_2026-12-31.csv')
        );
        expect(res.setHeader).not.toHaveBeenCalledWith('X-Export-Truncated', expect.anything());
        const body = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(body.startsWith('\uFEFF')).toBe(true);
        expect(body.slice(1).split('\n')[0]).toBe(
            '"Date","Entry ID","Reference","Description","Status","Account Code","Account Name","Line Description","Debit","Credit"'
        );
        expect(body).toContain('"\'=SUM(A1:A2)"');
    });

    it('5000 se zyada lines par X-Export-Truncated: true aur capped body', async () => {
        const manyLines = Array.from({ length: 5001 }, (_, i) => ({
            ...csvLineFixture,
            id: `line-${i}`,
        }));
        (prisma.journalEntryLine.findMany as jest.Mock).mockResolvedValue(manyLines);
        const res = makeRes();

        await getDayBookReport(makeReq({ startDate: START, endDate: END, format: 'csv' }), res);

        expect(res.setHeader).toHaveBeenCalledWith('X-Export-Truncated', 'true');
        const body = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(body.split('\n')).toHaveLength(1 + 5000);
    });

    it('exactly 5000 lines par truncation header nahi', async () => {
        const manyLines = Array.from({ length: 5000 }, (_, i) => ({
            ...csvLineFixture,
            id: `line-${i}`,
        }));
        (prisma.journalEntryLine.findMany as jest.Mock).mockResolvedValue(manyLines);
        const res = makeRes();

        await getDayBookReport(makeReq({ startDate: START, endDate: END, format: 'csv' }), res);

        expect(res.setHeader).not.toHaveBeenCalledWith('X-Export-Truncated', expect.anything());
    });

    it('empty range CSV: header-only body with BOM', async () => {
        (prisma.journalEntryLine.findMany as jest.Mock).mockResolvedValue([]);
        const res = makeRes();

        await getDayBookReport(makeReq({ startDate: START, endDate: END, format: 'csv' }), res);

        const body = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(body).toBe(
            '\uFEFF"Date","Entry ID","Reference","Description","Status","Account Code","Account Name","Line Description","Debit","Credit"'
        );
    });

    it('unexpected DB error par 500 generic message (internals leak nahi)', async () => {
        (prisma.journalEntryLine.aggregate as jest.Mock).mockRejectedValue(new Error('db down'));
        const res = makeRes();

        await getDayBookReport(makeReq({ startDate: START, endDate: END }), res);

        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith({ error: 'Failed to generate day book report' });
    });
});

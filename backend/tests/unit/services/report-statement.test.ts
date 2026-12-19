// D10-T4: Account statement CSV - ordering, running balance (asset + liability),
// row cap/closing-row rules, controller RBAC/404.
// getGeneralLedger (data source) mocked hai; real DB integration test alag file me hai.

import {
    buildStatementCsv,
    parseStatementQuery,
    STATEMENT_CSV_HEADERS,
} from '@/services/reports/statement.service';
import { getStatementReport } from '@/controllers/reports/statement.controller';
import { getGeneralLedger } from '@/services/accounting.service';

jest.mock('@/services/accounting.service', () => ({
    __esModule: true,
    default: {},
    getGeneralLedger: jest.fn(),
}));

const ledgerMock = getGeneralLedger as jest.Mock;

const query = (overrides: Record<string, unknown> = {}) =>
    parseStatementQuery({ startDate: '2026-12-01', endDate: '2026-12-31', ...overrides });

const assetAccount = { id: 'acc-cash', code: '1000', name: 'Cash', type: 'asset', openingBalance: 100 };
const assetLines = [
    {
        id: 'b',
        debit: 50,
        credit: 0,
        description: 'Second line',
        journalEntry: {
            date: new Date('2026-12-02T00:00:00.000Z'),
            reference: 'INV-2',
            description: 'Entry two',
        },
    },
    {
        id: 'a',
        debit: 0,
        credit: 30,
        description: null,
        journalEntry: {
            date: new Date('2026-12-01T00:00:00.000Z'),
            reference: null,
            description: 'Entry one',
        },
    },
];

const makeLine = (index: number) => ({
    id: `line-${String(index).padStart(5, '0')}`,
    debit: 1,
    credit: 0,
    description: `Line ${index}`,
    journalEntry: {
        date: new Date('2026-12-01T00:00:00.000Z'),
        reference: `REF-${index}`,
        description: 'Entry',
    },
});

const makeRes = () => {
    const res: any = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    res.setHeader = jest.fn();
    res.send = jest.fn(() => res);
    return res;
};

const adminUser = {
    id: 'user-1',
    companyId: 'company-1',
    roles: [{ role: { name: 'Admin', permissions: [] } }],
};

const makeReq = (queryParams: Record<string, unknown> = {}, user: any = adminUser) =>
    ({
        user,
        query: queryParams,
        params: { accountId: 'acc-cash' },
    }) as any;

beforeEach(() => {
    ledgerMock.mockResolvedValue({ account: assetAccount, lines: assetLines });
});

describe('parseStatementQuery', () => {
    it('valid range → keys; missing/invalid/reversed/367-day exact messages', () => {
        expect(query()).toEqual({
            startDate: new Date('2026-12-01T00:00:00.000Z'),
            endDate: new Date('2026-12-31T00:00:00.000Z'),
            startDateKey: '2026-12-01',
            endDateKey: '2026-12-31',
        });
        expect(() => parseStatementQuery({})).toThrow('startDate and endDate are required');
        expect(() => parseStatementQuery({ startDate: 'x', endDate: '2026-12-31' })).toThrow(
            'startDate and endDate must be valid dates'
        );
        expect(() =>
            parseStatementQuery({ startDate: '2026-12-31', endDate: '2026-12-01' })
        ).toThrow('startDate must be before or equal to endDate');
        expect(() =>
            parseStatementQuery({ startDate: '2026-01-01', endDate: '2027-01-03' })
        ).toThrow('Date range must not exceed 366 days');
    });
});

describe('buildStatementCsv', () => {
    it('asset account: opening row, date asc (then id) lines, running balance, closing row', async () => {
        const { filename, rows, truncated } = await buildStatementCsv(
            'company-1',
            'acc-cash',
            query()
        );

        expect(filename).toBe('statement_1000_2026-12-01_2026-12-31.csv');
        expect(truncated).toBe(false);
        expect(STATEMENT_CSV_HEADERS).toEqual([
            'Date',
            'Reference',
            'Description',
            'Debit',
            'Credit',
            'Running Balance',
        ]);
        expect(rows).toEqual([
            ['Opening Balance', '', '', '', '', 100],
            ['2026-12-01', '', 'Entry one', 0, 30, 70], // asset: 100 - 30
            ['2026-12-02', 'INV-2', 'Second line', 50, 0, 120], // 70 + 50
            ['Closing Balance', '', '', '', '', 120],
        ]);
    });

    it('same date par line id se order hota hai', async () => {
        ledgerMock.mockResolvedValue({
            account: assetAccount,
            lines: [
                { ...makeLine(2), id: 'z' },
                { ...makeLine(1), id: 'a' },
            ],
        });

        const { rows } = await buildStatementCsv('company-1', 'acc-cash', query());

        expect(rows.slice(1, 3).map((row) => row[5])).toEqual([101, 102]);
    });

    it('liability account: running balance Cr−Dr direction me hota hai', async () => {
        ledgerMock.mockResolvedValue({
            account: { ...assetAccount, id: 'acc-loan', code: '2500', name: 'Loan', type: 'liability', openingBalance: 200 },
            lines: [
                {
                    id: 'l1',
                    debit: 50,
                    credit: 0,
                    description: 'Repayment',
                    journalEntry: {
                        date: new Date('2026-12-05T00:00:00.000Z'),
                        reference: 'PAY-1',
                        description: 'Loan payment',
                    },
                },
            ],
        });

        const { rows, filename } = await buildStatementCsv('company-1', 'acc-loan', query());

        expect(filename).toBe('statement_2500_2026-12-01_2026-12-31.csv');
        expect(rows).toEqual([
            ['Opening Balance', '', '', '', '', 200],
            ['2026-12-05', 'PAY-1', 'Repayment', 50, 0, 150], // liability: 200 - 50
            ['Closing Balance', '', '', '', '', 150],
        ]);
    });

    it('description fallback: line.description ?? entry.description ?? empty', async () => {
        ledgerMock.mockResolvedValue({
            account: assetAccount,
            lines: [
                {
                    id: 'a',
                    debit: 1,
                    credit: 0,
                    description: null,
                    journalEntry: {
                        date: new Date('2026-12-01T00:00:00.000Z'),
                        reference: null,
                        description: 'Entry only',
                    },
                },
                {
                    id: 'b',
                    debit: 2,
                    credit: 0,
                    description: 'Line wins',
                    journalEntry: {
                        date: new Date('2026-12-02T00:00:00.000Z'),
                        reference: null,
                        description: 'Entry ignored',
                    },
                },
            ],
        });

        const { rows } = await buildStatementCsv('company-1', 'acc-cash', query());

        expect(rows[1][2]).toBe('Entry only');
        expect(rows[1][1]).toBe('');
        expect(rows[2][2]).toBe('Line wins');
    });

    it('4998 lines: sab fit, closing row present, truncated false', async () => {
        ledgerMock.mockResolvedValue({
            account: assetAccount,
            lines: Array.from({ length: 4998 }, (_, i) => makeLine(i)),
        });

        const { rows, truncated } = await buildStatementCsv('company-1', 'acc-cash', query());

        expect(truncated).toBe(false);
        expect(rows).toHaveLength(5000);
        expect(rows[0][0]).toBe('Opening Balance');
        expect(rows[rows.length - 1][0]).toBe('Closing Balance');
    });

    it('4999+ lines: truncated true, koi closing row nahi, rows cap par', async () => {
        ledgerMock.mockResolvedValue({
            account: assetAccount,
            lines: Array.from({ length: 4999 }, (_, i) => makeLine(i)),
        });

        const { rows, truncated } = await buildStatementCsv('company-1', 'acc-cash', query());

        expect(truncated).toBe(true);
        expect(rows).toHaveLength(5000);
        expect(rows.some((row) => row[0] === 'Closing Balance')).toBe(false);
    });
});

describe('getStatementReport (controller)', () => {
    it('Accounting.read ke bina 403 Access denied, ledger query nahi', async () => {
        const res = makeRes();

        await getStatementReport(makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }, { companyId: 'company-1', roles: [] }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'Access denied' });
        expect(ledgerMock).not.toHaveBeenCalled();
    });

    it('cross-company/unknown account → 404 Account not found', async () => {
        ledgerMock.mockRejectedValue(new Error('Account not found'));
        const res = makeRes();

        await getStatementReport(makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Account not found' });
    });

    it('missing dates → 400 exact message', async () => {
        const res = makeRes();

        await getStatementReport(makeReq(), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'startDate and endDate are required' });
        expect(ledgerMock).not.toHaveBeenCalled();
    });

    it('valid dates par getGeneralLedger ko parsed UTC dates milte hain', async () => {
        const res = makeRes();

        await getStatementReport(makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }), res);

        expect(ledgerMock).toHaveBeenCalledWith(
            'company-1',
            'acc-cash',
            new Date('2026-12-01T00:00:00.000Z'),
            new Date('2026-12-31T00:00:00.000Z')
        );
    });

    it('CSV success: BOM, exact header, filename, formula-escaped description', async () => {
        ledgerMock.mockResolvedValue({
            account: assetAccount,
            lines: [
                {
                    id: 'a',
                    debit: 10,
                    credit: 0,
                    description: '=SUM(A1:A2)',
                    journalEntry: {
                        date: new Date('2026-12-01T00:00:00.000Z'),
                        reference: 'REF-1',
                        description: 'Entry',
                    },
                },
            ],
        });
        const res = makeRes();

        await getStatementReport(makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }), res);

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Disposition',
            expect.stringContaining('statement_1000_2026-12-01_2026-12-31.csv')
        );
        expect(res.setHeader).not.toHaveBeenCalledWith('X-Export-Truncated', expect.anything());
        const body = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(body.startsWith('\uFEFF')).toBe(true);
        expect(body).toContain(
            '"Date","Reference","Description","Debit","Credit","Running Balance"'
        );
        expect(body).toContain('"Opening Balance","","","","","100"');
        expect(body).toContain('"\'=SUM(A1:A2)"');
        expect(body).toContain('"Closing Balance","","","","","110"');
    });

    it('truncated export par X-Export-Truncated: true set hota hai', async () => {
        ledgerMock.mockResolvedValue({
            account: assetAccount,
            lines: Array.from({ length: 5000 }, (_, i) => makeLine(i)),
        });
        const res = makeRes();

        await getStatementReport(makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }), res);

        expect(res.setHeader).toHaveBeenCalledWith('X-Export-Truncated', 'true');
    });

    it('unexpected error par 500 generic message', async () => {
        ledgerMock.mockRejectedValue(new Error('db gone'));
        const res = makeRes();

        await getStatementReport(makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }), res);

        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith({ error: 'Failed to generate statement report' });
    });
});

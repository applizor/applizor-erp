import prisma from '@/prisma/client';
import { logAction } from '@/services/audit.service';
import {
    importBankStatement,
    matchStatementLine,
    unmatchStatementLine,
    deleteBankStatement,
    unmarkReconciled,
    getBankStatements
} from '@/controllers/reconciliation.controller';

// D4: bank statement import + match/unmatch - company scoping, CSV parsing,
// match integrity (same ledger account, no double match), unmatch/unmark guards.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        ledgerAccount: { findFirst: jest.fn() },
        bankStatement: { create: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), delete: jest.fn() },
        bankStatementLine: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
        journalEntryLine: { findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
        $transaction: jest.fn()
    }
}));

jest.mock('@/services/audit.service', () => ({ logAction: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const callerReq = (overrides: any = {}) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    body: {},
    params: {},
    query: {},
    headers: {},
    ...overrides
} as any);

const statementLineRow = (overrides: any = {}) => ({
    id: 'sl-1',
    statementId: 'bs-1',
    debit: 0,
    credit: 500,
    matchedLineId: null,
    matchedAt: null,
    statement: { id: 'bs-1', accountId: 'acc-1001' },
    ...overrides
});

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(prisma));
    (prisma.bankStatementLine.update as jest.Mock).mockResolvedValue({ id: 'sl-1', matchedLineId: 'jl-1' });
    (prisma.journalEntryLine.update as jest.Mock).mockResolvedValue({});
    (logAction as jest.Mock).mockResolvedValue(undefined);
});

describe('importBankStatement', () => {
    it('parses CSV rows, maps amount sign and stores the statement', async () => {
        (prisma.ledgerAccount.findFirst as jest.Mock).mockResolvedValue({ id: 'acc-1001', code: '1001', name: 'Bank' });
        (prisma.bankStatement.create as jest.Mock).mockResolvedValue({
            id: 'bs-1', account: { id: 'acc-1001' }, lines: []
        });

        const csv = [
            'date,description,debit,credit',
            '2026-06-01,Deposit,,500',
            '2026-06-02,Cheque,250,',
            '2026-06-03,Fee,10,'
        ].join('\n');

        const res = mockRes();
        await importBankStatement(callerReq({ body: { accountId: 'acc-1001', csv, openingBalance: -100 } }), res);

        expect(prisma.ledgerAccount.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'acc-1001', companyId: 'comp-1' }
        }));
        expect(prisma.bankStatement.create).toHaveBeenCalledTimes(1);
        const data = (prisma.bankStatement.create as jest.Mock).mock.calls[0][0].data;
        expect(data.companyId).toBe('comp-1');
        expect(data.accountId).toBe('acc-1001');
        expect(Number(data.openingBalance)).toBe(-100);

        const rows = data.lines.createMany.data;
        expect(rows).toHaveLength(3);
        expect(rows[0]).toEqual(expect.objectContaining({ description: 'Deposit' }));
        expect(Number(rows[0].debit)).toBe(0);
        expect(Number(rows[0].credit)).toBe(500);
        expect(Number(rows[1].debit)).toBe(250);
        expect(Number(rows[1].credit)).toBe(0);
        expect(data.statementFrom).toEqual(new Date('2026-06-01'));
        expect(data.statementTo).toEqual(new Date('2026-06-03'));
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('maps signed amount: positive is deposit, negative is withdrawal', async () => {
        (prisma.ledgerAccount.findFirst as jest.Mock).mockResolvedValue({ id: 'acc-1001', code: '1001', name: 'Bank' });
        (prisma.bankStatement.create as jest.Mock).mockResolvedValue({ id: 'bs-1', lines: [] });

        const res = mockRes();
        await importBankStatement(callerReq({
            body: {
                accountId: 'acc-1001',
                lines: [
                    { date: '2026-06-01', description: 'In', amount: 700 },
                    { date: '2026-06-02', description: 'Out', amount: -125.5 }
                ]
            }
        }), res);

        const rows = (prisma.bankStatement.create as jest.Mock).mock.calls[0][0].data.lines.createMany.data;
        expect(Number(rows[0].credit)).toBe(700);
        expect(Number(rows[0].debit)).toBe(0);
        expect(Number(rows[1].debit)).toBe(125.5);
        expect(Number(rows[1].credit)).toBe(0);
    });

    it('rejects an account outside the caller company', async () => {
        (prisma.ledgerAccount.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();
        await importBankStatement(callerReq({
            body: { accountId: 'acc-other', lines: [{ date: '2026-06-01', description: 'X', credit: 10 }] }
        }), res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.bankStatement.create).not.toHaveBeenCalled();
    });

    it('rejects a line with both debit and credit', async () => {
        (prisma.ledgerAccount.findFirst as jest.Mock).mockResolvedValue({ id: 'acc-1001' });
        const res = mockRes();
        await importBankStatement(callerReq({
            body: { accountId: 'acc-1001', lines: [{ date: '2026-06-01', description: 'X', debit: 10, credit: 10 }] }
        }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.bankStatement.create).not.toHaveBeenCalled();
    });

    it('rejects an invalid date', async () => {
        (prisma.ledgerAccount.findFirst as jest.Mock).mockResolvedValue({ id: 'acc-1001' });
        const res = mockRes();
        await importBankStatement(callerReq({
            body: { accountId: 'acc-1001', lines: [{ date: 'not-a-date', description: 'X', credit: 10 }] }
        }), res);
        expect(res.status).toHaveBeenCalledWith(400);
    });
});

describe('matchStatementLine', () => {
    const journalLineRow = (overrides: any = {}) => ({
        id: 'jl-1',
        accountId: 'acc-1001',
        debit: 500,
        credit: 0,
        reconciledAt: null,
        journalEntry: { id: 'je-1', date: new Date('2026-06-01'), description: 'Receipt', reference: 'PAY-1' },
        ...overrides
    });

    it('matches a statement line to a journal line and marks it reconciled', async () => {
        (prisma.bankStatementLine.findFirst as jest.Mock).mockResolvedValue(statementLineRow());
        (prisma.journalEntryLine.findFirst as jest.Mock).mockResolvedValue(journalLineRow());
        (prisma.bankStatementLine.findUnique as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await matchStatementLine(callerReq({ params: { lineId: 'sl-1' }, body: { journalLineId: 'jl-1' } }), res);

        expect(prisma.journalEntryLine.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'jl-1', journalEntry: { companyId: 'comp-1' } }
        }));
        expect(prisma.journalEntryLine.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'jl-1' },
            data: expect.objectContaining({ reconciledAt: expect.any(Date) })
        }));
        expect(prisma.bankStatementLine.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'sl-1' },
            data: expect.objectContaining({ matchedLineId: 'jl-1', matchedAt: expect.any(Date) })
        }));
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ difference: 0 }));
    });

    it('rejects matching a journal line of a different ledger account', async () => {
        (prisma.bankStatementLine.findFirst as jest.Mock).mockResolvedValue(statementLineRow());
        (prisma.journalEntryLine.findFirst as jest.Mock).mockResolvedValue(journalLineRow({ accountId: 'acc-cash' }));

        const res = mockRes();
        await matchStatementLine(callerReq({ params: { lineId: 'sl-1' }, body: { journalLineId: 'jl-1' } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.bankStatementLine.update).not.toHaveBeenCalled();
    });

    it('rejects when the statement line is already matched', async () => {
        (prisma.bankStatementLine.findFirst as jest.Mock).mockResolvedValue(statementLineRow({ matchedLineId: 'jl-9' }));
        const res = mockRes();
        await matchStatementLine(callerReq({ params: { lineId: 'sl-1' }, body: { journalLineId: 'jl-1' } }), res);
        expect(res.status).toHaveBeenCalledWith(409);
    });

    it('rejects when the journal line is already matched to another statement line', async () => {
        (prisma.bankStatementLine.findFirst as jest.Mock).mockResolvedValue(statementLineRow());
        (prisma.journalEntryLine.findFirst as jest.Mock).mockResolvedValue(journalLineRow());
        (prisma.bankStatementLine.findUnique as jest.Mock).mockResolvedValue({ id: 'sl-other' });

        const res = mockRes();
        await matchStatementLine(callerReq({ params: { lineId: 'sl-1' }, body: { journalLineId: 'jl-1' } }), res);

        expect(res.status).toHaveBeenCalledWith(409);
        expect(prisma.bankStatementLine.update).not.toHaveBeenCalled();
    });
});

describe('unmatchStatementLine', () => {
    it('clears match and reconciledAt', async () => {
        (prisma.bankStatementLine.findFirst as jest.Mock).mockResolvedValue(statementLineRow({ matchedLineId: 'jl-1' }));

        const res = mockRes();
        await unmatchStatementLine(callerReq({ params: { lineId: 'sl-1' } }), res);

        expect(prisma.journalEntryLine.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'jl-1' },
            data: { reconciledAt: null }
        }));
        expect(prisma.bankStatementLine.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'sl-1' },
            data: { matchedLineId: null, matchedAt: null }
        }));
        expect(res.json).toHaveBeenCalled();
    });

    it('rejects when not matched', async () => {
        (prisma.bankStatementLine.findFirst as jest.Mock).mockResolvedValue(statementLineRow({ matchedLineId: null }));
        const res = mockRes();
        await unmatchStatementLine(callerReq({ params: { lineId: 'sl-1' } }), res);
        expect(res.status).toHaveBeenCalledWith(400);
    });
});

describe('deleteBankStatement', () => {
    it('blocks delete while any line is matched', async () => {
        (prisma.bankStatement.findFirst as jest.Mock).mockResolvedValue({
            id: 'bs-1', companyId: 'comp-1', lines: [{ matchedLineId: 'jl-1' }]
        });
        const res = mockRes();
        await deleteBankStatement(callerReq({ params: { id: 'bs-1' } }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.bankStatement.delete).not.toHaveBeenCalled();
    });

    it('deletes an unmatched statement', async () => {
        (prisma.bankStatement.findFirst as jest.Mock).mockResolvedValue({
            id: 'bs-1', companyId: 'comp-1', lines: [{ matchedLineId: null }]
        });
        (prisma.bankStatement.delete as jest.Mock).mockResolvedValue({});
        const res = mockRes();
        await deleteBankStatement(callerReq({ params: { id: 'bs-1' } }), res);
        expect(prisma.bankStatement.delete).toHaveBeenCalledWith({ where: { id: 'bs-1' } });
        expect(res.json).toHaveBeenCalledWith({ message: 'Bank statement deleted successfully' });
    });
});

describe('unmarkReconciled', () => {
    it('unmarks only lines that are not statement-matched', async () => {
        (prisma.journalEntryLine.findMany as jest.Mock).mockResolvedValue([{ id: 'jl-1' }, { id: 'jl-2' }]);
        (prisma.bankStatementLine.findMany as jest.Mock).mockResolvedValue([{ matchedLineId: 'jl-1' }]);
        (prisma.journalEntryLine.updateMany as jest.Mock).mockResolvedValue({ count: 1 });

        const res = mockRes();
        await unmarkReconciled(callerReq({ body: { lineIds: ['jl-1', 'jl-2'] } }), res);

        expect(prisma.journalEntryLine.updateMany).toHaveBeenCalledWith({
            where: { id: { in: ['jl-2'] } },
            data: { reconciledAt: null }
        });
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ unreconciled: 1, blocked: 1 }));
    });

    it('rejects an empty lineIds array', async () => {
        const res = mockRes();
        await unmarkReconciled(callerReq({ body: { lineIds: [] } }), res);
        expect(res.status).toHaveBeenCalledWith(400);
    });
});

describe('getBankStatements', () => {
    it('is company scoped and returns match counts', async () => {
        (prisma.bankStatement.findMany as jest.Mock).mockResolvedValue([
            { id: 'bs-1', lines: [{ id: 'l1', matchedLineId: 'jl-1' }, { id: 'l2', matchedLineId: null }] }
        ]);
        const res = mockRes();
        await getBankStatements(callerReq({ query: { accountId: 'acc-1001' } }), res);
        expect(prisma.bankStatement.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'comp-1', accountId: 'acc-1001' }
        }));
        expect(res.json).toHaveBeenCalledWith([
            expect.objectContaining({ lineCount: 2, matchedCount: 1 })
        ]);
    });
});

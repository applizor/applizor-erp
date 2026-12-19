/**
 * D10-T4: Account statement CSV - REAL Postgres par opening balance, ordering,
 * running balance (asset + liability), cross-company 404 aur CSV hardening.
 */
import { buildStatementCsv, parseStatementQuery } from '../../../src/services/reports/statement.service';
import { getStatementReport } from '../../../src/controllers/reports/statement.controller';
import {
  asCompany,
  cleanupTestCompanies,
  createTestCompany,
  createTestUser,
  disconnectPrisma,
  prisma,
  uniqueSuffix,
} from '../helpers';

const mockRes = () => {
  const res: any = { statusCode: 200, body: undefined };
  res.status = jest.fn((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.json = jest.fn((body: any) => {
    res.body = body;
    return res;
  });
  res.setHeader = jest.fn();
  res.send = jest.fn((body: string) => {
    res.body = body;
    return res;
  });
  return res;
};

const START = '2026-12-01';
const END = '2026-12-31';
const query = () => parseStatementQuery({ startDate: START, endDate: END });

describe('statement report (real Postgres)', () => {
  let companyA: Awaited<ReturnType<typeof createTestCompany>>;
  let companyB: Awaited<ReturnType<typeof createTestCompany>>;
  let user: Awaited<ReturnType<typeof createTestUser>>;
  let cash: { id: string };
  let bank: { id: string };
  let sales: { id: string };
  let rent: { id: string };
  let loan: { id: string };
  let bCash: { id: string };
  const suffix = uniqueSuffix();

  beforeAll(async () => {
    companyA = await createTestCompany('Statement A');
    companyB = await createTestCompany('Statement B');
    user = await createTestUser(companyA.id);

    const createAccount = (companyId: string, code: string, name: string, type: string) =>
      asCompany(companyId, () =>
        prisma.ledgerAccount.create({ data: { companyId, code, name, type } })
      );

    cash = await createAccount(companyA.id, '1000', 'Cash', 'asset');
    bank = await createAccount(companyA.id, '1001', 'Bank', 'asset');
    sales = await createAccount(companyA.id, '4000', 'Sales Revenue', 'income');
    rent = await createAccount(companyA.id, '5000', 'Rent Expense', 'expense');
    loan = await createAccount(companyA.id, '2500', 'Long Term Loan', 'liability');
    bCash = await createAccount(companyB.id, '1000', 'Cash B', 'asset');

    const createEntry = (data: {
      companyId: string;
      date: string;
      reference: string | null;
      description: string;
      lines: Array<{ accountId: string; debit: number; credit: number; description?: string }>;
    }) =>
      asCompany(data.companyId, user.id, () =>
        prisma.journalEntry.create({
          data: {
            companyId: data.companyId,
            date: new Date(`${data.date}T00:00:00.000Z`),
            reference: data.reference,
            description: data.description,
            status: 'posted',
            lines: { create: data.lines },
          },
        })
      );

    // Cash opening (Nov) aur Dec activity - dates jaanbujh kar out of order create hain.
    await createEntry({
      companyId: companyA.id,
      date: '2026-11-30',
      reference: `OPEN-${suffix}`,
      description: 'Opening cash',
      lines: [
        { accountId: cash.id, debit: 100, credit: 0 },
        { accountId: sales.id, debit: 0, credit: 100 },
      ],
    });
    await createEntry({
      companyId: companyA.id,
      date: '2026-12-03',
      reference: null,
      description: 'Cash adjustment',
      lines: [
        { accountId: cash.id, debit: 25, credit: 0 },
        { accountId: sales.id, debit: 0, credit: 25 },
      ],
    });
    await createEntry({
      companyId: companyA.id,
      date: '2026-12-01',
      reference: `MAN-RENT-${suffix}`,
      description: 'Rent paid',
      lines: [
        { accountId: rent.id, debit: 30, credit: 0 },
        { accountId: cash.id, debit: 0, credit: 30 },
      ],
    });
    await createEntry({
      companyId: companyA.id,
      date: '2026-12-02',
      reference: `INV-CASH-${suffix}`,
      description: 'Cash receipt',
      lines: [
        { accountId: cash.id, debit: 50, credit: 0, description: '=SUM(A1:A2)' },
        { accountId: sales.id, debit: 0, credit: 50 },
      ],
    });

    // Liability opening + repayment (bank ke through, cash statement untouched).
    await createEntry({
      companyId: companyA.id,
      date: '2026-11-30',
      reference: `LOAN-OPEN-${suffix}`,
      description: 'Loan received',
      lines: [
        { accountId: bank.id, debit: 200, credit: 0 },
        { accountId: loan.id, debit: 0, credit: 200 },
      ],
    });
    await createEntry({
      companyId: companyA.id,
      date: '2026-12-05',
      reference: `MAN-LOAN-${suffix}`,
      description: 'Loan repayment',
      lines: [
        { accountId: loan.id, debit: 50, credit: 0 },
        { accountId: bank.id, debit: 0, credit: 50 },
      ],
    });
  });

  afterAll(async () => {
    await prisma.journalEntry.deleteMany({
      where: { companyId: { in: [companyA.id, companyB.id] } },
    });
    await prisma.ledgerAccount.deleteMany({
      where: { companyId: { in: [companyA.id, companyB.id] } },
    });
    await cleanupTestCompanies();
    await disconnectPrisma();
  });

  it('asset account: opening + date-ordered lines + running balance + closing', async () => {
    const { filename, rows, truncated } = await asCompany(companyA.id, () =>
      buildStatementCsv(companyA.id, cash.id, query())
    );

    expect(filename).toBe(`statement_1000_${START}_${END}.csv`);
    expect(truncated).toBe(false);
    expect(rows).toEqual([
      ['Opening Balance', '', '', '', '', 100],
      ['2026-12-01', `MAN-RENT-${suffix}`, 'Rent paid', 0, 30, 70],
      ['2026-12-02', `INV-CASH-${suffix}`, '=SUM(A1:A2)', 50, 0, 120],
      ['2026-12-03', '', 'Cash adjustment', 25, 0, 145],
      ['Closing Balance', '', '', '', '', 145],
    ]);
  });

  it('liability account: running balance Cr−Dr direction me', async () => {
    const { rows } = await asCompany(companyA.id, () =>
      buildStatementCsv(companyA.id, loan.id, query())
    );

    expect(rows).toEqual([
      ['Opening Balance', '', '', '', '', 200],
      ['2026-12-05', `MAN-LOAN-${suffix}`, 'Loan repayment', 50, 0, 150],
      ['Closing Balance', '', '', '', '', 150],
    ]);
  });

  it('controller CSV: BOM, header, filename, formula-escaped description', async () => {
    const res = mockRes();

    await asCompany(companyA.id, user.id, () =>
      getStatementReport(
        {
          user: {
            id: user.id,
            companyId: companyA.id,
            roles: [{ role: { name: 'Admin', permissions: [] } }],
          },
          params: { accountId: cash.id },
          query: { startDate: START, endDate: END },
        } as any,
        res
      )
    );

    expect(res.status).not.toHaveBeenCalled();
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining(`statement_1000_${START}_${END}.csv`)
    );
    const body = res.body as string;
    expect(body.startsWith('\uFEFF')).toBe(true);
    expect(body).toContain('"Date","Reference","Description","Debit","Credit","Running Balance"');
    expect(body).toContain('"Opening Balance","","","","","100"');
    expect(body).toContain('"\'=SUM(A1:A2)"');
    expect(body).toContain('"Closing Balance","","","","","145"');
  });

  it('cross-company account → 404 Account not found', async () => {
    const res = mockRes();

    await asCompany(companyA.id, user.id, () =>
      getStatementReport(
        {
          user: {
            id: user.id,
            companyId: companyA.id,
            roles: [{ role: { name: 'Admin', permissions: [] } }],
          },
          params: { accountId: bCash.id },
          query: { startDate: START, endDate: END },
        } as any,
        res
      )
    );

    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ error: 'Account not found' });
  });
});

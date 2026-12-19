/**
 * D10-T3: Cash-flow statement - REAL Postgres par cash account resolution,
 * classification, allocation, invariants, tenant isolation aur CSV.
 */
import { getCashFlow, parseCashFlowQuery } from '../../../src/services/reports/cash-flow.service';
import { getCashFlowReport } from '../../../src/controllers/reports/cash-flow.controller';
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
const query = () => parseCashFlowQuery({ startDate: START, endDate: END });

describe('cash-flow report (real Postgres)', () => {
  let companyA: Awaited<ReturnType<typeof createTestCompany>>;
  let companyB: Awaited<ReturnType<typeof createTestCompany>>;
  let user: Awaited<ReturnType<typeof createTestUser>>;
  let cash: { id: string };
  let bank: { id: string };
  let debtor: { id: string };
  let rent: { id: string };
  let equipment: { id: string };
  let capital: { id: string };
  const suffix = uniqueSuffix();

  beforeAll(async () => {
    companyA = await createTestCompany('Cash Flow A');
    companyB = await createTestCompany('Cash Flow B');
    user = await createTestUser(companyA.id);

    const createAccount = (companyId: string, code: string, name: string, type: string) =>
      asCompany(companyId, () =>
        prisma.ledgerAccount.create({ data: { companyId, code, name, type } })
      );

    cash = await createAccount(companyA.id, '1000', 'Cash', 'asset');
    bank = await createAccount(companyA.id, '1001', 'Bank', 'asset');
    debtor = await createAccount(companyA.id, '1200', 'Sundry Debtors', 'asset');
    rent = await createAccount(companyA.id, '5000', 'Rent Expense', 'expense');
    equipment = await createAccount(companyA.id, '1500', 'Equipment', 'asset');
    capital = await createAccount(companyA.id, '3000', 'Share Capital', 'equity');
    const bCash = await createAccount(companyB.id, '1000', 'Cash B', 'asset');
    const bSales = await createAccount(companyB.id, '4000', 'Sales B', 'income');

    // Cash/bank roles mapped - resolution mapping se hota hai (fallback nahi).
    await asCompany(companyA.id, () =>
      prisma.postingAccountMapping.createMany({
        data: [
          { companyId: companyA.id, role: 'cash', ledgerAccountId: cash.id },
          { companyId: companyA.id, role: 'bank', ledgerAccountId: bank.id },
        ],
      })
    );

    const createEntry = (data: {
      companyId: string;
      date: string;
      reference: string | null;
      description: string;
      lines: Array<{ accountId: string; debit: number; credit: number }>;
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

    // Opening balance: period se pehle.
    await createEntry({
      companyId: companyA.id,
      date: '2026-11-30',
      reference: `OPEN-${suffix}`,
      description: 'Opening cash',
      lines: [
        { accountId: cash.id, debit: 100, credit: 0 },
        { accountId: debtor.id, debit: 0, credit: 100 },
      ],
    });

    await createEntry({
      companyId: companyA.id,
      date: '2026-12-02',
      reference: `INV-${suffix}`,
      description: 'Invoice receipt',
      lines: [
        { accountId: cash.id, debit: 1000, credit: 0 },
        { accountId: debtor.id, debit: 0, credit: 1000 },
      ],
    });
    await createEntry({
      companyId: companyA.id,
      date: '2026-12-03',
      reference: `MAN-${suffix}`,
      description: 'Rent payment',
      lines: [
        { accountId: rent.id, debit: 400, credit: 0 },
        { accountId: cash.id, debit: 0, credit: 400 },
      ],
    });
    await createEntry({
      companyId: companyA.id,
      date: '2026-12-04',
      reference: `MAN2-${suffix}`,
      description: 'Equipment purchase',
      lines: [
        { accountId: equipment.id, debit: 500, credit: 0 },
        { accountId: cash.id, debit: 0, credit: 500 },
      ],
    });
    await createEntry({
      companyId: companyA.id,
      date: '2026-12-05',
      reference: `CAP-${suffix}`,
      description: 'Capital contribution',
      lines: [
        { accountId: cash.id, debit: 2000, credit: 0 },
        { accountId: capital.id, debit: 0, credit: 2000 },
      ],
    });
    await createEntry({
      companyId: companyA.id,
      date: '2026-12-06',
      reference: `TRF-${suffix}`,
      description: 'Cash to bank transfer',
      lines: [
        { accountId: bank.id, debit: 300, credit: 0 },
        { accountId: cash.id, debit: 0, credit: 300 },
      ],
    });

    // Company B - tenant isolation ke liye.
    await createEntry({
      companyId: companyB.id,
      date: '2026-12-02',
      reference: `INV-B-${suffix}`,
      description: 'Company B receipt',
      lines: [
        { accountId: bCash.id, debit: 777, credit: 0 },
        { accountId: bSales.id, debit: 0, credit: 777 },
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

  it('sections classify hote hain, transfer 0 contribute karta hai, invariants hold', async () => {
    const report = await asCompany(companyA.id, () => getCashFlow(companyA.id, query()));

    expect(report.sections.operating).toMatchObject({ inflow: 1000, outflow: 400, net: 600 });
    expect(report.sections.investing).toMatchObject({ inflow: 0, outflow: 500, net: -500 });
    expect(report.sections.financing).toMatchObject({ inflow: 2000, outflow: 0, net: 2000 });
    expect(report.sections.unclassified).toMatchObject({ inflow: 0, outflow: 0, net: 0 });

    const sectionNet = Object.values(report.sections).reduce((sum, s) => sum + s.net, 0);
    expect(sectionNet).toBe(report.summary.netChange);
    expect(report.summary.openingBalance + report.summary.netChange).toBe(
      report.summary.closingBalance
    );
    expect(report.summary.totalInflow - report.summary.totalOutflow).toBe(
      report.summary.netChange
    );

    // Company B ka entry count/sections me nahi.
    expect(report.meta.entryCount).toBe(5);
  });

  it('opening/closing per cash account; summary closing = Σ account closing', async () => {
    const report = await asCompany(companyA.id, () => getCashFlow(companyA.id, query()));

    expect(report.cashAccounts).toEqual([
      { id: cash.id, code: '1000', name: 'Cash', openingBalance: 100, closingBalance: 1900 },
      { id: bank.id, code: '1001', name: 'Bank', openingBalance: 0, closingBalance: 300 },
    ]);
    expect(report.summary).toEqual({
      openingBalance: 100,
      totalInflow: 3000,
      totalOutflow: 900,
      netChange: 2100,
      closingBalance: 2200,
    });
    expect(report.summary.closingBalance).toBe(
      report.cashAccounts.reduce((sum, account) => sum + account.closingBalance, 0)
    );
  });

  it('company B ke liye cash accounts (uske apne) alag data dete hain - A ke numbers leak nahi', async () => {
    const reportB = await asCompany(companyB.id, () => getCashFlow(companyB.id, query()));

    // B ke paas koi mapping nahi, lekin code 1000 fallback cash account hai.
    expect(reportB.cashAccounts.map((account) => account.id)).not.toContain(cash.id);
    expect(reportB.meta.entryCount).toBe(1);
    expect(reportB.summary.netChange).toBe(777);

    const reportA = await asCompany(companyA.id, () => getCashFlow(companyA.id, query()));
    expect(reportA.summary.netChange).toBe(2100); // B ka 777 include nahi
  });

  it('CSV controller: BOM, header, filename aur section rows', async () => {
    const res = mockRes();

    await asCompany(companyA.id, user.id, () =>
      getCashFlowReport(
        {
          user: {
            id: user.id,
            companyId: companyA.id,
            roles: [{ role: { name: 'Admin', permissions: [] } }],
          },
          query: { startDate: START, endDate: END, format: 'csv' },
        } as any,
        res
      )
    );

    expect(res.status).not.toHaveBeenCalled();
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining(`cash-flow_${START}_${END}.csv`)
    );
    const body = res.body as string;
    expect(body.startsWith('\uFEFF')).toBe(true);
    expect(body).toContain('"Section","Account Code","Account Name","Inflow","Outflow","Net"');
    expect(body).toContain('"Operating Activities Total","","","1000","400","600"');
    expect(body).toContain('"Summary","Closing Cash Balance","","","","2200"');
  });

  it('367-day range → 400 exact message (route-level validation)', async () => {
    const res = mockRes();

    await asCompany(companyA.id, user.id, () =>
      getCashFlowReport(
        {
          user: {
            id: user.id,
            companyId: companyA.id,
            roles: [{ role: { name: 'Admin', permissions: [] } }],
          },
          query: { startDate: '2026-01-01', endDate: '2027-01-03' },
        } as any,
        res
      )
    );

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: 'Date range must not exceed 366 days' });
  });
});

/**
 * D10-T2: Day book report - REAL Postgres par tenant isolation, filters,
 * pagination, totals aur CSV.
 */
import {
  buildDayBookCsv,
  getDayBook,
  parseDayBookQuery,
} from '../../../src/services/reports/day-book.service';
import { getDayBookReport } from '../../../src/controllers/reports/day-book.controller';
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
const query = (overrides: Record<string, unknown> = {}) =>
  parseDayBookQuery({ startDate: START, endDate: END, ...overrides });

describe('day book report (real Postgres)', () => {
  let companyA: Awaited<ReturnType<typeof createTestCompany>>;
  let companyB: Awaited<ReturnType<typeof createTestCompany>>;
  let user: Awaited<ReturnType<typeof createTestUser>>;
  let cash: { id: string };
  let bank: { id: string };
  let sales: { id: string };
  let rent: { id: string };
  let bCash: { id: string };
  let bSales: { id: string };
  let e1: { id: string };
  let e2: { id: string };
  let e3: { id: string };
  let e4: { id: string };
  const suffix = uniqueSuffix();

  beforeAll(async () => {
    companyA = await createTestCompany('Day Book A');
    companyB = await createTestCompany('Day Book B');
    user = await createTestUser(companyA.id);

    const createAccount = (companyId: string, code: string, name: string, type: string) =>
      asCompany(companyId, () =>
        prisma.ledgerAccount.create({ data: { companyId, code, name, type } })
      );

    cash = await createAccount(companyA.id, '1000', 'Cash', 'asset');
    bank = await createAccount(companyA.id, '1001', 'Bank', 'asset');
    sales = await createAccount(companyA.id, '4000', 'Sales Revenue', 'income');
    rent = await createAccount(companyA.id, '5000', 'Rent Expense', 'expense');
    bCash = await createAccount(companyB.id, '1000', 'Cash B', 'asset');
    bSales = await createAccount(companyB.id, '4000', 'Sales B', 'income');

    const createEntry = (data: {
      companyId: string;
      date: string;
      createdAt: string;
      reference: string | null;
      description: string;
      status: string;
      lines: Array<{ accountId: string; debit: number; credit: number; description?: string }>;
    }) =>
      asCompany(data.companyId, user.id, () =>
        prisma.journalEntry.create({
          data: {
            companyId: data.companyId,
            date: new Date(`${data.date}T00:00:00.000Z`),
            createdAt: new Date(data.createdAt),
            reference: data.reference,
            description: data.description,
            status: data.status,
            lines: {
              create: data.lines.map((line) => ({
                accountId: line.accountId,
                debit: line.debit,
                credit: line.credit,
                description: line.description,
              })),
            },
          },
        })
      );

    e1 = await createEntry({
      companyId: companyA.id,
      date: '2026-12-01',
      createdAt: '2026-12-01T09:00:00.000Z',
      reference: `INV-${suffix}`,
      description: 'Cash sale Alpha',
      status: 'posted',
      lines: [
        { accountId: cash.id, debit: 1000, credit: 0, description: '=SUM(A1:A2)' },
        { accountId: sales.id, debit: 0, credit: 1000 },
      ],
    });
    e2 = await createEntry({
      companyId: companyA.id,
      date: '2026-12-02',
      createdAt: '2026-12-02T09:00:00.000Z',
      reference: `MAN-${suffix}`,
      description: 'Rent paid',
      status: 'posted',
      lines: [
        { accountId: rent.id, debit: 400, credit: 0 },
        { accountId: cash.id, debit: 0, credit: 400 },
      ],
    });
    e3 = await createEntry({
      companyId: companyA.id,
      date: '2026-12-02',
      createdAt: '2026-12-02T10:00:00.000Z',
      reference: null,
      description: 'Zeta adjustment',
      status: 'posted',
      lines: [
        { accountId: bank.id, debit: 50, credit: 0 },
        { accountId: sales.id, debit: 0, credit: 50 },
      ],
    });
    e4 = await createEntry({
      companyId: companyA.id,
      date: '2026-12-03',
      createdAt: '2026-12-03T09:00:00.000Z',
      reference: `DRF-${suffix}`,
      description: 'Draft entry',
      status: 'draft',
      lines: [
        { accountId: cash.id, debit: 999, credit: 0 },
        { accountId: sales.id, debit: 0, credit: 999 },
      ],
    });
    // Range se bahar - kabhi appear nahi hona chahiye.
    await createEntry({
      companyId: companyA.id,
      date: '2026-11-30',
      createdAt: '2026-11-30T09:00:00.000Z',
      reference: `OLD-${suffix}`,
      description: 'Outside range',
      status: 'posted',
      lines: [
        { accountId: cash.id, debit: 7, credit: 0 },
        { accountId: sales.id, debit: 0, credit: 7 },
      ],
    });
    // Company B - tenant isolation ke liye.
    await createEntry({
      companyId: companyB.id,
      date: '2026-12-01',
      createdAt: '2026-12-01T09:00:00.000Z',
      reference: `INV-B-${suffix}`,
      description: 'Company B entry',
      status: 'posted',
      lines: [
        { accountId: bCash.id, debit: 777, credit: 0 },
        { accountId: bSales.id, debit: 0, credit: 777 },
      ],
    });
  });

  afterAll(async () => {
    // JournalEntryLine.account FK RESTRICT hai - pehle entries (lines cascade) hatao.
    await prisma.journalEntry.deleteMany({
      where: { companyId: { in: [companyA.id, companyB.id] } },
    });
    await prisma.ledgerAccount.deleteMany({
      where: { companyId: { in: [companyA.id, companyB.id] } },
    });
    await cleanupTestCompanies();
    await disconnectPrisma();
  });

  it('default posted + range + tenant isolation, totals range ke hain', async () => {
    const report = await getDayBook(companyA.id, query());

    expect(report.entries.map((entry) => entry.id)).toEqual([e1.id, e2.id, e3.id]);
    expect(report.totals).toEqual({
      debit: 1450,
      credit: 1450,
      entryCount: 3,
      lineCount: 6,
    });
    expect(report.pagination).toEqual({ page: 1, limit: 50, total: 3, totalPages: 1 });
  });

  it('draft default me excluded, status=all me included, status=draft sirf draft', async () => {
    const all = await getDayBook(companyA.id, query({ status: 'all' }));
    expect(all.entries.map((entry) => entry.id)).toEqual([e1.id, e2.id, e3.id, e4.id]);

    const drafts = await getDayBook(companyA.id, query({ status: 'draft' }));
    expect(drafts.entries.map((entry) => entry.id)).toEqual([e4.id]);
  });

  it('search case-insensitive reference OR description par match karta hai', async () => {
    const byDescription = await getDayBook(companyA.id, query({ search: 'ZETA' }));
    expect(byDescription.entries.map((entry) => entry.id)).toEqual([e3.id]);

    const byReference = await getDayBook(companyA.id, query({ search: `inv-${suffix}`.toLowerCase() }));
    expect(byReference.entries.map((entry) => entry.id)).toEqual([e1.id]);
  });

  it('accountId filter lines aur totals dono ko narrow karta hai', async () => {
    const report = await getDayBook(companyA.id, query({ accountId: cash.id }));

    expect(report.entries.map((entry) => entry.id)).toEqual([e1.id, e2.id]);
    expect(report.entries[0].lines.map((line) => line.accountId)).toEqual([cash.id]);
    expect(report.entries[1].lines.map((line) => line.accountId)).toEqual([cash.id]);
    expect(report.totals).toEqual({
      debit: 1000,
      credit: 400,
      entryCount: 2,
      lineCount: 2,
    });

    // Dusri company ka account A ke results me kuch nahi laata (404 nahi, empty).
    const crossTenant = await getDayBook(companyA.id, query({ accountId: bCash.id }));
    expect(crossTenant.entries).toEqual([]);
    expect(crossTenant.totals.entryCount).toBe(0);
  });

  it('pagination: date asc order, totals har page par same, last page ke baad empty', async () => {
    const page1 = await getDayBook(companyA.id, query({ limit: '1', page: '1' }));
    const page2 = await getDayBook(companyA.id, query({ limit: '1', page: '2' }));
    const page3 = await getDayBook(companyA.id, query({ limit: '1', page: '3' }));
    const page4 = await getDayBook(companyA.id, query({ limit: '1', page: '4' }));

    expect(page1.entries.map((entry) => entry.id)).toEqual([e1.id]);
    expect(page2.entries.map((entry) => entry.id)).toEqual([e2.id]);
    expect(page3.entries.map((entry) => entry.id)).toEqual([e3.id]);
    expect(page4.entries).toEqual([]);
    expect(page4.pagination).toEqual({ page: 4, limit: 1, total: 3, totalPages: 3 });

    for (const page of [page1, page2, page3, page4]) {
      expect(page.totals).toEqual({ debit: 1450, credit: 1450, entryCount: 3, lineCount: 6 });
    }
  });

  it('CSV: exact header jaisa data, entry order, filename', async () => {
    const { filename, rows } = await buildDayBookCsv(companyA.id, query());

    expect(filename).toBe('day-book_2026-12-01_2026-12-31.csv');
    expect(rows).toHaveLength(6);
    expect(rows[0]).toEqual([
      '2026-12-01',
      e1.id,
      `INV-${suffix}`,
      'Cash sale Alpha',
      'posted',
      '1000',
      'Cash',
      '=SUM(A1:A2)',
      1000,
      0,
    ]);
    // Entry order date asc: e1 lines, phir e2, phir e3.
    expect(rows[2][1]).toBe(e2.id);
    expect(rows[4][1]).toBe(e3.id);

    const controllerRes = mockRes();
    await getDayBookReport(
      {
        user: {
          id: user.id,
          companyId: companyA.id,
          roles: [{ role: { name: 'Admin', permissions: [] } }],
        },
        query: { startDate: START, endDate: END, format: 'csv' },
      } as any,
      controllerRes
    );

    expect(controllerRes.status).not.toHaveBeenCalled();
    expect(controllerRes.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
    const body = controllerRes.body as string;
    expect(body.startsWith('\uFEFF')).toBe(true);
    expect(body).toContain('"\'=SUM(A1:A2)"');
  });

  it('empty range: empty entries, zero totals, CSV header-only input', async () => {
    const emptyQuery = parseDayBookQuery({ startDate: '2025-01-01', endDate: '2025-01-31' });

    const report = await getDayBook(companyA.id, emptyQuery);
    expect(report.entries).toEqual([]);
    expect(report.totals).toEqual({ debit: 0, credit: 0, entryCount: 0, lineCount: 0 });

    const csv = await buildDayBookCsv(companyA.id, emptyQuery);
    expect(csv.rows).toEqual([]);
  });
});

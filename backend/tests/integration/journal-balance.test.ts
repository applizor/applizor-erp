/**
 * Journal entry posting ka REAL Postgres par test:
 *  - balanced entry => LedgerAccount balances update
 *  - unbalanced entry => throw
 *  - manual entry par system reference (INV-) => controller-level 400
 *  - update me reference ko system prefix banana => reject
 */
import accountingService from '../../src/services/accounting.service';
import { createManualEntry, updateManualEntry } from '../../src/controllers/accounting.controller';
import {
  asCompany,
  cleanupTestCompanies,
  createTestCompany,
  createTestUser,
  disconnectPrisma,
  prisma,
  uniqueSuffix,
} from './helpers';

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
  return res;
};

describe('journal posting + balance updates (real Postgres)', () => {
  let company: Awaited<ReturnType<typeof createTestCompany>>;
  let user: Awaited<ReturnType<typeof createTestUser>>;
  let cash: { id: string };
  let sales: { id: string };

  beforeAll(async () => {
    company = await createTestCompany('Journal Co');
    user = await createTestUser(company.id);

    cash = await asCompany(company.id, () =>
      prisma.ledgerAccount.create({
        data: { companyId: company.id, code: '1000', name: 'Cash', type: 'asset' },
      })
    );
    sales = await asCompany(company.id, () =>
      prisma.ledgerAccount.create({
        data: { companyId: company.id, code: '4000', name: 'Sales Revenue', type: 'income' },
      })
    );
  });

  afterAll(async () => {
    // JournalEntryLine.account FK RESTRICT hai - pehle entries (lines cascade) hatao.
    await prisma.journalEntry.deleteMany({ where: { companyId: company.id } });
    await prisma.ledgerAccount.deleteMany({ where: { companyId: company.id } });
    await cleanupTestCompanies();
    await disconnectPrisma();
  });

  it('balanced entry post hone par ledger balances update hote hain', async () => {
    await asCompany(company.id, user.id, () =>
      accountingService.createJournalEntry(
        company.id,
        new Date('2026-12-01'),
        'Cash sale',
        `MAN-${uniqueSuffix()}`,
        [
          { accountId: cash.id, debit: 1000, credit: 0 },
          { accountId: sales.id, debit: 0, credit: 1000 },
        ],
        true,
        user.id
      )
    );

    const cashAfter = await prisma.ledgerAccount.findUnique({ where: { id: cash.id } });
    const salesAfter = await prisma.ledgerAccount.findUnique({ where: { id: sales.id } });

    expect(Number(cashAfter?.balance)).toBe(1000); // asset: debit - credit
    expect(Number(salesAfter?.balance)).toBe(1000); // income: credit - debit
  });

  it('unbalanced entry throw karti hai aur balances nahi badalte', async () => {
    const cashBefore = Number(
      (await prisma.ledgerAccount.findUnique({ where: { id: cash.id } }))?.balance
    );

    await expect(
      asCompany(company.id, () =>
        accountingService.createJournalEntry(
          company.id,
          new Date('2026-12-02'),
          'Unbalanced',
          null,
          [
            { accountId: cash.id, debit: 100, credit: 0 },
            { accountId: sales.id, debit: 0, credit: 50 },
          ],
          true
        )
      )
    ).rejects.toThrow(/Unbalanced Journal Entry/);

    const cashAfter = Number(
      (await prisma.ledgerAccount.findUnique({ where: { id: cash.id } }))?.balance
    );
    expect(cashAfter).toBe(cashBefore);
  });

  it('controller manual entry par system reference (INV-) reject karta hai', async () => {
    const systemRef = `INV-${uniqueSuffix()}`;
    const req: any = {
      user: {
        id: user.id,
        companyId: company.id,
        roles: [{ role: { name: 'Admin', permissions: [] } }],
      },
      body: {
        date: '2026-12-03',
        description: 'Manual entry with system ref',
        reference: systemRef,
        lines: [
          { accountId: cash.id, debit: 10, credit: 0 },
          { accountId: sales.id, debit: 0, credit: 10 },
        ],
      },
    };
    const res = mockRes();

    await asCompany(company.id, user.id, () => createManualEntry(req, res));

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      error: 'System-generated references cannot be used for manual entries',
    });

    const created = await prisma.journalEntry.count({
      where: { companyId: company.id, reference: systemRef },
    });
    expect(created).toBe(0);
  });

  it('existing entry ka reference system prefix me badalna reject hota hai', async () => {
    const manualRef = `MAN-${uniqueSuffix()}`;
    const entry = await asCompany(company.id, user.id, () =>
      accountingService.createJournalEntry(
        company.id,
        new Date('2026-12-04'),
        'Manual entry',
        manualRef,
        [
          { accountId: cash.id, debit: 25, credit: 0 },
          { accountId: sales.id, debit: 0, credit: 25 },
        ],
        true,
        user.id
      )
    );

    const req: any = {
      user: {
        id: user.id,
        companyId: company.id,
        roles: [{ role: { name: 'Admin', permissions: [] } }],
      },
      params: { id: entry.id },
      body: {
        date: '2026-12-04',
        description: 'Manual entry',
        reference: `INV-${uniqueSuffix()}`,
        lines: [
          { accountId: cash.id, debit: 25, credit: 0 },
          { accountId: sales.id, debit: 0, credit: 25 },
        ],
      },
    };
    const res = mockRes();

    await asCompany(company.id, user.id, () => updateManualEntry(req, res));

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.body).toEqual({ error: 'Cannot change reference to a system-generated reference' });

    const unchanged = await prisma.journalEntry.findUnique({ where: { id: entry.id } });
    expect(unchanged?.reference).toBe(manualRef);
  });
});

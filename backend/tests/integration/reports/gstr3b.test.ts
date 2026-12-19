/**
 * D10-T5: GSTR-3B summary - REAL Postgres par GSTR-1 invoice data, credit notes,
 * ITC input accounts, tenant isolation aur CSV.
 */
import { getGstr3b, parseGstr3bQuery } from '../../../src/services/reports/gstr3b.service';
import { getGstr3bReport } from '../../../src/controllers/reports/gstr3b.controller';
import {
  getGstr1Data,
  getGstSummary,
} from '../../../src/services/accounting.service';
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
const startDate = new Date(`${START}T00:00:00.000Z`);
const endDate = new Date(`${END}T00:00:00.000Z`);
const query = () => parseGstr3bQuery({ startDate: START, endDate: END });
const suffix = uniqueSuffix();

const createGstAccount = (companyId: string, code: string, name: string, type: string) =>
  asCompany(companyId, () =>
    prisma.ledgerAccount.create({ data: { companyId, code, name, type } })
  );

const createGstLine = (
  companyId: string,
  gstAccountId: string,
  otherAccountId: string,
  amount: number,
  date: string,
  reference: string
) =>
  asCompany(companyId, () =>
    prisma.journalEntry.create({
      data: {
        companyId,
        date: new Date(`${date}T00:00:00.000Z`),
        reference,
        description: 'ITC entry',
        status: 'posted',
        lines: {
          create: [
            { accountId: gstAccountId, debit: amount, credit: 0 },
            { accountId: otherAccountId, debit: 0, credit: amount },
          ],
        },
      },
    })
  );

const createInvoice = async (data: {
  companyId: string;
  clientId: string;
  invoiceNumber: string;
  subtotal: number;
  taxes: Array<{ taxRateId: string; name: string; percentage: number; amount: number }>;
  date?: string;
}) =>
  asCompany(data.companyId, () =>
    prisma.invoice.create({
      data: {
        companyId: data.companyId,
        clientId: data.clientId,
        invoiceNumber: data.invoiceNumber,
        invoiceDate: new Date(`${data.date ?? '2026-12-10'}T00:00:00.000Z`),
        dueDate: new Date(`${data.date ?? '2026-12-10'}T00:00:00.000Z`),
        status: 'sent',
        subtotal: data.subtotal,
        tax: data.taxes.reduce((sum, tax) => sum + tax.amount, 0),
        total: data.subtotal + data.taxes.reduce((sum, tax) => sum + tax.amount, 0),
        items: {
          create: [
            {
              description: 'Consulting',
              quantity: 1,
              rate: data.subtotal,
              amount: data.subtotal,
              appliedTaxes: {
                create: data.taxes.map((tax) => ({
                  taxRateId: tax.taxRateId,
                  name: tax.name,
                  percentage: tax.percentage,
                  amount: tax.amount,
                })),
              },
            },
          ],
        },
      },
    })
  );

describe('GSTR-3B summary (real Postgres)', () => {
  let companyA: Awaited<ReturnType<typeof createTestCompany>>;
  let companyB: Awaited<ReturnType<typeof createTestCompany>>;
  let user: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    companyA = await createTestCompany('GSTR3B A');
    companyB = await createTestCompany('GSTR3B B');
    user = await createTestUser(companyA.id);

    await prisma.company.update({
      where: { id: companyA.id },
      data: { gstin: '27ABCDE1234F1Z5' },
    });

    const cgstRate = await asCompany(companyA.id, () =>
      prisma.taxRate.create({ data: { companyId: companyA.id, name: 'CGST 9', percentage: 9 } })
    );
    const sgstRate = await asCompany(companyA.id, () =>
      prisma.taxRate.create({ data: { companyId: companyA.id, name: 'SGST 9', percentage: 9 } })
    );
    const igstRate = await asCompany(companyA.id, () =>
      prisma.taxRate.create({ data: { companyId: companyA.id, name: 'IGST 18', percentage: 18 } })
    );
    const bTaxRate = await asCompany(companyB.id, () =>
      prisma.taxRate.create({ data: { companyId: companyB.id, name: 'CGST 9', percentage: 9 } })
    );

    const clientA = await asCompany(companyA.id, () =>
      prisma.client.create({
        data: { companyId: companyA.id, name: 'Client A', gstin: '27AAAAA0000A1Z5' },
      })
    );
    const clientB = await asCompany(companyB.id, () =>
      prisma.client.create({
        data: { companyId: companyB.id, name: 'Client B', gstin: '27BBBBB0000B1Z5' },
      })
    );

    // A: ek sent invoice - taxable 1000, CGST 90, SGST 90, IGST 45.
    await createInvoice({
      companyId: companyA.id,
      clientId: clientA.id,
      invoiceNumber: `INV-${suffix}`,
      subtotal: 1000,
      taxes: [
        { taxRateId: cgstRate.id, name: 'CGST', percentage: 9, amount: 90 },
        { taxRateId: sgstRate.id, name: 'SGST', percentage: 9, amount: 90 },
        { taxRateId: igstRate.id, name: 'IGST', percentage: 18, amount: 45 },
      ],
    });
    // B: sent invoice - A ke report me kabhi nahi.
    await createInvoice({
      companyId: companyB.id,
      clientId: clientB.id,
      invoiceNumber: `INV-B-${suffix}`,
      subtotal: 500,
      taxes: [{ taxRateId: bTaxRate.id, name: 'CGST', percentage: 9, amount: 45 }],
    });

    // A: applied credit note - taxable 200, CGST 18, SGST 18, IGST 9.
    await asCompany(companyA.id, () =>
      prisma.creditNote.create({
        data: {
          companyId: companyA.id,
          clientId: clientA.id,
          creditNoteNumber: `CN-${suffix}`,
          creditNoteDate: new Date('2026-12-15T00:00:00.000Z'),
          reason: 'Sales return',
          status: 'applied',
          amount: 200,
          taxAmount: 45,
          totalAmount: 245,
          taxBreakup: [
            { name: 'CGST', amount: 18 },
            { name: 'SGST', amount: 18 },
            { name: 'IGST', amount: 9 },
          ],
        },
      })
    );

    // ITC input accounts: A CGST 30 / SGST 25 / IGST 10, B CGST 99.
    const inputCgstA = await createGstAccount(companyA.id, '1300', 'Input CGST', 'asset');
    const inputSgstA = await createGstAccount(companyA.id, '1301', 'Input SGST', 'asset');
    const inputIgstA = await createGstAccount(companyA.id, '1302', 'Input IGST', 'asset');
    const creditorA = await createGstAccount(companyA.id, '2000', 'Sundry Creditors', 'liability');
    const inputCgstB = await createGstAccount(companyB.id, '1300', 'Input CGST', 'asset');
    const creditorB = await createGstAccount(companyB.id, '2000', 'Sundry Creditors', 'liability');

    await createGstLine(companyA.id, inputCgstA.id, creditorA.id, 30, '2026-12-05', `ITC1-${suffix}`);
    await createGstLine(companyA.id, inputSgstA.id, creditorA.id, 25, '2026-12-06', `ITC2-${suffix}`);
    await createGstLine(companyA.id, inputIgstA.id, creditorA.id, 10, '2026-12-07', `ITC3-${suffix}`);
    await createGstLine(companyB.id, inputCgstB.id, creditorB.id, 99, '2026-12-05', `ITC-B-${suffix}`);
  });

  afterAll(async () => {
    const companyIds = [companyA.id, companyB.id];
    await prisma.creditNote.deleteMany({ where: { companyId: { in: companyIds } } });
    await prisma.invoice.deleteMany({ where: { companyId: { in: companyIds } } });
    await prisma.journalEntry.deleteMany({ where: { companyId: { in: companyIds } } });
    await prisma.ledgerAccount.deleteMany({ where: { companyId: { in: companyIds } } });
    await prisma.client.deleteMany({ where: { companyId: { in: companyIds } } });
    await prisma.taxRate.deleteMany({ where: { companyId: { in: companyIds } } });
    await cleanupTestCompanies();
    await disconnectPrisma();
  });

  it('JSON values underlying getGstr1Data/getGstSummary se match karte hain', async () => {
    const report = await asCompany(companyA.id, () => getGstr3b(companyA.id, query()));
    const gstr1 = await asCompany(companyA.id, () => getGstr1Data(companyA.id, startDate, endDate));
    const gstSummary = await asCompany(companyA.id, () =>
      getGstSummary(companyA.id, startDate, endDate)
    );

    expect(report.outward).toEqual({
      invoiceCount: gstr1.summary.invoiceCount,
      taxableValue: gstr1.summary.taxableValue,
      cgst: gstr1.summary.cgst,
      sgst: gstr1.summary.sgst,
      igst: gstr1.summary.igst,
    });
    expect(report.creditNotes).toEqual({
      count: gstr1.summary.creditNoteCount,
      taxableValue: gstr1.summary.creditNoteTaxableValue,
      cgst: gstr1.summary.creditNoteCgst,
      sgst: gstr1.summary.creditNoteSgst,
      igst: gstr1.summary.creditNoteIgst,
    });
    expect(report.itc).toEqual({
      cgst: gstSummary.summary.CGST.input,
      sgst: gstSummary.summary.SGST.input,
      igst: gstSummary.summary.IGST.input,
    });

    // Exact fixture numbers (company B ka data leak nahi hua).
    expect(report.outward).toEqual({
      invoiceCount: 1,
      taxableValue: 1000,
      cgst: 90,
      sgst: 90,
      igst: 45,
    });
    expect(report.creditNotes).toEqual({
      count: 1,
      taxableValue: 200,
      cgst: 18,
      sgst: 18,
      igst: 9,
    });
    expect(report.itc).toEqual({ cgst: 30, sgst: 25, igst: 10 });
    expect(report.netOutward).toEqual({ cgst: 72, sgst: 72, igst: 36 });
    expect(report.netPayable).toEqual({ cgst: 42, sgst: 47, igst: 26 });
    expect(report.gstin).toBe('27ABCDE1234F1Z5');
    expect(report.companyName).toBe(companyA.name);
    expect(report.note).toBe('Summary aid only - not a filing-ready GSTR-3B return.');
  });

  it('CSV controller: BOM, exact rows, GSTR3B_<MMYYYY>.csv filename', async () => {
    const res = mockRes();

    await asCompany(companyA.id, user.id, () =>
      getGstr3bReport(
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
      expect.stringContaining('GSTR3B_122026.csv')
    );
    const body = res.body as string;
    expect(body.startsWith('\uFEFF')).toBe(true);
    expect(body.replace('\uFEFF', '').split('\n').slice(0, 6)).toEqual([
      '"Section","Particulars","Taxable Value","CGST","SGST","IGST"',
      '"3.1(a)","Outward taxable supplies (invoices)","1000","90","90","45"',
      '"3.1(a)","Less: Credit notes","-200","-18","-18","-9"',
      '"3.1(a)","Net outward supplies","800","72","72","36"',
      '"4(A)(5)","ITC availed","","30","25","10"',
      '"5","Net tax payable (no cross-utilization)","","42","47","26"',
    ]);
    expect(body.split('\n')[6]).toBe(
      '"Meta","Summary aid only - not a filing-ready GSTR-3B return.","","","",""'
    );
  });

  it('cross-company data report me nahi aata (tenant isolation)', async () => {
    const reportB = await asCompany(companyB.id, () => getGstr3b(companyB.id, query()));

    expect(reportB.outward.taxableValue).toBe(500);
    expect(reportB.outward.cgst).toBe(45);
    expect(reportB.itc.cgst).toBe(99);

    const reportA = await asCompany(companyA.id, () => getGstr3b(companyA.id, query()));
    expect(reportA.outward.taxableValue).toBe(1000);
    expect(reportA.itc.cgst).toBe(30);
  });

  it('403 without Accounting.read aur 400 invalid date range', async () => {
    const forbidden = mockRes();
    await getGstr3bReport(
      { user: { companyId: companyA.id, roles: [] }, query: { startDate: START, endDate: END } } as any,
      forbidden
    );
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.body).toEqual({ error: 'Access denied' });

    const invalid = mockRes();
    await asCompany(companyA.id, () =>
      getGstr3bReport(
        {
          user: {
            companyId: companyA.id,
            roles: [{ role: { name: 'Admin', permissions: [] } }],
          },
          query: { startDate: '2026-01-01', endDate: '2027-01-03' },
        } as any,
        invalid
      )
    );
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toEqual({ error: 'Date range must not exceed 366 days' });
  });
});

/**
 * D8-B7: Quotation ↔ Deal linkage aur invoice conversion ka client resolution.
 *
 * Real Postgres par:
 *  - create dealId persist karta hai; dusri company ka deal 400 Invalid deal
 *  - list dealId filter, detail deal {id,name} include, duplicate dealId copy
 *  - invoice conversion deal.clientId use karta hai (lead self-heal se pehle)
 *  - deal ke paas client nahi to existing 400 message
 */
import {
  createQuotation,
  duplicateQuotation,
  getQuotation,
  getQuotations,
} from '../../../src/controllers/quotation.controller';
import { InvoiceService } from '../../../src/services/invoice.service';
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
  return res;
};

const caller = (user: any, companyId: string, extra: any = {}) =>
  ({
    user: {
      id: user.id,
      companyId,
      roles: [{ role: { name: 'Admin', permissions: [] } }],
    },
    userId: user.id,
    params: {},
    query: {},
    headers: {},
    socket: {},
    ...extra,
  }) as any;

describe('D8-B7 quotation ↔ deal linkage (real Postgres)', () => {
  let companyA: any;
  let companyB: any;
  let userA: any;
  let clientA: any;
  let dealA: any;
  let dealB: any;
  let quotationWithDeal: any;

  const createQuotationFor = async (companyId: string, user: any, body: any) => {
    const res = mockRes();
    const req = caller(user, companyId, {
      body: {
        title: `Quotation ${uniqueSuffix()}`,
        validUntil: '2027-01-31',
        items: [{ description: 'Consulting', quantity: 1, unitPrice: 1000 }],
        ...body,
      },
    });
    await asCompany(companyId, () => createQuotation(req, res));
    return res;
  };

  const createBareQuotation = async (data: any) =>
    asCompany(companyA.id, () =>
      prisma.quotation.create({
        data: {
          companyId: companyA.id,
          createdBy: userA.id,
          title: 'Deal-linked quotation',
          quotationNumber: `QUO-${uniqueSuffix()}`,
          quotationDate: new Date(),
          validUntil: new Date('2027-01-31'),
          subtotal: 1000,
          tax: 0,
          discount: 0,
          total: 1000,
          currency: 'INR',
          items: {
            create: [{ description: 'Consulting', quantity: 1, unitPrice: 1000, total: 1000 }],
          },
          ...data,
        },
      })
    );

  beforeAll(async () => {
    companyA = await createTestCompany('Quotation Deal Co A');
    companyB = await createTestCompany('Quotation Deal Co B');
    // Company default USD hai; INR records se conversion trigger na ho.
    await prisma.company.update({ where: { id: companyA.id }, data: { currency: 'INR' } });
    userA = await createTestUser(companyA.id);

    clientA = await asCompany(companyA.id, () =>
      prisma.client.create({ data: { companyId: companyA.id, name: 'Acme Client' } })
    );
    dealA = await asCompany(companyA.id, () =>
      prisma.deal.create({
        data: { companyId: companyA.id, name: 'Acme ERP rollout', clientId: clientA.id },
      })
    );
    dealB = await asCompany(companyB.id, () =>
      prisma.deal.create({ data: { companyId: companyB.id, name: 'Other tenant deal' } })
    );

    const created = await createQuotationFor(companyA.id, userA, {
      dealId: dealA.id,
      clientId: clientA.id,
    });
    quotationWithDeal = created.body?.quotation;
  });

  afterAll(async () => {
    await cleanupTestCompanies();
    await disconnectPrisma();
  });

  it('create dealId persist karta hai', async () => {
    expect(quotationWithDeal).toBeDefined();
    expect(quotationWithDeal.dealId).toBe(dealA.id);
  });

  it('dusri company ka dealId 400 Invalid deal deta hai', async () => {
    const res = await createQuotationFor(companyA.id, userA, { dealId: dealB.id });

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid deal' });

    const count = await prisma.quotation.count({
      where: { companyId: companyA.id, dealId: dealB.id },
    });
    expect(count).toBe(0);
  });

  it('list dealId se filter hota hai', async () => {
    const other = await createQuotationFor(companyA.id, userA, {});
    expect(other.statusCode).toBe(201);

    const res = mockRes();
    const req = caller(userA, companyA.id, { query: { dealId: dealA.id } });
    await asCompany(companyA.id, () => getQuotations(req, res));

    expect(res.statusCode).toBe(200);
    expect(res.body.quotations).toHaveLength(1);
    expect(res.body.quotations[0].dealId).toBe(dealA.id);
  });

  it('detail deal {id,name} include karta hai', async () => {
    const res = mockRes();
    const req = caller(userA, companyA.id, { params: { id: quotationWithDeal.id } });
    await asCompany(companyA.id, () => getQuotation(req, res));

    expect(res.statusCode).toBe(200);
    expect(res.body.quotation.deal).toEqual({ id: dealA.id, name: 'Acme ERP rollout' });
  });

  it('duplicate dealId copy karta hai', async () => {
    const res = mockRes();
    const req = caller(userA, companyA.id, { params: { id: quotationWithDeal.id } });
    await asCompany(companyA.id, () => duplicateQuotation(req, res));

    expect(res.statusCode).toBe(201);
    expect(res.body.quotation.dealId).toBe(dealA.id);
  });

  it('invoice conversion deal.clientId use karta hai aur quotation self-heal karta hai', async () => {
    const quotation = await createBareQuotation({ dealId: dealA.id, clientId: null });

    const invoice = await asCompany(companyA.id, () =>
      InvoiceService.convertQuotationToInvoice(quotation.id, companyA.id)
    );

    expect(invoice.clientId).toBe(clientA.id);
    const healed = await prisma.quotation.findFirst({ where: { id: quotation.id } });
    expect(healed?.clientId).toBe(clientA.id);
  });

  it('deal ke paas client nahi to existing 400 message milta hai', async () => {
    const lonelyDeal = await asCompany(companyA.id, () =>
      prisma.deal.create({ data: { companyId: companyA.id, name: 'No client deal' } })
    );
    const quotation = await createBareQuotation({ dealId: lonelyDeal.id, clientId: null });

    await expect(
      asCompany(companyA.id, () =>
        InvoiceService.convertQuotationToInvoice(quotation.id, companyA.id)
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Quotation has no client. Convert the linked lead to a client first.',
    });
  });
});

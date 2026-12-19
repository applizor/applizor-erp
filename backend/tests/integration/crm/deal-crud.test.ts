/**
 * D8-B2: Deal CRUD - REAL Postgres par.
 *
 * §3.1 rows 1,2,5,6,8: create/list/get/update/delete; tenant scoping,
 * pagination, cross-tenant 404, linked-quotation 409, stage/leadId rejection.
 * Controllers directly call hote hain (reports integration suites ki tarah)
 * real extended Prisma client ke saath.
 */
import {
  createDeal,
  deleteDeal,
  getDeal,
  getDeals,
  updateDeal,
} from '@/controllers/deal.controller';
import { asCompany, disconnectPrisma, prisma, uniqueSuffix } from '../helpers';
import { cleanupFactories, companyFactory, userFactory } from '../factories';

const resMock = () => {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

const reqFor = (user: any, overrides: Record<string, any> = {}) =>
  ({ user, userId: user.id, params: {}, query: {}, body: {}, ...overrides } as any);

const userWithDealPermissions = (
  id: string,
  companyId: string,
  levels: Partial<Record<'createLevel' | 'readLevel' | 'updateLevel' | 'deleteLevel', string>> = {}
) => ({
  id,
  companyId,
  roles: [
    {
      role: {
        name: 'Sales Manager',
        permissions: [
          { module: 'Deal', createLevel: 'all', readLevel: 'all', updateLevel: 'all', deleteLevel: 'all', ...levels },
        ],
      },
    },
  ],
});

/** Controller ko tenant context me chalao (real request middleware jaisa). */
const run = async (handler: any, req: any) => {
  const res = resMock();
  await asCompany(req.user.companyId, req.userId, () => handler(req, res));
  return res;
};

const statusOf = (res: any): number => res.status.mock.calls[0]?.[0] ?? 200;
const bodyOf = (res: any): any => res.json.mock.calls[0]?.[0];

describe('deal CRUD (real Postgres)', () => {
  let companyA: Awaited<ReturnType<typeof companyFactory>>;
  let companyB: Awaited<ReturnType<typeof companyFactory>>;
  let userA: Awaited<ReturnType<typeof userFactory>>;
  let userB: Awaited<ReturnType<typeof userFactory>>;
  let clientA: any;
  let clientB: any;
  let leadA: any;
  let leadB: any;

  const createDealRow = (companyId: string, userId: string, overrides: Record<string, any> = {}) =>
    asCompany(companyId, userId, () =>
      prisma.deal.create({
        data: {
          companyId,
          name: `Deal ${uniqueSuffix()}`,
          ownerId: userId,
          createdById: userId,
          ...overrides,
        },
      })
    );

  beforeAll(async () => {
    companyA = await companyFactory({ name: `Deal Co A ${uniqueSuffix()}` });
    companyB = await companyFactory({ name: `Deal Co B ${uniqueSuffix()}` });
    userA = await userFactory({ companyId: companyA.id });
    userB = await userFactory({ companyId: companyB.id });

    clientA = await asCompany(companyA.id, () =>
      prisma.client.create({ data: { companyId: companyA.id, name: `Client A ${uniqueSuffix()}` } })
    );
    clientB = await asCompany(companyB.id, () =>
      prisma.client.create({ data: { companyId: companyB.id, name: `Client B ${uniqueSuffix()}` } })
    );
    leadA = await asCompany(companyA.id, () =>
      prisma.lead.create({ data: { companyId: companyA.id, name: `Lead A ${uniqueSuffix()}` } })
    );
    leadB = await asCompany(companyB.id, () =>
      prisma.lead.create({ data: { companyId: companyB.id, name: `Lead B ${uniqueSuffix()}` } })
    );
  });

  afterAll(async () => {
    await cleanupFactories();
    await disconnectPrisma();
  });

  it('auth guards: 401 without user, 400 without company, 403 without Deal permission', async () => {
    let res = await run(getDeals, reqFor({ id: userA.id, companyId: companyA.id, roles: [] }, { userId: undefined }));
    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error).toBe('Unauthorized');

    res = await run(getDeals, reqFor({ id: userA.id, companyId: null, roles: [] }));
    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error).toBe('User must belong to a company');

    res = await run(getDeals, reqFor({ id: userA.id, companyId: companyA.id, roles: [] }));
    expect(statusOf(res)).toBe(403);
    expect(bodyOf(res).error).toBe('Access denied: No read rights for Deal');
  });

  it('create: 201, qualification default, owner defaults to caller, stage/unknown body fields ignored', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const res = await run(
      createDeal,
      reqFor(user, {
        body: {
          name: '  Acme ERP rollout  ',
          value: '150000.005',
          clientId: clientA.id,
          stage: 'won',
          hacker: true,
        },
      })
    );

    expect(statusOf(res)).toBe(201);
    expect(bodyOf(res).message).toBe('Deal created successfully');
    const deal = bodyOf(res).deal;
    expect(deal.name).toBe('Acme ERP rollout');
    expect(deal.stage).toBe('qualification');
    expect(deal.ownerId).toBe(userA.id);
    expect(deal.createdById).toBe(userA.id);
    expect(deal.companyId).toBe(companyA.id);
    expect(deal.clientId).toBe(clientA.id);
    expect(deal.value.toString()).toBe('150000.01'); // HALF_UP 2dp
    expect(deal.currency).toBe('INR');
    expect(deal.priority).toBe('medium');

    const persisted = await asCompany(companyA.id, () =>
      prisma.deal.findUnique({ where: { id: deal.id } })
    );
    expect(persisted?.stage).toBe('qualification');
  });

  it('create: field validation aur cross-tenant relations -> 400 exact messages', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const createDealWith = (extra: Record<string, any>) =>
      run(createDeal, reqFor(user, { body: { name: 'X', ...extra } }));

    let res = await run(createDeal, reqFor(user, { body: {} }));
    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error).toBe('Deal name is required');

    res = await run(createDeal, reqFor(user, { body: { name: 'x'.repeat(201) } }));
    expect(bodyOf(res).error).toBe('Deal name must be 200 characters or less');

    res = await run(createDeal, reqFor(user, { body: { name: 'X', value: -5 } }));
    expect(bodyOf(res).error).toBe('Value must be a non-negative number');

    res = await run(createDeal, reqFor(user, { body: { name: 'X', currency: 'inr' } }));
    expect(bodyOf(res).error).toBe('Invalid currency');

    res = await run(createDeal, reqFor(user, { body: { name: 'X', probability: 101 } }));
    expect(bodyOf(res).error).toBe('Probability must be between 0 and 100');

    res = await run(createDeal, reqFor(user, { body: { name: 'X', expectedCloseDate: 'nope' } }));
    expect(bodyOf(res).error).toBe('Invalid expected close date');

    res = await createDealWith({ clientId: clientB.id });
    expect(bodyOf(res).error).toBe('Invalid client');

    res = await createDealWith({ leadId: leadB.id });
    expect(bodyOf(res).error).toBe('Invalid lead');

    res = await createDealWith({ ownerId: userB.id });
    expect(bodyOf(res).error).toBe('Invalid owner');
  });

  it('list: tenant-scoped, paginated, stage/search filters, expectedCloseDate nulls last', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const withDate = await createDealRow(companyA.id, userA.id, {
      stage: 'proposal',
      expectedCloseDate: new Date('2027-01-15'),
    });
    const noDate = await createDealRow(companyA.id, userA.id, { stage: 'qualification' });
    const otherTenant = await createDealRow(companyB.id, userB.id);

    // Pagination + tenant isolation
    let res = await run(getDeals, reqFor(user, { query: { page: '1', limit: '1' } }));
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).pagination).toMatchObject({ page: 1, limit: 1 });
    expect(bodyOf(res).pagination.total).toBeGreaterThanOrEqual(2);
    expect(bodyOf(res).deals).toHaveLength(1);
    expect(bodyOf(res).deals.every((d: any) => d.companyId === companyA.id)).toBe(true);

    // Invalid page/limit defaults par gir jaate hain
    res = await run(getDeals, reqFor(user, { query: { page: '0', limit: '999' } }));
    expect(bodyOf(res).pagination.page).toBe(1);
    expect(bodyOf(res).pagination.limit).toBe(100);

    // stage filter
    res = await run(getDeals, reqFor(user, { query: { stage: 'proposal', limit: '100' } }));
    const stageIds = bodyOf(res).deals.map((d: any) => d.id);
    expect(stageIds).toContain(withDate.id);
    expect(stageIds).not.toContain(noDate.id);
    expect(stageIds).not.toContain(otherTenant.id);

    // search (name contains)
    res = await run(getDeals, reqFor(user, { query: { search: withDate.name.slice(0, 12), limit: '100' } }));
    const searchIds = bodyOf(res).deals.map((d: any) => d.id);
    expect(searchIds).toContain(withDate.id);
    expect(searchIds).not.toContain(otherTenant.id);

    // expectedCloseDate desc: nulls hamesha last
    res = await run(
      getDeals,
      reqFor(user, { query: { sortBy: 'expectedCloseDate', sortOrder: 'desc', limit: '100' } })
    );
    const sorted = bodyOf(res).deals;
    const firstNull = sorted.findIndex((d: any) => d.expectedCloseDate === null);
    expect(firstNull).toBeGreaterThan(-1);
    expect(sorted.slice(firstNull).every((d: any) => d.expectedCloseDate === null)).toBe(true);
    expect(sorted.findIndex((d: any) => d.id === withDate.id)).toBeLessThan(firstNull);
  });

  it('get: own deal includes relations/quotations/invoices; cross-tenant and missing ids -> 404', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const deal = await createDealRow(companyA.id, userA.id, {
      clientId: clientA.id,
      leadId: leadA.id,
    });

    const quotation = await asCompany(companyA.id, userA.id, () =>
      prisma.quotation.create({
        data: {
          companyId: companyA.id,
          dealId: deal.id,
          quotationNumber: `Q-${uniqueSuffix()}`,
          title: 'Deal quotation',
          quotationDate: new Date('2026-12-01'),
          validUntil: new Date('2026-12-31'),
          subtotal: 100,
          total: 100,
        },
      })
    );
    const invoice = await asCompany(companyA.id, userA.id, () =>
      prisma.invoice.create({
        data: {
          companyId: companyA.id,
          clientId: clientA.id,
          invoiceNumber: `INV-${uniqueSuffix()}`,
          invoiceDate: new Date('2026-12-01'),
          dueDate: new Date('2026-12-31'),
          subtotal: 100,
          total: 100,
        },
      })
    );
    await asCompany(companyA.id, userA.id, () =>
      prisma.quotation.update({
        where: { id: quotation.id },
        data: { convertedToInvoiceId: invoice.id },
      })
    );

    let res = await run(getDeal, reqFor(user, { params: { id: deal.id } }));
    expect(statusOf(res)).toBe(200);
    const got = bodyOf(res).deal;
    expect(got.lead).toEqual({ id: leadA.id, name: leadA.name });
    expect(got.client).toEqual({ id: clientA.id, name: clientA.name });
    expect(got.owner.name).toBe(`${userA.firstName} ${userA.lastName}`.trim());
    expect(got.quotations).toHaveLength(1);
    expect(got.quotations[0].id).toBe(quotation.id);
    expect(got.invoices.map((i: any) => i.id)).toEqual([invoice.id]);

    const otherTenant = await createDealRow(companyB.id, userB.id);
    res = await run(getDeal, reqFor(user, { params: { id: otherTenant.id } }));
    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res).error).toBe('Deal not found');

    res = await run(getDeal, reqFor(user, { params: { id: '00000000-0000-0000-0000-000000000000' } }));
    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res).error).toBe('Deal not found');
  });

  it('update: partial update, null clears, stage/leadId rejected, cross-tenant 404', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const deal = await createDealRow(companyA.id, userA.id, {
      value: '100.00',
      description: 'old',
      clientId: null,
    });

    let res = await run(updateDeal, reqFor(user, { params: { id: deal.id }, body: { stage: 'won' } }));
    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error).toBe('stage is updated via PUT /deals/:id/stage');

    res = await run(updateDeal, reqFor(user, { params: { id: deal.id }, body: { leadId: null } }));
    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error).toBe('leadId cannot be changed');

    res = await run(updateDeal, reqFor(user, { params: { id: deal.id }, body: { name: null } }));
    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error).toBe('Deal name is required');

    res = await run(
      updateDeal,
      reqFor(user, {
        params: { id: deal.id },
        body: {
          name: 'Renamed deal',
          value: null,
          description: null,
          clientId: clientA.id,
          ownerId: null,
          priority: 'high',
          stage: undefined,
        },
      })
    );
    // `stage: undefined` bhi present key hai -> pehle hi 400 (body me key hai)
    expect(statusOf(res)).toBe(400);

    res = await run(
      updateDeal,
      reqFor(user, {
        params: { id: deal.id },
        body: { name: 'Renamed deal', value: null, description: null, clientId: clientA.id, ownerId: null, priority: 'high' },
      })
    );
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).message).toBe('Deal updated successfully');
    const updated = bodyOf(res).deal;
    expect(updated.name).toBe('Renamed deal');
    expect(updated.value).toBeNull();
    expect(updated.description).toBeNull();
    expect(updated.clientId).toBe(clientA.id);
    expect(updated.ownerId).toBeNull();
    expect(updated.priority).toBe('high');
    expect(updated.stage).toBe('qualification'); // update se stage kabhi nahi badla

    const otherTenant = await createDealRow(companyB.id, userB.id);
    res = await run(updateDeal, reqFor(user, { params: { id: otherTenant.id }, body: { name: 'Hack' } }));
    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res).error).toBe('Deal not found');
  });

  it('delete: cross-tenant 404, linked quotation 409, unlink ke baad 200', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const deal = await createDealRow(companyA.id, userA.id);
    const quotation = await asCompany(companyA.id, userA.id, () =>
      prisma.quotation.create({
        data: {
          companyId: companyA.id,
          dealId: deal.id,
          quotationNumber: `Q-${uniqueSuffix()}`,
          title: 'Linked',
          quotationDate: new Date('2026-12-01'),
          validUntil: new Date('2026-12-31'),
          subtotal: 1,
          total: 1,
        },
      })
    );

    let res = await run(deleteDeal, reqFor(user, { params: { id: deal.id } }));
    expect(statusOf(res)).toBe(409);
    expect(bodyOf(res).error).toBe('Deal has linked quotations. Unlink or delete them first.');

    await asCompany(companyA.id, userA.id, () =>
      prisma.quotation.delete({ where: { id: quotation.id } })
    );

    res = await run(deleteDeal, reqFor(user, { params: { id: deal.id } }));
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).message).toBe('Deal deleted successfully');

    const gone = await asCompany(companyA.id, () => prisma.deal.findUnique({ where: { id: deal.id } }));
    expect(gone).toBeNull();

    const otherTenant = await createDealRow(companyB.id, userB.id);
    res = await run(deleteDeal, reqFor(user, { params: { id: otherTenant.id } }));
    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res).error).toBe('Deal not found');
  });
});

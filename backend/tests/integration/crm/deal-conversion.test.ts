/**
 * D8-B5: Lead → Deal conversion (REAL Postgres).
 *
 * §3.4: idempotent conversion (Deal.leadId unique + P2002 race catch),
 * field copy, quotation backfill, activity pair, lead untouched,
 * GET /leads/:id deal hook aur lead→client conversion ka deal.clientId backfill.
 */
import {
  convertLeadToClientEnhanced,
  convertLeadToDeal,
  getLead,
} from '@/controllers/lead.controller';
import { asCompany, disconnectPrisma, prisma, uniqueSuffix } from '../helpers';
import { cleanupFactories, companyFactory, userFactory } from '../factories';

const resMock = () => {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

const reqFor = (user: any, companyId: string, overrides: Record<string, any> = {}) =>
  ({
    user: permissionsUser(user.id, companyId),
    userId: user.id,
    params: {},
    query: {},
    body: {},
    ...overrides,
  }) as any;

const permissionsUser = (id: string, companyId: string) => ({
  id,
  companyId,
  roles: [
    {
      role: {
        name: 'Sales Manager',
        permissions: [
          { module: 'Lead', createLevel: 'all', readLevel: 'all', updateLevel: 'all', deleteLevel: 'all' },
          { module: 'Deal', createLevel: 'all', readLevel: 'all', updateLevel: 'all', deleteLevel: 'all' },
          { module: 'Client', createLevel: 'all', readLevel: 'all', updateLevel: 'all', deleteLevel: 'all' },
        ],
      },
    },
  ],
});

const run = async (handler: any, req: any) => {
  const res = resMock();
  await asCompany(req.user.companyId, req.userId, () => handler(req, res));
  return res;
};

const statusOf = (res: any): number => res.status.mock.calls[0]?.[0] ?? 200;
const bodyOf = (res: any): any => res.json.mock.calls[0]?.[0];

describe('lead → deal conversion (real Postgres)', () => {
  let companyA: any;
  let companyB: any;
  let userA: any;
  let userB: any;

  const createLeadRow = (companyId: string, userId: string, overrides: Record<string, any> = {}) =>
    asCompany(companyId, userId, () =>
      prisma.lead.create({
        data: {
          companyId,
          name: `Lead ${uniqueSuffix()}`,
          currency: 'INR',
          value: 250000,
          probability: 40,
          source: 'inbound',
          priority: 'high',
          tags: ['enterprise'],
          assignedTo: userId,
          createdBy: userId,
          ...overrides,
        },
      })
    );

  beforeAll(async () => {
    companyA = await companyFactory({ name: `Convert Co A ${uniqueSuffix()}`, currency: 'INR' });
    companyB = await companyFactory({ name: `Convert Co B ${uniqueSuffix()}`, currency: 'INR' });
    userA = await userFactory({ companyId: companyA.id });
    userB = await userFactory({ companyId: companyB.id });
  });

  afterAll(async () => {
    await cleanupFactories();
    await disconnectPrisma();
  });

  it('convert: field copy, quotation backfill, dono activities, lead untouched', async () => {
    const lead = await createLeadRow(companyA.id, userA.id);
    const quotation = await asCompany(companyA.id, () =>
      prisma.quotation.create({
        data: {
          companyId: companyA.id,
          leadId: lead.id,
          title: 'Lead quotation',
          quotationNumber: `QUO-${uniqueSuffix()}`,
          quotationDate: new Date(),
          validUntil: new Date('2027-01-31'),
          subtotal: 100,
          tax: 0,
          discount: 0,
          total: 100,
          currency: 'INR',
        },
      })
    );

    const res = await run(convertLeadToDeal, reqFor(userA, companyA.id, { params: { id: lead.id } }));

    expect(statusOf(res)).toBe(201);
    expect(bodyOf(res)).toMatchObject({ message: 'Lead converted to deal', alreadyConverted: false });
    const deal = bodyOf(res).deal;
    expect(deal.leadId).toBe(lead.id);
    expect(deal.name).toBe(lead.name);
    expect(Number(deal.value)).toBe(250000);
    expect(deal.currency).toBe('INR');
    expect(deal.probability).toBe(40);
    expect(deal.source).toBe('inbound');
    expect(deal.priority).toBe('high');
    expect(deal.tags).toEqual(['enterprise']);
    expect(deal.ownerId).toBe(userA.id);
    expect(deal.stage).toBe('qualification');

    const linked = await prisma.quotation.findFirst({ where: { id: quotation.id } });
    expect(linked?.dealId).toBe(deal.id);

    expect(await prisma.leadActivity.count({ where: { leadId: lead.id, type: 'conversion' } })).toBe(1);
    expect(await prisma.dealActivity.count({ where: { dealId: deal.id, type: 'created' } })).toBe(1);

    const unchanged = await prisma.lead.findFirst({ where: { id: lead.id } });
    expect(unchanged?.stage).toBe('lead');
    expect(unchanged?.status).toBe('new');
    expect(unchanged?.convertedToClientId).toBeNull();
  });

  it('dobara convert: 200 alreadyConverted, same deal, activities duplicate nahi', async () => {
    const lead = await createLeadRow(companyA.id, userA.id);

    const first = await run(convertLeadToDeal, reqFor(userA, companyA.id, { params: { id: lead.id } }));
    const second = await run(convertLeadToDeal, reqFor(userA, companyA.id, { params: { id: lead.id } }));

    expect(statusOf(first)).toBe(201);
    expect(statusOf(second)).toBe(200);
    expect(bodyOf(second).alreadyConverted).toBe(true);
    expect(bodyOf(second).deal.id).toBe(bodyOf(first).deal.id);
    expect(await prisma.leadActivity.count({ where: { leadId: lead.id, type: 'conversion' } })).toBe(1);
    expect(await prisma.dealActivity.count({ where: { dealId: bodyOf(first).deal.id, type: 'created' } })).toBe(1);
  });

  it('concurrent conversion (Promise.all): ek hi deal aur ek activity pair', async () => {
    const lead = await createLeadRow(companyA.id, userA.id);

    const [r1, r2] = await asCompany(companyA.id, userA.id, () =>
      Promise.all(
        [0, 1].map(async () => {
          const res = resMock();
          await convertLeadToDeal(reqFor(userA, companyA.id, { params: { id: lead.id } }), res);
          return res;
        })
      )
    );

    const deals = await prisma.deal.findMany({ where: { leadId: lead.id } });
    expect(deals).toHaveLength(1);
    expect(bodyOf(r1).deal.id).toBe(deals[0].id);
    expect(bodyOf(r2).deal.id).toBe(deals[0].id);
    expect(await prisma.leadActivity.count({ where: { leadId: lead.id, type: 'conversion' } })).toBe(1);
    expect(await prisma.dealActivity.count({ where: { dealId: deals[0].id, type: 'created' } })).toBe(1);
  });

  it('GET lead detail deal {id,name,stage} include karta hai', async () => {
    const lead = await createLeadRow(companyA.id, userA.id);
    const converted = await run(convertLeadToDeal, reqFor(userA, companyA.id, { params: { id: lead.id } }));

    const res = await run(getLead, reqFor(userA, companyA.id, { params: { id: lead.id } }));

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).lead.deal).toEqual({
      id: bodyOf(converted).deal.id,
      name: lead.name,
      stage: 'qualification',
    });
  });

  it('lead → client conversion deal.clientId backfill karta hai (null ho to)', async () => {
    const lead = await createLeadRow(companyA.id, userA.id);
    const converted = await run(convertLeadToDeal, reqFor(userA, companyA.id, { params: { id: lead.id } }));
    const dealId = bodyOf(converted).deal.id;

    const res = await run(
      convertLeadToClientEnhanced,
      reqFor(userA, companyA.id, { params: { id: lead.id } })
    );

    const clientId = bodyOf(res).client.id;
    expect(clientId).toBeDefined();
    const deal = await prisma.deal.findFirst({ where: { id: dealId } });
    expect(deal?.clientId).toBe(clientId);
  });

  it('dusri company ki lead 404 deti hai', async () => {
    const leadB = await createLeadRow(companyB.id, userB.id);

    const res = await run(convertLeadToDeal, reqFor(userA, companyA.id, { params: { id: leadB.id } }));

    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res)).toEqual({ error: 'Lead not found or access denied' });
  });

  it('dusri company ka ownerId 400 Invalid owner deta hai', async () => {
    const lead = await createLeadRow(companyA.id, userA.id);

    const res = await run(
      convertLeadToDeal,
      reqFor(userA, companyA.id, { params: { id: lead.id }, body: { ownerId: userB.id } })
    );

    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res)).toEqual({ error: 'Invalid owner' });
  });
});

/**
 * D8-B6: kanban + metrics - REAL Postgres par (§3.1 rows 3-4, §3.5).
 *
 * Columns hamesha 5, per-column count/sum full filtered set par, 200 cap +
 * truncated, ordering, owner/search filters, tenant isolation; metrics
 * formulas (win rate, weighted, average won, byOwner) aur date/owner filters.
 */
import { getDealKanban, getDealMetrics } from '@/controllers/deal.controller';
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

const run = async (handler: any, req: any) => {
  const res = resMock();
  await asCompany(req.user.companyId, req.userId, () => handler(req, res));
  return res;
};

const statusOf = (res: any): number => res.status.mock.calls[0]?.[0] ?? 200;
const bodyOf = (res: any): any => res.json.mock.calls[0]?.[0];

describe('deal kanban + metrics (real Postgres)', () => {
  let companyK: Awaited<ReturnType<typeof companyFactory>>;
  let companyB: Awaited<ReturnType<typeof companyFactory>>;
  let companyC: Awaited<ReturnType<typeof companyFactory>>;
  let companyM: Awaited<ReturnType<typeof companyFactory>>;
  let userK1: Awaited<ReturnType<typeof userFactory>>;
  let userK2: Awaited<ReturnType<typeof userFactory>>;
  let userB: Awaited<ReturnType<typeof userFactory>>;
  let userC: Awaited<ReturnType<typeof userFactory>>;
  let userM1: Awaited<ReturnType<typeof userFactory>>;
  let userM2: Awaited<ReturnType<typeof userFactory>>;

  const seedDeal = (companyId: string, overrides: Record<string, any> = {}) =>
    asCompany(companyId, () =>
      prisma.deal.create({
        data: { companyId, name: `Board Deal ${uniqueSuffix()}`, ...overrides },
      })
    );

  const seededName = { value: '' };

  beforeAll(async () => {
    companyK = await companyFactory({ name: `Kanban Co ${uniqueSuffix()}` });
    companyB = await companyFactory({ name: `Other Co ${uniqueSuffix()}` });
    companyC = await companyFactory({ name: `Cap Co ${uniqueSuffix()}` });
    companyM = await companyFactory({ name: `Metrics Co ${uniqueSuffix()}` });
    userK1 = await userFactory({ companyId: companyK.id });
    userK2 = await userFactory({ companyId: companyK.id });
    userB = await userFactory({ companyId: companyB.id });
    userC = await userFactory({ companyId: companyC.id });
    userM1 = await userFactory({ companyId: companyM.id });
    userM2 = await userFactory({ companyId: companyM.id });

    // ── Kanban data (companyK) ──
    seededName.value = `Alpha Searchable ${uniqueSuffix()}`;
    await seedDeal(companyK.id, {
      name: seededName.value,
      ownerId: userK1.id,
      stage: 'qualification',
      value: '100.50',
      expectedCloseDate: new Date('2027-02-01'),
    });
    await seedDeal(companyK.id, { ownerId: userK1.id, stage: 'qualification', value: '200.00' });
    await seedDeal(companyK.id, { ownerId: userK2.id, stage: 'qualification', value: '7.00' });
    await seedDeal(companyK.id, { ownerId: userK1.id, stage: 'proposal', value: '50.00' });
    await seedDeal(companyK.id, {
      ownerId: userK1.id,
      stage: 'won',
      value: '1000.00',
      expectedCloseDate: new Date('2027-01-01'),
    });
    await seedDeal(companyK.id, { ownerId: userK1.id, stage: 'won', value: null });
    await seedDeal(companyK.id, { ownerId: userK1.id, stage: 'lost', value: '300.00' });
    // Doosra tenant - companyK ke board par nahi aana chahiye.
    await seedDeal(companyB.id, { ownerId: userB.id, stage: 'qualification', value: '999.00' });

    // ── Cap data (companyC): 201 proposal deals ──
    await asCompany(companyC.id, () =>
      prisma.deal.createMany({
        data: Array.from({ length: 201 }, (_, i) => ({
          companyId: companyC.id,
          name: `Cap Deal ${i} ${uniqueSuffix()}`,
          stage: 'proposal',
          value: '1.00',
        })),
      })
    );

    // ── Metrics data (companyM), fixed createdAt for date-window tests ──
    const createdAt = new Date('2026-12-10T12:00:00.000Z');
    const seedMetricDeal = (overrides: Record<string, any>) =>
      seedDeal(companyM.id, { createdAt, ownerId: userM1.id, ...overrides });

    await seedMetricDeal({ stage: 'qualification', value: '100.00', probability: 50 });
    await seedMetricDeal({ stage: 'qualification', value: '200.00', probability: 10 });
    await seedMetricDeal({ stage: 'qualification', value: null, probability: 10 });
    await seedMetricDeal({ stage: 'proposal', value: '300.00', probability: 25 });
    await seedMetricDeal({ stage: 'won', value: '1000.00', probability: 100 });
    await seedMetricDeal({ stage: 'won', value: '500.00', probability: 100 });
    await seedMetricDeal({ stage: 'lost', value: '400.00', probability: 0 });
    await seedMetricDeal({ stage: 'won', value: '200.00', probability: 100, ownerId: userM2.id });
    await seedMetricDeal({ stage: 'qualification', value: '50.00', probability: 20, ownerId: null });
  });

  afterAll(async () => {
    await cleanupFactories();
    await disconnectPrisma();
  });

  describe('GET /deals/kanban', () => {
    it('columns hamesha 5, §2.2 order; count/totalValue per stage; tenant isolated', async () => {
      const user = userWithDealPermissions(userK1.id, companyK.id);
      const res = await run(getDealKanban, reqFor(user));

      expect(statusOf(res)).toBe(200);
      const columns = bodyOf(res).columns;
      expect(Object.keys(columns)).toEqual([
        'qualification', 'proposal', 'negotiation', 'won', 'lost',
      ]);
      expect(columns.qualification).toMatchObject({ count: 3, totalValue: '307.50', truncated: false });
      expect(columns.proposal).toMatchObject({ count: 1, totalValue: '50.00' });
      expect(columns.negotiation).toMatchObject({ count: 0, totalValue: '0.00' });
      expect(columns.won).toMatchObject({ count: 2, totalValue: '1000.00' }); // null value = 0
      expect(columns.lost).toMatchObject({ count: 1, totalValue: '300.00' });
      // companyB ka 999.00 include nahi hua
      expect(columns.qualification.totalValue).toBe('307.50');
    });

    it('card shape: Deal scalars + lead/client/owner {id,name}', async () => {
      const user = userWithDealPermissions(userK1.id, companyK.id);
      const res = await run(getDealKanban, reqFor(user));
      const card = bodyOf(res).columns.won.deals[0];

      expect(card).toMatchObject({ stage: 'won', companyId: companyK.id });
      expect(card.owner).toEqual({
        id: userK1.id,
        name: `${userK1.firstName} ${userK1.lastName}`.trim(),
      });
      expect(card.lead).toBeNull();
      expect(card.client).toBeNull();
    });

    it('ordered expectedCloseDate asc nulls last', async () => {
      const user = userWithDealPermissions(userK1.id, companyK.id);
      const res = await run(getDealKanban, reqFor(user));
      const wonDeals = bodyOf(res).columns.won.deals;

      expect(wonDeals).toHaveLength(2);
      expect(wonDeals[0].expectedCloseDate).not.toBeNull();
      expect(wonDeals[1].expectedCloseDate).toBeNull();
    });

    it('200 cap: 201 deals par count full, deals 200, truncated true', async () => {
      const user = userWithDealPermissions(userC.id, companyC.id);
      const res = await run(getDealKanban, reqFor(user));
      const proposal = bodyOf(res).columns.proposal;

      expect(proposal.count).toBe(201);
      expect(proposal.deals).toHaveLength(200);
      expect(proposal.truncated).toBe(true);
      expect(proposal.totalValue).toBe('201.00');
    });

    it('ownerId aur search filters lagte hain', async () => {
      const user = userWithDealPermissions(userK1.id, companyK.id);

      let res = await run(getDealKanban, reqFor(user, { query: { ownerId: userK2.id } }));
      expect(bodyOf(res).columns.qualification).toMatchObject({ count: 1, totalValue: '7.00' });

      res = await run(getDealKanban, reqFor(user, { query: { search: seededName.value } }));
      expect(bodyOf(res).columns.qualification).toMatchObject({ count: 1, totalValue: '100.50' });
    });

    it('Deal read permission na ho -> 403', async () => {
      const user = userWithDealPermissions(userK1.id, companyK.id, { readLevel: 'none' });
      const res = await run(getDealKanban, reqFor(user));

      expect(statusOf(res)).toBe(403);
      expect(bodyOf(res).error).toBe('Access denied: No read rights for Deal');
    });
  });

  describe('GET /deals/metrics', () => {
    it('§3.5 formulas: open, byStage (5), won/lost, winRate, average, byOwner', async () => {
      const user = userWithDealPermissions(userM1.id, companyM.id);
      const res = await run(
        getDealMetrics,
        reqFor(user, { query: { from: '2026-12-10', to: '2026-12-10' } })
      );

      expect(statusOf(res)).toBe(200);
      const metrics = bodyOf(res);
      expect(metrics.period).toEqual({ from: '2026-12-10', to: '2026-12-10', ownerId: null });

      expect(metrics.open).toEqual({ count: 5, totalValue: '650.00', weightedValue: '155.00' });
      expect(metrics.byStage).toEqual([
        { stage: 'qualification', count: 4, totalValue: '350.00', weightedValue: '80.00' },
        { stage: 'proposal', count: 1, totalValue: '300.00', weightedValue: '75.00' },
        { stage: 'negotiation', count: 0, totalValue: '0.00', weightedValue: '0.00' },
        { stage: 'won', count: 3, totalValue: '1700.00', weightedValue: '1700.00' },
        { stage: 'lost', count: 1, totalValue: '400.00', weightedValue: '0.00' },
      ]);
      expect(metrics.won).toEqual({ count: 3, totalValue: '1700.00' });
      expect(metrics.lost).toEqual({ count: 1, totalValue: '400.00' });
      expect(metrics.winRate).toBe(75);
      expect(metrics.averageWonValue).toBe('566.67'); // 1700/3 HALF_UP
      expect(metrics.byOwner).toEqual([
        {
          ownerId: userM1.id,
          ownerName: `${userM1.firstName} ${userM1.lastName}`.trim(),
          openCount: 4,
          openValue: '600.00',
          wonCount: 2,
          wonValue: '1500.00',
        },
        {
          ownerId: null,
          ownerName: 'Unassigned',
          openCount: 1,
          openValue: '50.00',
          wonCount: 0,
          wonValue: '0.00',
        },
        {
          ownerId: userM2.id,
          ownerName: `${userM2.firstName} ${userM2.lastName}`.trim(),
          openCount: 0,
          openValue: '0.00',
          wonCount: 1,
          wonValue: '200.00',
        },
      ]);
    });

    it('from/to createdAt window (to inclusive day); bahar ka data exclude', async () => {
      const user = userWithDealPermissions(userM1.id, companyM.id);

      let res = await run(getDealMetrics, reqFor(user, { query: { from: '2026-12-11' } }));
      expect(bodyOf(res).open.count).toBe(0);
      expect(bodyOf(res).winRate).toBe(0);
      expect(bodyOf(res).byOwner).toEqual([]);

      res = await run(getDealMetrics, reqFor(user, { query: { to: '2026-12-09' } }));
      expect(bodyOf(res).won.count).toBe(0);

      // to = same day inclusive (next day exclusive)
      res = await run(getDealMetrics, reqFor(user, { query: { to: '2026-12-10' } }));
      expect(bodyOf(res).won.count).toBe(3);
    });

    it('ownerId filter aur period echo', async () => {
      const user = userWithDealPermissions(userM1.id, companyM.id);
      const res = await run(getDealMetrics, reqFor(user, { query: { ownerId: userM2.id } }));
      const metrics = bodyOf(res);

      expect(metrics.period.ownerId).toBe(userM2.id);
      expect(metrics.won.count).toBe(1);
      expect(metrics.winRate).toBe(100);
      expect(metrics.byOwner).toHaveLength(1);
      expect(metrics.byOwner[0].ownerId).toBe(userM2.id);
    });

    it('invalid from/to filter ignore, period null', async () => {
      const user = userWithDealPermissions(userM1.id, companyM.id);
      const res = await run(getDealMetrics, reqFor(user, { query: { from: 'nope' } }));

      expect(bodyOf(res).period.from).toBeNull();
      expect(bodyOf(res).open.count).toBe(5);
    });
  });
});

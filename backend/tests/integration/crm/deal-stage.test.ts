/**
 * D8-B3: stage move - REAL Postgres par (§3.3 + §4.1).
 *
 * Cover: move, won, lost, reopen, won->lost, no-op (koi activity nahi),
 * invalid stage, cross-tenant 404, lostReason cap, permission.
 */
import { updateDealStage } from '@/controllers/deal.controller';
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

describe('deal stage move (real Postgres)', () => {
  let companyA: Awaited<ReturnType<typeof companyFactory>>;
  let companyB: Awaited<ReturnType<typeof companyFactory>>;
  let userA: Awaited<ReturnType<typeof userFactory>>;
  let userB: Awaited<ReturnType<typeof userFactory>>;

  const createDealRow = (companyId: string, userId: string, overrides: Record<string, any> = {}) =>
    asCompany(companyId, userId, () =>
      prisma.deal.create({
        data: {
          companyId,
          name: `Stage Deal ${uniqueSuffix()}`,
          ownerId: userId,
          createdById: userId,
          ...overrides,
        },
      })
    );

  const activitiesOf = (dealId: string) =>
    asCompany(companyA.id, () => prisma.dealActivity.findMany({ where: { dealId } }));

  const moveStage = (user: any, dealId: string, body: Record<string, any>) =>
    run(updateDealStage, reqFor(user, { params: { id: dealId }, body }));

  beforeAll(async () => {
    companyA = await companyFactory({ name: `Stage Co A ${uniqueSuffix()}` });
    companyB = await companyFactory({ name: `Stage Co B ${uniqueSuffix()}` });
    userA = await userFactory({ companyId: companyA.id });
    userB = await userFactory({ companyId: companyB.id });
  });

  afterAll(async () => {
    await cleanupFactories();
    await disconnectPrisma();
  });

  it('open -> open: stage update, closedAt/lostReason null, probability unchanged, activity logged', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const deal = await createDealRow(companyA.id, userA.id, { probability: 40 });

    const res = await moveStage(user, deal.id, { stage: 'proposal' });
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).message).toBe('Deal stage updated');
    const updated = bodyOf(res).deal;
    expect(updated.stage).toBe('proposal');
    expect(updated.closedAt).toBeNull();
    expect(updated.lostReason).toBeNull();
    expect(updated.probability).toBe(40);

    const activities = await activitiesOf(deal.id);
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({
      type: 'stage_change',
      title: 'Stage changed qualification → proposal',
      createdBy: userA.id,
    });
  });

  it('won: probability forced 100, closedAt set, lostReason null', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const deal = await createDealRow(companyA.id, userA.id, { probability: 40, lostReason: 'old' });

    const res = await moveStage(user, deal.id, { stage: 'won' });
    const updated = bodyOf(res).deal;
    expect(updated.stage).toBe('won');
    expect(updated.probability).toBe(100);
    expect(updated.closedAt).not.toBeNull();
    expect(updated.lostReason).toBeNull();

    const activities = await activitiesOf(deal.id);
    expect(activities[0].title).toBe('Stage changed qualification → won');
  });

  it('lost: probability 0, closedAt set, body ka lostReason store hota hai', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const deal = await createDealRow(companyA.id, userA.id, { probability: 60 });

    const res = await moveStage(user, deal.id, { stage: 'lost', lostReason: 'Budget cut' });
    const updated = bodyOf(res).deal;
    expect(updated.stage).toBe('lost');
    expect(updated.probability).toBe(0);
    expect(updated.closedAt).not.toBeNull();
    expect(updated.lostReason).toBe('Budget cut');

    const activities = await activitiesOf(deal.id);
    expect(activities[0].title).toBe('Stage changed qualification → lost');
  });

  it('lost bina reason: existing lostReason untouched', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const deal = await createDealRow(companyA.id, userA.id, { lostReason: 'pre-existing' });

    const res = await moveStage(user, deal.id, { stage: 'lost' });
    expect(bodyOf(res).deal.lostReason).toBe('pre-existing');
  });

  it('reopen (won -> proposal): closedAt/lostReason clear, probability restore nahi', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const deal = await createDealRow(companyA.id, userA.id, { probability: 30 });

    const wonRes = await moveStage(user, deal.id, { stage: 'won' });
    expect(bodyOf(wonRes).deal.probability).toBe(100);

    const res = await moveStage(user, deal.id, { stage: 'proposal' });
    const reopened = bodyOf(res).deal;
    expect(reopened.stage).toBe('proposal');
    expect(reopened.closedAt).toBeNull();
    expect(reopened.lostReason).toBeNull();
    expect(reopened.probability).toBe(100); // restore nahi hoti
  });

  it('won -> lost: closedAt preserve hota hai, probability 0', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const deal = await createDealRow(companyA.id, userA.id);

    const wonRes = await moveStage(user, deal.id, { stage: 'won' });
    const wonClosedAt = bodyOf(wonRes).deal.closedAt;

    const lostRes = await moveStage(user, deal.id, { stage: 'lost' });
    const lost = bodyOf(lostRes).deal;
    expect(lost.stage).toBe('lost');
    expect(lost.probability).toBe(0);
    expect(lost.closedAt.toISOString()).toBe(wonClosedAt.toISOString());
  });

  it('same stage = no-op: message unchanged, koi activity row nahi', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const deal = await createDealRow(companyA.id, userA.id, { stage: 'proposal' });

    const res = await moveStage(user, deal.id, { stage: 'proposal' });
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).message).toBe('Deal stage unchanged');
    expect(bodyOf(res).deal.stage).toBe('proposal');
    expect(await activitiesOf(deal.id)).toHaveLength(0);
  });

  it('invalid stage -> 400 Invalid stage', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const deal = await createDealRow(companyA.id, userA.id);

    for (const stage of ['closed', '', null]) {
      const res = await moveStage(user, deal.id, { stage });
      expect(statusOf(res)).toBe(400);
      expect(bodyOf(res).error).toBe('Invalid stage');
    }
    expect(await activitiesOf(deal.id)).toHaveLength(0);
  });

  it('lostReason 500 chars se zyada -> 400 exact message', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const deal = await createDealRow(companyA.id, userA.id);

    const res = await moveStage(user, deal.id, { stage: 'lost', lostReason: 'x'.repeat(501) });
    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error).toBe('Lost reason must be 500 characters or less');
  });

  it('cross-tenant deal -> 404 Deal not found (koi leak nahi)', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const otherTenant = await createDealRow(companyB.id, userB.id);

    const res = await moveStage(user, otherTenant.id, { stage: 'proposal' });
    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res).error).toBe('Deal not found');

    const untouched = await asCompany(companyB.id, () =>
      prisma.deal.findUnique({ where: { id: otherTenant.id } })
    );
    expect(untouched?.stage).toBe('qualification');
  });

  it('Deal update permission na ho -> 403 exact message', async () => {
    const deal = await createDealRow(companyA.id, userA.id);
    const user = userWithDealPermissions(userA.id, companyA.id, { updateLevel: 'none' });

    const res = await moveStage(user, deal.id, { stage: 'proposal' });
    expect(statusOf(res)).toBe(403);
    expect(bodyOf(res).error).toBe('Access denied: No update rights for Deal');
  });
});

/**
 * D8-B4: DealActivity CRUD + complete - REAL Postgres par (§3.1 rows 9-13, §3.6).
 *
 * Parent-deal scoping (DealActivity me companyId nahi hai), activity ownership,
 * defaults, completedAt idempotency aur hard delete verify hote hain.
 */
import {
  addDealActivity,
  completeDealActivity,
  deleteDealActivity,
  getDealActivities,
  updateDealActivity,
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
          {
            module: 'Deal', createLevel: 'all', readLevel: 'all', updateLevel: 'all', deleteLevel: 'all',
            ...levels,
          },
          {
            module: 'DealActivity', createLevel: 'all', readLevel: 'all', updateLevel: 'all', deleteLevel: 'all',
            ...levels,
          },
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

describe('deal activities (real Postgres)', () => {
  let companyA: Awaited<ReturnType<typeof companyFactory>>;
  let companyB: Awaited<ReturnType<typeof companyFactory>>;
  let userA: Awaited<ReturnType<typeof userFactory>>;
  let userB: Awaited<ReturnType<typeof userFactory>>;
  let userC: Awaited<ReturnType<typeof userFactory>>; // same company A, no deal perms
  let dealA: any;
  let dealB: any;

  beforeAll(async () => {
    companyA = await companyFactory({ name: `Act Co A ${uniqueSuffix()}` });
    companyB = await companyFactory({ name: `Act Co B ${uniqueSuffix()}` });
    userA = await userFactory({ companyId: companyA.id });
    userB = await userFactory({ companyId: companyB.id });
    userC = await userFactory({ companyId: companyA.id });

    dealA = await asCompany(companyA.id, userA.id, () =>
      prisma.deal.create({
        data: { companyId: companyA.id, name: `Act Deal A ${uniqueSuffix()}`, ownerId: userA.id, createdById: userA.id },
      })
    );
    dealB = await asCompany(companyB.id, userB.id, () =>
      prisma.deal.create({
        data: { companyId: companyB.id, name: `Act Deal B ${uniqueSuffix()}`, ownerId: userB.id, createdById: userB.id },
      })
    );
  });

  afterAll(async () => {
    await cleanupFactories();
    await disconnectPrisma();
  });

  const activitiesOfDeal = (dealId: string) =>
    asCompany(companyA.id, () =>
      prisma.dealActivity.findMany({ where: { dealId }, orderBy: { createdAt: 'asc' } })
    );

  it('create: 201, defaults type note / status pending / createdBy caller', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const res = await run(
      addDealActivity,
      reqFor(user, { params: { id: dealA.id }, body: { title: '  First call  ' } })
    );

    expect(statusOf(res)).toBe(201);
    expect(bodyOf(res).message).toBe('Activity created successfully');
    const created = bodyOf(res).activity;
    expect(created).toMatchObject({
      dealId: dealA.id,
      type: 'note',
      title: 'First call',
      status: 'pending',
      createdBy: userA.id,
    });
  });

  it('create: type/scheduledAt/dueDate/assignee accept hote hain', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const res = await run(
      addDealActivity,
      reqFor(user, {
        params: { id: dealA.id },
        body: {
          type: 'meeting',
          title: 'Demo',
          scheduledAt: '2026-12-20T10:00:00.000Z',
          dueDate: '2026-12-21',
          assignedTo: userA.id,
        },
      })
    );

    expect(statusOf(res)).toBe(201);
    const created = bodyOf(res).activity;
    expect(created.type).toBe('meeting');
    expect(created.assignedTo).toBe(userA.id);
    expect(new Date(created.scheduledAt).toISOString()).toBe('2026-12-20T10:00:00.000Z');
    expect(new Date(created.dueDate).toISOString()).toBe('2026-12-21T00:00:00.000Z');
  });

  it('create: cross-tenant assignee -> 400 Invalid assignee', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const res = await run(
      addDealActivity,
      reqFor(user, { params: { id: dealA.id }, body: { title: 'x', assignedTo: userB.id } })
    );

    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error).toBe('Invalid assignee');
  });

  it('list: sirf is deal ki activities, createdAt desc', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const res = await run(getDealActivities, reqFor(user, { params: { id: dealA.id } }));

    expect(statusOf(res)).toBe(200);
    const activities = bodyOf(res).activities;
    expect(activities.length).toBeGreaterThanOrEqual(2);
    expect(activities.every((a: any) => a.dealId === dealA.id)).toBe(true);
    const times = activities.map((a: any) => new Date(a.createdAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('cross-tenant deal id -> 404 Deal not found', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const res = await run(getDealActivities, reqFor(user, { params: { id: dealB.id } }));

    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res).error).toBe('Deal not found');
  });

  it('update: status completed par completedAt set, pending par clear', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const created = await asCompany(companyA.id, () =>
      prisma.dealActivity.create({
        data: { dealId: dealA.id, type: 'note', title: 'Toggle', createdBy: userA.id },
      })
    );

    let res = await run(
      updateDealActivity,
      reqFor(user, { params: { id: dealA.id, activityId: created.id }, body: { status: 'completed', title: 'Toggled' } })
    );
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).activity.status).toBe('completed');
    expect(bodyOf(res).activity.completedAt).not.toBeNull();
    expect(bodyOf(res).activity.title).toBe('Toggled');

    res = await run(
      updateDealActivity,
      reqFor(user, { params: { id: dealA.id, activityId: created.id }, body: { status: 'pending' } })
    );
    expect(bodyOf(res).activity.status).toBe('pending');
    expect(bodyOf(res).activity.completedAt).toBeNull();
  });

  it('doosre deal ki activity par update/delete/complete -> 404 Activity not found', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const foreign = await asCompany(companyA.id, () =>
      prisma.dealActivity.create({
        data: { dealId: dealB.id, type: 'note', title: 'Foreign', createdBy: userA.id },
      })
    );

    for (const [handler, extra] of [
      [updateDealActivity, { body: { title: 'hack' } }],
      [deleteDealActivity, {}],
      [completeDealActivity, {}],
    ] as const) {
      const res = await run(
        handler,
        reqFor(user, { params: { id: dealA.id, activityId: foreign.id }, ...extra })
      );
      expect(statusOf(res)).toBe(404);
      expect(bodyOf(res).error).toBe('Activity not found');
    }

    const untouched = await asCompany(companyA.id, () =>
      prisma.dealActivity.findUnique({ where: { id: foreign.id } })
    );
    expect(untouched?.title).toBe('Foreign');
    expect(untouched?.status).toBe('pending');
  });

  it('complete: idempotent - completedAt overwrite nahi hota', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const created = await asCompany(companyA.id, () =>
      prisma.dealActivity.create({
        data: { dealId: dealA.id, type: 'task', title: 'Do it', createdBy: userA.id },
      })
    );

    let res = await run(
      completeDealActivity,
      reqFor(user, { params: { id: dealA.id, activityId: created.id }, body: { outcome: 'done' } })
    );
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).message).toBe('Activity completed');
    expect(bodyOf(res).activity.status).toBe('completed');
    expect(bodyOf(res).activity.outcome).toBe('done');
    const firstCompletedAt = bodyOf(res).activity.completedAt;

    res = await run(
      completeDealActivity,
      reqFor(user, { params: { id: dealA.id, activityId: created.id } })
    );
    expect(bodyOf(res).activity.completedAt.toISOString()).toBe(firstCompletedAt.toISOString());
  });

  it('delete: hard delete', async () => {
    const user = userWithDealPermissions(userA.id, companyA.id);
    const created = await asCompany(companyA.id, () =>
      prisma.dealActivity.create({
        data: { dealId: dealA.id, type: 'note', title: 'Temp', createdBy: userA.id },
      })
    );

    const res = await run(
      deleteDealActivity,
      reqFor(user, { params: { id: dealA.id, activityId: created.id } })
    );
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).message).toBe('Activity deleted successfully');

    const gone = await asCompany(companyA.id, () =>
      prisma.dealActivity.findUnique({ where: { id: created.id } })
    );
    expect(gone).toBeNull();
  });

  it('DealActivity permission na ho -> 403', async () => {
    const user = userWithDealPermissions(userC.id, companyA.id, { readLevel: 'none' });
    const res = await run(getDealActivities, reqFor(user, { params: { id: dealA.id } }));

    expect(statusOf(res)).toBe(403);
    expect(bodyOf(res).error).toBe('Access denied: No read rights for DealActivity');
  });
});

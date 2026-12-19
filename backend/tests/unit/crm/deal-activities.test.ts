/**
 * D8-B4: DealActivity CRUD (§3.6) - controller logic mocked Prisma ke saath.
 * Parent-deal scoping, activity ownership, defaults, completedAt idempotency.
 */
import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import {
  addDealActivity,
  completeDealActivity,
  deleteDealActivity,
  getDealActivities,
  updateDealActivity,
} from '@/controllers/deal.controller';

jest.mock('@/prisma/client', () => ({
  __esModule: true,
  default: {
    deal: { findFirst: jest.fn() },
    dealActivity: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    user: { findFirst: jest.fn() },
  },
}));

jest.mock('@/services/permission.service', () => ({
  PermissionService: { hasBasicPermission: jest.fn(), getScopedWhereClause: jest.fn() },
}));

const mockRes = () => {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

const req = (overrides: any = {}) =>
  ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1' },
    params: { id: 'deal-1' },
    body: {},
    ...overrides,
  } as any);

const activity = (overrides: any = {}) => ({
  id: 'act-1',
  dealId: 'deal-1',
  type: 'note',
  title: 'Note',
  status: 'pending',
  completedAt: null,
  ...overrides,
});

beforeEach(() => {
  (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
  (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({ companyId: 'comp-1' });
  (prisma.deal.findFirst as jest.Mock).mockResolvedValue({ id: 'deal-1' });
  (prisma.dealActivity.findFirst as jest.Mock).mockResolvedValue(activity());
  (prisma.dealActivity.findMany as jest.Mock).mockResolvedValue([]);
  (prisma.dealActivity.create as jest.Mock).mockImplementation(({ data }: any) => ({ id: 'act-new', ...data }));
  (prisma.dealActivity.update as jest.Mock).mockImplementation(({ data }: any) => ({ ...activity(), ...data }));
  (prisma.dealActivity.delete as jest.Mock).mockResolvedValue(activity());
  (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: 'user-2', companyId: 'comp-1' });
});

describe('DealActivity parent scoping', () => {
  it('parent deal scope miss -> 404 Deal not found (activities kabhi nahi padhi jaati)', async () => {
    (prisma.deal.findFirst as jest.Mock).mockResolvedValue(null);
    const res = mockRes();

    await getDealActivities(req(), res);

    expect(prisma.deal.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'deal-1' }, { companyId: 'comp-1' }] },
    });
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Deal not found' });
    expect(prisma.dealActivity.findMany).not.toHaveBeenCalled();
  });

  it('activity doosre deal ki ho -> 404 Activity not found, update nahi hota', async () => {
    (prisma.dealActivity.findFirst as jest.Mock).mockResolvedValue(null);
    const res = mockRes();

    await updateDealActivity(
      req({ params: { id: 'deal-1', activityId: 'act-other' }, body: { title: 'x' } }),
      res
    );

    expect(prisma.dealActivity.findFirst).toHaveBeenCalledWith({
      where: { id: 'act-other', dealId: 'deal-1' },
    });
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Activity not found' });
    expect(prisma.dealActivity.update).not.toHaveBeenCalled();
  });

  it('DealActivity permission na ho -> 403 exact message', async () => {
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
    const res = mockRes();

    await getDealActivities(req(), res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: 'Access denied: No read rights for DealActivity' });
  });
});

describe('getDealActivities', () => {
  it('createdAt desc, take 200', async () => {
    (prisma.dealActivity.findMany as jest.Mock).mockResolvedValue([activity()]);
    const res = mockRes();

    await getDealActivities(req(), res);

    expect(prisma.dealActivity.findMany).toHaveBeenCalledWith({
      where: { dealId: 'deal-1' },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    expect(res.json).toHaveBeenCalledWith({ activities: [expect.objectContaining({ id: 'act-1' })] });
  });
});

describe('addDealActivity', () => {
  it('defaults: type note, status pending; title trim; createdBy caller', async () => {
    const res = mockRes();

    await addDealActivity(req({ body: { title: '  Call back  ' } }), res);

    expect(prisma.dealActivity.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        dealId: 'deal-1',
        type: 'note',
        title: 'Call back',
        status: 'pending',
        assignedTo: null,
        createdBy: 'user-1',
      }),
    });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({
      message: 'Activity created successfully',
      activity: expect.objectContaining({ id: 'act-new' }),
    });
  });

  it('title required', async () => {
    const res = mockRes();

    await addDealActivity(req({ body: { title: '   ' } }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Activity title is required' });
    expect(prisma.dealActivity.create).not.toHaveBeenCalled();
  });

  it('invalid type -> 400', async () => {
    const res = mockRes();

    await addDealActivity(req({ body: { title: 'x', type: 'sms' } }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid activity type' });
  });

  it('assignee company user na ho -> 400 Invalid assignee', async () => {
    (prisma.user.findFirst as jest.Mock).mockResolvedValue(null);
    const res = mockRes();

    await addDealActivity(req({ body: { title: 'x', assignedTo: 'user-other-company' } }), res);

    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { id: 'user-other-company', companyId: 'comp-1' },
    });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid assignee' });
  });

  it('valid assignee store hota hai', async () => {
    const res = mockRes();

    await addDealActivity(req({ body: { title: 'x', assignedTo: 'user-2', type: 'call' } }), res);

    expect(prisma.dealActivity.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ assignedTo: 'user-2', type: 'call' }),
    });
  });
});

describe('updateDealActivity', () => {
  it('status completed par completedAt set hota hai (agar null ho)', async () => {
    const res = mockRes();

    await updateDealActivity(
      req({ params: { id: 'deal-1', activityId: 'act-1' }, body: { status: 'completed' } }),
      res
    );

    expect(prisma.dealActivity.update).toHaveBeenCalledWith({
      where: { id: 'act-1' },
      data: { status: 'completed', completedAt: expect.any(Date) },
    });
    expect(res.json).toHaveBeenCalledWith({
      message: 'Activity updated successfully',
      activity: expect.objectContaining({ status: 'completed' }),
    });
  });

  it('pehle se completed ho to completedAt overwrite nahi hota', async () => {
    const completedAt = new Date('2026-12-01T00:00:00.000Z');
    (prisma.dealActivity.findFirst as jest.Mock).mockResolvedValue(
      activity({ status: 'completed', completedAt })
    );
    const res = mockRes();

    await updateDealActivity(
      req({ params: { id: 'deal-1', activityId: 'act-1' }, body: { status: 'completed', title: 'y' } }),
      res
    );

    const data = (prisma.dealActivity.update as jest.Mock).mock.calls[0][0].data;
    expect(data.completedAt).toBeUndefined();
    expect(data.title).toBe('y');
  });

  it('status pending par completedAt clear hota hai', async () => {
    const res = mockRes();

    await updateDealActivity(
      req({ params: { id: 'deal-1', activityId: 'act-1' }, body: { status: 'pending' } }),
      res
    );

    expect((prisma.dealActivity.update as jest.Mock).mock.calls[0][0].data).toEqual({
      status: 'pending',
      completedAt: null,
    });
  });

  it('invalid status -> 400', async () => {
    const res = mockRes();

    await updateDealActivity(
      req({ params: { id: 'deal-1', activityId: 'act-1' }, body: { status: 'done' } }),
      res
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid activity status' });
    expect(prisma.dealActivity.update).not.toHaveBeenCalled();
  });
});

describe('completeDealActivity', () => {
  it('pending -> completed + completedAt', async () => {
    const res = mockRes();

    await completeDealActivity(
      req({ params: { id: 'deal-1', activityId: 'act-1' }, body: { outcome: 'spoke' } }),
      res
    );

    expect(prisma.dealActivity.update).toHaveBeenCalledWith({
      where: { id: 'act-1' },
      data: { status: 'completed', completedAt: expect.any(Date), outcome: 'spoke' },
    });
    expect(res.json).toHaveBeenCalledWith({ message: 'Activity completed', activity: expect.any(Object) });
  });

  it('idempotent: already completed, kuch nahi bheja -> koi DB write nahi, same row wapas', async () => {
    const completedAt = new Date('2026-12-01T00:00:00.000Z');
    const existing = activity({ status: 'completed', completedAt });
    (prisma.dealActivity.findFirst as jest.Mock).mockResolvedValue(existing);
    const res = mockRes();

    await completeDealActivity(req({ params: { id: 'deal-1', activityId: 'act-1' } }), res);

    expect(prisma.dealActivity.update).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ message: 'Activity completed', activity: existing });
  });

  it('already completed + outcome bheja -> sirf outcome update, completedAt untouched', async () => {
    (prisma.dealActivity.findFirst as jest.Mock).mockResolvedValue(
      activity({ status: 'completed', completedAt: new Date('2026-12-01T00:00:00.000Z') })
    );
    const res = mockRes();

    await completeDealActivity(
      req({ params: { id: 'deal-1', activityId: 'act-1' }, body: { outcome: 'later note' } }),
      res
    );

    expect(prisma.dealActivity.update).toHaveBeenCalledWith({
      where: { id: 'act-1' },
      data: { outcome: 'later note' },
    });
  });
});

describe('deleteDealActivity', () => {
  it('hard delete karta hai', async () => {
    const res = mockRes();

    await deleteDealActivity(req({ params: { id: 'deal-1', activityId: 'act-1' } }), res);

    expect(prisma.dealActivity.delete).toHaveBeenCalledWith({ where: { id: 'act-1' } });
    expect(res.json).toHaveBeenCalledWith({ message: 'Activity deleted successfully' });
  });
});

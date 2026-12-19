/**
 * D8-B5: lead → deal conversion (controller unit test, mocked Prisma).
 *
 * §3.4 rules: field copy, quotation backfill, dono activities, alreadyConverted
 * paths, P2002 concurrency catch, scope 404 aur owner/permission guards.
 */
import prisma from '@/prisma/client';
import { convertLeadToDeal } from '@/controllers/lead.controller';
import { PermissionService } from '@/services/permission.service';

jest.mock('@/prisma/client', () => {
  const tx = {
    lead: { findFirst: jest.fn() },
    deal: { findFirst: jest.fn(), create: jest.fn() },
    quotation: { updateMany: jest.fn() },
    leadActivity: { create: jest.fn() },
    dealActivity: { create: jest.fn() },
  };
  return {
    __esModule: true,
    default: {
      $transaction: jest.fn(),
      user: { findFirst: jest.fn() },
      deal: { findFirst: jest.fn() },
      __tx: tx,
    },
  };
});
jest.mock('@/services/permission.service', () => ({
  PermissionService: { hasBasicPermission: jest.fn(), getScopedWhereClause: jest.fn() },
}));
jest.mock('@/services/email.service', () => ({ notifyLeadAssigned: jest.fn() }));

const mockPrisma = prisma as any;
const tx = mockPrisma.__tx;

const leadRow = (overrides: any = {}) => ({
  id: 'lead-1',
  companyId: 'comp-1',
  name: 'Acme lead',
  currency: 'INR',
  value: '150000.00',
  probability: 30,
  source: 'inbound',
  priority: 'high',
  tags: ['enterprise'],
  assignedTo: 'u-owner',
  convertedToClientId: null,
  stage: 'lead',
  status: 'new',
  ...overrides,
});

const reqFor = (overrides: any = {}) =>
  ({
    user: { id: 'u1', companyId: 'comp-1', roles: [] },
    userId: 'u1',
    params: { id: 'lead-1' },
    body: {},
    ...overrides,
  }) as any;

const resMock = () => {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

const statusOf = (res: any): number => res.status.mock.calls[0]?.[0] ?? 200;
const bodyOf = (res: any): any => res.json.mock.calls[0]?.[0];

beforeEach(() => {
  (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
  (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({ companyId: 'comp-1' });

  mockPrisma.$transaction.mockImplementation(async (cb: any) => cb(tx));
  mockPrisma.user.findFirst.mockResolvedValue({ id: 'u1', companyId: 'comp-1' });
  mockPrisma.deal.findFirst.mockResolvedValue(null);

  tx.lead.findFirst.mockResolvedValue(leadRow());
  tx.deal.findFirst.mockResolvedValue(null);
  tx.deal.create.mockImplementation(async ({ data }: any) => ({ id: 'deal-1', ...data }));
  tx.quotation.updateMany.mockResolvedValue({ count: 1 });
  tx.leadActivity.create.mockResolvedValue({ id: 'la-1' });
  tx.dealActivity.create.mockResolvedValue({ id: 'da-1' });
});

describe('D8-B5 convertLeadToDeal', () => {
  it('lead fields copy karta hai, quotations backfill aur dono activities likhta hai', async () => {
    const res = resMock();
    await convertLeadToDeal(reqFor(), res);

    expect(statusOf(res)).toBe(201);
    expect(bodyOf(res)).toMatchObject({ message: 'Lead converted to deal', alreadyConverted: false });
    expect(tx.deal.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        companyId: 'comp-1',
        name: 'Acme lead',
        leadId: 'lead-1',
        clientId: null,
        value: '150000.00',
        currency: 'INR',
        probability: 30,
        source: 'inbound',
        priority: 'high',
        tags: ['enterprise'],
        ownerId: 'u-owner',
        createdById: 'u1',
      }),
    });
    expect(tx.quotation.updateMany).toHaveBeenCalledWith({
      where: { leadId: 'lead-1', dealId: null, companyId: 'comp-1' },
      data: { dealId: 'deal-1' },
    });
    expect(tx.leadActivity.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ leadId: 'lead-1', type: 'conversion', title: 'Lead converted to deal' }),
    });
    expect(tx.dealActivity.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ dealId: 'deal-1', type: 'created', title: 'Deal created from lead' }),
    });
  });

  it('body ke name/value/date/owner lead values ko override karte hain', async () => {
    const res = resMock();
    await convertLeadToDeal(
      reqFor({ body: { name: 'Custom deal', value: '999.99', expectedCloseDate: '2027-01-15', ownerId: 'u1' } }),
      res
    );

    expect(statusOf(res)).toBe(201);
    expect(tx.deal.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: 'Custom deal',
        value: expect.anything(),
        expectedCloseDate: new Date('2027-01-15T00:00:00.000Z'),
        ownerId: 'u1',
      }),
    });
  });

  it('pehle se converted lead wahi deal 200 ke saath deta hai (koi write nahi)', async () => {
    tx.deal.findFirst.mockResolvedValue({ id: 'deal-existing', leadId: 'lead-1' });

    const res = resMock();
    await convertLeadToDeal(reqFor(), res);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toMatchObject({
      message: 'Lead already converted to deal',
      alreadyConverted: true,
      deal: { id: 'deal-existing' },
    });
    expect(tx.deal.create).not.toHaveBeenCalled();
    expect(tx.quotation.updateMany).not.toHaveBeenCalled();
    expect(tx.leadActivity.create).not.toHaveBeenCalled();
    expect(tx.dealActivity.create).not.toHaveBeenCalled();
  });

  it('P2002 race: losing request winner deal return karta hai', async () => {
    mockPrisma.$transaction.mockRejectedValueOnce(
      Object.assign(new Error('Unique constraint failed on leadId'), { code: 'P2002' })
    );
    mockPrisma.deal.findFirst.mockResolvedValue({ id: 'deal-winner', leadId: 'lead-1' });

    const res = resMock();
    await convertLeadToDeal(reqFor(), res);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toMatchObject({ alreadyConverted: true, deal: { id: 'deal-winner' } });
  });

  it('out-of-scope lead 404 deta hai', async () => {
    tx.lead.findFirst.mockResolvedValue(null);

    const res = resMock();
    await convertLeadToDeal(reqFor(), res);

    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res)).toEqual({ error: 'Lead not found or access denied' });
  });

  it('dusri company ka ownerId 400 Invalid owner deta hai', async () => {
    mockPrisma.user.findFirst.mockResolvedValue(null);

    const res = resMock();
    await convertLeadToDeal(reqFor({ body: { ownerId: 'u-other-company' } }), res);

    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res)).toEqual({ error: 'Invalid owner' });
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('Deal.create permission na ho to 403 deta hai', async () => {
    (PermissionService.hasBasicPermission as jest.Mock).mockImplementation(
      (_user: any, module: string, action: string) => !(module === 'Deal' && action === 'create')
    );

    const res = resMock();
    await convertLeadToDeal(reqFor(), res);

    expect(statusOf(res)).toBe(403);
    expect(bodyOf(res)).toEqual({ error: 'Access denied: No create rights for Deal' });
  });

  it('invalid value 400 deta hai (500 nahi)', async () => {
    const res = resMock();
    await convertLeadToDeal(reqFor({ body: { value: 'not-a-number' } }), res);

    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res)).toEqual({ error: 'Value must be a non-negative number' });
  });
});

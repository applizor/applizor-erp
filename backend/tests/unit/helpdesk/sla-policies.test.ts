import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { getSlaPolicies, updateSlaPolicy } from '@/controllers/ticket.controller';

// D6-B5: SLA policy matrix (§4.4) + endpoints (§5.1).
// GET lazy defaults upsert karta hai (ek transaction), PUT 1-525600 validate karta hai.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        helpdeskSlaPolicy: { upsert: jest.fn() },
        $transaction: jest.fn(),
    },
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getScopedWhereClause: jest.fn(),
        getPermissionScope: jest.fn(),
    },
}));

jest.mock('@/services/notification.service', () => ({ NotificationService: {} }));
jest.mock('@/services/notification-preference.service', () => ({ notifyUserEvent: jest.fn() }));
jest.mock('@/services/email.service', () => ({ notifyNewTicket: jest.fn(), notifyTicketReply: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const USER = { id: 'user-1', companyId: 'comp-1', roles: [] };
const req = (overrides: any = {}) => ({ user: USER, params: {}, body: {}, ...overrides } as any);

const DEFAULT_MATRIX = {
    urgent: { firstResponseMinutes: 60, resolutionMinutes: 480 },
    high: { firstResponseMinutes: 240, resolutionMinutes: 1440 },
    medium: { firstResponseMinutes: 480, resolutionMinutes: 2880 },
    low: { firstResponseMinutes: 1440, resolutionMinutes: 4320 },
};

beforeEach(() => {
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.$transaction as jest.Mock).mockImplementation(async (arg: any) => Promise.all(arg));
    (prisma.helpdeskSlaPolicy.upsert as jest.Mock).mockImplementation(async ({ create }: any) => ({
        id: `policy-${create.priority}`,
        ...create,
    }));
});

describe('getSlaPolicies', () => {
    it('read permission ke bina 403', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();

        await getSlaPolicies(req(), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.helpdeskSlaPolicy.upsert).not.toHaveBeenCalled();
    });

    it('pehli read par default matrix upsert hoti hai (ek transaction, update khali)', async () => {
        const res = mockRes();

        await getSlaPolicies(req(), res);

        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(prisma.helpdeskSlaPolicy.upsert).toHaveBeenCalledTimes(4);
        for (const [priority, minutes] of Object.entries(DEFAULT_MATRIX)) {
            expect(prisma.helpdeskSlaPolicy.upsert).toHaveBeenCalledWith({
                where: { companyId_priority: { companyId: 'comp-1', priority } },
                update: {},
                create: { companyId: 'comp-1', priority, ...minutes },
            });
        }

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload).toHaveLength(4);
        expect(payload.map((p: any) => p.priority)).toEqual(['urgent', 'high', 'medium', 'low']);
    });
});

describe('updateSlaPolicy', () => {
    it('update permission ke bina 403', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();

        await updateSlaPolicy(req({ params: { priority: 'high' }, body: { firstResponseMinutes: 10, resolutionMinutes: 20 } }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.helpdeskSlaPolicy.upsert).not.toHaveBeenCalled();
    });

    it('unknown priority 404 SLA policy not found deta hai', async () => {
        const res = mockRes();

        await updateSlaPolicy(req({
            params: { priority: 'critical' },
            body: { firstResponseMinutes: 10, resolutionMinutes: 20 },
        }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'SLA policy not found' });
        expect(prisma.helpdeskSlaPolicy.upsert).not.toHaveBeenCalled();
    });

    it.each([
        ['missing firstResponseMinutes', { resolutionMinutes: 20 }],
        ['missing resolutionMinutes', { firstResponseMinutes: 10 }],
        ['zero', { firstResponseMinutes: 0, resolutionMinutes: 20 }],
        ['525600 se zyada', { firstResponseMinutes: 10, resolutionMinutes: 525601 }],
        ['string', { firstResponseMinutes: '10', resolutionMinutes: 20 }],
        ['non-integer', { firstResponseMinutes: 1.5, resolutionMinutes: 20 }],
    ])('invalid minutes (%s) → 400 Invalid SLA minutes', async (_label, body) => {
        const res = mockRes();

        await updateSlaPolicy(req({ params: { priority: 'high' }, body }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid SLA minutes' });
        expect(prisma.helpdeskSlaPolicy.upsert).not.toHaveBeenCalled();
    });

    it('boundary values 1 aur 525600 valid hain', async () => {
        const res = mockRes();

        await updateSlaPolicy(req({
            params: { priority: 'low' },
            body: { firstResponseMinutes: 1, resolutionMinutes: 525600 },
        }), res);

        expect(prisma.helpdeskSlaPolicy.upsert).toHaveBeenCalledWith(expect.objectContaining({
            update: expect.objectContaining({ firstResponseMinutes: 1, resolutionMinutes: 525600 }),
        }));
        expect(res.status).not.toHaveBeenCalled();
    });

    it('valid update company-scoped upsert karta hai; body ka companyId ignore hota hai', async () => {
        const res = mockRes();

        await updateSlaPolicy(req({
            params: { priority: 'urgent' },
            body: { firstResponseMinutes: 30, resolutionMinutes: 120, companyId: 'evil-company' },
        }), res);

        expect(prisma.helpdeskSlaPolicy.upsert).toHaveBeenCalledWith({
            where: { companyId_priority: { companyId: 'comp-1', priority: 'urgent' } },
            update: { firstResponseMinutes: 30, resolutionMinutes: 120 },
            create: {
                companyId: 'comp-1',
                priority: 'urgent',
                firstResponseMinutes: 30,
                resolutionMinutes: 120,
                isActive: true,
            },
        });
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ priority: 'urgent' }));
    });

    it('isActive boolean pass hota hai', async () => {
        const res = mockRes();

        await updateSlaPolicy(req({
            params: { priority: 'medium' },
            body: { firstResponseMinutes: 60, resolutionMinutes: 120, isActive: false },
        }), res);

        expect(prisma.helpdeskSlaPolicy.upsert).toHaveBeenCalledWith(expect.objectContaining({
            update: { firstResponseMinutes: 60, resolutionMinutes: 120, isActive: false },
            create: expect.objectContaining({ isActive: false }),
        }));
    });

    it('non-boolean isActive 400 deta hai', async () => {
        const res = mockRes();

        await updateSlaPolicy(req({
            params: { priority: 'medium' },
            body: { firstResponseMinutes: 60, resolutionMinutes: 120, isActive: 'yes' },
        }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'isActive must be a boolean' });
    });
});

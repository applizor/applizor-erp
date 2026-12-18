import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { inviteUser } from '@/controllers/auth.controller';
import { checkInviteSeat } from '@/services/seat-limit.service';

// D5: seat limit on invite.
// Rules verified/decided (spec + code se):
// - Seat = login account = User row of THIS company (Employee bina User ke login nahi ban sakta;
//   employee creation apna enforcePlanLimit('maxUsers') already rakhta hai).
// - Pending invites ka koi separate state nahi hai: inviteUser User ko synchronously create
//   karta hai, isliye har successful invite user.count me khud count hota hai.
// - Fail-closed: subscription/plan na ho to deny (audit C-01/A1 "seat-check fail-closed").
// - status active|trial aur dates non-expired (checkLimit jaisa hi).
// - Unlimited: TenantPlan me koi sentinel nahi hai; maxUsers <= 0 = unlimited (plan UI 0 allow karta hai).

jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn(), count: jest.fn(), create: jest.fn() },
    tenantSubscription: { findUnique: jest.fn() },
    role: { findFirst: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({ PermissionService: { hasBasicPermission: jest.fn() } }));
jest.mock('@/services/email.service', () => ({ sendEmail: jest.fn().mockResolvedValue({}) }));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/controllers/platform.controller', () => ({ initializeCompanyDefaults: jest.fn().mockResolvedValue(undefined) }));

const future = () => new Date(Date.now() + 24 * 60 * 60 * 1000);
const past = () => new Date(Date.now() - 24 * 60 * 60 * 1000);

const sub = (overrides: Record<string, any> = {}) => ({
    status: 'active',
    trialEndsAt: null,
    currentPeriodEnd: null,
    plan: { maxUsers: 5 },
    ...overrides,
});

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const mockReq = (companyId: string | null, body: any = { email: 'new@x.com' }) =>
    ({ user: { companyId, roles: [] }, body } as any);

beforeEach(() => {
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.user.count as jest.Mock).mockResolvedValue(1);
    (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(sub({ status: 'trial' }));
    (prisma.user.create as jest.Mock).mockResolvedValue({ id: 'u2', email: 'new@x.com', firstName: 'New', lastName: '', isActive: true });
    (prisma.role.findFirst as jest.Mock).mockResolvedValue(null);
});

describe('checkInviteSeat — seat rule', () => {
    it('under limit allow, aur count sirf apni company ke liye hota hai', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(sub());
        (prisma.user.count as jest.Mock).mockResolvedValue(3);

        await expect(checkInviteSeat('comp-A')).resolves.toEqual({ allowed: true });

        expect(prisma.user.count).toHaveBeenCalledWith({ where: { companyId: 'comp-A' } });
        expect(prisma.tenantSubscription.findUnique).toHaveBeenCalledWith({
            where: { companyId: 'comp-A' },
            include: { plan: true },
        });
    });

    it('at limit (count === maxUsers) reject 403 existing convention message ke saath', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(sub());
        (prisma.user.count as jest.Mock).mockResolvedValue(5);

        await expect(checkInviteSeat('comp-A')).resolves.toEqual({
            allowed: false,
            status: 403,
            error: 'User limit reached (5/5). Upgrade your plan.',
        });
    });

    it('over limit reject', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(sub());
        (prisma.user.count as jest.Mock).mockResolvedValue(9);

        const result = await checkInviteSeat('comp-A');
        expect(result.allowed).toBe(false);
    });

    it('unlimited plan (maxUsers 0) allow, count bhi nahi hota', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(sub({ plan: { maxUsers: 0 } }));
        (prisma.user.count as jest.Mock).mockResolvedValue(999);

        await expect(checkInviteSeat('comp-A')).resolves.toEqual({ allowed: true });
        expect(prisma.user.count).not.toHaveBeenCalled();
    });

    it('negative maxUsers bhi unlimited maana jata hai', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(sub({ plan: { maxUsers: -1 } }));

        await expect(checkInviteSeat('comp-A')).resolves.toEqual({ allowed: true });
    });

    it('valid trial allow (dates future)', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(
            sub({ status: 'trial', trialEndsAt: future() }),
        );

        await expect(checkInviteSeat('comp-A')).resolves.toEqual({ allowed: true });
    });

    it('expired trial reject (Trial expired)', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(
            sub({ status: 'trial', trialEndsAt: past() }),
        );

        await expect(checkInviteSeat('comp-A')).resolves.toEqual({
            allowed: false,
            status: 403,
            error: 'Trial expired',
        });
    });

    it('expired active subscription reject (Subscription expired)', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(
            sub({ status: 'active', currentPeriodEnd: past() }),
        );

        await expect(checkInviteSeat('comp-A')).resolves.toEqual({
            allowed: false,
            status: 403,
            error: 'Subscription expired',
        });
    });

    it('suspended tenant (subscription paused) reject', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(sub({ status: 'paused' }));

        await expect(checkInviteSeat('comp-A')).resolves.toEqual({
            allowed: false,
            status: 403,
            error: 'Subscription is paused. Contact admin.',
        });
    });

    it('cancelled subscription reject', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(sub({ status: 'cancelled' }));

        const result = await checkInviteSeat('comp-A');
        expect(result).toEqual({ allowed: false, status: 403, error: 'Subscription is cancelled. Contact admin.' });
    });

    it('subscription na ho to fail-closed deny (purana skip behaviour nahi)', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(null);

        await expect(checkInviteSeat('comp-A')).resolves.toEqual({
            allowed: false,
            status: 403,
            error: 'No active subscription. Contact admin.',
        });
        expect(prisma.user.count).not.toHaveBeenCalled();
    });

    it('plan relation null ho to bhi deny', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(sub({ plan: null }));

        const result = await checkInviteSeat('comp-A');
        expect(result.allowed).toBe(false);
    });

    it('different companies independent counts', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(sub());
        (prisma.user.count as jest.Mock).mockImplementation(async ({ where }: any) =>
            where.companyId === 'comp-A' ? 4 : 5,
        );

        await expect(checkInviteSeat('comp-A')).resolves.toEqual({ allowed: true });
        await expect(checkInviteSeat('comp-B')).resolves.toEqual({
            allowed: false,
            status: 403,
            error: 'User limit reached (5/5). Upgrade your plan.',
        });
    });
});

describe('inviteUser — seat enforcement end-to-end (controller)', () => {
    it('under limit invite 201 + user create', async () => {
        (prisma.user.count as jest.Mock).mockResolvedValue(4);
        const res = mockRes();

        await inviteUser(mockReq('comp-A'), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.user.create).toHaveBeenCalledTimes(1);
    });

    it('at limit invite 403, user create nahi', async () => {
        (prisma.user.count as jest.Mock).mockResolvedValue(5);
        const res = mockRes();

        await inviteUser(mockReq('comp-A'), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'User limit reached (5/5). Upgrade your plan.' });
        expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('unlimited plan par invite 201', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(sub({ plan: { maxUsers: 0 } }));
        (prisma.user.count as jest.Mock).mockResolvedValue(50);
        const res = mockRes();

        await inviteUser(mockReq('comp-A'), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.user.create).toHaveBeenCalledTimes(1);
    });

    it('subscription na ho to invite 403 fail-closed, create nahi', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(null);
        const res = mockRes();

        await inviteUser(mockReq('comp-A'), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'No active subscription. Contact admin.' });
        expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('bina User/create permission 403 aur subscription lookup bhi nahi', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();

        await inviteUser(mockReq('comp-A'), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.tenantSubscription.findUnique).not.toHaveBeenCalled();
        expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('companyId missing (platform admin) 400', async () => {
        const res = mockRes();

        await inviteUser(mockReq(null), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('company scoping: comp-A pass, comp-B (at limit) reject', async () => {
        (prisma.user.count as jest.Mock).mockImplementation(async ({ where }: any) =>
            where.companyId === 'comp-A' ? 4 : 5,
        );

        const resA = mockRes();
        await inviteUser(mockReq('comp-A'), resA);
        expect(resA.status).toHaveBeenCalledWith(201);

        const resB = mockRes();
        await inviteUser(mockReq('comp-B'), resB);
        expect(resB.status).toHaveBeenCalledWith(403);
    });

    it('pending invites alag count nahi hote: invite turant User banata hai, agli invite limit par reject', async () => {
        // Pehla invite: 4 users → allowed, User row create (ab 5).
        (prisma.user.count as jest.Mock).mockResolvedValueOnce(4).mockResolvedValueOnce(5);

        const res1 = mockRes();
        await inviteUser(mockReq('comp-A'), res1);
        expect(res1.status).toHaveBeenCalledWith(201);

        const res2 = mockRes();
        await inviteUser(mockReq('comp-A'), res2);
        expect(res2.status).toHaveBeenCalledWith(403);
        expect(prisma.user.create).toHaveBeenCalledTimes(1);
    });
});

import prisma from '@/prisma/client';
import { checkLimit } from '@/middleware/enforcePlanLimit';
import { authenticate } from '@/middleware/auth';
import { generateToken } from '@/utils/jwt';

// B1b-1: TenantSubscription trialEndsAt/currentPeriodEnd date-aware enforcement.
jest.mock('@/prisma/client', () => ({
    tenantSubscription: { findUnique: jest.fn() },
    user: { findUnique: jest.fn(), count: jest.fn() },
    employee: { count: jest.fn() },
    document: { aggregate: jest.fn() },
    company: { findUnique: jest.fn() },
}));

const plan = { maxUsers: 10, maxStorageGb: 5 };
const past = () => new Date(Date.now() - 24 * 60 * 60 * 1000);
const future = () => new Date(Date.now() + 24 * 60 * 60 * 1000);

const sub = (overrides: Record<string, any>) => ({
    status: 'trial',
    plan,
    trialEndsAt: null,
    currentPeriodEnd: null,
    ...overrides,
});

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

describe('B1b-1 subscription expiry enforcement', () => {
    beforeEach(() => {
        (prisma.user.count as jest.Mock).mockResolvedValue(1);
        (prisma.employee.count as jest.Mock).mockResolvedValue(1);
    });

    describe('checkLimit', () => {
        it('expired trial deny (Trial expired)', async () => {
            (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(
                sub({ status: 'trial', trialEndsAt: past() }),
            );

            const result = await checkLimit('comp-1', 'maxUsers');

            expect(result.allowed).toBe(false);
            expect(result.message).toBe('Trial expired');
        });

        it('expired active deny (Subscription expired)', async () => {
            (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(
                sub({ status: 'active', currentPeriodEnd: past() }),
            );

            const result = await checkLimit('comp-1', 'maxUsers');

            expect(result.allowed).toBe(false);
            expect(result.message).toBe('Subscription expired');
        });

        it('valid trial allow', async () => {
            (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(
                sub({ status: 'trial', trialEndsAt: future() }),
            );

            const result = await checkLimit('comp-1', 'maxUsers');

            expect(result.allowed).toBe(true);
        });

        it('null dates par purana behaviour allow', async () => {
            (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(
                sub({ status: 'active', trialEndsAt: null, currentPeriodEnd: null }),
            );

            const result = await checkLimit('comp-1', 'maxUsers');

            expect(result.allowed).toBe(true);
        });

        it('subscription na ho to purana deny', async () => {
            (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(null);

            const result = await checkLimit('comp-1', 'maxUsers');

            expect(result.allowed).toBe(false);
            expect(result.message).toBe('No active subscription. Contact admin.');
        });
    });

    describe('authenticate', () => {
        const makeReq = (token: string) => ({
            headers: { authorization: `Bearer ${token}` },
            ip: '127.0.0.1',
        } as any);

        beforeEach(() => {
            (prisma.user.findUnique as jest.Mock).mockResolvedValue({
                id: 'user-1',
                isActive: true,
                companyId: 'comp-1',
                password: 'hash-1',
                employee: null,
                roles: [],
            });
            (prisma.company.findUnique as jest.Mock).mockResolvedValue({ id: 'comp-1', isActive: true });
        });

        it('expired trial par 403 Subscription expired', async () => {
            (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue({
                status: 'trial',
                trialEndsAt: past(),
                currentPeriodEnd: null,
            });
            const res = mockRes();
            const next = jest.fn();

            await authenticate(makeReq(generateToken('user-1')), res, next);

            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json).toHaveBeenCalledWith({ error: 'Subscription expired' });
            expect(next).not.toHaveBeenCalled();
        });

        it('expired active par 403 Subscription expired', async () => {
            (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue({
                status: 'active',
                trialEndsAt: null,
                currentPeriodEnd: past(),
            });
            const res = mockRes();
            const next = jest.fn();

            await authenticate(makeReq(generateToken('user-1')), res, next);

            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json).toHaveBeenCalledWith({ error: 'Subscription expired' });
            expect(next).not.toHaveBeenCalled();
        });

        it('subscription na ho to allow (purana behaviour)', async () => {
            (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(null);
            const res = mockRes();
            const next = jest.fn();

            await authenticate(makeReq(generateToken('user-1')), res, next);

            expect(next).toHaveBeenCalledTimes(1);
            expect(res.status).not.toHaveBeenCalled();
        });

        it('valid trial allow', async () => {
            (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue({
                status: 'trial',
                trialEndsAt: future(),
                currentPeriodEnd: null,
            });
            const res = mockRes();
            const next = jest.fn();

            await authenticate(makeReq(generateToken('user-1')), res, next);

            expect(next).toHaveBeenCalledTimes(1);
        });

        it("status 'expired' (nightly job) par dates future hone ke bawajood 403", async () => {
            (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue({
                status: 'expired',
                trialEndsAt: future(),
                currentPeriodEnd: future(),
            });
            const res = mockRes();
            const next = jest.fn();

            await authenticate(makeReq(generateToken('user-1')), res, next);

            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json).toHaveBeenCalledWith({ error: 'Subscription expired' });
            expect(next).not.toHaveBeenCalled();
        });

        it('platform admin expired subscription par bhi exempt', async () => {
            (prisma.user.findUnique as jest.Mock).mockResolvedValue({
                id: 'admin-1',
                isActive: true,
                companyId: null,
                password: 'hash-1',
                employee: null,
                roles: [{ role: { name: 'Super Admin', isSystem: true, permissions: [] } }],
            });
            const res = mockRes();
            const next = jest.fn();

            await authenticate(makeReq(generateToken('admin-1')), res, next);

            expect(next).toHaveBeenCalledTimes(1);
            expect(prisma.tenantSubscription.findUnique).not.toHaveBeenCalled();
        });
    });
});

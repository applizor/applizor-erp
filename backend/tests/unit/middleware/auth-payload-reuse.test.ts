// NOTE: pehle config/env import karo taaki dotenv JWT_SECRET load kare aur
// utils/jwt + rateLimiter dono same secret dekhein (import order matter karta hai).
import '@/config/env';
import jwt from 'jsonwebtoken';
import prisma from '@/prisma/client';
import { authenticate } from '@/middleware/auth';
import { tenantKeyGenerator } from '@/middleware/rateLimiter';
import { generateToken } from '@/utils/jwt';

// Perf audit #6: rate limiter pehle se JWT verify karta hai; authenticate wahi
// verified payload (req.authPayload) reuse kare, dobara jwt.verify na ho.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        user: { findUnique: jest.fn() },
        tenantSubscription: { findUnique: jest.fn() },
    },
}));

const userFindUnique = prisma.user.findUnique as unknown as jest.Mock;
const subscriptionFindUnique = prisma.tenantSubscription.findUnique as unknown as jest.Mock;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

describe('rateLimiter → auth JWT verify reuse', () => {
    beforeEach(() => {
        subscriptionFindUnique.mockResolvedValue(null);
        userFindUnique.mockResolvedValue({
            id: 'user-1',
            isActive: true,
            companyId: null,
            password: 'hash-1',
            employee: null,
            roles: [],
        });
    });

    it('ek request par jwt.verify sirf ek baar (limiter verifies, auth reuses)', async () => {
        const verifySpy = jest.spyOn(jwt, 'verify');
        const req: any = {
            headers: { authorization: `Bearer ${generateToken('user-1')}` },
            ip: '127.0.0.1',
        };

        tenantKeyGenerator(req);
        expect(verifySpy).toHaveBeenCalledTimes(1);
        expect(req.authPayload).toEqual(expect.objectContaining({ userId: 'user-1' }));

        const res = mockRes();
        const next = jest.fn();
        await authenticate(req, res, next);

        expect(verifySpy).toHaveBeenCalledTimes(1); // authenticate ne dobara verify nahi kiya
        expect(next).toHaveBeenCalledTimes(1);
    });

    it('do limiter calls par bhi verify ek hi baar', () => {
        const verifySpy = jest.spyOn(jwt, 'verify');
        const req: any = {
            headers: { authorization: `Bearer ${generateToken('user-1')}` },
            ip: '127.0.0.1',
        };

        tenantKeyGenerator(req);
        tenantKeyGenerator(req);

        expect(verifySpy).toHaveBeenCalledTimes(1);
    });
});

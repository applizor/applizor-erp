import prisma from '@/prisma/client';
import { authenticate } from '@/middleware/auth';
import { authenticateClient } from '@/middleware/client.auth';
import { generateToken, passwordFingerprint } from '@/utils/jwt';

// B1b-2: password badalne par purane JWT invalid (pwd claim = password hash fingerprint).
jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn() },
    company: { findUnique: jest.fn() },
    tenantSubscription: { findUnique: jest.fn() },
    client: { findFirst: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const makeReq = (token: string) => ({
    headers: { authorization: `Bearer ${token}` },
    ip: '127.0.0.1',
} as any);

describe('B1b-2 password-change token revocation', () => {
    describe('passwordFingerprint', () => {
        it('8 hex chars, deterministic, hash-dependent', () => {
            const fp = passwordFingerprint('bcrypt-hash-a');
            expect(fp).toMatch(/^[0-9a-f]{8}$/);
            expect(passwordFingerprint('bcrypt-hash-a')).toBe(fp);
            expect(passwordFingerprint('bcrypt-hash-b')).not.toBe(fp);
        });

        it('null/empty password hash par undefined', () => {
            expect(passwordFingerprint(null)).toBeUndefined();
            expect(passwordFingerprint(undefined)).toBeUndefined();
            expect(passwordFingerprint('')).toBeUndefined();
        });
    });

    describe('authenticate pwd claim', () => {
        beforeEach(() => {
            (prisma.user.findUnique as jest.Mock).mockResolvedValue({
                id: 'user-1',
                isActive: true,
                companyId: null,
                password: 'current-hash',
                employee: null,
                roles: [],
            });
        });

        it('matching fingerprint allow', async () => {
            const token = generateToken('user-1', 'staff', passwordFingerprint('current-hash'));
            const res = mockRes();
            const next = jest.fn();

            await authenticate(makeReq(token), res, next);

            expect(next).toHaveBeenCalledTimes(1);
            expect(res.status).not.toHaveBeenCalled();
        });

        it('mismatch (password change ke baad purana token) 401', async () => {
            const token = generateToken('user-1', 'staff', passwordFingerprint('old-hash'));
            const res = mockRes();
            const next = jest.fn();

            await authenticate(makeReq(token), res, next);

            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith({ error: 'Session expired, please login again' });
            expect(next).not.toHaveBeenCalled();
        });

        it('legacy claim-less token allow', async () => {
            const token = generateToken('user-1');
            const res = mockRes();
            const next = jest.fn();

            await authenticate(makeReq(token), res, next);

            expect(next).toHaveBeenCalledTimes(1);
            expect(res.status).not.toHaveBeenCalled();
        });
    });

    describe('authenticateClient pwd claim', () => {
        beforeEach(() => {
            (prisma.client.findFirst as jest.Mock).mockResolvedValue({
                id: 'client-1',
                password: 'client-hash',
                status: 'active',
                portalAccess: true,
                company: { id: 'comp-1' },
            });
        });

        it('matching fingerprint allow', async () => {
            const token = generateToken('client-1', 'client', passwordFingerprint('client-hash'));
            const res = mockRes();
            const next = jest.fn();

            await authenticateClient(makeReq(token), res, next);

            expect(next).toHaveBeenCalledTimes(1);
            expect(res.status).not.toHaveBeenCalled();
        });

        it('mismatch (client password change ke baad purana token) 401', async () => {
            const token = generateToken('client-1', 'client', passwordFingerprint('old-hash'));
            const res = mockRes();
            const next = jest.fn();

            await authenticateClient(makeReq(token), res, next);

            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith({ error: 'Session expired, please login again' });
            expect(next).not.toHaveBeenCalled();
        });

        it('legacy claim-less token allow', async () => {
            const token = generateToken('client-1');
            const res = mockRes();
            const next = jest.fn();

            await authenticateClient(makeReq(token), res, next);

            expect(next).toHaveBeenCalledTimes(1);
            expect(res.status).not.toHaveBeenCalled();
        });

        it('client.password null ho to claim verify na karo', async () => {
            (prisma.client.findFirst as jest.Mock).mockResolvedValue({
                id: 'client-1',
                password: null,
                status: 'active',
                portalAccess: true,
                company: { id: 'comp-1' },
            });
            const token = generateToken('client-1', 'client', 'some-old-fingerprint');
            const res = mockRes();
            const next = jest.fn();

            await authenticateClient(makeReq(token), res, next);

            expect(next).toHaveBeenCalledTimes(1);
            expect(res.status).not.toHaveBeenCalled();
        });
    });
});

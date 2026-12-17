import prisma from '@/prisma/client';
import { authenticate } from '@/middleware/auth';
import { generateToken } from '@/utils/jwt';

// Perf audit #6: authenticate me company suspension ke liye alag DB round-trip
// nahi — wahi user query include me company aati hai (ek hi query).

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        user: { findUnique: jest.fn() },
        company: { findUnique: jest.fn() },
        tenantSubscription: { findUnique: jest.fn() },
    },
}));

const userFindUnique = prisma.user.findUnique as unknown as jest.Mock;
const companyFindUnique = prisma.company.findUnique as unknown as jest.Mock;
const subscriptionFindUnique = prisma.tenantSubscription.findUnique as unknown as jest.Mock;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const makeReq = (token: string) =>
    ({ headers: { authorization: `Bearer ${token}` }, ip: '127.0.0.1' } as any);

const userWithCompany = (company: any, overrides: Record<string, any> = {}) => ({
    id: 'user-1',
    isActive: true,
    companyId: 'comp-1',
    password: 'hash-1',
    employee: null,
    roles: [],
    company,
    ...overrides,
});

describe('authenticate single company query', () => {
    beforeEach(() => {
        subscriptionFindUnique.mockResolvedValue(null);
        companyFindUnique.mockResolvedValue({ id: 'comp-1', isActive: true });
    });

    it('company user query ke include se aati hai, alag company.findUnique nahi hota', async () => {
        userFindUnique.mockResolvedValue(userWithCompany({ id: 'comp-1', isActive: true }));
        const res = mockRes();
        const next = jest.fn();

        await authenticate(makeReq(generateToken('user-1')), res, next);

        expect(next).toHaveBeenCalledTimes(1);
        expect(companyFindUnique).not.toHaveBeenCalled();
        expect(userFindUnique).toHaveBeenCalledWith(
            expect.objectContaining({
                include: expect.objectContaining({
                    company: { select: { id: true, isActive: true } },
                }),
            })
        );
    });

    it('suspended company reject (403)', async () => {
        userFindUnique.mockResolvedValue(userWithCompany({ id: 'comp-1', isActive: false }));
        const res = mockRes();
        const next = jest.fn();

        await authenticate(makeReq(generateToken('user-1')), res, next);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'Your company account has been suspended' });
        expect(next).not.toHaveBeenCalled();
        expect(companyFindUnique).not.toHaveBeenCalled();
    });

    it('active company allow', async () => {
        userFindUnique.mockResolvedValue(userWithCompany({ id: 'comp-1', isActive: true }));
        const res = mockRes();
        const next = jest.fn();

        await authenticate(makeReq(generateToken('user-1')), res, next);

        expect(next).toHaveBeenCalledTimes(1);
        expect(res.status).not.toHaveBeenCalled();
    });

    it('companyId null ho to company/subscription check skip', async () => {
        userFindUnique.mockResolvedValue(userWithCompany(null, { companyId: null }));
        const res = mockRes();
        const next = jest.fn();

        await authenticate(makeReq(generateToken('user-1')), res, next);

        expect(next).toHaveBeenCalledTimes(1);
        expect(companyFindUnique).not.toHaveBeenCalled();
        expect(subscriptionFindUnique).not.toHaveBeenCalled();
    });
});

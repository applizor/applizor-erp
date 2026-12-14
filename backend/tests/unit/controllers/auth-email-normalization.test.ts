import prisma from '@/prisma/client';
import { register, login, forgotPassword } from '@/controllers/auth.controller';
import { hashPassword, comparePassword } from '@/utils/password';
import { sendEmail } from '@/services/email.service';

// B1b-3: email normalization (trim + lowercase) register/login/forgot me.
jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    tenantSubscription: { findUnique: jest.fn() },
    company: { update: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/utils/password', () => ({
    hashPassword: jest.fn(async (p: string) => `hashed:${p}`),
    comparePassword: jest.fn(async () => true),
}));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/services/email.service', () => ({ sendEmail: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/controllers/platform.controller', () => ({ initializeCompanyDefaults: jest.fn().mockResolvedValue(undefined) }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

describe('B1b-3 email normalization', () => {
    beforeEach(() => {
        // jest config resetMocks: true factory implementations clear kar deta hai
        (hashPassword as jest.Mock).mockImplementation(async (p: string) => `hashed:${p}`);
        (comparePassword as jest.Mock).mockResolvedValue(true);
        (sendEmail as jest.Mock).mockResolvedValue(undefined);
    });

    it('register mixed-case email ko lowercase me lookup/create karta hai', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
        const tx = {
            role: { findFirst: jest.fn().mockResolvedValue(null) },
            user: { create: jest.fn(async ({ data }: any) => ({ id: 'u-new', ...data })) },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));

        const res = mockRes();
        await register({
            body: { email: 'User@X.com', password: 'secret123', firstName: 'A', lastName: 'B' },
        } as any, res);

        expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: 'user@x.com' } });
        expect(tx.user.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ email: 'user@x.com' }) }),
        );
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('login mixed-case email se bhi lowercase user dhundhta hai', async () => {
        const user = {
            id: 'u1', email: 'user@x.com', password: 'hashed', isActive: true,
            company: null, companyId: null, roles: [],
        };
        (prisma.user.findUnique as jest.Mock).mockImplementation(async ({ where }: any) =>
            where.email === 'user@x.com' ? user : null);
        (prisma.user.update as jest.Mock).mockResolvedValue({});

        const res = mockRes();
        await login({ body: { email: '  USER@X.com ', password: 'secret123' } } as any, res);

        expect(prisma.user.findUnique).toHaveBeenCalledWith(
            expect.objectContaining({ where: { email: 'user@x.com' } }),
        );
        expect(res.status).not.toHaveBeenCalledWith(401);
        expect((res.json as jest.Mock).mock.calls[0][0].token).toBeTruthy();
    });

    it('forgotPassword mixed-case email ko lowercase me lookup karta hai', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({
            id: 'u1', email: 'user@x.com',
        });
        (prisma.user.update as jest.Mock).mockResolvedValue({});

        const res = mockRes();
        await forgotPassword({ body: { email: ' User@X.com ' } } as any, res);

        expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: 'user@x.com' } });
    });
});

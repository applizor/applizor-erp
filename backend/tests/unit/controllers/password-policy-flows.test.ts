import prisma from '@/prisma/client';
import { register, resetPassword, inviteUser } from '@/controllers/auth.controller';
import { hashPassword } from '@/utils/password';
import { isStrongPassword } from '@/utils/password-policy';
import { PermissionService } from '@/services/permission.service';

// PM-6 item 2: password policy register / resetPassword / inviteUser par apply.
jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), count: jest.fn() },
    tenantSubscription: { findUnique: jest.fn() },
    company: { update: jest.fn() },
    role: { findFirst: jest.fn() },
    country: { findFirst: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/utils/password', () => ({ hashPassword: jest.fn(), comparePassword: jest.fn() }));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/services/email.service', () => ({ sendEmail: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/controllers/platform.controller', () => ({ initializeCompanyDefaults: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/services/permission.service', () => ({ PermissionService: { hasBasicPermission: jest.fn() } }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const baseRegisterBody = {
    email: 'owner@acme.com',
    firstName: 'Owner',
    lastName: 'Acme',
    companyName: 'Acme',
};

const setupRegisterTx = () => {
    const tx = {
        country: { findFirst: jest.fn().mockResolvedValue({ id: 'in-country', code: 'IN', currency: { code: 'INR' } }) },
        company: { create: jest.fn(async ({ data }: any) => ({ id: 'c-new', ...data })) },
        tenantPlan: { findFirst: jest.fn().mockResolvedValue(null) },
        role: { findFirst: jest.fn().mockResolvedValue({ id: 'role-admin' }) },
        user: { create: jest.fn(async ({ data }: any) => ({ id: 'u-new', ...data })) },
    };
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));
    return tx;
};

beforeEach(() => {
    (hashPassword as jest.Mock).mockImplementation(async (p: string) => `hashed:${p}`);
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: 'u1', email: 'user@acme.com' });
    (prisma.user.update as jest.Mock).mockResolvedValue({ id: 'u1' });
    (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.role.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.user.create as jest.Mock).mockResolvedValue({ id: 'u2', email: 'new@acme.com' });
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
});

describe('register password policy', () => {
    it('weak password 400 (koi company/user create nahi)', async () => {
        const tx = setupRegisterTx();
        const res = mockRes();

        await register({ body: { ...baseRegisterBody, password: 'weakpass' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(tx.company.create).not.toHaveBeenCalled();
        expect(tx.user.create).not.toHaveBeenCalled();
    });

    it('strong password register pass karta hai', async () => {
        const tx = setupRegisterTx();
        const res = mockRes();

        await register({ body: { ...baseRegisterBody, password: 'secret123' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(tx.user.create).toHaveBeenCalledTimes(1);
    });
});

describe('resetPassword password policy', () => {
    it('weak newPassword 400, token lookup hi nahi hota', async () => {
        const res = mockRes();

        await resetPassword({ body: { token: 'tok', newPassword: 'weakpass' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.user.findFirst).not.toHaveBeenCalled();
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('strong newPassword reset karta hai', async () => {
        const res = mockRes();

        await resetPassword({ body: { token: 'tok', newPassword: 'secret123' } } as any, res);

        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('successful') }));
        expect(prisma.user.update).toHaveBeenCalledTimes(1);
    });
});

describe('inviteUser temporary password', () => {
    it('generated temp password hamesha policy pass karta hai', async () => {
        // D5: invite seat-check fail-closed hai, isliye valid subscription chahiye.
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue({
            status: 'trial',
            trialEndsAt: null,
            currentPeriodEnd: null,
            plan: { maxUsers: 10 },
        });
        const res = mockRes();

        await inviteUser({ user: { companyId: 'comp-1', roles: [] }, body: { email: 'new@acme.com' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(201);
        const hashedPlain = (hashPassword as jest.Mock).mock.calls[0][0] as string;
        expect(isStrongPassword(hashedPlain)).toBe(true);
    });
});

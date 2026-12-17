import prisma from '@/prisma/client';
import { onboardTenant, provisionTenantAdmin } from '@/controllers/platform.controller';
import { hashPassword } from '@/utils/password';
import { runWithoutCompanyContext } from '@/utils/context';

// PM-6 item 2: platform admin create flows bhi password policy follow karein.
jest.mock('@/prisma/client', () => ({
    company: { findFirst: jest.fn(), findUnique: jest.fn() },
    user: { findUnique: jest.fn(), create: jest.fn() },
    role: { findFirst: jest.fn() },
    tenantPlan: { findUnique: jest.fn() },
    country: { findFirst: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/utils/password', () => ({ hashPassword: jest.fn() }));
jest.mock('@/services/email.service', () => ({ sendEmail: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/utils/context', () => ({
    runWithoutCompanyContext: jest.fn(async (fn: any) => fn()),
}));
jest.mock('@/services/payment.service', () => ({ __esModule: true, default: {} }));
jest.mock('@/services/platform-accounting.service', () => ({}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

let tx: any;

beforeEach(() => {
    (hashPassword as jest.Mock).mockImplementation(async (p: string) => `hashed:${p}`);
    (runWithoutCompanyContext as jest.Mock).mockImplementation(async (fn: any) => fn());
    (prisma.company.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({
        id: 'c-1',
        name: 'Acme',
        email: 'info@acme.com',
        phone: null,
        tenantSubscription: null,
        _count: { users: 0, employees: 0 },
    });
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.role.findFirst as jest.Mock).mockResolvedValue({ id: 'admin-role' });
    (prisma.tenantPlan.findUnique as jest.Mock).mockResolvedValue({
        id: 'plan-1',
        code: 'starter_monthly',
        billingInterval: 'monthly',
        enabledModules: null,
    });

    tx = {
        company: { create: jest.fn(async ({ data }: any) => ({ id: 'c-new', ...data })) },
        tenantSubscription: { create: jest.fn().mockResolvedValue({}) },
        user: { create: jest.fn().mockResolvedValue({ id: 'u-new', email: 'admin@acme.com' }) },
    };
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));
    (prisma.user.create as jest.Mock).mockResolvedValue({ id: 'u-prov', email: 'admin@acme.com' });
});

describe('onboardTenant password policy', () => {
    it('weak adminPassword 400 (company create nahi)', async () => {
        const res = mockRes();

        await onboardTenant({
            body: { name: 'Acme', email: 'info@acme.com', adminEmail: 'admin@acme.com', adminPassword: 'weakpass', sendWelcomeEmail: false },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(tx.company.create).not.toHaveBeenCalled();
    });

    it('strong adminPassword accept, omitted par compliant generated password', async () => {
        const res = mockRes();
        await onboardTenant({
            body: { name: 'Acme', email: 'info@acme.com', adminEmail: 'admin@acme.com', adminPassword: 'secret123', sendWelcomeEmail: false },
        } as any, res);
        expect(res.status).toHaveBeenCalledWith(201);

        const res2 = mockRes();
        await onboardTenant({
            body: { name: 'Acme2', email: 'info2@acme.com', adminEmail: 'admin2@acme.com', sendWelcomeEmail: false },
        } as any, res2);
        expect(res2.status).toHaveBeenCalledWith(201);
        const generated = (hashPassword as jest.Mock).mock.calls.at(-1)![0] as string;
        expect(generated).toMatch(/[A-Za-z]/);
        expect(generated).toMatch(/[0-9]/);
    });
});

describe('provisionTenantAdmin password policy', () => {
    it('weak adminPassword 400 (admin create nahi)', async () => {
        const res = mockRes();

        await provisionTenantAdmin({
            params: { id: 'c-1' },
            body: { adminEmail: 'admin@acme.com', adminPassword: 'weakpass', sendWelcomeEmail: false },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('strong adminPassword accept', async () => {
        const res = mockRes();

        await provisionTenantAdmin({
            params: { id: 'c-1' },
            body: { adminEmail: 'admin@acme.com', adminPassword: 'secret123', sendWelcomeEmail: false },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.user.create).toHaveBeenCalledTimes(1);
    });
});

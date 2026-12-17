import prisma from '@/prisma/client';
import { register } from '@/controllers/auth.controller';
import { hashPassword } from '@/utils/password';

// MC-3 item 1: register body ke countryId/countryCode se company currency/timezone/locale.
jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn(), create: jest.fn() },
    tenantSubscription: { findUnique: jest.fn() },
    company: { update: jest.fn() },
    country: { findFirst: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/utils/password', () => ({
    hashPassword: jest.fn(),
    comparePassword: jest.fn(),
}));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/services/email.service', () => ({ sendEmail: jest.fn() }));
jest.mock('@/controllers/platform.controller', () => ({
    initializeCompanyDefaults: jest.fn().mockResolvedValue(undefined),
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const baseBody = {
    email: 'owner@acme.com',
    password: 'secret123',
    firstName: 'Owner',
    lastName: 'Acme',
    companyName: 'Acme',
};

const setupTx = () => {
    const companyCreate = jest.fn(async ({ data }: any) => ({ id: 'c-new', ...data }));
    const tx = {
        country: { findFirst: jest.fn().mockResolvedValue({ id: 'in-country', code: 'IN', currency: { code: 'INR' } }) },
        company: { create: companyCreate },
        tenantPlan: { findFirst: jest.fn().mockResolvedValue(null) },
        role: { findFirst: jest.fn().mockResolvedValue({ id: 'role-admin' }) },
        user: { create: jest.fn(async ({ data }: any) => ({ id: 'u-new', ...data })) },
    };
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));
    return { tx, companyCreate };
};

describe('MC-3 register country defaults', () => {
    beforeEach(() => {
        (hashPassword as jest.Mock).mockImplementation(async (p: string) => `hashed:${p}`);
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(null);
    });

    it('register with US countryCode → USD / en-US / America/New_York', async () => {
        (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'us', code: 'US', currency: { code: 'USD' } });
        const { companyCreate } = setupTx();

        const res = mockRes();
        await register({ body: { ...baseBody, countryCode: 'us' } } as any, res);

        expect(prisma.country.findFirst).toHaveBeenCalledWith({
            where: { code: 'US' },
            include: { currency: true },
        });
        expect(companyCreate).toHaveBeenCalledWith({
            data: expect.objectContaining({
                countryId: 'us',
                currency: 'USD',
                timezone: 'America/New_York',
                locale: 'en-US',
                // MC-HYBRID-A: US fiscal year calendar (Jan 1).
                fiscalYearStartMonth: 1,
                fiscalYearStartDay: 1,
            }),
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('register with GB countryCode → fiscal year Apr 6', async () => {
        (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'gb', code: 'GB', currency: { code: 'GBP' } });
        const { companyCreate } = setupTx();

        const res = mockRes();
        await register({ body: { ...baseBody, countryCode: 'gb' } } as any, res);

        expect(companyCreate).toHaveBeenCalledWith({
            data: expect.objectContaining({
                countryId: 'gb',
                fiscalYearStartMonth: 4,
                fiscalYearStartDay: 6,
            }),
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('register without country → existing behaviour INR / Asia/Kolkata / en-IN', async () => {
        const { tx, companyCreate } = setupTx();

        const res = mockRes();
        await register({ body: baseBody } as any, res);

        expect(prisma.country.findFirst).not.toHaveBeenCalled();
        expect(tx.country.findFirst).toHaveBeenCalledWith({ where: { code: 'IN' } });
        expect(companyCreate).toHaveBeenCalledWith({
            data: expect.objectContaining({
                countryId: 'in-country',
                currency: 'INR',
                timezone: 'Asia/Kolkata',
                locale: 'en-IN',
                // IN fiscal year Apr 1.
                fiscalYearStartMonth: 4,
                fiscalYearStartDay: 1,
            }),
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('register invalid countryCode → 400 Invalid country', async () => {
        (prisma.country.findFirst as jest.Mock).mockResolvedValue(null);
        const { companyCreate } = setupTx();

        const res = mockRes();
        await register({ body: { ...baseBody, countryCode: 'ZZ' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid country' });
        expect(companyCreate).not.toHaveBeenCalled();
    });
});

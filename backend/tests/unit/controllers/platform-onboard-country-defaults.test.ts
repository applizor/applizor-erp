import prisma from '@/prisma/client';
import { onboardTenant } from '@/controllers/platform.controller';
import { hashPassword } from '@/utils/password';
import { runWithoutCompanyContext } from '@/utils/context';

// MC-3 item 1: onboardTenant countryId se company currency/timezone/locale.
jest.mock('@/prisma/client', () => ({
    company: { findFirst: jest.fn(), findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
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

describe('MC-3 onboardTenant country defaults', () => {
    let tx: any;

    beforeEach(() => {
        (hashPassword as jest.Mock).mockImplementation(async (p: string) => `hashed:${p}`);
        // resetMocks config factory implementation clear kar deta hai
        (runWithoutCompanyContext as jest.Mock).mockImplementation(async (fn: any) => fn());
        (prisma.company.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
        (prisma.role.findFirst as jest.Mock).mockResolvedValue({ id: 'admin-role' });
        (prisma.tenantPlan.findUnique as jest.Mock).mockResolvedValue({
            id: 'plan-1',
            code: 'starter_monthly',
            billingInterval: 'monthly',
            enabledModules: null,
        });
        (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'ae', code: 'AE', currency: { code: 'AED' } });

        tx = {
            company: { create: jest.fn(async ({ data }: any) => ({ id: 'c-new', ...data })) },
            tenantSubscription: { create: jest.fn().mockResolvedValue({}) },
            user: { create: jest.fn().mockResolvedValue({ id: 'u-new', email: 'admin@gulf.com' }) },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            id: 'c-new',
            name: 'Gulf LLC',
            tenantSubscription: null,
            _count: { users: 1, employees: 0 },
        });
    });

    it('onboardTenant UAE countryId → AED / Asia/Dubai / en-AE', async () => {
        const res = mockRes();
        await onboardTenant({
            body: {
                name: 'Gulf LLC',
                email: 'info@gulf.com',
                adminEmail: 'admin@gulf.com',
                adminPassword: 'secret123',
                countryId: 'ae',
                sendWelcomeEmail: false,
            },
        } as any, res);

        expect(prisma.country.findFirst).toHaveBeenCalledWith({
            where: { id: 'ae' },
            include: { currency: true },
        });
        expect(tx.company.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                countryId: 'ae',
                currency: 'AED',
                timezone: 'Asia/Dubai',
                locale: 'en-AE',
                // AE fiscal year calendar (Jan 1).
                fiscalYearStartMonth: 1,
                fiscalYearStartDay: 1,
            }),
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('explicit timezone/currency/locale country defaults ko beat karte hain', async () => {
        const res = mockRes();
        await onboardTenant({
            body: {
                name: 'Gulf LLC',
                email: 'info@gulf.com',
                adminEmail: 'admin@gulf.com',
                adminPassword: 'secret123',
                countryId: 'ae',
                timezone: 'Europe/London',
                locale: 'en-GB',
                currency: 'GBP',
                sendWelcomeEmail: false,
            },
        } as any, res);

        expect(tx.company.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                timezone: 'Europe/London',
                locale: 'en-GB',
                currency: 'GBP',
            }),
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });
});

import prisma from '@/prisma/client';
import {
    applyGlobalRulesToCompany,
    createCompanyStatutoryRule,
    createStatutoryRule,
    updateStatutoryRule,
} from '@/controllers/platform.controller';

// MC-1 QA fix: platform rule management API naye country-semantics fields
// (wageBaseType/period/slabMode) accept, validate aur persist karta hai.
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn() },
    statutoryRule: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
}));
jest.mock('@/services/payment.service', () => ({ __esModule: true, default: {} }));
jest.mock('@/utils/password', () => ({ hashPassword: jest.fn() }));
jest.mock('@/services/email.service', () => ({ sendEmail: jest.fn() }));
jest.mock('@/utils/context', () => ({ runWithoutCompanyContext: jest.fn(async (fn: any) => fn()) }));
jest.mock('@/services/platform-accounting.service', () => ({}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const globalPfRule = {
    id: 'global-pf',
    countryId: 'country-in',
    companyId: null,
    code: 'pf',
    name: 'Provident Fund',
    category: 'retirement',
    ruleType: 'percentage',
    employeeRate: 12,
    employerRate: 12,
    wageCeiling: 15000,
    slabData: null,
    wageBaseType: 'basic',
    period: 'monthly',
    slabMode: 'flat',
    effectiveFrom: new Date('2024-04-01'),
    effectiveTo: null,
    isActive: true,
};

const createBody = (overrides: Record<string, any> = {}) => ({
    countryId: 'country-in',
    code: 'pf',
    name: 'Provident Fund',
    category: 'retirement',
    ruleType: 'percentage',
    effectiveFrom: '2024-04-01',
    ...overrides,
});

describe('MC-1 platform statutory rule fields', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (prisma.statutoryRule.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'rule-new', ...data }));
        (prisma.statutoryRule.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'rule-1', ...data }));
        (prisma.statutoryRule.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ id: 'company-1', name: 'Acme' });
    });

    it('createStatutoryRule wageBaseType/period/slabMode persist karta hai', async () => {
        const res = mockRes();
        await createStatutoryRule({
            body: createBody({ wageBaseType: 'basic', period: 'monthly', slabMode: 'flat' }),
        } as any, res);

        expect(prisma.statutoryRule.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                wageBaseType: 'basic',
                period: 'monthly',
                slabMode: 'flat',
            }),
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('createStatutoryRule invalid wageBaseType ko 400 se reject karta hai (create nahi)', async () => {
        const res = mockRes();
        await createStatutoryRule({
            body: createBody({ wageBaseType: 'net' }),
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.statutoryRule.create).not.toHaveBeenCalled();
    });

    it('updateStatutoryRule period/slabMode update karta hai aur invalid slabMode reject karta hai', async () => {
        const res = mockRes();
        await updateStatutoryRule({
            params: { id: 'rule-1' },
            body: { period: 'annual', slabMode: 'marginal' },
        } as any, res);

        expect(prisma.statutoryRule.update).toHaveBeenCalledWith({
            where: { id: 'rule-1' },
            data: expect.objectContaining({ period: 'annual', slabMode: 'marginal' }),
        });

        const badRes = mockRes();
        await updateStatutoryRule({
            params: { id: 'rule-1' },
            body: { slabMode: 'progressive' },
        } as any, badRes);

        expect(badRes.status).toHaveBeenCalledWith(400);
        expect(prisma.statutoryRule.update).toHaveBeenCalledTimes(1);
    });

    it('applyGlobalRulesToCompany create branch fields copy karta hai', async () => {
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([globalPfRule]);
        const res = mockRes();

        await applyGlobalRulesToCompany({ params: { companyId: 'company-1' }, body: {} } as any, res);

        expect(prisma.statutoryRule.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'company-1',
                code: 'pf',
                wageBaseType: 'basic',
                period: 'monthly',
                slabMode: 'flat',
            }),
        });
    });

    it('applyGlobalRulesToCompany update branch fields copy karta hai', async () => {
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([globalPfRule]);
        (prisma.statutoryRule.findFirst as jest.Mock).mockResolvedValue({ id: 'company-pf' });
        const res = mockRes();

        await applyGlobalRulesToCompany({ params: { companyId: 'company-1' }, body: {} } as any, res);

        expect(prisma.statutoryRule.update).toHaveBeenCalledWith({
            where: { id: 'company-pf' },
            data: expect.objectContaining({
                wageBaseType: 'basic',
                period: 'monthly',
                slabMode: 'flat',
            }),
        });
    });

    it('createCompanyStatutoryRule company rule par bhi fields persist karta hai', async () => {
        const res = mockRes();
        await createCompanyStatutoryRule({
            user: { companyId: 'company-1' },
            body: createBody({ wageBaseType: 'gross', period: 'annual', slabMode: 'marginal' }),
        } as any, res);

        expect(prisma.statutoryRule.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'company-1',
                wageBaseType: 'gross',
                period: 'annual',
                slabMode: 'marginal',
            }),
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });
});

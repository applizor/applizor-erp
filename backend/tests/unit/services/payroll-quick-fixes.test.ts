import { PayrollService } from '@/services/payroll.service';
import prisma from '@/prisma/client';

// T8 (Phase A) quick fixes: PT object-form slabs + ptState, null max, toggle exact codes (CPF safe),
// statutory defaults ON for new configs, TDS statutory classification helper.
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn() },
    country: { findFirst: jest.fn() },
    statutoryRule: { findMany: jest.fn() },
    statutoryConfig: { findUnique: jest.fn(), create: jest.fn(), upsert: jest.fn() },
    salaryTemplate: { findUnique: jest.fn() },
}));

const baseRule = (overrides: Record<string, any>) => ({
    id: `rule-${overrides.code}`,
    countryId: 'mock-india-country-id',
    companyId: null,
    name: String(overrides.code).toUpperCase(),
    category: 'other',
    ruleType: 'percentage',
    effectiveFrom: new Date('2024-04-01'),
    effectiveTo: null,
    isActive: true,
    ...overrides,
});

describe('Payroll quick fixes (T8)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({
            pfEnabled: true,
            esiEnabled: true,
            professionalTaxEnabled: true,
            tdsEnabled: true,
        });
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: 'mock-india-country-id' });
        (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'mock-india-country-id', code: 'IN' });
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([]);
    });

    describe('PT slab object-form (C-19)', () => {
        it('state-keyed object slabData se ptState ka array unwrap hota hai', async () => {
            (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([
                baseRule({
                    code: 'pt', name: 'Professional Tax', category: 'tax', ruleType: 'slab',
                    slabData: {
                        Maharashtra: [{ min: 0, max: 25000, amount: 200 }],
                        Karnataka: [{ min: 0, max: 25000, amount: 150 }],
                    },
                }),
            ]);

            const result = await PayrollService.calculateStatutoryDeductions('company-1', 10000, 20000, 'Maharashtra');

            expect(result.pt).toBe(200);
        });

        it('top slab jiska max JSON null hai (Infinity) match hota hai', async () => {
            (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([
                baseRule({
                    code: 'pt', name: 'Professional Tax', category: 'tax', ruleType: 'slab',
                    slabData: {
                        Maharashtra: [
                            { min: 0, max: 10000, amount: 0 },
                            { min: 10001, max: null, amount: 300 },
                        ],
                    },
                }),
            ]);

            const result = await PayrollService.calculateStatutoryDeductions('company-1', 10000, 50000, 'Maharashtra');

            expect(result.pt).toBe(300);
        });

        it('slab rule ka employer contribution 0 hota hai (employee hi tax deta hai)', async () => {
            (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([
                baseRule({
                    code: 'pt', name: 'Professional Tax', category: 'tax', ruleType: 'slab',
                    slabData: { Maharashtra: [{ min: 0, max: 25000, amount: 200 }] },
                }),
            ]);

            const result = await PayrollService.calculateStatutoryDeductions('company-1', 10000, 20000, 'Maharashtra');

            expect(result.pt).toBe(200);
            expect(result.employerContributions.pt).toBe(0);
        });
    });

    describe('statutory toggle deletion exact codes (F2)', () => {
        it('pfEnabled=false sirf PF delete karta hai, CPF (SG) survive karta hai', async () => {
            (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({
                pfEnabled: false,
                esiEnabled: true,
                professionalTaxEnabled: true,
                tdsEnabled: true,
            });
            (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([
                baseRule({ code: 'PF', category: 'retirement', employeeRate: 12, employerRate: 12, wageCeiling: 15000 }),
                baseRule({ code: 'CPF', category: 'retirement', employeeRate: 20, employerRate: 17 }),
            ]);

            const result = await PayrollService.calculateStatutoryDeductions('company-1', 10000, 50000);

            expect(result.breakdown.PF).toBeUndefined();
            expect(result.breakdown.CPF).toBe(2000);
            expect(result.employerContributions.PF).toBeUndefined();
            expect(result.employerContributions.CPF).toBe(1700);
        });
    });

    describe('statutory config defaults (F2)', () => {
        it('naya config banate waqt pfEnabled/esiEnabled default true hote hain', async () => {
            (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue(null);
            (prisma.statutoryConfig.create as jest.Mock).mockImplementation(({ data }: any) =>
                Promise.resolve({ id: 'cfg-new', ...data }));

            const config = await PayrollService.getStatutoryConfig('company-new');

            expect(config.pfEnabled).toBe(true);
            expect(config.esiEnabled).toBe(true);
            expect(prisma.statutoryConfig.create).toHaveBeenCalledTimes(1);
        });

        it('existing config row ko chhua nahi jata (create nahi hota)', async () => {
            (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({
                id: 'cfg-old', companyId: 'company-1', pfEnabled: false, esiEnabled: false,
            });

            const config = await PayrollService.getStatutoryConfig('company-1');

            expect(config.pfEnabled).toBe(false);
            expect(prisma.statutoryConfig.create).not.toHaveBeenCalled();
        });
    });

    describe('TDS statutory classification (F4)', () => {
        it('TDS/Income Tax/Tax Deducted at Source statutory deduction hain', () => {
            expect(PayrollService.isStatutoryDeductionComponent('TDS')).toBe(true);
            expect(PayrollService.isStatutoryDeductionComponent('Income Tax')).toBe(true);
            expect(PayrollService.isStatutoryDeductionComponent('Tax Deducted at Source')).toBe(true);
        });

        it('non-statutory deduction (Loan) statutory nahi hai', () => {
            expect(PayrollService.isStatutoryDeductionComponent('Loan EMI')).toBe(false);
        });

        it('active rule code match statutory hai', () => {
            expect(PayrollService.isStatutoryDeductionComponent('Custom Stat', new Set(['CUSTOM STAT']))).toBe(true);
        });
    });
});

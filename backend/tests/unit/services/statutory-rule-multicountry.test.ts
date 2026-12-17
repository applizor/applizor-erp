import { StatutoryRuleService } from '@/services/statutory-rule.service';
import { PayrollService } from '@/services/payroll.service';
import prisma from '@/prisma/client';

// MC-1: multi-country statutory engine foundation.
// wageBaseType (gross|basic), period (monthly|annual), slabMode (flat|marginal),
// country-aware TDS skeleton (IN unchanged, non-IN rule-based).
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn() },
    country: { findFirst: jest.fn(), findUnique: jest.fn() },
    statutoryRule: { findMany: jest.fn() },
    statutoryConfig: { findUnique: jest.fn(), create: jest.fn() },
    taxDeclaration: { findFirst: jest.fn() },
    payroll: { findMany: jest.fn() },
}));

const rule = (overrides: Record<string, any>) => ({
    code: overrides.code,
    category: 'other',
    ruleType: 'percentage',
    ...overrides,
});

describe('MC-1 statutory rule engine', () => {
    describe('wageBaseType', () => {
        it('basic base 10% par basicSalary use karta hai, gross base grossSalary', () => {
            const basicRule = rule({ code: 'pf', category: 'retirement', employeeRate: 10, wageBaseType: 'basic' });
            const grossRule = rule({ code: 'social', category: 'social', employeeRate: 10, wageBaseType: 'gross' });

            expect(StatutoryRuleService.evaluateRule(basicRule, 20000, 10000).employee).toBe(1000);
            expect(StatutoryRuleService.evaluateRule(grossRule, 20000, 10000).employee).toBe(2000);
        });

        it('legacy fallback: wageBaseType null ho to pf/retirement basic, baaki gross (purana behaviour)', () => {
            const legacyPf = rule({ code: 'pf', category: 'retirement', employeeRate: 12, wageCeiling: 15000 });
            const legacyOther = rule({ code: 'bonus', category: 'other', employeeRate: 5 });

            // min(basic 10000, ceiling 15000) * 12% = 1200
            expect(StatutoryRuleService.evaluateRule(legacyPf, 50000, 10000).employee).toBe(1200);
            // gross 50000 * 5%
            expect(StatutoryRuleService.evaluateRule(legacyOther, 50000, 10000).employee).toBe(2500);
        });

        it('seeded IN PF shape (wageBaseType basic): basic 10,000 / gross 50,000 / ceiling 15,000 -> 1,200 (1,800 nahi)', () => {
            // Migration default 'gross' hota to min(50,000, 15,000)*12% = 1,800 kat-ta -
            // legacy IN PF/retirement rows basic base par honi chahiye (follow-up migration).
            const seededPf = rule({
                code: 'pf', category: 'retirement', employeeRate: 12, employerRate: 12,
                wageCeiling: 15000, wageBaseType: 'basic', period: 'monthly', slabMode: 'flat',
            });

            expect(StatutoryRuleService.evaluateRule(seededPf, 50000, 10000).employee).toBe(1200);
        });
    });

    describe('period', () => {
        it('annual percentage: wage x12, ceiling annual, amount /12 (monthly deduction)', () => {
            const base = {
                code: 'social_security', category: 'retirement', ruleType: 'percentage',
                employeeRate: 12, wageBaseType: 'gross', wageCeiling: 100000,
            };

            // monthly: min(10000, 100000) * 12% = 1200
            expect(StatutoryRuleService.evaluateRule(rule({ ...base, period: 'monthly' }), 10000, 10000).employee).toBe(1200);
            // annual: min(120000, 100000) * 12% = 12000 -> /12 = 1000
            expect(StatutoryRuleService.evaluateRule(rule({ ...base, period: 'annual' }), 10000, 10000).employee).toBe(1000);
        });

        it('annual marginal slab: slab bounds annual wage par lagte hain (US federal 2025)', () => {
            // 2025 single brackets + 0% band up to 15,000 standard deduction.
            const federalTax = rule({
                code: 'federal_tax', category: 'tax', ruleType: 'slab',
                wageBaseType: 'gross', period: 'annual', slabMode: 'marginal',
                slabData: [
                    { min: 0, max: 15000, rate: 0 },
                    { min: 15000, max: 26925, rate: 10 },
                    { min: 26925, max: 63475, rate: 12 },
                    { min: 63475, max: 118350, rate: 22 },
                    { min: 118350, max: 212300, rate: 24 },
                    { min: 212300, max: 265525, rate: 32 },
                    { min: 265525, max: 641350, rate: 35 },
                    { min: 641350, max: Infinity, rate: 37 },
                ],
            });

            // $8,000/mo -> annual 96,000. Hand calc:
            // 15,000@0% = 0 · (26,925-15,000)@10% = 1,192.50 · (63,475-26,925)@12% = 4,386
            // (96,000-63,475)@22% = 7,155.50 -> annual 12,734 -> /12 = 1,061.17 -> floor 1061
            expect(StatutoryRuleService.evaluateRule(federalTax, 8000, 8000).employee).toBe(1061);
        });
    });

    describe('slabMode marginal vs flat', () => {
        const bands = [
            { min: 0, max: 10000, rate: 10 },
            { min: 10000, max: Infinity, rate: 20 },
        ];

        it('flat whole-amount band deta hai, marginal sirf band me aaya hissa', () => {
            // flat: gross 20,000 dusre band me -> 20,000 * 20% = 4000
            expect(StatutoryRuleService.evaluateRule(
                rule({ code: 'x', ruleType: 'slab', slabMode: 'flat', slabData: bands }), 20000, 0,
            ).employee).toBe(4000);
            // marginal: 10,000@10% + 10,000@20% = 3000
            expect(StatutoryRuleService.evaluateRule(
                rule({ code: 'x', ruleType: 'slab', slabMode: 'marginal', slabData: bands }), 20000, 0,
            ).employee).toBe(3000);
        });

        it('GB NIC two-band marginal: £5,000/mo = 0%(1048) + 8%(3141) + 2%(811) = 267', () => {
            const nic = rule({
                code: 'nic', category: 'social', ruleType: 'slab',
                wageBaseType: 'gross', period: 'monthly', slabMode: 'marginal',
                slabData: [
                    { min: 0, max: 1048, rate: 0 },
                    { min: 1048, max: 4189, rate: 8 },
                    { min: 4189, max: Infinity, rate: 2 },
                ],
            });

            // 3,141*8% = 251.28 + 811*2% = 16.22 -> 267.50 -> floor 267
            expect(StatutoryRuleService.evaluateRule(nic, 5000, 5000).employee).toBe(267);
            // £1,000 pehle 0% band me -> 0
            expect(StatutoryRuleService.evaluateRule(nic, 1000, 1000).employee).toBe(0);
        });

        it('GB PAYE annual marginal: £5,000/mo -> annual 60,000 -> non-zero (952)', () => {
            const paye = rule({
                code: 'paye', category: 'tax', ruleType: 'slab',
                wageBaseType: 'gross', period: 'annual', slabMode: 'marginal',
                slabData: [
                    { min: 0, max: 12570, rate: 0 },
                    { min: 12570, max: 50270, rate: 20 },
                    { min: 50270, max: 125140, rate: 40 },
                    { min: 125140, max: Infinity, rate: 45 },
                ],
            });

            // annual 60,000: 12,570@0% · 37,700@20% = 7,540 · 9,730@40% = 3,892
            // -> 11,432/yr -> /12 = 952.67 -> floor 952
            const result = StatutoryRuleService.evaluateRule(paye, 5000, 5000);
            expect(result.employee).toBe(952);
            expect(result.employee).toBeGreaterThan(0);
        });
    });

    describe('slab employer share', () => {
        it('tax slab ka employer 0, non-tax slab ka employer = employee', () => {
            const slabs = [{ min: 0, max: 10000, amount: 200 }];

            const taxRule = rule({ code: 'pt', category: 'tax', ruleType: 'slab', slabData: slabs });
            const socialRule = rule({ code: 'nic', category: 'social', ruleType: 'slab', slabData: slabs });

            expect(StatutoryRuleService.evaluateRule(taxRule, 5000, 5000)).toEqual({ employee: 200, employer: 0, total: 200 });
            expect(StatutoryRuleService.evaluateRule(socialRule, 5000, 5000)).toEqual({ employee: 200, employer: 200, total: 400 });
        });
    });

    describe('country samples', () => {
        it('SG CPF gross base: gross 6,000 (basic 4,000) -> 20% = 1,200 employee', () => {
            const cpf = rule({
                code: 'cpf', category: 'retirement', employeeRate: 20, employerRate: 17,
                wageBaseType: 'gross', period: 'monthly', wageCeiling: 6000,
            });

            expect(StatutoryRuleService.evaluateRule(cpf, 6000, 4000).employee).toBe(1200);
        });

        it('AE social security 5%: gross 10,000 -> employee 500, employer 1,250', () => {
            const ae = rule({
                code: 'social_security', category: 'social', employeeRate: 5, employerRate: 12.5,
                wageBaseType: 'gross', period: 'monthly',
            });

            expect(StatutoryRuleService.evaluateRule(ae, 10000, 5000)).toEqual({ employee: 500, employer: 1250, total: 1750 });
        });

        it('IN regression: PF basic+ceiling, ESI ceiling cut, PT array-form flat', () => {
            const pf = rule({ code: 'pf', category: 'retirement', employeeRate: 12, employerRate: 12, wageCeiling: 15000 });
            const esi = rule({ code: 'esi', category: 'health', employeeRate: 0.75, employerRate: 3.25, wageCeiling: 21000 });
            const pt = rule({
                code: 'pt', category: 'tax', ruleType: 'slab',
                slabData: [{ min: 0, max: 15000, amount: 0 }, { min: 15001, max: 9999999, amount: 200 }],
            });

            expect(StatutoryRuleService.evaluateRule(pf, 50000, 10000).employee).toBe(1200);
            expect(StatutoryRuleService.evaluateRule(esi, 25000, 15000).employee).toBe(0);
            expect(StatutoryRuleService.evaluateRule(pt, 30000, 10000).employee).toBe(200);
        });
    });
});

describe('MC-1 country-aware TDS', () => {
    const federalTaxRow = {
        id: 'rule-fed', countryId: 'country-us', companyId: null,
        code: 'federal_tax', name: 'Federal Income Tax', category: 'tax', ruleType: 'slab',
        employeeRate: null, employerRate: null, wageCeiling: null,
        wageBaseType: 'gross', period: 'annual', slabMode: 'marginal',
        slabData: [
            { min: 0, max: 15000, rate: 0 },
            { min: 15000, max: 26925, rate: 10 },
            { min: 26925, max: 63475, rate: 12 },
            { min: 63475, max: 118350, rate: 22 },
            { min: 118350, max: 212300, rate: 24 },
            { min: 212300, max: 265525, rate: 32 },
            { min: 265525, max: 641350, rate: 35 },
            { min: 641350, max: Infinity, rate: 37 },
        ],
        effectiveFrom: new Date('2025-01-01'), effectiveTo: null, isActive: true,
    };

    beforeEach(() => {
        jest.clearAllMocks();
        (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({ tdsEnabled: true });
        (prisma.taxDeclaration.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.payroll.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'country-in', code: 'IN' });
    });

    it('US: federal marginal annual tax, Dec par poora annual amount (YTD 0)', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: 'country-us' });
        (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'US' });
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([federalTaxRow]);

        // annual 96,000 -> 12,734 tax (hand calc upar); month 12 -> remainingMonths 1
        expect(await PayrollService.calculateTDS('emp-1', 'comp-1', 8000, 12, 2026)).toBe(12734);
    });

    it('US: tax rules na hon to 0 (Indian TDS kisi aur country par nahi chalta)', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: 'country-us' });
        (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'US' });
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([]);

        expect(await PayrollService.calculateTDS('emp-1', 'comp-1', 8000, 12, 2026)).toBe(0);
    });

    it('IN: country IN hone par Indian slab calculation hi chalti hai (regression)', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: 'country-in' });
        (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'IN' });
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([]);

        // new regime, monthly 80,000 -> annual 9,60,000 - 75,000 = 8,85,000 taxable
        // -> 20,000 + 85,000*10% = 28,500 -> cess 4% = 29,640;
        // MC-HYBRID-A: Dec par Apr-Mar FY me 4 months bache (Dec-Mar), isliye 29,640/4 = 7,410.
        expect(await PayrollService.calculateTDS('emp-1', 'comp-1', 80000, 12, 2026)).toBe(7410);
    });
});

describe('MC-1 ptState scoping', () => {
    it('ptState undefined par Maharashtra default nahi lagta (state-keyed PT object)', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: 'country-us' });
        (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'country-us', code: 'US' });
        (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({
            pfEnabled: true, esiEnabled: true, professionalTaxEnabled: true, tdsEnabled: true,
        });
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([{
            id: 'rule-pt', countryId: 'country-in', companyId: null, code: 'pt', name: 'Professional Tax',
            category: 'tax', ruleType: 'slab', employeeRate: null, employerRate: null, wageCeiling: null,
            slabData: { Maharashtra: [{ min: 0, max: 25000, amount: 200 }] },
            effectiveFrom: new Date('2024-04-01'), effectiveTo: null, isActive: true,
        }]);

        const result = await PayrollService.calculateStatutoryDeductions('company-us', 10000, 20000, undefined);

        expect(result.pt).toBe(0);
    });
});

import prisma from '@/prisma/client';
import { PayrollService } from '@/services/payroll.service';
import { StatutoryRuleService } from '@/services/statutory-rule.service';

// MC-HYBRID-A: fiscal-window YTD, YTD tax label matching, Rule.eligibility
// (nationality/age/residency), SG CPF age bands, AE nationality gating.

jest.mock('@/prisma/client', () => ({
    statutoryConfig: { findUnique: jest.fn() },
    taxDeclaration: { findFirst: jest.fn() },
    payroll: { findMany: jest.fn() },
    company: { findUnique: jest.fn() },
    country: { findUnique: jest.fn(), findFirst: jest.fn() },
    statutoryRule: { findMany: jest.fn() },
}));

const usFederalTax = {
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

const setCompanyCountry = (code: string, companyOverrides: Record<string, any> = {}) => {
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({
        countryId: `country-${code.toLowerCase()}`,
        ...companyOverrides,
    });
    (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code });
};

const payrollRow = (year: number, month: number, gross: number, breakdown: Record<string, number>) => ({
    year, month, grossSalary: gross, deductionsBreakdown: breakdown,
});

/** prisma.payroll.findMany ko ytdFilters (Prisma OR array) ke hisaab se filter karata hai. */
const mockYtdRows = (rows: any[]) => {
    (prisma.payroll.findMany as jest.Mock).mockImplementation(async ({ where }: any) =>
        rows.filter(row => (where.OR as any[]).some(filter =>
            row.year === filter.year
            && (filter.month.gte === undefined || row.month >= filter.month.gte)
            && (filter.month.lt === undefined || row.month < filter.month.lt))));
};

const cpfRow = (overrides: Record<string, any>) => ({
    id: `rule-cpf-${overrides.employeeRate}`,
    companyId: null,
    code: 'cpf',
    name: 'Central Provident Fund',
    category: 'retirement',
    ruleType: 'percentage',
    wageBaseType: 'gross',
    period: 'monthly',
    slabMode: 'flat',
    wageCeiling: 8000,
    effectiveFrom: new Date('2026-01-01'),
    effectiveTo: null,
    isActive: true,
    ...overrides,
});

const flatCpf = cpfRow({ employeeRate: 20, employerRate: 17, effectiveFrom: new Date('2025-01-01') });
const cpfUpTo55 = cpfRow({ employeeRate: 20, employerRate: 17, eligibility: { maxAge: 55 } });
const cpf66to70 = cpfRow({ employeeRate: 7.5, employerRate: 9, eligibility: { minAge: 66, maxAge: 70 } });

const aeSocialRule = {
    id: 'rule-ae-social', countryId: 'country-ae', companyId: null,
    code: 'social_security', name: 'Social Security (UAE Nationals)', category: 'social',
    ruleType: 'percentage', employeeRate: 5, employerRate: 12.5, wageCeiling: null,
    wageBaseType: 'gross', period: 'monthly', slabMode: 'flat',
    eligibility: { nationalities: ['AE'] },
    effectiveFrom: new Date('2026-01-01'), effectiveTo: null, isActive: true,
};

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({ tdsEnabled: true });
    (prisma.taxDeclaration.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.payroll.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'country-in', code: 'IN' });
});

describe('MC-HYBRID-A YTD fiscal window', () => {
    it('IN: YTD scan Apr-Mar FY tak limited hai (pichhla FY exclude)', async () => {
        setCompanyCountry('IN');
        mockYtdRows([
            payrollRow(2026, 4, 100000, { TDS: 5000 }),
            // Pichhla FY (Feb 2026) - current FY 2026-27 me nahi aata.
            payrollRow(2026, 2, 100000, { TDS: 2000 }),
        ]);

        // May 2026: FY 2026-27, remaining 11.
        // annualGross projection = YTD gross 1,00,000 + 11 x 1,00,000 = 12,00,000
        // taxable = 11,25,000 -> 20,000 + 3,25,000 x 10% = 52,500; cess 4% = 54,600
        // monthly = floor((54,600 - 5,000) / 11) = floor(4,509.09) = 4,509
        // (agar Feb row count hota: already 7,000, projection 13,00,000 -> 5,390 - nahi aana chahiye)
        expect(await PayrollService.calculateTDS('emp-1', 'comp-1', 100000, 5, 2026)).toBe(4509);
    });

    it('US: YTD label matching PAYE ko bhi tax maanta hai (over-deduction nahi)', async () => {
        setCompanyCountry('US');
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([usFederalTax]);
        mockYtdRows([payrollRow(2026, 11, 88000, { PAYE: 3000 })]);

        // annual 96,000 -> federal 12,734; Dec (calendar FY) remaining 1 -> 12,734 - 3,000 = 9,734.
        // Purana matching sirf TDS/INCOME TAX dekhta tha -> 12,734 deta (double deduction).
        expect(await PayrollService.calculateTDS('emp-1', 'comp-1', 8000, 12, 2026)).toBe(9734);
    });

    it('annualGross projection YTD actual gross + remaining months se banti hai', async () => {
        setCompanyCountry('US');
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([usFederalTax]);
        mockYtdRows([payrollRow(2026, 11, 44000, {})]);

        // projection = 44,000 + 1 x 8,000 = 52,000 (fallback 96,000 nahi).
        // federal(52,000) = 11,925 x 10% + 25,075 x 12% = 1,192.50 + 3,009 = 4,201.50 -> floor 4,201.
        expect(await PayrollService.calculateTDS('emp-1', 'comp-1', 8000, 12, 2026)).toBe(4201);
    });
});

describe('MC-HYBRID-A Rule.eligibility', () => {
    const runCpf = (age?: number) => StatutoryRuleService.calculateAllDeductions(
        'comp-sg',
        { basicSalary: 4000, grossSalary: 6000, age },
        5, 2026,
        { countryId: 'country-sg', rules: [cpfUpTo55, cpf66to70, flatCpf] },
    );

    it('CPF age band: age 36 -> 20% employee / 17% employer', async () => {
        const result = await runCpf(36);

        expect(result.deductions.cpf).toBe(1200);
        expect(result.employerContributions.cpf).toBe(1020);
    });

    it('CPF age band: age 66 -> 7.5% employee / 9% employer', async () => {
        const result = await runCpf(66);

        expect(result.deductions.cpf).toBe(450);
        expect(result.employerContributions.cpf).toBe(540);
    });

    it('age missing ho to koi silent flat fallback nahi (documented skip policy)', async () => {
        const result = await runCpf(undefined);

        expect(result.deductions.cpf).toBeUndefined();
        expect(result.employerContributions.cpf).toBeUndefined();
    });

    it('AE social security: UAE national par lagta hai, expat/missing nationality par nahi', async () => {
        const run = (nationality?: string) => StatutoryRuleService.calculateAllDeductions(
            'comp-ae',
            { basicSalary: 5000, grossSalary: 10000, nationality },
            5, 2026,
            { countryId: 'country-ae', rules: [aeSocialRule] },
        );

        const national = await run('AE');
        expect(national.deductions.social_security).toBe(500);
        expect(national.employerContributions.social_security).toBe(1250);

        // Case-insensitive match.
        expect((await run('ae')).deductions.social_security).toBe(500);

        expect((await run('IN')).deductions.social_security).toBeUndefined();
        expect((await run(undefined)).deductions.social_security).toBeUndefined();
    });

    it('eligibility shape validate hota hai', () => {
        expect(StatutoryRuleService.validateEligibility({
            nationalities: ['AE'], minAge: 30, maxAge: 40, residencyStatuses: ['citizen'],
        })).toEqual([]);
        expect(StatutoryRuleService.validateEligibility({ minAge: '30' }).length).toBeGreaterThan(0);
        expect(StatutoryRuleService.validateEligibility({ nationalities: 'AE' }).length).toBeGreaterThan(0);
        expect(StatutoryRuleService.validateEligibility({ minAge: 40, maxAge: 30 }).length).toBeGreaterThan(0);
    });

    it('getActiveRules: eligibility rows sab retain, eligibility-less rows latest-per-code dedupe', async () => {
        const olderFlatCpf = { ...flatCpf, id: 'cpf-old', effectiveFrom: new Date('2024-01-01') };
        const newerFlatCpf = { ...flatCpf, id: 'cpf-new', effectiveFrom: new Date('2025-01-01') };
        const pfOlder = {
            id: 'pf-old', companyId: null, code: 'pf', name: 'PF', category: 'retirement',
            ruleType: 'percentage', employeeRate: 12, employerRate: 12, wageCeiling: 15000,
            wageBaseType: 'basic', period: 'monthly', slabMode: 'flat',
            eligibility: null, effectiveFrom: new Date('2024-01-01'), effectiveTo: null, isActive: true,
        };
        const pfNewer = { ...pfOlder, id: 'pf-new', effectiveFrom: new Date('2025-01-01') };

        // DB order: code asc, effectiveFrom desc (getActiveRules ka orderBy).
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([
            cpfUpTo55, cpf66to70, newerFlatCpf, olderFlatCpf, pfNewer, pfOlder,
        ]);

        const rules = await StatutoryRuleService.getActiveRules('country-sg', 'comp-sg');

        expect(rules.filter(r => r.code === 'cpf')).toHaveLength(3);
        expect(rules.filter(r => r.code === 'pf')).toHaveLength(1);
        expect(rules.find(r => r.code === 'pf')!.id).toBe('pf-new');
    });

    it('residencyStatus eligibility match hoti hai', () => {
        const rule = {
            code: 'tax_resident', category: 'tax', ruleType: 'percentage', employeeRate: 10,
            wageBaseType: 'gross', period: 'monthly', slabMode: 'flat',
            eligibility: { residencyStatuses: ['citizen', 'PR'] },
        };

        expect(StatutoryRuleService.evaluateRule(rule, 10000, 10000, { residencyStatus: 'pr' }).employee).toBe(1000);
        expect(StatutoryRuleService.evaluateRule(rule, 10000, 10000, { residencyStatus: 'foreigner' }).employee).toBe(0);
        // Missing context = explicit skip, koi silent default nahi.
        expect(StatutoryRuleService.evaluateRule(rule, 10000, 10000).employee).toBe(0);
    });
});

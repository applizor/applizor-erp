import prisma from '@/prisma/client';
import { initializeCompanyDefaults } from '@/controllers/platform.controller';
import { POSTING_ROLES, getPostingAccount, seedDefaultPostingMappings } from '@/services/posting-account.service';
import { StatutoryRuleService } from '@/services/statutory-rule.service';

// MC-HYBRID-B item 1: initializeCompanyDefaults country-gated hai.
// IN = exact legacy behaviour (regression), non-IN = neutral statutory config +
// country StatutoryRule codes se salary components, posting roles se accounts.
jest.mock('@/prisma/client', () => ({
    country: { findUnique: jest.fn() },
    coaTemplate: { findFirst: jest.fn() },
    ledgerAccount: { create: jest.fn(), findMany: jest.fn() },
    statutoryConfig: { create: jest.fn() },
    salaryComponent: { create: jest.fn() },
    emailTemplate: { create: jest.fn() },
}));
jest.mock('@/services/payment.service', () => ({ __esModule: true, default: {} }));
jest.mock('@/services/email.service', () => ({ sendEmail: jest.fn() }));
jest.mock('@/services/platform-accounting.service', () => ({}));
jest.mock('@/services/posting-account.service', () => ({
    ...jest.requireActual('@/services/posting-account.service'),
    getPostingAccount: jest.fn(),
    seedDefaultPostingMappings: jest.fn(),
}));
jest.mock('@/services/statutory-rule.service', () => ({
    StatutoryRuleService: { getActiveRules: jest.fn() },
}));

const ACCOUNTS = [
    { id: 'acc-1001', code: '1001' },
    { id: 'acc-2400', code: '2400' },
    { id: 'acc-2420', code: '2420' },
    { id: 'acc-2300', code: '2300' },
    { id: 'acc-2430', code: '2430' },
];

const componentData = () =>
    (prisma.salaryComponent.create as jest.Mock).mock.calls.map((call) => call[0].data);

beforeEach(() => {
    (prisma.coaTemplate.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.ledgerAccount.findMany as jest.Mock).mockResolvedValue(ACCOUNTS);
    (prisma.statutoryConfig.create as jest.Mock).mockResolvedValue({ id: 'sc-1' });
    (prisma.salaryComponent.create as jest.Mock).mockResolvedValue({ id: 'component' });
    (prisma.emailTemplate.create as jest.Mock).mockResolvedValue({ id: 'template' });
    (getPostingAccount as jest.Mock).mockImplementation(async (_companyId: string, role: string) => ({
        id: `acc-role-${role}`,
        role,
    }));
    (seedDefaultPostingMappings as jest.Mock).mockResolvedValue({ created: 0 });
    (StatutoryRuleService.getActiveRules as jest.Mock).mockResolvedValue([]);
});

describe('initializeCompanyDefaults country gating (MC-HYBRID-B)', () => {
    it('IN company: statutory config aur components bilkul legacy behaviour ke saath', async () => {
        (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'IN' });

        await initializeCompanyDefaults('comp-1', 'c-in');

        expect(prisma.country.findUnique).toHaveBeenCalledWith({ where: { id: 'c-in' }, select: { code: true } });
        expect(prisma.statutoryConfig.create).toHaveBeenCalledTimes(1);
        expect(prisma.statutoryConfig.create).toHaveBeenCalledWith({
            data: {
                companyId: 'comp-1',
                pfEnabled: true,
                pfEmployeeRate: 12.0,
                pfEmployerRate: 12.0,
                pfBasicLimit: 15000.0,
                esiEnabled: true,
                esiEmployeeRate: 0.75,
                esiEmployerRate: 3.25,
                esiGrossLimit: 21000.0,
                professionalTaxEnabled: true,
                ptSlabs: {
                    Maharashtra: [
                        { min: 0, max: 10000, amount: 0 },
                        { min: 10001, max: 25000, amount: 200 },
                        { min: 25001, max: null, amount: 300 },
                    ],
                },
                tdsEnabled: true,
                salaryPayableAccountId: 'acc-2430',
                pfPayableAccountId: 'acc-2400',
                ptPayableAccountId: 'acc-2420',
                tdsPayableAccountId: 'acc-2300',
            },
        });

        expect(componentData()).toEqual([
            expect.objectContaining({ name: 'Basic Salary', type: 'earning', calculationType: 'percentage', defaultValue: 50 }),
            expect.objectContaining({ name: 'House Rent Allowance', type: 'earning', calculationType: 'percentage', defaultValue: 20 }),
            expect.objectContaining({ name: 'Special Allowance', type: 'earning', calculationType: 'percentage', defaultValue: 30 }),
            expect.objectContaining({ name: 'Provident Fund Deduction', type: 'deduction', calculationType: 'percentage', defaultValue: 12 }),
            expect.objectContaining({ name: 'Employee State Insurance', type: 'deduction', calculationType: 'percentage', defaultValue: 0.75 }),
            expect.objectContaining({ name: 'Professional Tax', type: 'deduction', calculationType: 'flat', defaultValue: 200 }),
        ]);

        // IN path posting roles se accounts resolve nahi karta (legacy code lookups).
        expect(getPostingAccount).not.toHaveBeenCalled();
        expect(seedDefaultPostingMappings).toHaveBeenCalledWith('comp-1');
    });

    it('US company: neutral statutory config (koi PT/ESI nahi) + rules-derived components', async () => {
        (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'US' });
        (StatutoryRuleService.getActiveRules as jest.Mock).mockResolvedValue([
            { code: 'social_security', name: 'Social Security', employeeRate: 6.2 },
            { code: 'medicare', name: 'Medicare', employeeRate: 1.45 },
            { code: 'federal_tax', name: 'Federal Income Tax', employeeRate: null },
        ]);

        await initializeCompanyDefaults('comp-1', 'c-us');

        expect(StatutoryRuleService.getActiveRules).toHaveBeenCalledWith('c-us', 'comp-1');

        const configData = (prisma.statutoryConfig.create as jest.Mock).mock.calls[0][0].data;
        expect(configData).toEqual({
            companyId: 'comp-1',
            pfEnabled: false,
            esiEnabled: false,
            professionalTaxEnabled: false,
            tdsEnabled: true,
            ptSlabs: {},
            salaryPayableAccountId: 'acc-role-salary_payable',
            pfPayableAccountId: 'acc-role-pf_payable',
            ptPayableAccountId: 'acc-role-pt_payable',
            tdsPayableAccountId: 'acc-role-tds_payable',
        });
        // Koi Indian PF/ESI/PT rates ya Maharashtra slabs nahi.
        expect(configData).not.toHaveProperty('esiGrossLimit');
        expect(configData).not.toHaveProperty('pfBasicLimit');
        expect(configData.ptSlabs).toEqual({});

        expect(getPostingAccount).toHaveBeenCalledWith('comp-1', POSTING_ROLES.SALARY_PAYABLE);

        const components = componentData();
        expect(components.map((c: any) => c.name)).toEqual([
            'Basic',
            'Allowance',
            'Social Security',
            'Medicare',
            'Federal Income Tax',
        ]);
        // India-specific components non-IN me nahi.
        expect(components.find((c: any) => c.name === 'House Rent Allowance')).toBeUndefined();
        expect(components.find((c: any) => c.name === 'Special Allowance')).toBeUndefined();
        expect(components.find((c: any) => c.name === 'Employee State Insurance')).toBeUndefined();
        expect(components.find((c: any) => c.name === 'Professional Tax')).toBeUndefined();

        expect(components[0]).toMatchObject({ name: 'Basic', type: 'earning', calculationType: 'percentage', defaultValue: 50 });
        expect(components[1]).toMatchObject({ name: 'Allowance', type: 'earning', calculationType: 'percentage', defaultValue: 50 });
        expect(components).toContainEqual(expect.objectContaining({
            name: 'Federal Income Tax',
            type: 'deduction',
            statutoryCode: 'federal_tax',
            calculationType: 'percentage',
            defaultValue: 0,
        }));
    });

    const countryCases: Array<{ code: string; rules: any[]; expectedCodes: string[] }> = [
        {
            code: 'GB',
            rules: [
                { code: 'nic', name: 'National Insurance Contributions', employeeRate: null },
                { code: 'paye', name: 'Pay As You Earn', employeeRate: null },
            ],
            expectedCodes: ['nic', 'paye'],
        },
        {
            code: 'SG',
            // Same code, different age bands - component sirf ek baar banta hai.
            rules: [
                { code: 'cpf', name: 'Central Provident Fund', employeeRate: 20, eligibility: { maxAge: 55 } },
                { code: 'cpf', name: 'Central Provident Fund', employeeRate: 7.5, eligibility: { minAge: 66, maxAge: 70 } },
            ],
            expectedCodes: ['cpf'],
        },
        {
            code: 'AE',
            rules: [{ code: 'social_security', name: 'Social Security (UAE Nationals)', employeeRate: 5 }],
            expectedCodes: ['social_security'],
        },
    ];

    it.each(countryCases)('$code company: statutory components rule codes se', async ({ code, rules, expectedCodes }) => {
        (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code });
        (StatutoryRuleService.getActiveRules as jest.Mock).mockResolvedValue(rules);

        await initializeCompanyDefaults('comp-1', `c-${code}`);

        const deductionCodes = componentData()
            .filter((c: any) => c.type === 'deduction')
            .map((c: any) => c.statutoryCode);
        expect(deductionCodes).toEqual(expectedCodes);
    });
});

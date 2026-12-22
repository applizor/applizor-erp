import prisma from '@/prisma/client';
import { processPayroll } from '@/controllers/payroll.controller';
import { PermissionService } from '@/services/permission.service';

// MC-HYBRID-A controller integration:
// 1) non-IN me income-tax rule statutory breakdown se exclude (TDS engine hi ek baar tax deta hai).
// 2) employee DOB se age compute hoke eligibility context me jaati hai (SG CPF age band).

const mockTx: any = {
    payroll: { upsert: jest.fn(), update: jest.fn() },
    loanInstallment: { updateMany: jest.fn() },
    arrears: { update: jest.fn(), updateMany: jest.fn() },
    employeeBonus: { updateMany: jest.fn() },
};

jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    company: { findUnique: jest.fn() },
    holiday: { findMany: jest.fn() },
    employee: { findMany: jest.fn() },
    journalEntry: { findFirst: jest.fn() },
    payroll: { upsert: jest.fn(), findMany: jest.fn(), updateMany: jest.fn() },
    loanInstallment: { findMany: jest.fn() },
    arrears: { findMany: jest.fn() },
    employeeBonus: { findMany: jest.fn() },
    statutoryConfig: { findUnique: jest.fn(), create: jest.fn() },
    statutoryRule: { findMany: jest.fn() },
    taxDeclaration: { findMany: jest.fn(), findFirst: jest.fn() },
    country: { findFirst: jest.fn(), findUnique: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn() },
}));
jest.mock('@/services/accounting.service', () => ({
    ensureAccount: jest.fn(),
    createJournalEntry: jest.fn(),
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/compliance.service', () => ({ ComplianceService: {} }));
jest.mock('@/services/payroll-accounting.service', () => ({ PayrollAccountingService: {} }));
jest.mock('@/services/email.service', () => ({ sendPayslipEmail: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const employeeFixture = (overrides: Record<string, any> = {}) => ({
    id: 'emp-1',
    ptState: 'Maharashtra',
    dateOfBirth: null,
    nationality: null,
    residencyStatus: null,
    attendances: [],
    leaveRequests: [],
    salaryStructureDetails: {
        components: [
            { monthlyAmount: 10000, component: { name: 'Basic', type: 'earning' } },
            { monthlyAmount: 500, component: { name: 'HRA', type: 'earning' } },
        ],
    },
    ...overrides,
});

const rule = (overrides: Record<string, any>) => ({
    id: `rule-${overrides.code}-${overrides.effectiveFrom ?? 'x'}`,
    companyId: null,
    category: 'other',
    ruleType: 'percentage',
    wageBaseType: 'gross',
    period: 'monthly',
    slabMode: 'flat',
    effectiveFrom: new Date('2026-01-01'),
    effectiveTo: null,
    isActive: true,
    ...overrides,
});

const payeRule = rule({
    code: 'paye', name: 'Pay As You Earn', category: 'tax', ruleType: 'slab',
    period: 'annual', slabMode: 'marginal',
    slabData: [
        { min: 0, max: 12570, rate: 0 },
        { min: 12570, max: 50270, rate: 20 },
        { min: 50270, max: 125140, rate: 40 },
        { min: 125140, max: Infinity, rate: 45 },
    ],
});

const cpfUpTo55 = rule({
    code: 'cpf', name: 'Central Provident Fund', category: 'retirement',
    employeeRate: 20, employerRate: 17, wageCeiling: 8000,
    eligibility: { maxAge: 55 },
});

const req = () => ({
    body: { month: 5, year: 2026 },
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    userId: 'user-1',
} as any);

const runProcess = async () => {
    const res = mockRes();
    await processPayroll(req(), res);
    expect(res.status).not.toHaveBeenCalledWith(500);
    // D7-T09: final row update se computed fields padho (provisional upsert zero-total hota hai).
    return (mockTx.payroll.update as jest.Mock).mock.calls[0][0].data;
};

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
    mockTx.payroll.upsert.mockResolvedValue({ id: 'pr-1' });
    mockTx.payroll.update.mockImplementation(async ({ data }: any) => ({ id: 'pr-1', ...data }));
    mockTx.loanInstallment.updateMany.mockResolvedValue({ count: 1 });
    mockTx.arrears.updateMany.mockResolvedValue({ count: 1 });
    mockTx.employeeBonus.updateMany.mockResolvedValue({ count: 1 });
    mockTx.arrears.update.mockResolvedValue({});
    (prisma.loanInstallment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.arrears.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.employeeBonus.findMany as jest.Mock).mockResolvedValue([]);

    // Saare din off => koi LOP nahi, gross deterministic.
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({
        offDays: 'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday',
        countryId: 'country-in',
    });
    (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'country-in', code: 'IN' });
    (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'IN' });
    (prisma.holiday.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([employeeFixture()]);
    (prisma.journalEntry.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({
        pfEnabled: true, esiEnabled: true, professionalTaxEnabled: true, tdsEnabled: true,
    });
    (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taxDeclaration.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taxDeclaration.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.payroll.findMany as jest.Mock).mockResolvedValue([]);
});

describe('MC-HYBRID-A processPayroll', () => {
    it('US: income-tax rule statutory breakdown se exclude hota hai (double deduction nahi)', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            offDays: 'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday',
            countryId: 'country-us',
        });
        (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'US' });
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([payeRule]);

        const created = await runProcess();

        // Statutory loop PAYE add nahi karta; sirf TDS engine ka ek tax entry hota hai.
        expect(created.deductionsBreakdown.PAYE).toBeUndefined();
        expect(created.deductionsBreakdown.TDS).toBeGreaterThan(0);
        expect(created.deductions).toBe(created.deductionsBreakdown.TDS);
    });

    it('IN: income tax ka koi rule nahi hota; TDS pehle jaisa add hota hai (regression)', async () => {
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([employeeFixture({
            salaryStructureDetails: {
                components: [
                    { monthlyAmount: 70000, component: { name: 'Basic', type: 'earning' } },
                    { monthlyAmount: 500, component: { name: 'HRA', type: 'earning' } },
                ],
            },
        })]);

        const created = await runProcess();

        // Gross 70,500 -> annual 8,46,000; taxable (new regime) 7,71,000
        // -> 20,000 + (7,71,000-4,00,000) x 5%? Nahi: 7,71,000 < 8,00,000 isliye (7,71,000-4,00,000) x 5% = 18,550
        // 87A rebate nahi (>7L), marginal relief nahi, cess 4% = floor(19,292)
        // May = Apr-Mar FY ka month index 1 -> remaining 11 -> floor(19,292/11) = 1,753.
        expect(created.deductionsBreakdown.TDS).toBe(1753);
    });

    it('SG: DOB se age nikal kar CPF age band lagta hai (36 saal -> 20% of OW ceiling 8,000)', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            offDays: 'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday',
            countryId: 'country-sg',
            fiscalYearStartMonth: 1,
            fiscalYearStartDay: 1,
        });
        (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'SG' });
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([cpfUpTo55]);
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([
            employeeFixture({ dateOfBirth: new Date('1990-05-10') }),
        ]);

        const created = await runProcess();

        // gross 10,500 -> CPF wage ceiling 8,000 -> 20% = 1,600 (age 36 = up-to-55 band).
        expect(created.deductionsBreakdown.CPF).toBe(1600);
        // SG me koi income-tax rule nahi.
        expect(created.deductionsBreakdown.TDS).toBeUndefined();
    });
});

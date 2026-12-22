import prisma from '@/prisma/client';
import { processPayroll } from '@/controllers/payroll.controller';
import { PermissionService } from '@/services/permission.service';

// PM-5a item 1: processPayroll skip/integration logic code-first (statutoryCode);
// name matching sirf legacy fallback (statutoryCode null).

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

const employeeWith = (components: any[]) => ({
    id: 'emp-1',
    ptState: 'Maharashtra',
    attendances: [],
    leaveRequests: [],
    salaryStructureDetails: { components },
});

const structureComponent = (name: string, type: string, monthlyAmount: number, statutoryCode: string | null = null) => ({
    monthlyAmount,
    component: { name, type, statutoryCode },
});

const rule = (overrides: Record<string, any>) => ({
    id: `rule-${overrides.code}`,
    code: String(overrides.code).toUpperCase(),
    name: String(overrides.code).toUpperCase(),
    category: 'other',
    ruleType: 'percentage',
    companyId: null,
    effectiveFrom: new Date('2024-01-01'),
    effectiveTo: null,
    isActive: true,
    ...overrides,
});

const pfRule = rule({ code: 'PF', name: 'Provident Fund', category: 'retirement', employeeRate: 12, employerRate: 12, wageCeiling: 15000 });
const esiRule = rule({ code: 'ESI', name: 'Employee State Insurance', category: 'health', employeeRate: 0.75, employerRate: 3.25, wageCeiling: 21000 });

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

    // Saare din off => koi LOP nahi, amounts deterministic.
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({
        offDays: 'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday',
        countryId: 'country-in',
    });
    (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'country-in', code: 'IN' });
    (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'IN' });
    (prisma.holiday.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.journalEntry.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({
        pfEnabled: true, esiEnabled: true, professionalTaxEnabled: true, tdsEnabled: true,
    });
    (prisma.taxDeclaration.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taxDeclaration.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.payroll.findMany as jest.Mock).mockResolvedValue([]);
});

describe('PM-5a item 1: processPayroll statutoryCode', () => {
    it('"Employee State Insurance" component statutoryCode esi ke saath skip hota hai aur rule ek hi baar lagta hai', async () => {
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([employeeWith([
            structureComponent('Basic', 'earning', 10000),
            structureComponent('HRA', 'earning', 500),
            structureComponent('Employee State Insurance', 'deduction', 500, 'esi'),
        ])]);
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([esiRule]);

        const created = await runProcess();

        // Gross 10500 * 0.75% = 78.75 -> floor 78. Fixed 500 skip hua, rule sirf ek baar.
        expect(created.deductionsBreakdown).toEqual({ 'Employee State Insurance': 78 });
        expect(created.deductions).toBe(78);
    });

    it('renamed component ("State Health Levy") bhi statutoryCode se kaam karta hai', async () => {
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([employeeWith([
            structureComponent('Basic', 'earning', 10000),
            structureComponent('HRA', 'earning', 500),
            structureComponent('State Health Levy', 'deduction', 500, 'esi'),
        ])]);
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([esiRule]);

        const created = await runProcess();

        expect(created.deductionsBreakdown).toEqual({ 'State Health Levy': 78 });
    });

    it('statutoryCode null ho to legacy name fallback (Provident Fund Deduction)', async () => {
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([employeeWith([
            structureComponent('Basic', 'earning', 10000),
            structureComponent('Provident Fund Deduction', 'deduction', 1200, null),
        ])]);
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([pfRule]);

        const created = await runProcess();

        // Basic 10000 * 12% = 1200 (ceiling 15000 ke neeche). Fixed 1200 double nahi hua.
        expect(created.deductionsBreakdown).toEqual({ 'Provident Fund Deduction': 1200 });
        expect(created.deductions).toBe(1200);
    });

    it('TDS label bhi code-first resolve hota hai (renamed component)', async () => {
        // High gross => TDS > 0 (annual taxable 7L se upar, 87A rebate nahi).
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([employeeWith([
            structureComponent('Basic', 'earning', 70000),
            structureComponent('Income Tax Withheld', 'deduction', 0, 'tds'),
        ])]);
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([]);

        const created = await runProcess();

        expect(created.deductionsBreakdown['Income Tax Withheld']).toBeGreaterThan(0);
        expect(created.deductionsBreakdown['TDS']).toBeUndefined();
    });
});

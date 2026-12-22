import prisma from '@/prisma/client';
import { processPayroll } from '@/controllers/payroll.controller';
import { PermissionService } from '@/services/permission.service';

// B2a: F11 (employer contributions persist), F12 (atomic per-period row), F15 (process N+1 hoist).
// D7-T09: claim-before-compute (provisional upsert + final update) ke liye mockTx me
// update aur adjustment models add hue; assertions wahi intent test karte hain.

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

const employeeFixture = (id: string) => ({
    id,
    ptState: 'Maharashtra',
    attendances: [],
    leaveRequests: [],
    salaryStructureDetails: {
        components: [
            { monthlyAmount: 10000, component: { name: 'Basic', type: 'earning' } },
            { monthlyAmount: 500, component: { name: 'HRA', type: 'earning' } },
        ],
    },
});

const pfRule = {
    id: 'rule-pf',
    code: 'PF',
    name: 'Provident Fund',
    category: 'retirement',
    ruleType: 'percentage',
    employeeRate: 12,
    employerRate: 12,
    wageCeiling: 15000,
    companyId: null,
    effectiveFrom: new Date('2024-01-01'),
    effectiveTo: null,
    isActive: true,
};

const req = () => ({
    body: { month: 5, year: 2026 },
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    userId: 'user-1',
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
    mockTx.payroll.upsert.mockResolvedValue({ id: 'pr-1' });
    mockTx.payroll.update.mockImplementation(async ({ data }: any) => ({ id: 'pr-1', status: 'processed', ...data }));
    mockTx.loanInstallment.updateMany.mockResolvedValue({ count: 1 });
    mockTx.arrears.updateMany.mockResolvedValue({ count: 1 });
    mockTx.employeeBonus.updateMany.mockResolvedValue({ count: 1 });
    mockTx.arrears.update.mockResolvedValue({});

    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ offDays: null, countryId: 'country-in' });
    (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'country-in', code: 'IN' });
    (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'IN' });
    (prisma.holiday.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([employeeFixture('emp-1'), employeeFixture('emp-2')]);
    (prisma.journalEntry.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.loanInstallment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.arrears.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.employeeBonus.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({
        pfEnabled: true, esiEnabled: true, professionalTaxEnabled: true, tdsEnabled: true,
    });
    (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([pfRule]);
    (prisma.taxDeclaration.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taxDeclaration.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.payroll.findMany as jest.Mock).mockResolvedValue([]);
});

describe('processPayroll B2a', () => {
    it('F15: statutoryRule.findMany employee count se independent (2 employees par 1 call)', async () => {
        const res = mockRes();
        await processPayroll(req(), res);

        expect(prisma.statutoryRule.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.statutoryConfig.findUnique).toHaveBeenCalledTimes(1);
        expect(prisma.taxDeclaration.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.taxDeclaration.findFirst).not.toHaveBeenCalled();
        expect(res.status).not.toHaveBeenCalledWith(500);
    });

    it('company.countryId null ho to IN default country resolve hota hai aur PF non-zero (rules ek hi baar)', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ offDays: null, countryId: null });
        (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'country-in' });

        const res = mockRes();
        await processPayroll(req(), res);

        expect(prisma.country.findFirst).toHaveBeenCalledWith({ where: { code: 'IN' } });
        expect(prisma.statutoryRule.findMany).toHaveBeenCalledTimes(1);
        const updateArgs = (mockTx.payroll.update as jest.Mock).mock.calls[0][0];
        expect(updateArgs.data.deductionsBreakdown.PF).toBeGreaterThan(0);
        expect(res.status).not.toHaveBeenCalledWith(500);
    });

    it('F12: same period row claim-before-compute se update hoti hai (provisional upsert + final update)', async () => {
        const res = mockRes();
        await processPayroll(req(), res);

        expect(mockTx.payroll.upsert).toHaveBeenCalledTimes(2);
        expect(mockTx.payroll.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: { employeeId_month_year: { employeeId: 'emp-1', month: 5, year: 2026 } },
            update: {},
        }));
        expect(mockTx.payroll.update).toHaveBeenCalledTimes(2);
        expect(mockTx.payroll.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'pr-1' },
            data: expect.objectContaining({ status: 'processed' }),
        }));
        expect(mockTx.payroll.findFirst).toBeUndefined();
        expect(mockTx.payroll.create).toBeUndefined();
    });

    it('F11: employer contributions Payroll par persist hote hain (breakdown + total)', async () => {
        const res = mockRes();
        await processPayroll(req(), res);

        const updateArgs = (mockTx.payroll.update as jest.Mock).mock.calls[0][0];
        const breakdown = updateArgs.data.employerBreakdown;
        const expectedTotal = Object.values(breakdown).reduce((s: number, v: any) => s + v, 0);

        expect(breakdown).toEqual({ PF: expect.any(Number) });
        expect(expectedTotal).toBeGreaterThan(0);
        expect(updateArgs.data.employerTotal).toBe(expectedTotal);
    });
});

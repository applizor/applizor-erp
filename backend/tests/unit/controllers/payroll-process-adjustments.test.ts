import prisma from '@/prisma/client';
import { processPayroll } from '@/controllers/payroll.controller';
import { PermissionService } from '@/services/permission.service';
import { PayrollService } from '@/services/payroll.service';

// D7-T09: processPayroll integration - claim-before-compute (D7-D6), frozen hook order
// (D7-D5), loan EMI, capped negative arrears, TDS extraTaxableIncome + cap, warnings.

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
    payroll: { findMany: jest.fn() },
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
jest.mock('@/services/notification-preference.service', () => ({ notifyUserEvent: jest.fn() }));
jest.mock('@/services/payroll-settlement.service', () => ({
    PayrollSettlementService: { settlePayroll: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

/** Poore month ki weekday attendance - LOP 0 taaki money assertions exact hon. */
const monthAttendances = (year: number, month: number) => {
    const rows: any[] = [];
    const totalDays = new Date(year, month, 0).getDate();
    for (let d = 1; d <= totalDays; d++) {
        const date = new Date(year, month - 1, d);
        const day = date.getDay();
        if (day === 0 || day === 6) continue; // weekend offDays
        rows.push({ date, status: 'present', checkIn: date, checkOut: date });
    }
    return rows;
};

const employeeFixture = (id: string) => ({
    id,
    userId: `user-${id}`,
    ptState: 'Maharashtra',
    attendances: monthAttendances(2026, 5),
    leaveRequests: [],
    salaryStructureDetails: {
        components: [
            { monthlyAmount: 1000, component: { name: 'Basic', type: 'earning' } },
        ],
    },
});

const arrearRow = (overrides: Record<string, any> = {}) => ({
    id: 'arr-1',
    companyId: 'comp-1',
    employeeId: 'emp-1',
    revisionId: null,
    month: 4,
    year: 2026,
    amount: 500,
    adjustedAmount: 0,
    status: 'pending',
    payrollId: null,
    createdAt: new Date('2026-04-01'),
    ...overrides,
});

const bonusRow = (overrides: Record<string, any> = {}) => ({
    id: 'bon-1',
    companyId: 'comp-1',
    employeeId: 'emp-1',
    type: 'performance',
    amount: 200,
    month: 4,
    year: 2026,
    taxable: true,
    status: 'pending',
    payrollId: null,
    ...overrides,
});

const installmentRow = (overrides: Record<string, any> = {}) => ({
    id: 'inst-1',
    totalDue: 100,
    status: 'pending',
    payrollId: null,
    loan: { employeeId: 'emp-1' },
    ...overrides,
});

const req = () => ({
    body: { month: 5, year: 2026 },
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    userId: 'user-1',
} as any);

const runProcess = async () => {
    const res = mockRes();
    await processPayroll(req(), res);
    const updateData = (mockTx.payroll.update as jest.Mock).mock.calls[0]?.[0]?.data;
    const response = (res.json as jest.Mock).mock.calls[0]?.[0];
    return { res, updateData, response };
};

beforeEach(() => {
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));

    mockTx.payroll.upsert.mockResolvedValue({ id: 'pr-1' });
    mockTx.payroll.update.mockImplementation(async ({ data }: any) => ({
        id: 'pr-1', employeeId: 'emp-1', month: 5, year: 2026, status: 'processed', ...data,
    }));
    mockTx.loanInstallment.updateMany.mockResolvedValue({ count: 1 });
    mockTx.arrears.updateMany.mockResolvedValue({ count: 1 });
    mockTx.employeeBonus.updateMany.mockResolvedValue({ count: 1 });
    mockTx.arrears.update.mockResolvedValue({});

    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ offDays: null, countryId: 'country-in' });
    (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'country-in', code: 'IN' });
    (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'IN' });
    (prisma.holiday.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([employeeFixture('emp-1')]);
    (prisma.journalEntry.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.payroll.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.loanInstallment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.arrears.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.employeeBonus.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({
        pfEnabled: false, esiEnabled: false, professionalTaxEnabled: false, tdsEnabled: true,
    });
    (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taxDeclaration.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taxDeclaration.findFirst as jest.Mock).mockResolvedValue(null);
});

describe('D7-T09 processPayroll - claim-before-compute', () => {
    it('provisional row pehle banti hai, phir conditional claims, phir final update (D7-D6)', async () => {
        (prisma.loanInstallment.findMany as jest.Mock).mockResolvedValue([installmentRow()]);
        (prisma.arrears.findMany as jest.Mock).mockResolvedValue([arrearRow()]);
        (prisma.employeeBonus.findMany as jest.Mock).mockResolvedValue([bonusRow()]);

        await runProcess();

        // (a) Provisional upsert: period key + zero totals + no-op update.
        expect(mockTx.payroll.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: { employeeId_month_year: { employeeId: 'emp-1', month: 5, year: 2026 } },
            update: {},
            create: expect.objectContaining({
                employeeId: 'emp-1', month: 5, year: 2026, grossSalary: 0, netSalary: 0, status: 'draft',
            }),
            select: { id: true },
        }));

        // (b) Conditional claims: sirf pending rows par.
        expect(mockTx.loanInstallment.updateMany).toHaveBeenCalledWith({
            where: { id: 'inst-1', status: 'pending' },
            data: { status: 'included', payrollId: 'pr-1' },
        });
        expect(mockTx.arrears.updateMany).toHaveBeenCalledWith({
            where: { id: 'arr-1', status: 'pending' },
            data: { status: 'included', payrollId: 'pr-1' },
        });
        expect(mockTx.employeeBonus.updateMany).toHaveBeenCalledWith({
            where: { id: 'bon-1', status: 'pending' },
            data: { status: 'included', payrollId: 'pr-1' },
        });

        // (d) Final update of that same row.
        expect(mockTx.payroll.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'pr-1' },
            data: expect.objectContaining({ status: 'processed' }),
        }));
    });

    it('hoist period filter (year, month) <= payroll aur company scoping use karta hai', async () => {
        await runProcess();

        expect(prisma.loanInstallment.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                loan: { companyId: 'comp-1', status: 'active', employeeId: { in: ['emp-1'] } },
                OR: [
                    { dueYear: { lt: 2026 } },
                    { dueYear: 2026, dueMonth: { lte: 5 } },
                ],
            }),
        }));
        expect(prisma.arrears.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                companyId: 'comp-1',
                OR: [
                    { year: { lt: 2026 } },
                    { year: 2026, month: { lte: 5 } },
                ],
            }),
        }));
        expect(prisma.employeeBonus.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ companyId: 'comp-1', employeeId: { in: ['emp-1'] } }),
        }));
    });
});

describe('D7-T09 processPayroll - hook order & amounts', () => {
    it('positive arrear + taxable bonus earnings bante hain, loan EMI deduction, recovery, aur TDS ko extraTaxableIncome milta hai', async () => {
        const tdsSpy = jest.spyOn(PayrollService, 'calculateTDS').mockResolvedValue(0);
        (prisma.loanInstallment.findMany as jest.Mock).mockResolvedValue([installmentRow({ totalDue: 100 })]);
        (prisma.arrears.findMany as jest.Mock).mockResolvedValue([
            arrearRow({ id: 'arr-pos', amount: 500 }),
            arrearRow({ id: 'arr-neg', amount: -300, createdAt: new Date('2026-04-02') }),
        ]);
        (prisma.employeeBonus.findMany as jest.Mock).mockResolvedValue([bonusRow({ amount: 200, taxable: true })]);

        const { updateData, response } = await runProcess();

        expect(updateData.earningsBreakdown.Arrears).toBe(500);
        expect(updateData.earningsBreakdown.Bonus).toBe(200);
        expect(updateData.deductionsBreakdown['Loan EMI']).toBe(100);
        expect(updateData.deductionsBreakdown['Arrears Recovery']).toBe(300);
        // gross 1000 + 500 + 200 = 1700; deductions 100 + 300 = 400
        expect(updateData.grossSalary).toBe(1700);
        expect(updateData.netSalary).toBe(1300);

        // TDS ke preloaded options me signed extra taxable income.
        expect(tdsSpy).toHaveBeenCalledWith(
            'emp-1', 'comp-1', 1700, 5, 2026,
            expect.objectContaining({ extraTaxableIncome: 400 }) // 500 + 200 - 300
        );

        expect(response.adjustments).toEqual({
            loanInstallments: 1, arrearsIncluded: 2, arrearsPartial: 0, bonusesIncluded: 1,
        });
        expect(response.warnings).toEqual([]);
    });

    it('non-taxable bonus earnings me aata hai par extraTaxableIncome me nahi', async () => {
        const tdsSpy = jest.spyOn(PayrollService, 'calculateTDS').mockResolvedValue(0);
        (prisma.employeeBonus.findMany as jest.Mock).mockResolvedValue([bonusRow({ amount: 200, taxable: false })]);

        const { updateData } = await runProcess();

        expect(updateData.earningsBreakdown.Bonus).toBe(200);
        expect(tdsSpy).toHaveBeenCalledWith(
            'emp-1', 'comp-1', 1200, 5, 2026,
            expect.objectContaining({ extraTaxableIncome: 0 })
        );
    });

    it('loan EMI kabhi cap nahi hota - NEGATIVE_NET warning ke saath row save hoti hai', async () => {
        jest.spyOn(PayrollService, 'calculateTDS').mockResolvedValue(0);
        (prisma.loanInstallment.findMany as jest.Mock).mockResolvedValue([installmentRow({ totalDue: 1500 })]);

        const { updateData, response } = await runProcess();

        expect(updateData.deductionsBreakdown['Loan EMI']).toBe(1500);
        expect(updateData.netSalary).toBe(-500);
        expect(response.warnings).toEqual(expect.arrayContaining([
            expect.objectContaining({ employeeId: 'emp-1', code: 'NEGATIVE_NET' }),
        ]));
    });

    it('negative arrear available net se cap hota hai, partial adjustedAmount ke saath pending rehta hai', async () => {
        jest.spyOn(PayrollService, 'calculateTDS').mockResolvedValue(0);
        (prisma.loanInstallment.findMany as jest.Mock).mockResolvedValue([installmentRow({ totalDue: 100 })]);
        (prisma.arrears.findMany as jest.Mock).mockResolvedValue([arrearRow({ id: 'arr-neg', amount: -950 })]);

        const { updateData, response } = await runProcess();

        // available = gross 1000 - loan 100 = 900 (poora -950 nahi)
        expect(updateData.deductionsBreakdown['Arrears Recovery']).toBe(900);
        expect(mockTx.arrears.update).toHaveBeenCalledWith({
            where: { id: 'arr-neg' },
            data: { status: 'pending', adjustedAmount: -900 },
        });
        expect(response.adjustments.arrearsPartial).toBe(1);
        expect(response.warnings).toEqual(expect.arrayContaining([
            expect.objectContaining({ code: 'ARREARS_PARTIAL' }),
        ]));
    });

    it('TDS pre-TDS net se cap hota hai aur TDS_CAPPED warning deta hai', async () => {
        jest.spyOn(PayrollService, 'calculateTDS').mockResolvedValue(100000);
        (prisma.loanInstallment.findMany as jest.Mock).mockResolvedValue([installmentRow({ totalDue: 100 })]);

        const { updateData, response } = await runProcess();

        // cap = gross 1000 - 100 = 900
        expect(updateData.deductionsBreakdown.TDS).toBe(900);
        expect(updateData.netSalary).toBe(0);
        expect(response.warnings).toEqual(expect.arrayContaining([
            expect.objectContaining({ code: 'TDS_CAPPED' }),
        ]));
    });

    it('reprocess: is payroll se pehle linked rows re-include hote hain aur adjustedAmount reset hota hai', async () => {
        jest.spyOn(PayrollService, 'calculateTDS').mockResolvedValue(0);
        (prisma.arrears.findMany as jest.Mock).mockResolvedValue([
            arrearRow({ id: 'arr-linked', amount: 500, adjustedAmount: 500, status: 'included', payrollId: 'pr-1' }),
        ]);

        const { updateData } = await runProcess();

        expect(mockTx.arrears.update).toHaveBeenCalledWith({
            where: { id: 'arr-linked' },
            data: { adjustedAmount: 0 },
        });
        expect(mockTx.arrears.updateMany).not.toHaveBeenCalled();
        expect(updateData.earningsBreakdown.Arrears).toBe(500);
    });

    it('kisi aur payroll ne claim kiya hua installment skip hota hai', async () => {
        (prisma.loanInstallment.findMany as jest.Mock).mockResolvedValue([
            installmentRow({ id: 'inst-other', status: 'included', payrollId: 'pr-other' }),
        ]);

        const { updateData } = await runProcess();

        expect(mockTx.loanInstallment.updateMany).not.toHaveBeenCalled();
        expect(updateData.deductionsBreakdown['Loan EMI']).toBeUndefined();
    });

    it('conditional claim fail (concurrent run) ho to installment count nahi hota', async () => {
        (prisma.loanInstallment.findMany as jest.Mock).mockResolvedValue([installmentRow()]);
        mockTx.loanInstallment.updateMany.mockResolvedValue({ count: 0 });

        const { updateData } = await runProcess();

        expect(updateData.deductionsBreakdown['Loan EMI']).toBeUndefined();
    });
});

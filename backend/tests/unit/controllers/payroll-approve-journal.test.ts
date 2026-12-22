import { approvePayroll } from '@/controllers/payroll.controller';
import { PermissionService } from '@/services/permission.service';
import { ensureAccount, createJournalEntry } from '@/services/accounting.service';
import prisma from '@/prisma/client';

// T8 (Phase A) C-18: per-employee approve journal must always balance and route
// PF/ESI/PT/TDS to payables, other deductions to Salaries Payable (credit, not debit).
jest.mock('@/prisma/client', () => ({
    payroll: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    statutoryConfig: { findUnique: jest.fn() },
    ledgerAccount: { findUnique: jest.fn() },
    salaryComponent: { findMany: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true) },
}));
jest.mock('@/services/accounting.service', () => ({
    ensureAccount: jest.fn(),
    createJournalEntry: jest.fn(),
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/compliance.service', () => ({ ComplianceService: {} }));
jest.mock('@/services/payroll-accounting.service', () => ({ PayrollAccountingService: {} }));
jest.mock('@/services/email.service', () => ({ sendPayslipEmail: jest.fn() }));
jest.mock('@/services/payroll-settlement.service', () => ({
    PayrollSettlementService: { settlePayroll: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const payrollRow = (overrides: Record<string, any> = {}) => ({
    id: 'payroll-1',
    employeeId: 'emp-1',
    month: 12,
    year: 2026,
    grossSalary: 20000,
    netSalary: 18000,
    deductions: 2000,
    earningsBreakdown: { Basic: 15000, HRA: 5000 },
    deductionsBreakdown: { PF: 1500, ESI: 157, Loan: 343 },
    status: 'processed',
    employee: {
        id: 'emp-1',
        firstName: 'Asha',
        lastName: 'Rao',
        employeeId: 'EMP001',
        companyId: 'comp-1',
    },
    ...overrides,
});

const req = () => ({
    params: { id: 'payroll-1' },
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    userId: 'user-1',
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (ensureAccount as jest.Mock).mockImplementation((_companyId: string, code: string) =>
        Promise.resolve({ id: `acct-${code}`, code }));
    (createJournalEntry as jest.Mock).mockResolvedValue({ id: 'je-1' });
    (prisma.salaryComponent.findMany as jest.Mock).mockResolvedValue([
        { name: 'Basic', ledgerAccountId: 'acct-basic' },
    ]);
    (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.payroll.findFirst as jest.Mock).mockResolvedValue(payrollRow());
    (prisma.payroll.update as jest.Mock).mockResolvedValue(payrollRow({ status: 'paid' }));
});

describe('approvePayroll journal (T8 / C-18)', () => {
    it('company-scoped fetch karta hai', async () => {
        const res = mockRes();
        await approvePayroll(req(), res);

        expect(prisma.payroll.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'payroll-1', employee: { companyId: 'comp-1' } },
        }));
    });

    it('ESI ₹157 case: Dr sum == Cr sum, other deduction debit nahi hota', async () => {
        const res = mockRes();
        await approvePayroll(req(), res);

        expect(createJournalEntry).toHaveBeenCalledTimes(1);
        const args = (createJournalEntry as jest.Mock).mock.calls[0];
        const lines: Array<{ accountId: string; debit: number; credit: number }> = args[4];

        const debitSum = lines.reduce((s, l) => s + l.debit, 0);
        const creditSum = lines.reduce((s, l) => s + l.credit, 0);
        expect(Math.abs(debitSum - creditSum)).toBeLessThanOrEqual(0.01);

        // Earnings: mapped Basic -> ledger, unmapped HRA -> 5000
        const basicLines = lines.filter(l => l.accountId === 'acct-basic');
        expect(basicLines.reduce((s, l) => s + l.debit, 0)).toBe(15000);
        const expenseLines = lines.filter(l => l.accountId === 'acct-5000');
        expect(expenseLines.reduce((s, l) => s + l.debit, 0)).toBe(5000);

        // Deductions credit correct payables
        expect(lines.filter(l => l.accountId === 'acct-2400').reduce((s, l) => s + l.credit, 0)).toBe(1500);
        expect(lines.filter(l => l.accountId === 'acct-2410').reduce((s, l) => s + l.credit, 0)).toBe(157);
        // Other deduction (Loan) + net salary -> Salaries Payable, sirf credit
        const payableLines = lines.filter(l => l.accountId === 'acct-2100');
        expect(payableLines.every(l => l.debit === 0)).toBe(true);
        expect(payableLines.reduce((s, l) => s + l.credit, 0)).toBe(343 + 18000);

        expect(res.status).not.toHaveBeenCalledWith(500);
    });

    it('payroll dusri company ka ho to 404 aur koi journal nahi', async () => {
        (prisma.payroll.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();
        await approvePayroll(req(), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(createJournalEntry).not.toHaveBeenCalled();
    });

    it('F11: employer PF contribution bhi post hota hai (Dr 5010, Cr 2400) aur journal balanced', async () => {
        (prisma.payroll.findFirst as jest.Mock).mockResolvedValue(payrollRow({
            employerBreakdown: { PF: 1800, ESI: 500 },
            employerTotal: 2300,
        }));
        const res = mockRes();
        await approvePayroll(req(), res);

        expect(createJournalEntry).toHaveBeenCalledTimes(1);
        const lines: Array<{ accountId: string; debit: number; credit: number }> =
            (createJournalEntry as jest.Mock).mock.calls[0][4];

        expect(lines.filter(l => l.accountId === 'acct-5010').reduce((s, l) => s + l.debit, 0)).toBe(2300);
        expect(lines.filter(l => l.accountId === 'acct-2400').reduce((s, l) => s + l.credit, 0)).toBe(1500 + 1800);
        expect(lines.filter(l => l.accountId === 'acct-2410').reduce((s, l) => s + l.credit, 0)).toBe(157 + 500);

        const debitSum = lines.reduce((s, l) => s + l.debit, 0);
        const creditSum = lines.reduce((s, l) => s + l.credit, 0);
        expect(Math.abs(debitSum - creditSum)).toBeLessThanOrEqual(0.01);
    });
});

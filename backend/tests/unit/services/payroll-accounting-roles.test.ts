import prisma from '@/prisma/client';
import { PayrollAccountingService } from '@/services/payroll-accounting.service';
import { createJournalEntry } from '@/services/accounting.service';

// MC-2 item 4: payroll posting accounts role mapping se resolve hote hain
// (ensureAccount hardcoded codes nahi). getPostingAccount real rakha, sirf
// createJournalEntry mock kiya taaki actual resolution path test ho.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        payroll: { findMany: jest.fn(), updateMany: jest.fn() },
        journalEntry: { findFirst: jest.fn() },
        salaryComponent: { findMany: jest.fn() },
        postingAccountMapping: { findUnique: jest.fn() },
        ledgerAccount: { upsert: jest.fn() },
    },
}));

jest.mock('@/services/accounting.service', () => {
    const actual = jest.requireActual('@/services/accounting.service');
    return { ...actual, createJournalEntry: jest.fn() };
});
jest.mock('@/services/payroll-settlement.service', () => ({
    PayrollSettlementService: { settlePayroll: jest.fn() },
}));

const ROLE_ACCOUNTS: Record<string, string> = {
    salary_payable: 'acct-salary-payable',
    pf_payable: 'acct-pf-payable',
    esi_payable: 'acct-esi-payable',
    pt_payable: 'acct-pt-payable',
    tds_payable: 'acct-tds-payable',
    employer_statutory_expense: 'acct-employer-expense',
    salary_expense: 'acct-salary-expense',
};

const payrollRow = (overrides: Record<string, any> = {}) => ({
    id: 'p-1',
    employeeId: 'emp-1',
    month: 5,
    year: 2026,
    netSalary: 17037,
    grossSalary: 20000,
    earningsBreakdown: { Basic: 20000 },
    deductionsBreakdown: { PF: 1800, ESI: 163, 'Professional Tax': 200, TDS: 500, Loan: 300 },
    employerBreakdown: { PF: 1800, ESI: 707 },
    employerTotal: 2507,
    employee: { id: 'emp-1', firstName: 'Asha', lastName: 'Rao' },
    ...overrides,
});

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.payroll.findMany as jest.Mock).mockResolvedValue([payrollRow()]);
    (prisma.payroll.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    (prisma.journalEntry.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.salaryComponent.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.ledgerAccount.upsert as jest.Mock).mockImplementation(async ({ create }: any) => ({
        id: `acc-${create.code}`,
        ...create,
    }));
    (prisma.postingAccountMapping.findUnique as jest.Mock).mockImplementation(async ({ where }: any) => {
        const accountId = ROLE_ACCOUNTS[where.companyId_role.role];
        return accountId ? { ledgerAccount: { id: accountId, type: 'liability' } } : null;
    });
    (createJournalEntry as jest.Mock).mockResolvedValue({ id: 'je-1' });
});

describe('MC-2 payroll posting role mapping', () => {
    it('payroll journal mapped role accounts par post hota hai aur balanced rehta hai', async () => {
        await PayrollAccountingService.postPayrollToAccounting('comp-1', 5, 2026);

        expect(createJournalEntry).toHaveBeenCalledTimes(1);
        const lines: Array<{ accountId: string; debit: number; credit: number }> =
            (createJournalEntry as jest.Mock).mock.calls[0][4];

        const credit = (id: string) => lines.filter(l => l.accountId === id).reduce((s, l) => s + l.credit, 0);
        const debit = (id: string) => lines.filter(l => l.accountId === id).reduce((s, l) => s + l.debit, 0);

        expect(credit('acct-pf-payable')).toBe(1800 + 1800);
        expect(credit('acct-esi-payable')).toBe(163 + 707);
        expect(credit('acct-pt-payable')).toBe(200);
        expect(credit('acct-tds-payable')).toBe(500);
        expect(credit('acct-salary-payable')).toBe(17037 + 300);
        expect(debit('acct-employer-expense')).toBe(2507);
        expect(debit('acct-salary-expense')).toBe(20000);

        const debitSum = lines.reduce((s, l) => s + l.debit, 0);
        const creditSum = lines.reduce((s, l) => s + l.credit, 0);
        expect(Math.abs(debitSum - creditSum)).toBeLessThanOrEqual(0.01);

        // Sab roles mapped the -> koi hardcoded ensureAccount fallback nahi chala.
        expect(prisma.ledgerAccount.upsert).not.toHaveBeenCalled();
    });
});

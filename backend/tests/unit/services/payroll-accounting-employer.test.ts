import prisma from '@/prisma/client';
import { PayrollAccountingService } from '@/services/payroll-accounting.service';
import { ensureAccount, createJournalEntry } from '@/services/accounting.service';

// B2a F11: employer PF/ESI contributions GL me post hote hain
// (Dr Employer Statutory Expense 5010, Cr PF 2400 / ESI 2410).

jest.mock('@/prisma/client', () => ({
    payroll: { findMany: jest.fn(), updateMany: jest.fn() },
    salaryComponent: { findMany: jest.fn() },
    statutoryConfig: { findUnique: jest.fn() },
    ledgerAccount: { findUnique: jest.fn() },
    journalEntry: { findFirst: jest.fn() },
}));

jest.mock('@/services/accounting.service', () => ({
    ensureAccount: jest.fn(),
    createJournalEntry: jest.fn(),
}));

beforeEach(() => {
    jest.clearAllMocks();
    (ensureAccount as jest.Mock).mockImplementation((_companyId: string, code: string, name: string) =>
        Promise.resolve({ id: `acct-${code}`, code, name }));
    (createJournalEntry as jest.Mock).mockResolvedValue({ id: 'je-1' });
    (prisma.salaryComponent.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.ledgerAccount.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.journalEntry.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.payroll.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
});

const payrollRow = (overrides: Record<string, any> = {}) => ({
    id: 'p-1',
    employeeId: 'emp-1',
    month: 5,
    year: 2026,
    netSalary: 18037,
    grossSalary: 20000,
    earningsBreakdown: { Basic: 20000 },
    deductionsBreakdown: { PF: 1800, ESI: 163 },
    employerBreakdown: { PF: 1800, ESI: 707 },
    employerTotal: 2507,
    employee: { id: 'emp-1', firstName: 'Asha', lastName: 'Rao' },
    ...overrides,
});

describe('postPayrollToAccounting employer contributions (F11)', () => {
    it('employer PF/ESI credit lines aur employer expense debit lines banate hain, journal balanced', async () => {
        (prisma.payroll.findMany as jest.Mock).mockResolvedValue([payrollRow()]);

        await PayrollAccountingService.postPayrollToAccounting('comp-1', 5, 2026);

        expect(createJournalEntry).toHaveBeenCalledTimes(1);
        const lines: Array<{ accountId: string; debit: number; credit: number }> =
            (createJournalEntry as jest.Mock).mock.calls[0][4];

        const debitSum = lines.reduce((s, l) => s + l.debit, 0);
        const creditSum = lines.reduce((s, l) => s + l.credit, 0);
        expect(Math.abs(debitSum - creditSum)).toBeLessThanOrEqual(0.01);

        // Employer expense Dr 5010 (PF 1800 + ESI 707)
        const employerExpense = lines.filter(l => l.accountId === 'acct-5010');
        expect(employerExpense.reduce((s, l) => s + l.debit, 0)).toBe(2507);

        // Cr PF 2400 = employee 1800 + employer 1800
        expect(lines.filter(l => l.accountId === 'acct-2400').reduce((s, l) => s + l.credit, 0)).toBe(3600);
        // Cr ESI 2410 = employee 163 + employer 707
        expect(lines.filter(l => l.accountId === 'acct-2410').reduce((s, l) => s + l.credit, 0)).toBe(870);
    });

    it('employerBreakdown null ho to employer lines nahi banti', async () => {
        (prisma.payroll.findMany as jest.Mock).mockResolvedValue([
            payrollRow({ employerBreakdown: null, employerTotal: 0 }),
        ]);

        await PayrollAccountingService.postPayrollToAccounting('comp-1', 5, 2026);

        const lines: Array<{ accountId: string; debit: number; credit: number }> =
            (createJournalEntry as jest.Mock).mock.calls[0][4];
        expect(lines.filter(l => l.accountId === 'acct-5010')).toHaveLength(0);
    });
});

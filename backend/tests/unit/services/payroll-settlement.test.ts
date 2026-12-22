import prisma from '@/prisma/client';
import { createJournalEntry } from '@/services/accounting.service';
import { getPostingAccount } from '@/services/posting-account.service';
import { PayrollSettlementService } from '@/services/payroll-settlement.service';

// D7-T09 / D7-D7: settlement journal LOAN-SETTLE-{payrollId} (idempotent), installments paid,
// outstanding decrement + close, arrears/bonus settled, retry endpoint aggregation.
jest.mock('@/prisma/client', () => {
    const mock: any = {
        payroll: { findFirst: jest.fn(), findMany: jest.fn() },
        loanInstallment: { findMany: jest.fn(), updateMany: jest.fn() },
        employeeLoan: { findFirst: jest.fn(), update: jest.fn() },
        journalEntry: { findFirst: jest.fn() },
        arrears: { updateMany: jest.fn() },
        employeeBonus: { updateMany: jest.fn() },
        $transaction: jest.fn(),
    };
    mock.$transaction.mockImplementation(async (arg: any) =>
        typeof arg === 'function' ? arg(mock) : Promise.all(arg)
    );
    return { __esModule: true, default: mock };
});
jest.mock('@/services/accounting.service', () => ({ createJournalEntry: jest.fn() }));
jest.mock('@/services/posting-account.service', () => ({
    getPostingAccount: jest.fn(),
    POSTING_ROLES: {
        SALARY_PAYABLE: 'salary_payable',
        LOAN_RECEIVABLE: 'loan_receivable',
        INTEREST_INCOME: 'interest_income',
    },
}));

const db = prisma as any;

const payrollRow = (overrides: Record<string, any> = {}) => ({
    id: 'pr-1',
    month: 5,
    year: 2026,
    status: 'paid',
    employee: { companyId: 'comp-1', firstName: 'Asha', lastName: 'Rao' },
    ...overrides,
});

const installmentRow = (overrides: Record<string, any> = {}) => ({
    id: 'inst-1',
    loanId: 'loan-1',
    principalDue: 1000,
    interestDue: 100,
    loan: { id: 'loan-1', status: 'active' },
    ...overrides,
});

beforeEach(() => {
    (db.$transaction as jest.Mock).mockImplementation(async (arg: any) =>
        typeof arg === 'function' ? arg(db) : Promise.all(arg)
    );
    (getPostingAccount as jest.Mock).mockImplementation(async (_companyId: string, role: string) => ({
        id: `acct-${role}`,
    }));
    (createJournalEntry as jest.Mock).mockResolvedValue({ id: 'je-1' });

    db.payroll.findFirst.mockResolvedValue(payrollRow());
    db.loanInstallment.findMany.mockResolvedValue([installmentRow()]);
    db.journalEntry.findFirst.mockResolvedValue(null);
    db.employeeLoan.findFirst.mockResolvedValue({ id: 'loan-1', outstandingPrincipal: 5000 });
    db.employeeLoan.update.mockResolvedValue({});
    db.loanInstallment.updateMany.mockResolvedValue({ count: 1 });
    db.arrears.updateMany.mockResolvedValue({ count: 2 });
    db.employeeBonus.updateMany.mockResolvedValue({ count: 1 });
});

describe('D7-T09 PayrollSettlementService.settlePayroll', () => {
    it('LOAN-SETTLE journal post karta hai: Dr salary payable / Cr loan receivable / Cr interest income', async () => {
        const result = await PayrollSettlementService.settlePayroll('pr-1', 'user-1');

        expect(db.payroll.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'pr-1' },
        }));
        expect(createJournalEntry).toHaveBeenCalledWith(
            'comp-1',
            expect.any(Date),
            'Loan settlement for payroll 5/2026 - Asha Rao',
            'LOAN-SETTLE-pr-1',
            [
                { accountId: 'acct-salary_payable', debit: 1100, credit: 0 },
                { accountId: 'acct-loan_receivable', debit: 0, credit: 1000 },
                { accountId: 'acct-interest_income', debit: 0, credit: 100 },
            ],
            true,
            'user-1',
            db
        );

        expect(db.loanInstallment.updateMany).toHaveBeenCalledWith({
            where: { id: { in: ['inst-1'] }, status: 'included' },
            data: { status: 'paid', paidAt: expect.any(Date) },
        });
        expect(db.employeeLoan.update).toHaveBeenCalledWith({
            where: { id: 'loan-1' },
            data: { outstandingPrincipal: 4000 },
        });
        expect(db.arrears.updateMany).toHaveBeenCalledWith({
            where: { payrollId: 'pr-1', status: 'included' },
            data: { status: 'settled' },
        });
        expect(db.employeeBonus.updateMany).toHaveBeenCalledWith({
            where: { payrollId: 'pr-1', status: 'included' },
            data: { status: 'settled' },
        });
        expect(result).toEqual(expect.objectContaining({ arrears: 2, bonuses: 1 }));
    });

    it('interest 0 ho to INTEREST_INCOME line nahi banti', async () => {
        db.loanInstallment.findMany.mockResolvedValue([installmentRow({ interestDue: 0 })]);

        await PayrollSettlementService.settlePayroll('pr-1', 'user-1');

        const lines = (createJournalEntry as jest.Mock).mock.calls[0][4];
        expect(lines).toEqual([
            { accountId: 'acct-salary_payable', debit: 1000, credit: 0 },
            { accountId: 'acct-loan_receivable', debit: 0, credit: 1000 },
        ]);
    });

    it('existing LOAN-SETTLE reference par journal dobara post nahi hota (D7-D4)', async () => {
        db.journalEntry.findFirst.mockResolvedValue({ id: 'je-existing' });

        await PayrollSettlementService.settlePayroll('pr-1', 'user-1');

        expect(createJournalEntry).not.toHaveBeenCalled();
        expect(db.loanInstallment.updateMany).not.toHaveBeenCalled();
        // Arrears/bonus settlement independent hai - woh phir bhi chalta hai.
        expect(db.arrears.updateMany).toHaveBeenCalled();
    });

    it('outstanding 0 par loan close hota hai', async () => {
        db.employeeLoan.findFirst.mockResolvedValue({ id: 'loan-1', outstandingPrincipal: 1000 });

        await PayrollSettlementService.settlePayroll('pr-1', 'user-1');

        expect(db.employeeLoan.update).toHaveBeenCalledWith({
            where: { id: 'loan-1' },
            data: { outstandingPrincipal: 0, status: 'closed', closedAt: expect.any(Date) },
        });
    });

    it('non-active (FnF closed) loan ke installments skip hote hain', async () => {
        db.loanInstallment.findMany.mockResolvedValue([installmentRow({ loan: { id: 'loan-1', status: 'closed' } })]);

        const result = await PayrollSettlementService.settlePayroll('pr-1', 'user-1');

        expect(createJournalEntry).not.toHaveBeenCalled();
        expect(result.loan).toEqual(expect.objectContaining({ posted: false, installments: 0 }));
    });
});

describe('D7-T09 PayrollSettlementService.retrySettlement', () => {
    it('unsettled adjustments wale paid payrolls settle karta hai aur baki skip', async () => {
        db.payroll.findMany.mockResolvedValue([
            { id: 'pr-1', loanInstallments: [{ id: 'inst-1' }], arrears: [], bonuses: [] },
            { id: 'pr-2', loanInstallments: [], arrears: [], bonuses: [] },
        ]);

        const result = await PayrollSettlementService.retrySettlement('comp-1', 5, 2026, 'user-1');

        expect(db.payroll.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { month: 5, year: 2026, status: 'paid', employee: { companyId: 'comp-1' } },
        }));
        expect(result).toEqual({ settled: 1, skipped: 1, errors: [] });
    });

    it('errors ko collect karta hai (ek failure baaki payrolls ko nahi rokta)', async () => {
        db.payroll.findMany.mockResolvedValue([
            { id: 'pr-1', loanInstallments: [{ id: 'inst-1' }], arrears: [], bonuses: [] },
        ]);
        db.payroll.findFirst.mockResolvedValueOnce(null); // settlePayroll -> Payroll not found

        const result = await PayrollSettlementService.retrySettlement('comp-1', 5, 2026, 'user-1');

        expect(result.settled).toBe(0);
        expect(result.errors).toEqual([{ payrollId: 'pr-1', error: 'Payroll not found' }]);
    });
});

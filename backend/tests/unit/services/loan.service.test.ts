import { Prisma } from '@prisma/client';
import prisma from '@/prisma/client';
import { createJournalEntry } from '@/services/accounting.service';
import { getPostingAccount } from '@/services/posting-account.service';
import { notifyUserEvent } from '@/services/notification-preference.service';
import { LoanService, buildLoanSchedule, calculateEmi } from '@/services/loan.service';

// D7-T05: LoanService - EMI/schedule math, create validation, approve tx + journal
// idempotency, cancel rules, company scoping, list/mine.
jest.mock('@/prisma/client', () => {
    const mock: any = {
        employee: { findFirst: jest.fn() },
        employeeLoan: {
            findFirst: jest.fn(),
            findMany: jest.fn(),
            count: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
            updateMany: jest.fn(),
        },
        loanInstallment: { createMany: jest.fn() },
        ledgerAccount: { findFirst: jest.fn() },
        journalEntry: { findFirst: jest.fn() },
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
    POSTING_ROLES: { LOAN_RECEIVABLE: 'loan_receivable', BANK: 'bank', INTEREST_INCOME: 'interest_income' },
}));
jest.mock('@/services/notification-preference.service', () => ({ notifyUserEvent: jest.fn() }));

const db = prisma as any;

const validPayload = (overrides: Record<string, any> = {}) => ({
    employeeId: 'emp-1',
    type: 'loan',
    principal: 12000,
    annualRate: 12,
    tenureMonths: 12,
    disbursedOn: '2026-05-10',
    firstEmiMonth: 6,
    firstEmiYear: 2026,
    ...overrides,
});

const pendingLoanRow = (overrides: Record<string, any> = {}) => ({
    id: 'loan-1',
    companyId: 'comp-1',
    loanNumber: 'LOAN-2026-0001',
    status: 'pending',
    principal: 12000,
    annualRate: 12,
    tenureMonths: 12,
    firstEmiMonth: 6,
    firstEmiYear: 2026,
    disbursedOn: new Date('2026-05-10'),
    bankAccountId: null,
    employee: { id: 'emp-1', firstName: 'Asha', lastName: 'Rao', userId: 'user-emp' },
    ...overrides,
});

beforeEach(() => {
    (db.$transaction as jest.Mock).mockImplementation(async (arg: any) =>
        typeof arg === 'function' ? arg(db) : Promise.all(arg)
    );
    (getPostingAccount as jest.Mock).mockImplementation(async (_companyId: string, role: string) => ({
        id: `acct-${role}`,
        code: role,
    }));
    (createJournalEntry as jest.Mock).mockResolvedValue({ id: 'je-1' });
    (notifyUserEvent as jest.Mock).mockResolvedValue(undefined);

    db.employee.findFirst.mockResolvedValue({ id: 'emp-1', status: 'active', firstName: 'Asha', lastName: 'Rao' });
    db.employeeLoan.findFirst.mockResolvedValue(null);
    db.employeeLoan.create.mockImplementation(async ({ data }: any) => ({ id: 'loan-1', ...data }));
    db.loanInstallment.createMany.mockResolvedValue({ count: 12 });
});

describe('D7-T05 LoanService - EMI & schedule math', () => {
    it('zero-interest schedule: equal principal, no interest, sums exactly to principal', () => {
        const schedule = buildLoanSchedule(12000, 0, 12, 11, 2026);

        expect(schedule).toHaveLength(12);
        for (const row of schedule) {
            expect(row.principalDue).toBe(1000);
            expect(row.interestDue).toBe(0);
            expect(row.totalDue).toBe(1000);
        }
        const principalSum = schedule.reduce((sum, row) => sum + Math.round(row.principalDue * 100), 0);
        expect(principalSum).toBe(1200000); // paise
    });

    it('due month/year advance one month per installment across a year boundary', () => {
        const schedule = buildLoanSchedule(1200, 0, 3, 11, 2026);
        expect(schedule.map((row) => `${row.dueYear}-${row.dueMonth}`)).toEqual(['2026-11', '2026-12', '2027-1']);
    });

    it('reducing balance: annuity EMI, first interest on opening balance, last installment clears exactly', () => {
        const emi = calculateEmi(100000, 12, 12);
        expect(emi).toBe(8884.88);
        expect(buildLoanSchedule(100000, 12, 12, 4, 2026)[0].totalDue).toBe(8884.88);

        const schedule = buildLoanSchedule(100000, 12, 12, 4, 2026);
        expect(schedule[0].interestDue).toBe(1000); // 100000 × 1%
        expect(schedule[0].principalDue).toBe(7884.88);

        const principalSum = schedule.reduce((sum, row) => sum + Math.round(row.principalDue * 100), 0);
        expect(principalSum).toBe(10000000); // exactly `principal`, no over/under payment

        // Last row principal = whatever outstanding bacha tha (rounding plug).
        const outstandingBeforeLast = schedule
            .slice(0, -1)
            .reduce((sum, row) => sum + Math.round(row.principalDue * 100), 0);
        expect(Math.round(schedule[11].principalDue * 100)).toBe(10000000 - outstandingBeforeLast);
    });

    it('single-installment tenure clears in one row', () => {
        const schedule = buildLoanSchedule(1000.01, 0, 1, 1, 2026);
        expect(schedule).toHaveLength(1);
        expect(schedule[0].principalDue).toBe(1000.01);
    });
});

describe('D7-T05 LoanService.createLoan validation', () => {
    const expectReject = async (payload: Record<string, any>, statusCode: number, message: string) => {
        await expect(LoanService.createLoan('comp-1', 'user-1', payload)).rejects.toMatchObject({
            statusCode,
            message,
        });
        expect(db.$transaction).not.toHaveBeenCalled();
    };

    it('404 Employee not found when the employee is missing or in another company', async () => {
        db.employee.findFirst.mockResolvedValueOnce(null);
        await expectReject(validPayload(), 404, 'Employee not found');
        expect(db.employee.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'emp-1', companyId: 'comp-1' },
        }));
    });

    it('400 Employee is inactive', async () => {
        db.employee.findFirst.mockResolvedValueOnce({ id: 'emp-1', status: 'inactive' });
        await expectReject(validPayload(), 400, 'Employee is inactive');
    });

    it('400 Advances cannot carry interest', async () => {
        await expectReject(validPayload({ type: 'advance', annualRate: 5 }), 400, 'Advances cannot carry interest');
    });

    it('400 First EMI month must be after the disbursement month', async () => {
        await expectReject(
            validPayload({ disbursedOn: '2026-05-10', firstEmiMonth: 5, firstEmiYear: 2026 }),
            400,
            'First EMI month must be after the disbursement month'
        );
    });

    it('400 Principal can have at most 2 decimals', async () => {
        await expectReject(validPayload({ principal: 100.123 }), 400, 'Principal can have at most 2 decimals');
    });

    it('400 Invalid loan type', async () => {
        await expectReject(validPayload({ type: 'grant' }), 400, 'Invalid loan type');
    });

    it('404 Bank account not found when bankAccountId is not a company ledger account', async () => {
        db.ledgerAccount.findFirst.mockResolvedValueOnce(null);
        await expectReject(
            validPayload({ bankAccountId: 'bank-x' }),
            404,
            'Bank account not found'
        );
    });

    it('creates a pending loan with a sequential LOAN-{year}-{NNNN} number in a transaction', async () => {
        db.employeeLoan.findFirst.mockResolvedValueOnce({ loanNumber: 'LOAN-2026-0007' });

        const loan = await LoanService.createLoan('comp-1', 'user-1', validPayload());

        expect(db.$transaction).toHaveBeenCalledTimes(1);
        expect(db.employeeLoan.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'comp-1',
                employeeId: 'emp-1',
                loanNumber: 'LOAN-2026-0008',
                type: 'loan',
                principal: 12000,
                annualRate: 12,
                tenureMonths: 12,
                emiAmount: calculateEmi(12000, 12, 12),
                outstandingPrincipal: 12000,
                createdById: 'user-1',
            }),
        });
        expect(loan.loanNumber).toBe('LOAN-2026-0008');
    });

    it('retries once on a P2002 loan-number collision', async () => {
        db.$transaction.mockRejectedValueOnce(
            new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
                code: 'P2002',
                clientVersion: '5.22.0',
            })
        );

        const loan = await LoanService.createLoan('comp-1', 'user-1', validPayload());

        expect(db.$transaction).toHaveBeenCalledTimes(2);
        expect(loan.id).toBe('loan-1');
    });
});

describe('D7-T05 LoanService.approveLoan', () => {
    it('generates the schedule, posts the LOAN-DISBURSE journal and marks the loan active', async () => {
        db.employeeLoan.findFirst.mockResolvedValueOnce(pendingLoanRow());
        db.journalEntry.findFirst.mockResolvedValueOnce(null);
        db.employeeLoan.update.mockResolvedValue({ id: 'loan-1', status: 'active' });

        const loan = await LoanService.approveLoan('comp-1', 'user-1', 'loan-1');

        expect(loan).toEqual({ id: 'loan-1', status: 'active' });
        expect(db.employeeLoan.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'loan-1', companyId: 'comp-1' },
        }));

        expect(createJournalEntry).toHaveBeenCalledWith(
            'comp-1',
            new Date('2026-05-10'),
            'Loan disbursement LOAN-2026-0001 - Asha Rao',
            'LOAN-DISBURSE-loan-1',
            [
                { accountId: 'acct-loan_receivable', debit: 12000, credit: 0 },
                { accountId: 'acct-bank', debit: 0, credit: 12000 },
            ],
            true,
            'user-1',
            db
        );

        const installmentRows = (db.loanInstallment.createMany as jest.Mock).mock.calls[0][0].data;
        expect(installmentRows).toHaveLength(12);
        expect(installmentRows[0]).toEqual(expect.objectContaining({ loanId: 'loan-1', installmentNo: 1 }));

        expect(db.employeeLoan.update).toHaveBeenCalledWith({
            where: { id: 'loan-1' },
            data: expect.objectContaining({ status: 'active', approvedById: 'user-1', approvedAt: expect.any(Date) }),
        });
        expect(notifyUserEvent).toHaveBeenCalledWith('user-emp', 'loan_status', expect.objectContaining({
            title: 'Loan approved',
        }));
    });

    it('credits the loan bank account when bankAccountId is set', async () => {
        db.employeeLoan.findFirst.mockResolvedValueOnce(pendingLoanRow({ bankAccountId: 'bank-9' }));
        db.journalEntry.findFirst.mockResolvedValueOnce(null);
        db.ledgerAccount.findFirst.mockResolvedValueOnce({ id: 'bank-9' });
        db.employeeLoan.update.mockResolvedValue({ id: 'loan-1', status: 'active' });

        await LoanService.approveLoan('comp-1', 'user-1', 'loan-1');

        expect(db.ledgerAccount.findFirst).toHaveBeenCalledWith({ where: { id: 'bank-9', companyId: 'comp-1' } });
        expect(createJournalEntry).toHaveBeenCalledWith(
            'comp-1',
            expect.any(Date),
            expect.any(String),
            'LOAN-DISBURSE-loan-1',
            [
                { accountId: 'acct-loan_receivable', debit: 12000, credit: 0 },
                { accountId: 'bank-9', debit: 0, credit: 12000 },
            ],
            true,
            'user-1',
            db
        );
    });

    it('409 Loan is not pending (active loan kabhi dobara approve nahi hoti)', async () => {
        db.employeeLoan.findFirst.mockResolvedValueOnce(pendingLoanRow({ status: 'active' }));

        await expect(LoanService.approveLoan('comp-1', 'user-1', 'loan-1')).rejects.toMatchObject({
            statusCode: 409,
            message: 'Loan is not pending',
        });
        expect(createJournalEntry).not.toHaveBeenCalled();
        expect(db.loanInstallment.createMany).not.toHaveBeenCalled();
    });

    it('does not post a duplicate journal when the reference already exists (D7-D4)', async () => {
        db.employeeLoan.findFirst.mockResolvedValueOnce(pendingLoanRow());
        db.journalEntry.findFirst.mockResolvedValueOnce({ id: 'je-existing' });
        db.employeeLoan.update.mockResolvedValue({ id: 'loan-1', status: 'active' });

        await LoanService.approveLoan('comp-1', 'user-1', 'loan-1');

        expect(db.journalEntry.findFirst).toHaveBeenCalledWith({
            where: { companyId: 'comp-1', reference: 'LOAN-DISBURSE-loan-1' },
        });
        expect(createJournalEntry).not.toHaveBeenCalled();
        expect(db.employeeLoan.update).toHaveBeenCalled();
    });

    it('404 Loan not found for another company id', async () => {
        db.employeeLoan.findFirst.mockResolvedValueOnce(null);

        await expect(LoanService.approveLoan('comp-1', 'user-1', 'loan-x')).rejects.toMatchObject({
            statusCode: 404,
            message: 'Loan not found',
        });
    });
});

describe('D7-T05 LoanService.cancelLoan', () => {
    it('cancels a pending loan through a conditional update', async () => {
        db.employeeLoan.findFirst
            .mockResolvedValueOnce({ id: 'loan-1', status: 'pending', reason: null })
            .mockResolvedValueOnce({ id: 'loan-1', status: 'cancelled', reason: 'no longer needed' });
        db.employeeLoan.updateMany.mockResolvedValueOnce({ count: 1 });

        const loan = await LoanService.cancelLoan('comp-1', 'user-1', 'loan-1', 'no longer needed');

        expect(db.employeeLoan.updateMany).toHaveBeenCalledWith({
            where: { id: 'loan-1', companyId: 'comp-1', status: 'pending' },
            data: { status: 'cancelled', reason: 'no longer needed' },
        });
        expect(loan).toEqual(expect.objectContaining({ status: 'cancelled' }));
    });

    it('409 Only pending loans can be cancelled for an active loan', async () => {
        db.employeeLoan.findFirst.mockResolvedValueOnce({ id: 'loan-1', status: 'active', reason: null });

        await expect(LoanService.cancelLoan('comp-1', 'user-1', 'loan-1')).rejects.toMatchObject({
            statusCode: 409,
            message: 'Only pending loans can be cancelled',
        });
        expect(db.employeeLoan.updateMany).not.toHaveBeenCalled();
    });

    it('404 for a cross-tenant loan id', async () => {
        db.employeeLoan.findFirst.mockResolvedValueOnce(null);

        await expect(LoanService.cancelLoan('comp-1', 'user-1', 'loan-x')).rejects.toMatchObject({
            statusCode: 404,
            message: 'Loan not found',
        });
    });
});

describe('D7-T05 LoanService.listLoans / getMyLoans', () => {
    it('applies companyId, scope, filters and caps the page size at 100', async () => {
        db.employeeLoan.findMany.mockResolvedValueOnce([{ id: 'loan-1' }]);
        db.employeeLoan.count.mockResolvedValueOnce(1);

        const result = await LoanService.listLoans(
            'comp-1',
            { employee: { userId: 'user-1' } },
            { status: 'active', q: 'asha', page: '2', limit: '500' }
        );

        const findManyArgs = (db.employeeLoan.findMany as jest.Mock).mock.calls[0][0];
        expect(findManyArgs.where.companyId).toBe('comp-1');
        expect(findManyArgs.where.AND).toEqual([
            { employee: { userId: 'user-1' } },
            { status: 'active' },
            { OR: expect.arrayContaining([{ loanNumber: { contains: 'asha', mode: 'insensitive' } }]) },
        ]);
        expect(findManyArgs.skip).toBe(100);
        expect(findManyArgs.take).toBe(100);
        expect(result.pagination).toEqual({ page: 2, limit: 100, total: 1, totalPages: 1 });
    });

    it('q filter scope OR ko overwrite nahi karta (AND composition)', async () => {
        db.employeeLoan.findMany.mockResolvedValueOnce([]);
        db.employeeLoan.count.mockResolvedValueOnce(0);

        const scopeOr = { OR: [{ employee: { userId: 'user-1' } }, { createdById: 'user-1' }] };
        await LoanService.listLoans('comp-1', scopeOr, { q: 'asha' });

        const where = (db.employeeLoan.findMany as jest.Mock).mock.calls[0][0].where;
        expect(where.AND).toHaveLength(2);
        expect(where.AND[0]).toEqual(scopeOr);
        expect(where.AND[1]).toEqual({ OR: expect.any(Array) });
    });

    it('defaults to page 1 / limit 20', async () => {
        db.employeeLoan.findMany.mockResolvedValueOnce([]);
        db.employeeLoan.count.mockResolvedValueOnce(0);

        const result = await LoanService.listLoans('comp-1', {}, {});

        expect(db.employeeLoan.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 20 }));
        expect(result.pagination).toEqual({ page: 1, limit: 20, total: 0, totalPages: 0 });
    });

    it('getMyLoans returns [] when the user has no employee row', async () => {
        db.employee.findFirst.mockResolvedValueOnce(null);
        await expect(LoanService.getMyLoans('comp-1', 'user-1')).resolves.toEqual([]);
        expect(db.employeeLoan.findMany).not.toHaveBeenCalled();
    });

    it('getMyLoans returns own loans with the schedule', async () => {
        db.employee.findFirst.mockResolvedValueOnce({ id: 'emp-1' });
        db.employeeLoan.findMany.mockResolvedValueOnce([{ id: 'loan-1', installments: [] }]);

        const loans = await LoanService.getMyLoans('comp-1', 'user-1');

        expect(db.employee.findFirst).toHaveBeenCalledWith({ where: { userId: 'user-1', companyId: 'comp-1' }, select: { id: true } });
        expect(db.employeeLoan.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'comp-1', employeeId: 'emp-1' },
            include: { installments: { orderBy: { installmentNo: 'asc' } } },
        }));
        expect(loans).toHaveLength(1);
    });
});

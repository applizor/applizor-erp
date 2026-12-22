/**
 * D7-T05: Loans & advances REAL Postgres par (applizor_erp_test).
 *
 * LoanService ke through end-to-end: create -> approve (schedule + disbursement
 * journal ek transaction me) -> double-approve guard -> cancel rules ->
 * company scoping. Koi mock nahi - asli extended Prisma client.
 */
import { asCompany, disconnectPrisma, prisma } from './helpers';
import { cleanupFactories, companyFactory, employeeFactory, userFactory } from './factories';
import { LoanService } from '../../src/services/loan.service';

describe('loans & advances (real Postgres)', () => {
    let company: Awaited<ReturnType<typeof companyFactory>>;
    let otherCompany: Awaited<ReturnType<typeof companyFactory>>;
    let user: Awaited<ReturnType<typeof userFactory>>;
    let employee: Awaited<ReturnType<typeof employeeFactory>>;
    let approvedLoan: any;

    const createPayload = (overrides: Record<string, any> = {}) => ({
        employeeId: employee.id,
        type: 'loan',
        principal: 12000,
        annualRate: 12,
        tenureMonths: 12,
        disbursedOn: '2026-01-15',
        firstEmiMonth: 2,
        firstEmiYear: 2026,
        reason: 'integration test',
        ...overrides,
    });

    beforeAll(async () => {
        company = await companyFactory({ name: 'Loan Integration Co' });
        otherCompany = await companyFactory({ name: 'Other Tenant Co' });
        user = await userFactory({ companyId: company.id });
        employee = await employeeFactory({ companyId: company.id });
    });

    afterAll(async () => {
        // JournalEntryLine -> LedgerAccount FK restrict hai, isliye company cascade
        // se pehle journal entries (lines cascade) khud delete karo.
        if (company?.id) {
            await prisma.journalEntry.deleteMany({ where: { companyId: company.id } });
            await prisma.auditLog.deleteMany({ where: { companyId: company.id } });
        }
        await cleanupFactories();
        await disconnectPrisma();
    });

    it('creates a pending loan with a company-unique LOAN-{year}-{NNNN} number', async () => {
        approvedLoan = await asCompany(company.id, user.id, () =>
            LoanService.createLoan(company.id, user.id, createPayload())
        );

        expect(approvedLoan.status).toBe('pending');
        expect(approvedLoan.loanNumber).toMatch(/^LOAN-2026-\d{4}$/);
        expect(Number(approvedLoan.outstandingPrincipal)).toBe(12000);

        const second = await asCompany(company.id, user.id, () =>
            LoanService.createLoan(company.id, user.id, createPayload({ principal: 5000, annualRate: 0, type: 'advance' }))
        );
        expect(second.loanNumber).not.toBe(approvedLoan.loanNumber);
        await asCompany(company.id, user.id, () => LoanService.cancelLoan(company.id, user.id, second.id));
    });

    it('approves atomically: 12 schedule rows and one balanced disbursement journal', async () => {
        const approved = await asCompany(company.id, user.id, () =>
            LoanService.approveLoan(company.id, user.id, approvedLoan.id)
        );
        expect(approved.status).toBe('active');
        expect(approved.approvedAt).toBeTruthy();

        const installments = await prisma.loanInstallment.findMany({
            where: { loanId: approvedLoan.id },
            orderBy: { installmentNo: 'asc' },
        });
        expect(installments).toHaveLength(12);
        const principalSum = installments.reduce((sum, row) => sum + Math.round(Number(row.principalDue) * 100), 0);
        expect(principalSum).toBe(1200000); // exactly principal, no overpayment by rounding

        const entry = await prisma.journalEntry.findFirst({
            where: { companyId: company.id, reference: `LOAN-DISBURSE-${approvedLoan.id}` },
            include: { lines: true },
        });
        expect(entry).toBeTruthy();
        expect(entry!.status).toBe('posted');
        const debit = entry!.lines.reduce((sum, line) => sum + Number(line.debit), 0);
        const credit = entry!.lines.reduce((sum, line) => sum + Number(line.credit), 0);
        expect(debit).toBe(12000);
        expect(credit).toBe(12000);
    });

    it('re-approve is rejected with 409 and never duplicates the journal', async () => {
        await expect(
            asCompany(company.id, user.id, () => LoanService.approveLoan(company.id, user.id, approvedLoan.id))
        ).rejects.toMatchObject({ statusCode: 409, message: 'Loan is not pending' });

        const journalCount = await prisma.journalEntry.count({
            where: { companyId: company.id, reference: `LOAN-DISBURSE-${approvedLoan.id}` },
        });
        expect(journalCount).toBe(1);
    });

    it('list is company-scoped and includes the approved loan', async () => {
        const result = await asCompany(company.id, user.id, () => LoanService.listLoans(company.id, {}, {}));
        expect(result.data.every((loan: any) => loan.companyId === company.id)).toBe(true);
        expect(result.data.map((loan: any) => loan.id)).toContain(approvedLoan.id);
        expect(result.pagination.total).toBeGreaterThanOrEqual(1);
    });

    it('cross-tenant loan id returns 404', async () => {
        await expect(
            asCompany(otherCompany.id, () => LoanService.getLoan(otherCompany.id, approvedLoan.id))
        ).rejects.toMatchObject({ statusCode: 404, message: 'Loan not found' });
    });

    it('an active loan can never be cancelled', async () => {
        await expect(
            asCompany(company.id, user.id, () => LoanService.cancelLoan(company.id, user.id, approvedLoan.id))
        ).rejects.toMatchObject({ statusCode: 409, message: 'Only pending loans can be cancelled' });
    });
});

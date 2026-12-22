/**
 * D7-T09: PayrollSettlementService REAL Postgres par (applizor_erp_test).
 *
 * Paid payroll ke linked loan installments + arrears/bonus setup karke settlement:
 * `LOAN-SETTLE-{payrollId}` journal (balanced), installments paid, outstanding
 * decrement, arrears/bonus settled, idempotency aur retry endpoint.
 */
import { asCompany, disconnectPrisma, prisma } from './helpers';
import { cleanupFactories, companyFactory, employeeFactory, userFactory } from './factories';
import { PayrollSettlementService } from '../../src/services/payroll-settlement.service';

describe('payroll settlement (real Postgres)', () => {
    let company: Awaited<ReturnType<typeof companyFactory>>;
    let user: Awaited<ReturnType<typeof userFactory>>;
    let employee: Awaited<ReturnType<typeof employeeFactory>>;
    let payroll: any;
    let loan: any;

    beforeAll(async () => {
        company = await companyFactory({ name: 'Settlement Integration Co' });
        user = await userFactory({ companyId: company.id });
        employee = await employeeFactory({ companyId: company.id });
    });

    afterAll(async () => {
        // JournalEntryLine -> LedgerAccount FK restrict hai: journals pehle delete karo,
        // audit logs user delete se pehle (AuditLog.userId restrict FK).
        if (company?.id) {
            await prisma.journalEntry.deleteMany({ where: { companyId: company.id } });
            await prisma.auditLog.deleteMany({ where: { companyId: company.id } });
        }
        await cleanupFactories();
        await disconnectPrisma();
    });

    it('setup: paid payroll + included loan installments + included arrears/bonus', async () => {
        payroll = await asCompany(company.id, user.id, () =>
            prisma.payroll.create({
                data: {
                    employeeId: employee.id,
                    month: 6,
                    year: 2026,
                    basicSalary: 10000,
                    grossSalary: 12000,
                    netSalary: 10000,
                    status: 'paid',
                },
            })
        );

        loan = await asCompany(company.id, user.id, () =>
            prisma.employeeLoan.create({
                data: {
                    companyId: company.id,
                    employeeId: employee.id,
                    loanNumber: `LOAN-2026-${Date.now().toString().slice(-4)}`,
                    type: 'loan',
                    principal: 10500,
                    annualRate: 12,
                    tenureMonths: 10,
                    emiAmount: 1100,
                    outstandingPrincipal: 10500,
                    disbursedOn: new Date('2026-01-01'),
                    firstEmiMonth: 2,
                    firstEmiYear: 2026,
                    status: 'active',
                },
            })
        );

        await asCompany(company.id, user.id, () =>
            prisma.loanInstallment.createMany({
                data: [
                    { loanId: loan.id, installmentNo: 1, dueMonth: 2, dueYear: 2026, principalDue: 1000, interestDue: 50, totalDue: 1050, status: 'included', payrollId: payroll.id },
                    { loanId: loan.id, installmentNo: 2, dueMonth: 3, dueYear: 2026, principalDue: 1000, interestDue: 50, totalDue: 1050, status: 'included', payrollId: payroll.id },
                ],
            })
        );

        await asCompany(company.id, user.id, () =>
            prisma.arrears.create({
                data: { companyId: company.id, employeeId: employee.id, month: 5, year: 2026, amount: 500, status: 'included', payrollId: payroll.id },
            })
        );
        await asCompany(company.id, user.id, () =>
            prisma.employeeBonus.create({
                data: { companyId: company.id, employeeId: employee.id, amount: 300, month: 5, year: 2026, status: 'included', payrollId: payroll.id },
            })
        );

        expect(payroll.id).toBeTruthy();
    });

    it('posts LOAN-SETTLE-{payrollId}, marks installments paid, decrements outstanding, settles arrears/bonus', async () => {
        const result = await asCompany(company.id, user.id, () =>
            PayrollSettlementService.settlePayroll(payroll.id, user.id)
        );

        const entry = await prisma.journalEntry.findFirst({
            where: { companyId: company.id, reference: `LOAN-SETTLE-${payroll.id}` },
            include: { lines: true },
        });
        expect(entry).toBeTruthy();
        expect(entry!.status).toBe('posted');
        const debit = entry!.lines.reduce((sum, line) => sum + Number(line.debit), 0);
        const credit = entry!.lines.reduce((sum, line) => sum + Number(line.credit), 0);
        expect(debit).toBe(2100); // 2000 principal + 100 interest
        expect(credit).toBe(2100);

        const installments = await prisma.loanInstallment.findMany({ where: { loanId: loan.id } });
        expect(installments).toHaveLength(2);
        expect(installments.every((row) => row.status === 'paid' && row.paidAt !== null)).toBe(true);

        const updatedLoan = await prisma.employeeLoan.findFirst({ where: { id: loan.id } });
        expect(Number(updatedLoan!.outstandingPrincipal)).toBe(8500); // 10500 - 2000

        const arrear = await prisma.arrears.findFirst({ where: { payrollId: payroll.id } });
        const bonus = await prisma.employeeBonus.findFirst({ where: { payrollId: payroll.id } });
        expect(arrear!.status).toBe('settled');
        expect(bonus!.status).toBe('settled');

        expect(result).toEqual(expect.objectContaining({ arrears: 1, bonuses: 1 }));
    });

    it('second settlement is idempotent - no duplicate journal', async () => {
        await asCompany(company.id, user.id, () =>
            PayrollSettlementService.settlePayroll(payroll.id, user.id)
        );

        const journalCount = await prisma.journalEntry.count({
            where: { companyId: company.id, reference: `LOAN-SETTLE-${payroll.id}` },
        });
        expect(journalCount).toBe(1);

        const installmentCount = await prisma.loanInstallment.count({
            where: { loanId: loan.id, status: 'paid' },
        });
        expect(installmentCount).toBe(2);
    });

    it('retrySettlement skips payrolls with nothing left to settle', async () => {
        const result = await asCompany(company.id, user.id, () =>
            PayrollSettlementService.retrySettlement(company.id, 6, 2026, user.id)
        );

        expect(result.errors).toEqual([]);
        expect(result.settled).toBe(0);
        expect(result.skipped).toBe(1);
    });
});

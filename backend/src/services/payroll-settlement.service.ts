import prisma from '../prisma/client';
import { createJournalEntry } from './accounting.service';
import { getPostingAccount, POSTING_ROLES } from './posting-account.service';

/**
 * D7-T09 / D7-D7: Payroll paid hone ke baad adjustments settle karta hai.
 *
 * - Loan installments (`included` to this payroll) -> settlement journal
 *   `LOAN-SETTLE-{payrollId}` (idempotent reference): `Dr SALARY_PAYABLE ΣtotalDue /
 *   Cr LOAN_RECEIVABLE ΣprincipalDue / Cr INTEREST_INCOME ΣinterestDue` (interest 0
 *   par line omit). Installments `paid`, per-loan outstanding decrement (0 par clamp +
 *   loan closed).
 * - Linked `included` arrears/bonus -> `settled`.
 *
 * Best-effort: callers (approve / bulk post) try-catch karte hain; failure par rows
 * `included` hi rehti hain aur `POST /api/payroll/loans/settle` se retry hota hai.
 */
export class PayrollSettlementService {
    /** Paise integer me convert (Decimal/float dono se). */
    private static toPaise(value: unknown): number {
        return Math.round((Number(value) || 0) * 100);
    }

    /**
     * Retry endpoint ke liye: ek month ke `paid` payrolls me jo adjustments abhi bhi
     * unsettled hain un par settlement dobara chalata hai.
     */
    static async retrySettlement(companyId: string, month: number, year: number, userId?: string) {
        const payrolls = await prisma.payroll.findMany({
            where: { month, year, status: 'paid', employee: { companyId } },
            select: {
                id: true,
                loanInstallments: {
                    where: { status: 'included', loan: { status: 'active' } },
                    select: { id: true },
                    take: 1,
                },
                arrears: { where: { status: 'included' }, select: { id: true }, take: 1 },
                bonuses: { where: { status: 'included' }, select: { id: true }, take: 1 },
            },
        });

        let settled = 0;
        let skipped = 0;
        const errors: Array<{ payrollId: string; error: string }> = [];

        for (const payroll of payrolls) {
            const hasWork =
                payroll.loanInstallments.length > 0 ||
                payroll.arrears.length > 0 ||
                payroll.bonuses.length > 0;
            if (!hasWork) {
                skipped += 1;
                continue;
            }
            try {
                await this.settlePayroll(payroll.id, userId);
                settled += 1;
            } catch (error: any) {
                errors.push({ payrollId: payroll.id, error: error?.message || 'Settlement failed' });
            }
        }

        return { settled, skipped, errors };
    }

    /** Ek paid payroll ke adjustments settle karo (idempotent). */
    static async settlePayroll(payrollId: string, userId?: string) {
        const payroll = await prisma.payroll.findFirst({
            where: { id: payrollId },
            include: {
                employee: { select: { companyId: true, firstName: true, lastName: true } },
            },
        });
        if (!payroll) throw new Error('Payroll not found');

        const companyId = payroll.employee.companyId;

        // Pehle loan journal (idempotent), phir arrears/bonus - taaki journal failure
        // par arrears/bonus retryable rahein.
        const loan = await this.settleLoanInstallments(companyId, payroll as any, userId);

        const [arrears, bonuses] = await prisma.$transaction([
            prisma.arrears.updateMany({ where: { payrollId, status: 'included' }, data: { status: 'settled' } }),
            prisma.employeeBonus.updateMany({ where: { payrollId, status: 'included' }, data: { status: 'settled' } }),
        ]);

        return {
            payrollId,
            loan,
            arrears: arrears.count,
            bonuses: bonuses.count,
        };
    }

    /**
     * §4.1 settlement: `LOAN-SETTLE-{payrollId}` reference unique hai, isliye dobara
     * chalane par journal nahi banta (D7-D4). Non-active (FnF-closed) loans ke
     * installments skip hote hain.
     */
    private static async settleLoanInstallments(
        companyId: string,
        payroll: { id: string; month: number; year: number; employee: { firstName: string; lastName: string } },
        userId?: string
    ) {
        const reference = `LOAN-SETTLE-${payroll.id}`;
        const existing = await prisma.journalEntry.findFirst({
            where: { companyId, reference },
            select: { id: true },
        });
        if (existing) return { posted: false, alreadySettled: true, installments: 0 };

        const installments = await prisma.loanInstallment.findMany({
            where: { payrollId: payroll.id, status: 'included' },
            select: {
                id: true,
                loanId: true,
                principalDue: true,
                interestDue: true,
                loan: { select: { id: true, status: true } },
            },
        });
        // FnF ne loan close kiya ho to uske installments settle nahi hote (skip).
        const activeRows = installments.filter((row) => row.loan.status === 'active');
        if (activeRows.length === 0) return { posted: false, alreadySettled: false, installments: 0 };

        const principalByLoan = new Map<string, number>();
        let principalPaise = 0;
        let interestPaise = 0;
        for (const row of activeRows) {
            const principal = this.toPaise(row.principalDue);
            const interest = this.toPaise(row.interestDue);
            principalPaise += principal;
            interestPaise += interest;
            principalByLoan.set(row.loanId, (principalByLoan.get(row.loanId) ?? 0) + principal);
        }
        const totalPaise = principalPaise + interestPaise;

        await prisma.$transaction(async (tx) => {
            // Race-safe: unique(companyId, reference) final guard hai, dobara check tx me.
            const again = await tx.journalEntry.findFirst({ where: { companyId, reference }, select: { id: true } });
            if (again) return;

            const salaryPayable = await getPostingAccount(companyId, POSTING_ROLES.SALARY_PAYABLE, tx);
            const loanReceivable = await getPostingAccount(companyId, POSTING_ROLES.LOAN_RECEIVABLE, tx);
            const lines: Array<{ accountId: string; debit: number; credit: number }> = [
                { accountId: salaryPayable.id, debit: totalPaise / 100, credit: 0 },
                { accountId: loanReceivable.id, debit: 0, credit: principalPaise / 100 },
            ];
            if (interestPaise > 0) {
                const interestIncome = await getPostingAccount(companyId, POSTING_ROLES.INTEREST_INCOME, tx);
                lines.push({ accountId: interestIncome.id, debit: 0, credit: interestPaise / 100 });
            }

            await createJournalEntry(
                companyId,
                new Date(),
                `Loan settlement for payroll ${payroll.month}/${payroll.year} - ${payroll.employee.firstName} ${payroll.employee.lastName}`,
                reference,
                lines,
                true,
                userId,
                tx
            );

            await tx.loanInstallment.updateMany({
                where: { id: { in: activeRows.map((row) => row.id) }, status: 'included' },
                data: { status: 'paid', paidAt: new Date() },
            });

            for (const [loanId, principalSum] of principalByLoan) {
                const loan = await tx.employeeLoan.findFirst({
                    where: { id: loanId, companyId },
                    select: { id: true, outstandingPrincipal: true },
                });
                if (!loan) continue;
                const outstanding = Math.max(0, this.toPaise(loan.outstandingPrincipal) - principalSum);
                await tx.employeeLoan.update({
                    where: { id: loanId },
                    data: {
                        outstandingPrincipal: outstanding / 100,
                        ...(outstanding === 0 ? { status: 'closed', closedAt: new Date() } : {}),
                    },
                });
            }
        });

        return { posted: true, alreadySettled: false, installments: activeRows.length };
    }
}

export default PayrollSettlementService;

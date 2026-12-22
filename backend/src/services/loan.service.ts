import { Prisma } from '@prisma/client';
import prisma from '../prisma/client';
import { createJournalEntry } from './accounting.service';
import { getPostingAccount, POSTING_ROLES } from './posting-account.service';
import { notifyUserEvent } from './notification-preference.service';

/**
 * D7-T05: Loans & advances (spec docs/superpowers/specs/2026-12-20-hrms-payroll-depth.md §4.1).
 *
 * - Money: DB Decimal(12,2); schedule math integer paise me hota hai, har step par
 *   half-up rounding (D7-D3). Last installment outstanding exactly clear karta hai.
 * - Approve: ek hi transaction me schedule + status + disbursement journal
 *   (`LOAN-DISBURSE-{loanId}` idempotent reference, D7-D4).
 * - Har read/write companyId se scoped (D7-D2); dusri company ka id 404.
 */

export class LoanError extends Error {
    statusCode: number;

    constructor(statusCode: number, message: string) {
        super(message);
        this.name = 'LoanError';
        this.statusCode = statusCode;
    }
}

export interface ScheduleInstallment {
    installmentNo: number;
    dueMonth: number;
    dueYear: number;
    principalDue: number;
    interestDue: number;
    totalDue: number;
}

const LOAN_TYPES = ['loan', 'advance'];
const MAX_TENURE_MONTHS = 60;
const MAX_ANNUAL_RATE = 36;
const MAX_REASON_LENGTH = 500;

const toPaise = (value: number): number => Math.round(Number(value) * 100);
const fromPaise = (paise: number): number => paise / 100;

/** JSON number ko paise integer me validate karta hai: finite + max 2 decimals. */
const assertMoney = (
    value: unknown,
    field: string,
    options: { allowZero?: boolean } = {}
): number => {
    const num = Number(value);
    if (value === null || value === undefined || value === '' || typeof value === 'boolean' || !Number.isFinite(num)) {
        throw new LoanError(400, `${field} must be a number`);
    }
    const paise = Math.round(num * 100);
    if (Math.abs(num * 100 - paise) > 1e-6) {
        throw new LoanError(400, `${field} can have at most 2 decimals`);
    }
    if (paise < 0 || (!options.allowZero && paise === 0)) {
        throw new LoanError(400, `${field} must be greater than 0`);
    }
    return paise;
};

const assertInteger = (value: unknown, field: string, min: number, max: number): number => {
    const num = Number(value);
    if (value === null || value === undefined || value === '' || !Number.isInteger(num)) {
        throw new LoanError(400, `${field} must be an integer`);
    }
    if (num < min || num > max) {
        throw new LoanError(400, `${field} must be between ${min} and ${max}`);
    }
    return num;
};

const parseDate = (value: unknown, field: string): Date => {
    if (value === null || value === undefined || value === '') {
        throw new LoanError(400, `${field} is required`);
    }
    const date = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(date.getTime())) {
        throw new LoanError(400, `${field} is invalid`);
    }
    return date;
};

/** Loan number year = disbursement year (UTC, kyunki disbursedOn @db.Date hai). */
const disbursementYear = (disbursedOn: Date): number => disbursedOn.getUTCFullYear();

/**
 * Standard annuity EMI (rupees me 2dp). r = 0 par simple division.
 * Formula: EMI = P × r × (1+r)^n / ((1+r)^n − 1)
 */
export const calculateEmi = (principal: number, annualRate: number, tenureMonths: number): number => {
    const principalPaise = toPaise(principal);
    const monthlyRate = Number(annualRate) / 12 / 100;
    if (monthlyRate === 0) {
        return fromPaise(Math.round(principalPaise / tenureMonths));
    }
    const factor = Math.pow(1 + monthlyRate, tenureMonths);
    const emiPaise = Math.round((principalPaise * monthlyRate * factor) / (factor - 1));
    return fromPaise(emiPaise);
};

/**
 * Reducing-balance amortization schedule (frozen spec §4.1):
 * interest = round2(outstanding × r); principal = min(round2(EMI − interest), outstanding);
 * last installment principal = remaining outstanding so the balance clears exactly.
 */
export const buildLoanSchedule = (
    principal: number,
    annualRate: number,
    tenureMonths: number,
    firstEmiMonth: number,
    firstEmiYear: number
): ScheduleInstallment[] => {
    const monthlyRate = Number(annualRate) / 12 / 100;
    const emiPaise = toPaise(calculateEmi(principal, annualRate, tenureMonths));

    let outstanding = toPaise(principal);
    let month = firstEmiMonth;
    let year = firstEmiYear;
    const rows: ScheduleInstallment[] = [];

    for (let i = 1; i <= tenureMonths; i++) {
        const interestPaise = Math.round(outstanding * monthlyRate);
        const principalPaise =
            i === tenureMonths
                ? outstanding
                : Math.min(Math.max(0, emiPaise - interestPaise), outstanding);
        outstanding -= principalPaise;

        rows.push({
            installmentNo: i,
            dueMonth: month,
            dueYear: year,
            principalDue: fromPaise(principalPaise),
            interestDue: fromPaise(interestPaise),
            totalDue: fromPaise(principalPaise + interestPaise),
        });

        month += 1;
        if (month > 12) {
            month = 1;
            year += 1;
        }
    }

    return rows;
};

const parsePagination = (query: any) => {
    const page = Math.max(1, Number.parseInt(String(query?.page ?? '1'), 10) || 1);
    const rawLimit = Number.parseInt(String(query?.limit ?? '20'), 10) || 20;
    const limit = Math.max(1, Math.min(100, rawLimit));
    return { page, limit };
};

export class LoanService {
    /** POST /api/payroll/loans */
    static async createLoan(companyId: string, userId: string, body: any) {
        const employeeId = typeof body?.employeeId === 'string' ? body.employeeId : '';
        const employee = employeeId
            ? await prisma.employee.findFirst({
                where: { id: employeeId, companyId },
                select: { id: true, status: true, firstName: true, lastName: true },
            })
            : null;
        if (!employee) throw new LoanError(404, 'Employee not found');
        if (employee.status === 'inactive') throw new LoanError(400, 'Employee is inactive');

        const type = body?.type ?? 'loan';
        if (!LOAN_TYPES.includes(type)) throw new LoanError(400, 'Invalid loan type');

        const principalPaise = assertMoney(body?.principal, 'Principal');

        const tenureMonths = assertInteger(body?.tenureMonths, 'Tenure', 1, MAX_TENURE_MONTHS);

        const annualRatePaise = assertMoney(body?.annualRate ?? 0, 'Annual rate', { allowZero: true });
        const annualRate = fromPaise(annualRatePaise);
        if (annualRate > MAX_ANNUAL_RATE) {
            throw new LoanError(400, `Annual rate must be between 0 and ${MAX_ANNUAL_RATE}`);
        }
        if (type === 'advance' && annualRate !== 0) {
            throw new LoanError(400, 'Advances cannot carry interest');
        }

        const disbursedOn = parseDate(body?.disbursedOn, 'Disbursed date');
        const oneMonthAhead = new Date();
        oneMonthAhead.setUTCMonth(oneMonthAhead.getUTCMonth() + 1);
        if (disbursedOn.getTime() > oneMonthAhead.getTime()) {
            throw new LoanError(400, 'Disbursed date cannot be more than 1 month in the future');
        }

        const firstEmiMonth = assertInteger(body?.firstEmiMonth, 'First EMI month', 1, 12);
        const firstEmiYear = assertInteger(body?.firstEmiYear, 'First EMI year', 2000, 2100);
        const disbursedMonth = disbursedOn.getUTCMonth() + 1;
        const disbursedYear = disbursedOn.getUTCFullYear();
        const emiAfterDisbursement =
            firstEmiYear > disbursedYear ||
            (firstEmiYear === disbursedYear && firstEmiMonth > disbursedMonth);
        if (!emiAfterDisbursement) {
            throw new LoanError(400, 'First EMI month must be after the disbursement month');
        }

        const reason = body?.reason;
        if (reason !== undefined && reason !== null) {
            if (typeof reason !== 'string' || reason.length > MAX_REASON_LENGTH) {
                throw new LoanError(400, `Reason cannot exceed ${MAX_REASON_LENGTH} characters`);
            }
        }

        const bankAccountId = body?.bankAccountId;
        if (bankAccountId !== undefined && bankAccountId !== null && bankAccountId !== '') {
            if (typeof bankAccountId !== 'string') throw new LoanError(404, 'Bank account not found');
            const bankAccount = await prisma.ledgerAccount.findFirst({
                where: { id: bankAccountId, companyId },
                select: { id: true },
            });
            if (!bankAccount) throw new LoanError(404, 'Bank account not found');
        }

        const principal = fromPaise(principalPaise);
        const emiAmount = calculateEmi(principal, annualRate, tenureMonths);
        const prefix = `LOAN-${disbursementYear(disbursedOn)}-`;

        // Number generation tx ke andar; @@unique([companyId, loanNumber]) final guard
        // hai, isliye P2002 par ek retry (spec §4.1).
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                return await prisma.$transaction(async (tx) => {
                    const lastLoan = await tx.employeeLoan.findFirst({
                        where: { companyId, loanNumber: { startsWith: prefix } },
                        orderBy: { loanNumber: 'desc' },
                        select: { loanNumber: true },
                    });
                    const lastSequence = lastLoan ? Number.parseInt(lastLoan.loanNumber.slice(prefix.length), 10) || 0 : 0;
                    const loanNumber = `${prefix}${String(lastSequence + 1).padStart(4, '0')}`;

                    return tx.employeeLoan.create({
                        data: {
                            companyId,
                            employeeId: employee.id,
                            loanNumber,
                            type,
                            principal,
                            annualRate,
                            tenureMonths,
                            emiAmount,
                            outstandingPrincipal: principal,
                            disbursedOn,
                            firstEmiMonth,
                            firstEmiYear,
                            reason: reason ?? null,
                            bankAccountId: bankAccountId || null,
                            createdById: userId,
                        },
                    });
                });
            } catch (error) {
                const isUniqueViolation =
                    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
                if (attempt === 0 && isUniqueViolation) continue;
                throw error;
            }
        }
        // Unreachable (loop hamesha return ya throw karta hai) - TS ke liye.
        throw new LoanError(500, 'Failed to create loan');
    }

    /** GET /api/payroll/loans (paginated, scope-filtered by the controller). */
    static async listLoans(companyId: string, scopeWhere: Prisma.EmployeeLoanWhereInput, query: any) {
        const { page, limit } = parsePagination(query);

        // Scope aur filters AND se compose hote hain - q ka OR scope OR ko
        // overwrite nahi kar sakta (warna owned+added scope leak hota).
        const and: Prisma.EmployeeLoanWhereInput[] = [];
        if (Object.keys(scopeWhere).length > 0) and.push(scopeWhere);
        if (typeof query?.status === 'string' && query.status) and.push({ status: query.status });
        if (typeof query?.type === 'string' && query.type) and.push({ type: query.type });
        if (typeof query?.employeeId === 'string' && query.employeeId) and.push({ employeeId: query.employeeId });
        if (typeof query?.q === 'string' && query.q.trim()) {
            const q = query.q.trim();
            and.push({
                OR: [
                    { loanNumber: { contains: q, mode: 'insensitive' } },
                    { employee: { firstName: { contains: q, mode: 'insensitive' } } },
                    { employee: { lastName: { contains: q, mode: 'insensitive' } } },
                    { employee: { employeeId: { contains: q, mode: 'insensitive' } } },
                ],
            });
        }

        const where: Prisma.EmployeeLoanWhereInput = { companyId, AND: and };

        const [data, total] = await Promise.all([
            prisma.employeeLoan.findMany({
                where,
                include: {
                    employee: { select: { id: true, firstName: true, lastName: true, employeeId: true } },
                },
                orderBy: { createdAt: 'desc' },
                skip: (page - 1) * limit,
                take: limit,
            }),
            prisma.employeeLoan.count({ where }),
        ]);

        return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    }

    /** GET /api/payroll/loans/mine - self-service, no Loan permission needed. */
    static async getMyLoans(companyId: string, userId: string) {
        const employee = await prisma.employee.findFirst({
            where: { userId, companyId },
            select: { id: true },
        });
        if (!employee) return [];

        return prisma.employeeLoan.findMany({
            where: { companyId, employeeId: employee.id },
            include: {
                installments: { orderBy: { installmentNo: 'asc' } },
            },
            orderBy: { createdAt: 'desc' },
        });
    }

    /** GET /api/payroll/loans/:id */
    static async getLoan(companyId: string, loanId: string, scopeWhere: Prisma.EmployeeLoanWhereInput = {}) {
        const loan = await prisma.employeeLoan.findFirst({
            where: { id: loanId, companyId, ...scopeWhere },
            include: {
                employee: {
                    select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        employeeId: true,
                        userId: true,
                    },
                },
                installments: { orderBy: { installmentNo: 'asc' } },
            },
        });
        if (!loan) throw new LoanError(404, 'Loan not found');
        return loan;
    }

    /**
     * POST /api/payroll/loans/:id/approve
     * Ek transaction: schedule generate + status active + disbursement journal
     * `Dr LOAN_RECEIVABLE principal / Cr BANK principal` (reference LOAN-DISBURSE-{loanId}).
     */
    static async approveLoan(companyId: string, userId: string, loanId: string) {
        const result = await prisma.$transaction(async (tx) => {
            const loan = await tx.employeeLoan.findFirst({
                where: { id: loanId, companyId },
                include: { employee: { select: { id: true, firstName: true, lastName: true, userId: true } } },
            });
            if (!loan) throw new LoanError(404, 'Loan not found');
            if (loan.status !== 'pending') throw new LoanError(409, 'Loan is not pending');

            const reference = `LOAN-DISBURSE-${loan.id}`;
            const existingEntry = await tx.journalEntry.findFirst({ where: { companyId, reference } });

            // D7-D4: reference pehle se hai to operation already done - dobara post nahi.
            if (!existingEntry) {
                const loanReceivable = await getPostingAccount(companyId, POSTING_ROLES.LOAN_RECEIVABLE, tx);
                const bankAccount = loan.bankAccountId
                    ? await tx.ledgerAccount.findFirst({ where: { id: loan.bankAccountId, companyId } })
                    : await getPostingAccount(companyId, POSTING_ROLES.BANK, tx);
                if (!bankAccount) throw new LoanError(404, 'Bank account not found');

                const principal = Number(loan.principal);
                if (!(principal > 0)) throw new LoanError(400, 'Loan principal is invalid');

                await createJournalEntry(
                    companyId,
                    loan.disbursedOn,
                    `Loan disbursement ${loan.loanNumber} - ${loan.employee.firstName} ${loan.employee.lastName}`,
                    reference,
                    [
                        { accountId: loanReceivable.id, debit: principal, credit: 0 },
                        { accountId: bankAccount.id, debit: 0, credit: principal },
                    ],
                    true,
                    userId,
                    tx
                );
            }

            const schedule = buildLoanSchedule(
                Number(loan.principal),
                Number(loan.annualRate),
                loan.tenureMonths,
                loan.firstEmiMonth,
                loan.firstEmiYear
            );
            await tx.loanInstallment.createMany({
                data: schedule.map((row) => ({ loanId: loan.id, ...row })),
                skipDuplicates: true,
            });

            const updated = await tx.employeeLoan.update({
                where: { id: loan.id },
                data: { status: 'active', approvedById: userId, approvedAt: new Date() },
            });

            return { loan: updated, employeeUserId: loan.employee.userId };
        });

        if (result.employeeUserId) {
            void notifyUserEvent(result.employeeUserId, 'loan_status', {
                title: 'Loan approved',
                message: `Your loan ${result.loan.loanNumber} has been approved and disbursed.`,
                link: '/payroll/my-payslips',
            });
        }

        return result.loan;
    }

    /** POST /api/payroll/loans/:id/cancel - sirf pending (active kabhi nahi). */
    static async cancelLoan(companyId: string, userId: string, loanId: string, reason?: unknown) {
        if (reason !== undefined && reason !== null) {
            if (typeof reason !== 'string' || reason.length > MAX_REASON_LENGTH) {
                throw new LoanError(400, `Reason cannot exceed ${MAX_REASON_LENGTH} characters`);
            }
        }

        const loan = await prisma.employeeLoan.findFirst({
            where: { id: loanId, companyId },
            select: { id: true, status: true, reason: true },
        });
        if (!loan) throw new LoanError(404, 'Loan not found');
        if (loan.status !== 'pending') throw new LoanError(409, 'Only pending loans can be cancelled');

        // Conditional update: concurrent approve/cancel me exactly ek jeeta hai.
        const updated = await prisma.employeeLoan.updateMany({
            where: { id: loanId, companyId, status: 'pending' },
            data: {
                status: 'cancelled',
                reason: typeof reason === 'string' && reason ? reason : loan.reason,
            },
        });
        if (updated.count === 0) throw new LoanError(409, 'Only pending loans can be cancelled');

        return prisma.employeeLoan.findFirst({ where: { id: loanId, companyId } });
    }
}

export default LoanService;

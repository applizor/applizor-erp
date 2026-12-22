import { Prisma } from '@prisma/client';
import prisma from '../prisma/client';
import { createJournalEntry } from './accounting.service';
import { getPostingAccount, POSTING_ROLES } from './posting-account.service';
import { notifyUserEvent } from './notification-preference.service';
import { PDFService } from './pdf.service';
import { PerformanceService } from './performance.service';

/**
 * D7-T10: FnF settlement (spec §4.4).
 *
 * - Computation frozen lines: lastGross (latest paid payroll -> Employee.salary -> 0),
 *   gratuity (>=5 years), leave encashment (same rule as the legacy preview),
 *   pending arrears/bonus <= LWD month, editable notice/other/tds deductions,
 *   non-editable active-loan recovery.
 * - Lifecycle: draft -> approved -> paid; draft|approved -> cancelled.
 * - Pay: ek transaction me balanced journal `FNF-{employeeCode}-{settlementId}`,
 *   loans close, arrears/bonus settle, exit complete, employee inactive.
 * - Har read/write companyId se scoped (D7-D2); dusri company ka id 404.
 */

export class FnfError extends Error {
    statusCode: number;

    constructor(statusCode: number, message: string) {
        super(message);
        this.name = 'FnfError';
        this.statusCode = statusCode;
    }
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const CLEARANCE_DEPARTMENTS = ['IT', 'HR', 'Finance', 'Admin'];
const MANUAL_FIELDS = ['otherEarnings', 'tds', 'otherDeductions', 'noticeRecovery'] as const;
type ManualField = typeof MANUAL_FIELDS[number];

export interface FnfLines {
    earnings: Array<{ label: string; amount: number; ids?: string[] }>;
    deductions: Array<{ label: string; amount: number; ids?: string[] }>;
    meta: {
        tenureYears: number;
        lastGross: number;
        arrearsIds: string[];
        bonusIds: string[];
        loanIds: string[];
    };
    grossPayable: number;
    totalDeductions: number;
    netPayable: number;
}

export interface FnfComputation {
    employeeId: string;
    lastWorkingDay: Date;
    gratuity: number;
    leaveEncashment: number;
    arrearsAmount: number;
    bonusAmount: number;
    otherEarnings: number;
    noticeRecovery: number;
    loanRecovery: number;
    tds: number;
    otherDeductions: number;
    grossPayable: number;
    totalDeductions: number;
    netPayable: number;
    lines: FnfLines;
    warnings: string[];
}

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

const assertMoney = (value: unknown, field: string, options: { allowNegative?: boolean } = {}): number => {
    const num = Number(value);
    if (value === null || value === undefined || value === '' || typeof value === 'boolean' || !Number.isFinite(num)) {
        throw new FnfError(400, `${field} must be a number`);
    }
    const paise = Math.round(num * 100);
    if (Math.abs(num * 100 - paise) > 1e-6) {
        throw new FnfError(400, `${field} can have at most 2 decimals`);
    }
    if (!options.allowNegative && paise < 0) {
        throw new FnfError(400, `${field} cannot be negative`);
    }
    return paise / 100;
};

const parseDate = (value: unknown, field: string): Date => {
    if (value === null || value === undefined || value === '') {
        throw new FnfError(400, `${field} is required`);
    }
    const date = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(date.getTime())) throw new FnfError(400, `${field} is invalid`);
    return date;
};

const employeeName = (employee: { firstName?: string | null; lastName?: string | null }): string =>
    `${employee.firstName || ''} ${employee.lastName || ''}`.trim();

const periodLte = (date: Date): Array<Record<string, any>> => [
    { year: { lt: date.getFullYear() } },
    { year: date.getFullYear(), month: { lte: date.getMonth() + 1 } },
];

const buildLines = (
    values: Omit<FnfComputation, 'lines' | 'warnings' | 'employeeId' | 'lastWorkingDay'>,
    ids: { arrearsIds: string[]; bonusIds: string[]; loanIds: string[] },
    tenureYears: number,
    lastGross: number
): FnfLines => {
    const arrearsEarning = round2(Math.max(0, values.arrearsAmount));
    const arrearsRecovery = round2(Math.max(0, -values.arrearsAmount));

    const earnings: FnfLines['earnings'] = [];
    if (values.gratuity !== 0) earnings.push({ label: 'Gratuity', amount: values.gratuity });
    if (values.leaveEncashment !== 0) earnings.push({ label: 'Leave Encashment', amount: values.leaveEncashment });
    if (arrearsEarning !== 0) earnings.push({ label: 'Arrears', amount: arrearsEarning, ids: ids.arrearsIds });
    if (values.bonusAmount !== 0) earnings.push({ label: 'Bonus', amount: values.bonusAmount, ids: ids.bonusIds });
    if (values.otherEarnings !== 0) earnings.push({ label: 'Other Earnings', amount: values.otherEarnings });

    const deductions: FnfLines['deductions'] = [];
    if (values.noticeRecovery !== 0) deductions.push({ label: 'Notice Recovery', amount: values.noticeRecovery });
    if (values.loanRecovery !== 0) deductions.push({ label: 'Loan Recovery', amount: values.loanRecovery, ids: ids.loanIds });
    if (values.tds !== 0) deductions.push({ label: 'TDS', amount: values.tds });
    if (values.otherDeductions !== 0) deductions.push({ label: 'Other Deductions', amount: values.otherDeductions });
    if (arrearsRecovery !== 0) deductions.push({ label: 'Arrears Recovery', amount: arrearsRecovery, ids: ids.arrearsIds });

    return {
        earnings,
        deductions,
        meta: { tenureYears, lastGross, ...ids },
        grossPayable: values.grossPayable,
        totalDeductions: values.totalDeductions,
        netPayable: values.netPayable,
    };
};

const totalsFor = (values: {
    gratuity: number;
    leaveEncashment: number;
    arrearsAmount: number;
    bonusAmount: number;
    otherEarnings: number;
    noticeRecovery: number;
    loanRecovery: number;
    tds: number;
    otherDeductions: number;
}) => {
    const grossPayable = round2(
        values.gratuity +
        values.leaveEncashment +
        Math.max(0, values.arrearsAmount) +
        values.bonusAmount +
        values.otherEarnings
    );
    const totalDeductions = round2(
        values.noticeRecovery +
        values.loanRecovery +
        values.tds +
        values.otherDeductions +
        Math.max(0, -values.arrearsAmount)
    );
    return { grossPayable, totalDeductions, netPayable: round2(grossPayable - totalDeductions) };
};

export class FnfService {
    // ── Shared preconditions ────────────────────────────────────────────────

    /**
     * Spec §4.4 preconditions. `strict` (create/approve/pay) par throw, preview
     * par warnings return. `excludeSettlementId` approve/pay ke liye (khud ko
     * active settlement count se bahar rakhna).
     */
    private static async checkPreconditions(
        client: any,
        companyId: string,
        employeeId: string,
        lastWorkingDay: Date,
        options: { strict: boolean; excludeSettlementId?: string }
    ): Promise<string[]> {
        const warnings: string[] = [];
        const fail = (statusCode: number, message: string) => {
            if (options.strict) throw new FnfError(statusCode, message);
            warnings.push(message);
        };

        const exitDetail = await client.exitDetail.findFirst({ where: { employeeId } });
        if (!exitDetail) fail(400, 'No exit record for this employee');

        const pendingPayrolls = await client.payroll.findMany({
            where: { employeeId, status: 'processed', OR: periodLte(lastWorkingDay) },
            orderBy: [{ year: 'asc' }, { month: 'asc' }],
            select: { month: true, year: true },
        });
        if (pendingPayrolls.length > 0) {
            const periods = pendingPayrolls.map((row: any) => `${row.month}/${row.year}`).join(', ');
            fail(409, `Post or disburse pending payrolls first: ${periods}`);
        }

        const unsettledInstallments = await client.loanInstallment.count({
            where: {
                loan: { employeeId },
                payroll: { is: { status: 'paid' } },
                status: { notIn: ['paid', 'settled'] },
            },
        });
        if (unsettledInstallments > 0) {
            fail(409, 'Run loan settlement first (POST /payroll/loans/settle)');
        }

        const activeSettlement = await client.fnFSettlement.findFirst({
            where: {
                employeeId,
                companyId,
                status: { not: 'cancelled' },
                ...(options.excludeSettlementId ? { id: { not: options.excludeSettlementId } } : {}),
            },
            select: { id: true },
        });
        if (activeSettlement) fail(409, 'An active FnF settlement already exists');

        return warnings;
    }

    private static async findEmployee(companyId: string, employeeId: unknown) {
        const id = typeof employeeId === 'string' ? employeeId : '';
        const employee = id
            ? await prisma.employee.findFirst({
                where: { id, companyId },
                include: {
                    exitDetail: {
                        select: {
                            id: true,
                            lastWorkingDay: true,
                            resignationDate: true,
                            clearanceDetails: true,
                        },
                    },
                    payrolls: {
                        where: { status: 'paid' },
                        orderBy: [{ year: 'desc' }, { month: 'desc' }],
                        take: 1,
                        select: { grossSalary: true },
                    },
                },
            })
            : null;
        if (!employee) throw new FnfError(404, 'Employee not found');
        return employee;
    }

    /** lastWorkingDay: body value, warna ExitDetail ki date (preview me required). */
    private static resolveLastWorkingDay(employee: any, body: any): Date {
        if (body?.lastWorkingDay !== undefined && body?.lastWorkingDay !== null && body?.lastWorkingDay !== '') {
            return parseDate(body.lastWorkingDay, 'Last working day');
        }
        const exitLastWorkingDay = employee.exitDetail?.lastWorkingDay;
        if (exitLastWorkingDay) return new Date(exitLastWorkingDay);
        throw new FnfError(400, 'lastWorkingDay is required');
    }

    // ── Computation ─────────────────────────────────────────────────────────

    /**
     * Frozen computation (spec §4.4). Har line 2dp par round hoti hai.
     * `body` ke manual overrides (otherEarnings/tds/otherDeductions/noticeRecovery)
     * apply hote hain; noticeRecovery na de to suggested value use hoti hai.
     */
    static async compute(companyId: string, body: any, options: { strict: boolean }): Promise<FnfComputation> {
        const employee = await this.findEmployee(companyId, body?.employeeId);
        const lastWorkingDay = this.resolveLastWorkingDay(employee, body);

        const warnings = await this.checkPreconditions(
            prisma,
            companyId,
            employee.id,
            lastWorkingDay,
            { strict: options.strict }
        );

        // lastGross: latest paid payroll, warna Employee.salary, warna 0.
        const lastPayroll = employee.payrolls?.[0];
        const lastGross = lastPayroll
            ? Number(lastPayroll.grossSalary)
            : Number(employee.salary) || 0;

        const doj = employee.dateOfJoining ? new Date(employee.dateOfJoining) : lastWorkingDay;
        const tenureYears = PerformanceService.completedYears(doj, lastWorkingDay);

        // Gratuity: >= 5 completed years, floor(lastGross × 15/26 × years).
        const gratuity = tenureYears >= 5 ? Math.floor(lastGross * (15 / 26) * tenureYears) : 0;

        // Leave encashment: legacy rule - exit year se pehle ke encashable balances,
        // dailyWage = lastGross/30, 30-day cap, floor.
        const exitYear = lastWorkingDay.getFullYear();
        const leaveBalances = await prisma.employeeLeaveBalance.findMany({
            where: { employeeId: employee.id, year: { lt: exitYear }, leaveType: { encashable: true } },
        });
        const encashableBalance = leaveBalances.reduce((sum: number, balance: any) => {
            if (Number(balance.year) >= exitYear) return sum;
            const net = Number(balance.allocated) + Number(balance.carriedOver) - Number(balance.used);
            return sum + Math.max(0, Math.floor(net));
        }, 0);
        const leaveEncashment = Math.floor(Math.min(encashableBalance, 30) * (lastGross / 30));

        // Pending arrears/bonus with period <= LWD month.
        const arrearsRows = await prisma.arrears.findMany({
            where: { employeeId: employee.id, status: 'pending', OR: periodLte(lastWorkingDay) },
            select: { id: true, amount: true, adjustedAmount: true },
        });
        const arrearsAmount = round2(
            arrearsRows.reduce((sum, row) => sum + Number(row.amount) - Number(row.adjustedAmount), 0)
        );

        const bonusRows = await prisma.employeeBonus.findMany({
            where: { employeeId: employee.id, status: 'pending', OR: periodLte(lastWorkingDay) },
            select: { id: true, amount: true },
        });
        const bonusAmount = round2(bonusRows.reduce((sum, row) => sum + Number(row.amount), 0));

        // Active loan outstanding (not editable).
        const loanRows = await prisma.employeeLoan.findMany({
            where: { employeeId: employee.id, status: 'active' },
            select: { id: true, outstandingPrincipal: true },
        });
        const loanRecovery = round2(loanRows.reduce((sum, row) => sum + Number(row.outstandingPrincipal), 0));

        // Notice recovery suggestion: max(0, 30 - daysBetween(resignation, LWD)) × lastGross/30, floor.
        const resignationDate = employee.exitDetail?.resignationDate;
        const noticeDays = resignationDate
            ? Math.max(0, Math.floor((lastWorkingDay.getTime() - new Date(resignationDate).getTime()) / MS_PER_DAY))
            : 0;
        const suggestedNoticeRecovery = Math.floor(Math.max(0, 30 - noticeDays) * (lastGross / 30));

        const manual: Record<ManualField, number> = {
            noticeRecovery: suggestedNoticeRecovery,
            otherEarnings: 0,
            tds: 0,
            otherDeductions: 0,
        };
        for (const field of MANUAL_FIELDS) {
            if (body?.[field] !== undefined && body?.[field] !== null) {
                manual[field] = assertMoney(body[field], field);
            }
        }

        const values = {
            gratuity,
            leaveEncashment,
            arrearsAmount,
            bonusAmount,
            ...manual,
            loanRecovery,
            ...totalsFor({ gratuity, leaveEncashment, arrearsAmount, bonusAmount, ...manual, loanRecovery }),
        };

        return {
            employeeId: employee.id,
            lastWorkingDay,
            ...values,
            lines: buildLines(
                values,
                {
                    arrearsIds: arrearsRows.map((row) => row.id),
                    bonusIds: bonusRows.map((row) => row.id),
                    loanIds: loanRows.map((row) => row.id),
                },
                tenureYears,
                lastGross
            ),
            warnings,
        };
    }

    /** POST /preview - compute only, kuch persist nahi. */
    static async preview(companyId: string, body: any) {
        const computation = await this.compute(companyId, body, { strict: false });
        return computation;
    }

    // ── CRUD / lifecycle ────────────────────────────────────────────────────

    /** POST / - draft snapshot persist. */
    static async create(companyId: string, userId: string, body: any) {
        const computation = await this.compute(companyId, body, { strict: true });
        const employee = await this.findEmployee(companyId, computation.employeeId);

        const { warnings: _warnings, lines, ...values } = computation;
        return prisma.fnFSettlement.create({
            data: {
                companyId,
                employeeId: computation.employeeId,
                exitDetailId: employee.exitDetail?.id ?? null,
                lastWorkingDay: computation.lastWorkingDay,
                status: 'draft',
                gratuity: values.gratuity,
                leaveEncashment: values.leaveEncashment,
                arrearsAmount: values.arrearsAmount,
                bonusAmount: values.bonusAmount,
                otherEarnings: values.otherEarnings,
                noticeRecovery: values.noticeRecovery,
                loanRecovery: values.loanRecovery,
                tds: values.tds,
                otherDeductions: values.otherDeductions,
                grossPayable: values.grossPayable,
                totalDeductions: values.totalDeductions,
                netPayable: values.netPayable,
                lines: lines as unknown as Prisma.InputJsonValue,
                notes: body?.notes === undefined || body?.notes === null ? null : String(body.notes),
                createdById: userId,
            },
        });
    }

    /** GET / - paginated list (scope controller se). */
    static async list(companyId: string, scopeWhere: Prisma.FnFSettlementWhereInput, query: any) {
        const page = Math.max(1, Number.parseInt(String(query?.page ?? '1'), 10) || 1);
        const rawLimit = Number.parseInt(String(query?.limit ?? '20'), 10) || 20;
        const limit = Math.max(1, Math.min(100, rawLimit));

        const and: Prisma.FnFSettlementWhereInput[] = [];
        if (Object.keys(scopeWhere).length > 0) and.push(scopeWhere);
        if (typeof query?.status === 'string' && query.status) and.push({ status: query.status });
        if (typeof query?.employeeId === 'string' && query.employeeId) and.push({ employeeId: query.employeeId });
        if (query?.year !== undefined && query?.year !== '') {
            const year = Number(query.year);
            if (!Number.isInteger(year)) throw new FnfError(400, 'year must be an integer');
            and.push({
                lastWorkingDay: {
                    gte: new Date(Date.UTC(year, 0, 1)),
                    lte: new Date(Date.UTC(year, 11, 31)),
                },
            });
        }

        const where: Prisma.FnFSettlementWhereInput = { companyId, AND: and };
        const [data, total] = await Promise.all([
            prisma.fnFSettlement.findMany({
                where,
                include: {
                    employee: { select: { id: true, firstName: true, lastName: true, employeeId: true } },
                },
                orderBy: { createdAt: 'desc' },
                skip: (page - 1) * limit,
                take: limit,
            }),
            prisma.fnFSettlement.count({ where }),
        ]);
        return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    }

    /** GET /:id - detail (scope controller se). */
    static async getById(companyId: string, id: string, scopeWhere: Prisma.FnFSettlementWhereInput = {}) {
        const settlement = await prisma.fnFSettlement.findFirst({
            where: { id, companyId, ...scopeWhere },
            include: {
                employee: { select: { id: true, firstName: true, lastName: true, employeeId: true, userId: true } },
                exitDetail: true,
            },
        });
        if (!settlement) throw new FnfError(404, 'FnF settlement not found');
        return settlement;
    }

    /** PATCH /:id - draft par manual overrides + recompute. */
    static async update(companyId: string, id: string, body: any) {
        const settlement = await prisma.fnFSettlement.findFirst({ where: { id, companyId } });
        if (!settlement) throw new FnfError(404, 'FnF settlement not found');
        if (settlement.status !== 'draft') throw new FnfError(409, 'Only draft settlements can be edited');

        const manual: Record<ManualField, number> = {
            noticeRecovery: Number(settlement.noticeRecovery),
            otherEarnings: Number(settlement.otherEarnings),
            tds: Number(settlement.tds),
            otherDeductions: Number(settlement.otherDeductions),
        };
        for (const field of MANUAL_FIELDS) {
            if (body?.[field] !== undefined && body?.[field] !== null) {
                manual[field] = assertMoney(body[field], field);
            }
        }

        const base = {
            gratuity: Number(settlement.gratuity),
            leaveEncashment: Number(settlement.leaveEncashment),
            arrearsAmount: Number(settlement.arrearsAmount),
            bonusAmount: Number(settlement.bonusAmount),
            loanRecovery: Number(settlement.loanRecovery),
            ...manual,
        };
        const totals = totalsFor(base);

        const oldLines = (settlement.lines || {}) as any;
        const lines = buildLines(
            { ...base, ...totals },
            {
                arrearsIds: oldLines?.meta?.arrearsIds ?? [],
                bonusIds: oldLines?.meta?.bonusIds ?? [],
                loanIds: oldLines?.meta?.loanIds ?? [],
            },
            Number(oldLines?.meta?.tenureYears ?? 0),
            Number(oldLines?.meta?.lastGross ?? 0)
        );

        return prisma.fnFSettlement.update({
            where: { id },
            data: {
                ...manual,
                ...totals,
                lines: lines as unknown as Prisma.InputJsonValue,
                ...(body?.notes !== undefined ? { notes: body.notes === null ? null : String(body.notes) } : {}),
            },
        });
    }

    /** POST /:id/approve - draft -> approved (preconditions + net >= 0). */
    static async approve(companyId: string, userId: string, id: string) {
        const settlement = await prisma.fnFSettlement.findFirst({ where: { id, companyId } });
        if (!settlement) throw new FnfError(404, 'FnF settlement not found');
        if (settlement.status !== 'draft') throw new FnfError(409, 'FnF settlement is not a draft');
        if (Number(settlement.netPayable) < 0) {
            throw new FnfError(400, 'Net payable is negative; adjust deductions');
        }

        await this.checkPreconditions(prisma, companyId, settlement.employeeId, settlement.lastWorkingDay, {
            strict: true,
            excludeSettlementId: id,
        });

        return prisma.fnFSettlement.update({
            where: { id },
            data: { status: 'approved', approvedById: userId, approvedAt: new Date() },
        });
    }

    /** POST /:id/cancel - draft|approved -> cancelled. */
    static async cancel(companyId: string, id: string) {
        const settlement = await prisma.fnFSettlement.findFirst({ where: { id, companyId } });
        if (!settlement) throw new FnfError(404, 'FnF settlement not found');
        if (!['draft', 'approved'].includes(settlement.status)) {
            throw new FnfError(409, 'Only draft or approved settlements can be cancelled');
        }
        return prisma.fnFSettlement.update({ where: { id }, data: { status: 'cancelled' } });
    }

    // ── Pay (journal + closure) ────────────────────────────────────────────

    /** POST /:id/pay - approved -> paid, journal post + side effects ek transaction me. */
    static async pay(companyId: string, userId: string, id: string, body: any) {
        const paymentDate = body?.paymentDate ? parseDate(body.paymentDate, 'Payment date') : new Date();
        const bankAccountId = typeof body?.bankAccountId === 'string' && body.bankAccountId ? body.bankAccountId : null;

        const result = await prisma.$transaction(async (tx) => {
            const settlement = await tx.fnFSettlement.findFirst({
                where: { id, companyId },
                include: { employee: true },
            });
            if (!settlement) throw new FnfError(404, 'FnF settlement not found');
            if (settlement.status !== 'approved') throw new FnfError(409, 'FnF settlement is not approved');

            const grossPayable = Number(settlement.grossPayable);
            const totalDeductions = Number(settlement.totalDeductions);
            const netPayable = Number(settlement.netPayable);
            if (netPayable < 0) throw new FnfError(400, 'Net payable is negative; adjust deductions');

            // Clearance rule: clearanceDetails non-null to chaaron departments cleared hone chahiye.
            const exitDetail = await tx.exitDetail.findFirst({ where: { employeeId: settlement.employeeId } });
            const clearance = exitDetail?.clearanceDetails as any;
            if (clearance) {
                const pending = CLEARANCE_DEPARTMENTS.filter(dept => clearance?.[dept]?.status !== 'cleared');
                if (pending.length > 0) throw new FnfError(409, 'Exit clearances are pending');
            }

            const reference = `FNF-${settlement.employee.employeeId}-${settlement.id}`;
            const existingEntry = await tx.journalEntry.findFirst({ where: { companyId, reference } });
            if (existingEntry || settlement.journalEntryId) {
                throw new FnfError(409, 'FnF already paid');
            }

            let bankAccount = null;
            if (bankAccountId) {
                bankAccount = await tx.ledgerAccount.findFirst({ where: { id: bankAccountId, companyId } });
                if (!bankAccount) throw new FnfError(404, 'Bank account not found');
            } else {
                bankAccount = await getPostingAccount(companyId, POSTING_ROLES.BANK, tx);
            }

            const salaryExpense = await getPostingAccount(companyId, POSTING_ROLES.SALARY_EXPENSE, tx);
            const tdsPayable = Number(settlement.tds) > 0
                ? await getPostingAccount(companyId, POSTING_ROLES.TDS_PAYABLE, tx)
                : null;
            const loanReceivable = Number(settlement.loanRecovery) > 0
                ? await getPostingAccount(companyId, POSTING_ROLES.LOAN_RECEIVABLE, tx)
                : null;

            const noticeRecovery = Number(settlement.noticeRecovery);
            const otherDeductions = Number(settlement.otherDeductions);
            const tds = Number(settlement.tds);
            const loanRecovery = Number(settlement.loanRecovery);
            // Spec equation: Dr SALARY_EXPENSE = grossPayable - noticeRecovery - otherDeductions.
            const salaryExpenseDebit = round2(grossPayable - noticeRecovery - otherDeductions);
            // Negative arrears recovery totalDeductions me hai; balanced journal ke liye
            // expense credit ke roop me dikhta hai (spec equation is case me incomplete hai).
            const arrearsRecovery = round2(Math.max(0, -Number(settlement.arrearsAmount)));

            const lines: Array<{ accountId: string; debit: number; credit: number }> = [];
            if (salaryExpenseDebit > 0) {
                lines.push({ accountId: salaryExpense.id, debit: salaryExpenseDebit, credit: 0 });
            }
            if (arrearsRecovery > 0) {
                lines.push({ accountId: salaryExpense.id, debit: 0, credit: arrearsRecovery });
            }
            if (tds > 0) lines.push({ accountId: tdsPayable!.id, debit: 0, credit: tds });
            if (loanRecovery > 0) lines.push({ accountId: loanReceivable!.id, debit: 0, credit: loanRecovery });
            if (netPayable > 0) lines.push({ accountId: bankAccount.id, debit: 0, credit: netPayable });

            let journalId: string | null = null;
            // Sab lines 0 hon to valid journal possible hi nahi - posting skip, settlement paid.
            if (lines.length >= 2 && lines.some(line => line.debit > 0 || line.credit > 0)) {
                const entry = await createJournalEntry(
                    companyId,
                    paymentDate,
                    `Full & Final Settlement - ${employeeName(settlement.employee)}`,
                    reference,
                    lines,
                    true,
                    userId,
                    tx
                );
                journalId = entry.id;
            }

            const paidAt = new Date();
            await tx.fnFSettlement.update({
                where: { id },
                data: { status: 'paid', paidAt, journalEntryId: journalId },
            });

            // Active loans close, remaining installments settled.
            await tx.employeeLoan.updateMany({
                where: { employeeId: settlement.employeeId, companyId, status: 'active' },
                data: { status: 'closed', closedAt: paidAt },
            });
            await tx.loanInstallment.updateMany({
                where: { loan: { employeeId: settlement.employeeId }, status: { notIn: ['paid', 'settled'] } },
                data: { status: 'settled' },
            });

            // Pending arrears/bonus settle.
            await tx.arrears.updateMany({
                where: { employeeId: settlement.employeeId, companyId, status: 'pending' },
                data: { status: 'settled' },
            });
            await tx.employeeBonus.updateMany({
                where: { employeeId: settlement.employeeId, companyId, status: 'pending' },
                data: { status: 'settled' },
            });

            if (exitDetail) {
                await tx.exitDetail.update({ where: { id: exitDetail.id }, data: { fnfStatus: 'completed' } });
            }
            await tx.employee.update({
                where: { id: settlement.employeeId },
                data: { status: 'inactive', exitDate: settlement.lastWorkingDay },
            });

            return { settlementId: id, journalId, employeeUserId: settlement.employee.userId };
        });

        if (result.employeeUserId) {
            void notifyUserEvent(result.employeeUserId, 'fnf_settlement', {
                title: 'Full & final settlement paid',
                message: 'Your full & final settlement has been processed and paid.',
                link: '/payroll/fnf',
            });
        }

        return prisma.fnFSettlement.findFirst({ where: { id, companyId } });
    }

    // ── PDF ────────────────────────────────────────────────────────────────

    /** GET /:id/pdf - FnFStatement HTML -> generic Gotenberg PDF. */
    static async generatePdf(companyId: string, id: string): Promise<Buffer> {
        const settlement = await prisma.fnFSettlement.findFirst({
            where: { id, companyId },
            include: {
                employee: { include: { position: true, department: true } },
                company: true,
            },
        });
        if (!settlement) throw new FnfError(404, 'FnF settlement not found');

        const lines = (settlement.lines || {}) as any;
        const money = (value: unknown) =>
            new Intl.NumberFormat('en-IN', { style: 'currency', currency: settlement.company.currency || 'INR' })
                .format(Number(value) || 0);
        const escapeHtml = (value: unknown) =>
            String(value ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');

        const earningsRows = (lines.earnings || [])
            .map((line: any) => `<tr><td>${escapeHtml(line.label)}</td><td class="amount">${money(line.amount)}</td></tr>`)
            .join('');
        const deductionRows = (lines.deductions || [])
            .map((line: any) => `<tr><td>${escapeHtml(line.label)}</td><td class="amount">${money(line.amount)}</td></tr>`)
            .join('');

        const html = `
            <html>
            <head>
                <style>
                    @page { margin: 16mm; }
                    body { font-family: 'Inter', Arial, sans-serif; color: #1f2937; font-size: 12px; }
                    h1 { font-size: 20px; margin: 0 0 4px; }
                    h2 { font-size: 14px; margin: 24px 0 8px; }
                    .muted { color: #6b7280; }
                    .header { border-bottom: 2px solid #111827; padding-bottom: 12px; }
                    .block { margin-top: 16px; }
                    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
                    th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e5e7eb; }
                    th { background: #f3f4f6; }
                    .amount { text-align: right; }
                    .net { margin-top: 20px; padding: 12px; background: #f3f4f6; font-size: 15px; font-weight: bold; display: flex; justify-content: space-between; }
                    .notes { margin-top: 16px; }
                    .signature { margin-top: 56px; }
                </style>
            </head>
            <body>
                <div class="header">
                    <h1>${escapeHtml(settlement.company.name)}</h1>
                    <div class="muted">${escapeHtml(settlement.company.address || '')}</div>
                    <h2 style="margin-top:12px">Full &amp; Final Settlement Statement</h2>
                    <div class="muted">Last working day: ${escapeHtml(new Date(settlement.lastWorkingDay).toLocaleDateString('en-IN'))} · Status: ${escapeHtml(settlement.status.toUpperCase())}</div>
                </div>

                <div class="block">
                    <strong>${escapeHtml(employeeName(settlement.employee))}</strong>
                    <div class="muted">Employee ID: ${escapeHtml(settlement.employee.employeeId)}${settlement.employee.position ? ` · ${escapeHtml(settlement.employee.position.title)}` : ''}${settlement.employee.department ? ` · ${escapeHtml(settlement.employee.department.name)}` : ''}</div>
                    <div class="muted">Date of joining: ${settlement.employee.dateOfJoining ? escapeHtml(new Date(settlement.employee.dateOfJoining).toLocaleDateString('en-IN')) : '-'}</div>
                </div>

                <h2>Earnings</h2>
                <table>
                    <thead><tr><th>Particulars</th><th class="amount">Amount</th></tr></thead>
                    <tbody>${earningsRows || '<tr><td colspan="2" class="muted">None</td></tr>'}</tbody>
                </table>

                <h2>Deductions</h2>
                <table>
                    <thead><tr><th>Particulars</th><th class="amount">Amount</th></tr></thead>
                    <tbody>${deductionRows || '<tr><td colspan="2" class="muted">None</td></tr>'}</tbody>
                </table>

                <div class="net"><span>Net Payable</span><span>${money(settlement.netPayable)}</span></div>

                ${settlement.notes ? `<div class="notes"><strong>Notes:</strong> ${escapeHtml(settlement.notes)}</div>` : ''}

                <div class="signature">
                    <div class="muted">Authorised Signatory</div>
                    <div>${escapeHtml(settlement.company.name)}</div>
                </div>
            </body>
            </html>`;

        return PDFService.generateGenericPDF(html, {
            company: settlement.company,
            employee: settlement.employee,
        });
    }
}

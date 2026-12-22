import { Prisma } from '@prisma/client';
import prisma from '../prisma/client';
import { PayrollService } from './payroll.service';
import { upsertSalaryStructure } from './salary-structure.service';

/**
 * D7-T07: Salary revisions, arrears & bonus (spec §4.2 + §4.3).
 *
 * - Revision ek transaction me: structure apply (shared T06 helper usi tx me),
 *   SalaryRevision row, aur effective month se latest processed month tak
 *   arrears generation (ratio clamp 0..1, round2, |amount| < 0.01 skip).
 * - Arrears/Bonus lifecycle: pending -> included (payroll claim) -> settled;
 *   cancel sirf pending par.
 * - Har read/write companyId se scoped (D7-D2): dusri company ka id 404.
 * - Money DB me Decimal(12,2); yahan numbers 2dp half-up par round hote hain (D7-D3).
 */

export class PayrollAdjustmentError extends Error {
    statusCode: number;

    constructor(statusCode: number, message: string) {
        super(message);
        this.name = 'PayrollAdjustmentError';
        this.statusCode = statusCode;
    }
}

export const BONUS_TYPES = ['statutory', 'performance', 'festival', 'referral', 'other'] as const;
export const MIN_STATUTORY_BONUS_RATE = 8.33;
export const MAX_STATUTORY_BONUS_RATE = 20;
export const DEFAULT_STATUTORY_BONUS_RATE = 8.33;
export const DEFAULT_BONUS_WAGE_CEILING = 21000;

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

const parsePagination = (query: any) => {
    const page = Math.max(1, Number.parseInt(String(query?.page ?? '1'), 10) || 1);
    const rawLimit = Number.parseInt(String(query?.limit ?? '20'), 10) || 20;
    const limit = Math.max(1, Math.min(100, rawLimit));
    return { page, limit };
};

/** JSON number validate: finite, max 2 decimals. Signed/zero options per field. */
const assertMoney = (
    value: unknown,
    field: string,
    options: { allowZero?: boolean; allowNegative?: boolean } = {}
): number => {
    const num = Number(value);
    if (value === null || value === undefined || value === '' || typeof value === 'boolean' || !Number.isFinite(num)) {
        throw new PayrollAdjustmentError(400, `${field} must be a number`);
    }
    const paise = Math.round(num * 100);
    if (Math.abs(num * 100 - paise) > 1e-6) {
        throw new PayrollAdjustmentError(400, `${field} can have at most 2 decimals`);
    }
    if (!options.allowNegative && paise < 0) {
        throw new PayrollAdjustmentError(400, `${field} must be greater than 0`);
    }
    if (!options.allowZero && paise === 0) {
        throw new PayrollAdjustmentError(400, `${field} must not be zero`);
    }
    return paise / 100;
};

const assertPeriod = (value: unknown, field: string, min: number, max: number): number => {
    const num = Number(value);
    if (value === null || value === undefined || value === '' || !Number.isInteger(num)) {
        throw new PayrollAdjustmentError(400, `${field} must be an integer`);
    }
    if (num < min || num > max) {
        throw new PayrollAdjustmentError(400, `${field} must be between ${min} and ${max}`);
    }
    return num;
};

const parseDate = (value: unknown, field: string): Date => {
    if (value === null || value === undefined || value === '') {
        throw new PayrollAdjustmentError(400, `${field} is required`);
    }
    const date = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(date.getTime())) {
        throw new PayrollAdjustmentError(400, `${field} is invalid`);
    }
    return date;
};

/** Period comparison key: year/month tuple ko monotonic integer me badalta hai. */
const periodKey = (year: number, month: number): number => year * 12 + month;

const ymd = (date: Date): string =>
    `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;

/** `YYYY-YY` parse + consecutive years validation (Form-16 jaisa hi contract). */
const parseFinancialYear = (value: unknown): number => {
    const fy = typeof value === 'string' ? value.trim() : '';
    const match = /^(\d{4})-(\d{2})$/.exec(fy);
    if (!match) throw new PayrollAdjustmentError(400, 'Invalid financial year');
    const start = Number(match[1]);
    if (Number(match[2]) !== (start + 1) % 100) {
        throw new PayrollAdjustmentError(400, 'Invalid financial year');
    }
    return start;
};

const findEmployee = async (client: any, companyId: string, employeeId: unknown) => {
    const id = typeof employeeId === 'string' ? employeeId : '';
    const employee = id
        ? await client.employee.findFirst({
            where: { id, companyId },
            select: { id: true, firstName: true, lastName: true, status: true },
        })
        : null;
    if (!employee) throw new PayrollAdjustmentError(404, 'Employee not found');
    return employee;
};

const parseStructureComponents = (components: unknown): Array<{ componentId: string; monthlyAmount: number }> => {
    if (!Array.isArray(components)) {
        throw new PayrollAdjustmentError(400, 'components must be an array');
    }
    return components.map((entry: any, index: number) => {
        const componentId = typeof entry?.componentId === 'string' ? entry.componentId : '';
        if (!componentId) {
            throw new PayrollAdjustmentError(400, `components[${index}].componentId is required`);
        }
        const monthlyAmount = assertMoney(entry?.monthlyAmount, `components[${index}].monthlyAmount`, {
            allowZero: true,
        });
        return { componentId, monthlyAmount };
    });
};

/**
 * Component ids -> earning set. Structure gross sirf earning components ka sum hai.
 * Company-scoped: dusri company ka component id attach nahi ho sakta.
 */
const resolveEarningIds = async (client: any, companyId: string, componentIds: string[]): Promise<Set<string>> => {
    const ids = [...new Set(componentIds)];
    if (ids.length === 0) return new Set();
    const rows = await client.salaryComponent.findMany({
        where: { id: { in: ids }, companyId },
        select: { id: true, type: true },
    });
    if (rows.length !== ids.length) {
        throw new PayrollAdjustmentError(404, 'Salary component not found');
    }
    return new Set(rows.filter((row: any) => row.type === 'earning').map((row: any) => row.id));
};

export class PayrollAdjustmentService {
    // ── Revisions ────────────────────────────────────────────────────────────

    /** POST /api/payroll/revisions - apply structure change + generate arrears (frozen §4.2). */
    static async applyRevision(companyId: string, userId: string, body: any) {
        const employeeId = typeof body?.employeeId === 'string' ? body.employeeId : '';
        if (!employeeId) throw new PayrollAdjustmentError(404, 'Employee not found');

        const effectiveDate = parseDate(body?.effectiveDate, 'Effective date');
        const ctc = assertMoney(body?.ctc, 'CTC', { allowZero: true });
        const netSalary = assertMoney(body?.netSalary, 'Net salary', { allowZero: true });

        const templateId = typeof body?.templateId === 'string' && body.templateId ? body.templateId : null;
        const hasComponents = body?.components !== undefined && body?.components !== null;
        const components = hasComponents ? parseStructureComponents(body.components) : null;

        // Exactly one of templateId / components.
        if ((templateId && hasComponents) || (!templateId && !hasComponents)) {
            throw new PayrollAdjustmentError(400, 'Provide templateId or components');
        }

        const notes = body?.notes === undefined || body?.notes === null ? null : String(body.notes);
        const effectiveYear = effectiveDate.getUTCFullYear();
        const effectiveMonth = effectiveDate.getUTCMonth() + 1;
        const reason = `Salary revision effective ${ymd(effectiveDate)}`;

        return prisma.$transaction(async (tx) => {
            await findEmployee(tx, companyId, employeeId);

            // 1. Old structure snapshot.
            const oldStructure = await tx.employeeSalaryStructure.findUnique({
                where: { employeeId },
                include: { components: { include: { component: true } } },
            });
            const previousCtc = oldStructure ? oldStructure.ctc : null;
            const previousMonthlyGross = oldStructure
                ? round2(
                    oldStructure.components
                        .filter((row: any) => row.component?.type === 'earning')
                        .reduce((sum: number, row: any) => sum + Number(row.monthlyAmount), 0)
                )
                : 0;

            // 2. New component amounts (template breakdown ya explicit list).
            let newAmounts: Array<{ componentId: string; monthlyAmount: number }>;
            if (templateId) {
                const template = await tx.salaryTemplate.findFirst({
                    where: { id: templateId, companyId },
                    select: { id: true },
                });
                if (!template) throw new PayrollAdjustmentError(404, 'Template not found');
                const breakdown = await PayrollService.calculateStructureFromTemplate(companyId, templateId, ctc);
                newAmounts = Object.entries(breakdown).map(([componentId, monthlyAmount]) => ({
                    componentId,
                    monthlyAmount: Number(monthlyAmount),
                }));
            } else {
                newAmounts = components as Array<{ componentId: string; monthlyAmount: number }>;
            }

            // 3. New monthly gross = earning components only.
            const earningIds = await resolveEarningIds(tx, companyId, newAmounts.map((row) => row.componentId));
            const newMonthlyGross = round2(
                newAmounts
                    .filter((row) => earningIds.has(row.componentId))
                    .reduce((sum, row) => sum + row.monthlyAmount, 0)
            );

            // 4. Apply the structure through the shared T06 helper, isi transaction me.
            await upsertSalaryStructure(
                {
                    employeeId,
                    ctc,
                    netSalary,
                    templateId,
                    effectiveDate,
                    components: newAmounts,
                },
                tx
            );

            // 5. Revision record.
            const revision = await tx.salaryRevision.create({
                data: {
                    companyId,
                    employeeId,
                    effectiveDate,
                    previousCtc,
                    newCtc: ctc,
                    previousMonthlyGross,
                    newMonthlyGross,
                    templateId,
                    status: 'applied',
                    notes,
                    createdById: userId,
                },
            });

            // 6. Arrears for processed/paid payrolls in [effective month, latest processed month].
            const payrollRows = await tx.payroll.findMany({
                where: { employeeId, status: { in: ['processed', 'paid'] } },
                orderBy: [{ year: 'asc' }, { month: 'asc' }],
                select: { id: true, month: true, year: true, grossSalary: true },
            });

            let arrearsCreated = 0;
            let totalArrears = 0;
            if (payrollRows.length > 0) {
                const latest = payrollRows[payrollRows.length - 1];
                const latestKey = periodKey(latest.year, latest.month);
                const effectiveKey = periodKey(effectiveYear, effectiveMonth);

                for (const row of payrollRows) {
                    const key = periodKey(row.year, row.month);
                    if (key < effectiveKey || key > latestKey) continue;

                    const grossSalary = Number(row.grossSalary);
                    const ratio = previousMonthlyGross > 0
                        ? Math.min(1, Math.max(0, grossSalary / previousMonthlyGross))
                        : 0;
                    const amount = round2(newMonthlyGross * ratio - grossSalary);
                    if (Math.abs(amount) < 0.01) continue;

                    await tx.arrears.create({
                        data: {
                            companyId,
                            employeeId,
                            revisionId: revision.id,
                            month: row.month,
                            year: row.year,
                            amount,
                            reason,
                            createdById: userId,
                        },
                    });
                    arrearsCreated += 1;
                    totalArrears = round2(totalArrears + amount);
                }
            }

            return { revision, arrearsCreated, totalArrears };
        });
    }

    /** GET /api/payroll/revisions */
    static async listRevisions(companyId: string, scopeWhere: Prisma.SalaryRevisionWhereInput, query: any) {
        const { page, limit } = parsePagination(query);
        const and: Prisma.SalaryRevisionWhereInput[] = [];
        if (Object.keys(scopeWhere).length > 0) and.push(scopeWhere);
        if (typeof query?.employeeId === 'string' && query.employeeId) and.push({ employeeId: query.employeeId });
        if (typeof query?.status === 'string' && query.status) and.push({ status: query.status });

        const where: Prisma.SalaryRevisionWhereInput = { companyId, AND: and };
        const [data, total] = await Promise.all([
            prisma.salaryRevision.findMany({
                where,
                include: {
                    employee: { select: { id: true, firstName: true, lastName: true, employeeId: true } },
                },
                orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
                skip: (page - 1) * limit,
                take: limit,
            }),
            prisma.salaryRevision.count({ where }),
        ]);
        return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    }

    /** GET /api/payroll/revisions/:id - detail + generated arrears. */
    static async getRevision(companyId: string, revisionId: string, scopeWhere: Prisma.SalaryRevisionWhereInput = {}) {
        const revision = await prisma.salaryRevision.findFirst({
            where: { id: revisionId, companyId, ...scopeWhere },
            include: {
                employee: { select: { id: true, firstName: true, lastName: true, employeeId: true } },
                arrears: { orderBy: [{ year: 'asc' }, { month: 'asc' }] },
            },
        });
        if (!revision) throw new PayrollAdjustmentError(404, 'Revision not found');
        return revision;
    }

    // ── Arrears ──────────────────────────────────────────────────────────────

    /** GET /api/payroll/arrears */
    static async listArrears(companyId: string, scopeWhere: Prisma.ArrearsWhereInput, query: any) {
        const { page, limit } = parsePagination(query);
        const and: Prisma.ArrearsWhereInput[] = [];
        if (Object.keys(scopeWhere).length > 0) and.push(scopeWhere);
        if (typeof query?.employeeId === 'string' && query.employeeId) and.push({ employeeId: query.employeeId });
        if (typeof query?.status === 'string' && query.status) and.push({ status: query.status });
        if (query?.year !== undefined && query?.year !== '') {
            const year = Number(query.year);
            if (!Number.isInteger(year)) throw new PayrollAdjustmentError(400, 'year must be an integer');
            and.push({ year });
        }

        const where: Prisma.ArrearsWhereInput = { companyId, AND: and };
        const [data, total] = await Promise.all([
            prisma.arrears.findMany({
                where,
                include: {
                    employee: { select: { id: true, firstName: true, lastName: true, employeeId: true } },
                },
                orderBy: [{ year: 'desc' }, { month: 'desc' }, { createdAt: 'desc' }],
                skip: (page - 1) * limit,
                take: limit,
            }),
            prisma.arrears.count({ where }),
        ]);
        return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    }

    /** POST /api/payroll/arrears - manual arrear (revisionId = null). */
    static async createManualArrear(companyId: string, userId: string, body: any) {
        const employee = await findEmployee(prisma, companyId, body?.employeeId);
        const month = assertPeriod(body?.month, 'Month', 1, 12);
        const year = assertPeriod(body?.year, 'Year', 2000, 2100);
        const amount = assertMoney(body?.amount, 'Amount', { allowNegative: true });
        const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
        if (!reason) throw new PayrollAdjustmentError(400, 'reason is required');

        return prisma.arrears.create({
            data: {
                companyId,
                employeeId: employee.id,
                revisionId: null,
                month,
                year,
                amount,
                reason,
                createdById: userId,
            },
        });
    }

    /** POST /api/payroll/arrears/:id/cancel - pending only. */
    static async cancelArrear(companyId: string, arrearId: string) {
        const row = await prisma.arrears.findFirst({ where: { id: arrearId, companyId } });
        if (!row) throw new PayrollAdjustmentError(404, 'Arrears not found');
        if (row.status !== 'pending') {
            throw new PayrollAdjustmentError(409, 'Arrears already included in payroll');
        }

        const updated = await prisma.arrears.updateMany({
            where: { id: arrearId, companyId, status: 'pending' },
            data: { status: 'cancelled' },
        });
        if (updated.count === 0) {
            throw new PayrollAdjustmentError(409, 'Arrears already included in payroll');
        }
        return prisma.arrears.findFirst({ where: { id: arrearId, companyId } });
    }

    // ── Bonus ────────────────────────────────────────────────────────────────

    /** GET /api/payroll/bonuses */
    static async listBonuses(companyId: string, scopeWhere: Prisma.EmployeeBonusWhereInput, query: any) {
        const { page, limit } = parsePagination(query);
        const and: Prisma.EmployeeBonusWhereInput[] = [];
        if (Object.keys(scopeWhere).length > 0) and.push(scopeWhere);
        if (typeof query?.employeeId === 'string' && query.employeeId) and.push({ employeeId: query.employeeId });
        if (typeof query?.status === 'string' && query.status) and.push({ status: query.status });
        if (typeof query?.type === 'string' && query.type) and.push({ type: query.type });
        if (query?.year !== undefined && query?.year !== '') {
            const year = Number(query.year);
            if (!Number.isInteger(year)) throw new PayrollAdjustmentError(400, 'year must be an integer');
            and.push({ year });
        }

        const where: Prisma.EmployeeBonusWhereInput = { companyId, AND: and };
        const [data, total] = await Promise.all([
            prisma.employeeBonus.findMany({
                where,
                include: {
                    employee: { select: { id: true, firstName: true, lastName: true, employeeId: true } },
                },
                orderBy: [{ year: 'desc' }, { month: 'desc' }, { createdAt: 'desc' }],
                skip: (page - 1) * limit,
                take: limit,
            }),
            prisma.employeeBonus.count({ where }),
        ]);
        return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    }

    /** POST /api/payroll/bonuses */
    static async createBonus(companyId: string, userId: string, body: any) {
        const employee = await findEmployee(prisma, companyId, body?.employeeId);
        const type = body?.type ?? 'other';
        if (!BONUS_TYPES.includes(type)) {
            throw new PayrollAdjustmentError(400, `type must be one of ${BONUS_TYPES.join(', ')}`);
        }
        const amount = assertMoney(body?.amount, 'Amount');
        const month = assertPeriod(body?.month, 'Month', 1, 12);
        const year = assertPeriod(body?.year, 'Year', 2000, 2100);

        let taxable = true;
        if (body?.taxable !== undefined) {
            if (typeof body.taxable !== 'boolean') {
                throw new PayrollAdjustmentError(400, 'taxable must be a boolean');
            }
            taxable = body.taxable;
        }

        const reason = body?.reason === undefined || body?.reason === null ? null : String(body.reason);

        return prisma.employeeBonus.create({
            data: {
                companyId,
                employeeId: employee.id,
                type,
                amount,
                month,
                year,
                reason,
                taxable,
                createdById: userId,
            },
        });
    }

    /** POST /api/payroll/bonuses/statutory-preview - suggestion only, kuch persist nahi hota. */
    static async statutoryBonusPreview(companyId: string, body: any) {
        const employee = await findEmployee(prisma, companyId, body?.employeeId);
        const financialYear = parseFinancialYear(body?.financialYear);

        const rate = body?.rate === undefined || body?.rate === null
            ? DEFAULT_STATUTORY_BONUS_RATE
            : Number(body.rate);
        if (!Number.isFinite(rate) || rate < MIN_STATUTORY_BONUS_RATE || rate > MAX_STATUTORY_BONUS_RATE) {
            throw new PayrollAdjustmentError(400, 'Bonus rate must be between 8.33 and 20');
        }

        const wageCeiling = body?.wageCeiling === undefined || body?.wageCeiling === null
            ? DEFAULT_BONUS_WAGE_CEILING
            : assertMoney(body.wageCeiling, 'Wage ceiling');

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { fiscalYearStartMonth: true },
        });
        // Payroll periods poore months hote hain - month boundary hi kaafi hai (fiscal-year.ts note).
        const fiscalStartMonth = company?.fiscalYearStartMonth ?? 4;

        const payrollRows = await prisma.payroll.findMany({
            where: {
                employeeId: employee.id,
                status: { in: ['processed', 'paid'] },
                OR: [
                    { year: financialYear, month: { gte: fiscalStartMonth } },
                    { year: financialYear + 1, month: { lt: fiscalStartMonth } },
                ],
            },
            select: { month: true, year: true, grossSalary: true, earningsBreakdown: true },
            orderBy: [{ year: 'asc' }, { month: 'asc' }],
        });

        const eligibleRows = payrollRows.filter((row: any) => Number(row.grossSalary) <= wageCeiling);
        const eligibleBasic = round2(
            eligibleRows.reduce((sum: number, row: any) => {
                const breakdown = (row.earningsBreakdown || {}) as Record<string, unknown>;
                const basicEntry = Object.entries(breakdown).find(([name]) => PayrollService.isBasic(name));
                return sum + Number(basicEntry?.[1] ?? 0);
            }, 0)
        );

        return {
            eligible: eligibleRows.length > 0,
            rate,
            eligibleMonths: eligibleRows.length,
            eligibleBasic,
            suggestedAmount: round2((eligibleBasic * rate) / 100),
        };
    }

    /** POST /api/payroll/bonuses/:id/cancel - pending only. */
    static async cancelBonus(companyId: string, bonusId: string) {
        const row = await prisma.employeeBonus.findFirst({ where: { id: bonusId, companyId } });
        if (!row) throw new PayrollAdjustmentError(404, 'Bonus not found');
        if (row.status !== 'pending') {
            throw new PayrollAdjustmentError(409, 'Bonus already included in payroll');
        }

        const updated = await prisma.employeeBonus.updateMany({
            where: { id: bonusId, companyId, status: 'pending' },
            data: { status: 'cancelled' },
        });
        if (updated.count === 0) {
            throw new PayrollAdjustmentError(409, 'Bonus already included in payroll');
        }
        return prisma.employeeBonus.findFirst({ where: { id: bonusId, companyId } });
    }
}

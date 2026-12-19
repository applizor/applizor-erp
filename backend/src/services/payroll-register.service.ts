// D10-T7: payroll register CSV export (spec: docs/superpowers/specs/2026-12-18-reports-expansion.md §3.4).
//
// Tenant filter hamesha `employee.companyId` se aata hai (query param se kabhi nahi).
// Scope filter `/payroll/list` jaisa hi hai: owned → apna employee, added → createdById.
// CSV quoting/BOM/truncation shared report helpers (utils/report.ts) se hoti hai;
// yahan sirf where-clause aur rows banti hain.

import { Prisma } from '@prisma/client';
import prisma from '../prisma/client';
import { CsvCell } from '../utils/report';

export const PAYROLL_REGISTER_HEADERS = [
    'Employee ID',
    'Employee Name',
    'Department',
    'Month',
    'Year',
    'Basic',
    'Allowances',
    'Gross',
    'Deductions',
    'Net',
    'Employer Contributions',
    'Status',
    'Processed At',
];

export type PayrollRegisterStatus = 'draft' | 'processed' | 'paid' | 'all';

export const PAYROLL_REGISTER_STATUSES: PayrollRegisterStatus[] = ['draft', 'processed', 'paid', 'all'];

export interface PayrollRegisterScope {
    all: boolean;
    owned: boolean;
    added: boolean;
}

export interface PayrollRegisterQuery {
    companyId: string;
    month: number;
    year: number;
    /** null/undefined = sab departments. */
    departmentId?: string | null;
    /** Default `all` (koi status filter nahi). */
    status?: PayrollRegisterStatus;
    scope: PayrollRegisterScope;
    /** Owned scope ke liye caller ka employee id (na ho to koi row nahi). */
    currentEmployeeId?: string | null;
    /** Added scope ke liye caller user id (employee.createdById). */
    currentUserId: string;
}

/** Spec §3.0: money ek hi baar aggregate ke baad round hota hai (per-row-then-summed drift nahi). */
export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Payroll register ka where-clause; `null` matlab scope aisa hai jisse koi row
 * possible nahi (owned-only user jiska employee record hi nahi) - list endpoint
 * bhi us case me empty deta hai.
 */
export function buildPayrollRegisterWhere(query: PayrollRegisterQuery): Prisma.PayrollWhereInput | null {
    const {
        companyId,
        month,
        year,
        departmentId,
        status = 'all',
        scope,
        currentEmployeeId,
        currentUserId,
    } = query;

    const where: Prisma.PayrollWhereInput = {
        month,
        year,
        ...(status !== 'all' ? { status } : {}),
        employee: {
            companyId,
            ...(departmentId ? { departmentId } : {}),
        },
    };

    if (scope.all) return where;

    const scopedConditions: Prisma.PayrollWhereInput[] = [];
    if (scope.owned && currentEmployeeId) scopedConditions.push({ employeeId: currentEmployeeId });
    if (scope.added) scopedConditions.push({ employee: { createdById: currentUserId } });

    if (scopedConditions.length === 0) return null;

    where.OR = scopedConditions;
    return where;
}

export interface PayrollRegisterExport {
    headers: string[];
    /** Employee rows + last totals row (cap me totals row bhi ek data row ginti hai). */
    rows: CsvCell[][];
}

/**
 * Register ki rows: har employee payroll ka ek row, aakhir me 13-field totals row.
 * Money cells numeric numbers hain (2dp precision), taaki negative amounts par
 * formula-escaping na lage aur Excel unhe number hi samjhe.
 */
export async function getPayrollRegister(query: PayrollRegisterQuery): Promise<PayrollRegisterExport> {
    const where = buildPayrollRegisterWhere(query);

    const payrolls = where === null
        ? []
        : await prisma.payroll.findMany({
            where,
            include: {
                employee: {
                    select: {
                        employeeId: true,
                        firstName: true,
                        lastName: true,
                        department: { select: { name: true } },
                    },
                },
            },
            orderBy: [
                { employee: { firstName: 'asc' } },
                { employee: { lastName: 'asc' } },
                { employeeId: 'asc' },
            ],
        });

    const totals = { basic: 0, allowances: 0, gross: 0, deductions: 0, net: 0, employer: 0 };

    const rows: CsvCell[][] = payrolls.map((payroll) => {
        const basic = Number(payroll.basicSalary);
        const allowances = Number(payroll.allowances);
        const gross = Number(payroll.grossSalary);
        const deductions = Number(payroll.deductions);
        const net = Number(payroll.netSalary);
        const employer = Number(payroll.employerTotal);

        totals.basic += basic;
        totals.allowances += allowances;
        totals.gross += gross;
        totals.deductions += deductions;
        totals.net += net;
        totals.employer += employer;

        return [
            payroll.employee.employeeId,
            `${payroll.employee.firstName} ${payroll.employee.lastName}`.trim(),
            payroll.employee.department?.name ?? '',
            payroll.month,
            payroll.year,
            round2(basic),
            round2(allowances),
            round2(gross),
            round2(deductions),
            round2(net),
            round2(employer),
            payroll.status,
            payroll.processedAt ? payroll.processedAt.toISOString().slice(0, 10) : '',
        ];
    });

    // Last row hamesha totals row - exactly 13 fields (TOTAL + 4 blanks, 6 sums, 2 blanks).
    rows.push([
        'TOTAL', '', '', '', '',
        round2(totals.basic),
        round2(totals.allowances),
        round2(totals.gross),
        round2(totals.deductions),
        round2(totals.net),
        round2(totals.employer),
        '',
        '',
    ]);

    return { headers: [...PAYROLL_REGISTER_HEADERS], rows };
}

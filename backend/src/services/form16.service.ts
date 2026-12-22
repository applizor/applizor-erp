import { Prisma } from '@prisma/client';
import prisma from '../prisma/client';
import { getFiscalYear } from '../utils/fiscal-year';
import { notifyUserEvent } from './notification-preference.service';
import { PayrollService } from './payroll.service';
import { PDFService } from './pdf.service';
import { StatutoryRuleService } from './statutory-rule.service';

/**
 * D7-T11: Form-16 (India) - Part A/Part B snapshot, issue + certificate numbering,
 * PDF aur self-service (spec docs/superpowers/specs/2026-12-20-hrms-payroll-depth.md §4.5).
 *
 * - India-only: company country `IN` (null => IN) warna 501 (compliance export jaisa pattern).
 * - Part B TDS engine ko reproduce karti hai - `PayrollService.computeIndiaTdsBreakdown`
 *   (D7-T08) se, independent statutory recomputation nahi (spec §5).
 * - Har read/write companyId se scoped (D7-D2); dusri company ka id 404.
 * - Issued snapshot immutable hai: regenerate `issued` statements ko skip karta hai.
 */

export class Form16Error extends Error {
    statusCode: number;

    constructor(statusCode: number, message: string) {
        super(message);
        this.name = 'Form16Error';
        this.statusCode = statusCode;
    }
}

export interface Form16QuarterTds {
    Q1: number;
    Q2: number;
    Q3: number;
    Q4: number;
}

export interface Form16PartA {
    employerName: string;
    employerLegalName: string;
    employerAddress: string;
    employerTan: string | null;
    employerPan: string | null;
    employeeName: string;
    employeePan: string | null;
    employeeAddress: string | null;
    employeeCode: string;
    designation: string | null;
    financialYear: string;
    assessmentYear: string;
    quarters: Form16QuarterTds;
    totalTds: number;
}

export interface Form16PartB {
    regime: string;
    salary17_1: number;
    perquisites17_2: number;
    profitsInLieu17_3: number;
    standardDeduction: number;
    investmentsDeclared: number;
    investmentsConsidered: number;
    taxableIncome: number;
    taxBeforeRebate: number;
    rebate87A: number;
    surchargeRate: number;
    surcharge: number;
    cess: number;
    totalTax: number;
    tdsDeducted: number;
    balancePayable: number;
}

export interface Form16GenerationResult {
    generated: number;
    skipped: Array<{ employeeId: string; employeeCode: string; reason: 'issued' | 'no_payroll' }>;
}

const DEFAULT_COUNTRY = 'IN';
const PROCESSED_STATUSES = ['processed', 'paid'];

const EMPLOYEE_PDF_SELECT = {
    id: true,
    firstName: true,
    lastName: true,
    employeeId: true,
    panNumber: true,
    permanentAddress: true,
    currentAddress: true,
    userId: true,
    position: { select: { title: true } },
} satisfies Prisma.EmployeeSelect;

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

const parsePagination = (query: any) => {
    const page = Math.max(1, Number.parseInt(String(query?.page ?? '1'), 10) || 1);
    const rawLimit = Number.parseInt(String(query?.limit ?? '20'), 10) || 20;
    const limit = Math.max(1, Math.min(100, rawLimit));
    return { page, limit };
};

const escapeHtml = (value: unknown): string =>
    String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

const inr = (value: unknown): string =>
    new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value) || 0);

const employeeName = (employee: { firstName?: string | null; lastName?: string | null }): string =>
    `${employee.firstName || ''} ${employee.lastName || ''}`.trim();

const companyAddress = (company: any): string =>
    [company?.address, company?.city, company?.state, company?.country].filter(Boolean).join(', ');

export class Form16Service {
    // ── Country gate + fiscal year ──────────────────────────────────────────

    /** Company ka ISO country code; legacy companies bina country ke IN maani jaati hain. */
    static async getCountryCode(companyId: string): Promise<string> {
        const countryId = await StatutoryRuleService.getCountryForCompany(companyId);
        if (countryId) {
            const country = await prisma.country.findUnique({
                where: { id: countryId },
                select: { code: true },
            });
            if (country?.code) return country.code.toUpperCase();
        }
        return DEFAULT_COUNTRY;
    }

    /** Form-16 India-only hai - baaki countries par 501 (spec §4.5, compliance export pattern). */
    static async assertIndiaCompany(companyId: string): Promise<void> {
        const countryCode = await this.getCountryCode(companyId);
        if (countryCode !== 'IN') {
            throw new Form16Error(501, 'Form-16 is only available for Indian payroll');
        }
    }

    /** `YYYY-YY` parse + consecutive years validation. Returns the start year. */
    static parseFinancialYear(value: unknown): number {
        const fy = typeof value === 'string' ? value.trim() : '';
        const match = /^(\d{4})-(\d{2})$/.exec(fy);
        if (!match) throw new Form16Error(400, 'Invalid financial year');
        const start = Number(match[1]);
        if (Number(match[2]) !== (start + 1) % 100) {
            throw new Form16Error(400, 'Invalid financial year');
        }
        return start;
    }

    /** Company fiscal config (D7-D10) se aaj ki FY string, e.g. '2026-27'. */
    static async currentFinancialYear(companyId: string): Promise<string> {
        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { fiscalYearStartMonth: true, fiscalYearStartDay: true },
        });
        const now = new Date();
        return getFiscalYear({
            year: now.getFullYear(),
            month: now.getMonth() + 1,
            startMonth: company?.fiscalYearStartMonth ?? 4,
            startDay: company?.fiscalYearStartDay ?? 1,
        }).fyString;
    }

    /** Route/body se aayi FY ko validate karo (required - empty string 400 hota hai). */
    static normalizeFinancialYear(value: unknown): string {
        const financialYear = typeof value === 'string' ? value.trim() : '';
        this.parseFinancialYear(financialYear);
        return financialYear;
    }

    /** Provided FY valid karo, warna company ki current FY (list/preflight default). */
    private static async resolveFinancialYear(companyId: string, value: unknown): Promise<string> {
        if (value === undefined || value === null || value === '') {
            return this.currentFinancialYear(companyId);
        }
        return this.normalizeFinancialYear(value);
    }

    /** Form-16 quarters fixed hain (Apr-Jun, Jul-Sep, Oct-Dec, Jan-Mar) - India FY. */
    private static fiscalYearPeriodFilter(startYear: number): Prisma.PayrollWhereInput['OR'] {
        return [
            { year: startYear, month: { gte: 4 } },
            { year: startYear + 1, month: { lt: 4 } },
        ];
    }

    static assessmentYear(startYear: number): string {
        return `${startYear + 1}-${String((startYear + 2) % 100).padStart(2, '0')}`;
    }

    static quarterOf(month: number): keyof Form16QuarterTds | null {
        if (month >= 4 && month <= 6) return 'Q1';
        if (month >= 7 && month <= 9) return 'Q2';
        if (month >= 10 && month <= 12) return 'Q3';
        if (month >= 1 && month <= 3) return 'Q4';
        return null;
    }

    // ── Shared lookups ──────────────────────────────────────────────────────

    private static async getCompanyForSnapshot(companyId: string) {
        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: {
                id: true,
                name: true,
                legalName: true,
                address: true,
                city: true,
                state: true,
                country: true,
                tan: true,
                pan: true,
                pdfMarginTop: true,
                pdfMarginBottom: true,
                pdfMarginLeft: true,
                pdfMarginRight: true,
            },
        });
        if (!company) throw new Form16Error(404, 'Company not found');
        return company;
    }

    private static async findEmployee(companyId: string, employeeId: string) {
        const employee = await prisma.employee.findFirst({
            where: { id: employeeId, companyId },
            select: EMPLOYEE_PDF_SELECT,
        });
        if (!employee) throw new Form16Error(404, 'Employee not found');
        return employee;
    }

    // ── Generate ────────────────────────────────────────────────────────────

    /**
     * POST /generate - FY ke liye Part A/B snapshots upsert karta hai.
     * `issued` statements locked hain (skip reason `issued`), bina payroll wale `no_payroll`.
     */
    static async generate(companyId: string, userId: string, body: any): Promise<Form16GenerationResult> {
        await this.assertIndiaCompany(companyId);
        const financialYear = this.normalizeFinancialYear(body?.financialYear);
        const startYear = this.parseFinancialYear(financialYear);
        const periodFilter = this.fiscalYearPeriodFilter(startYear);

        const company = await this.getCompanyForSnapshot(companyId);
        const employees = await this.resolveEmployees(companyId, body?.employeeIds, periodFilter);
        const employeeIds = employees.map((employee: any) => employee.id);

        const [payrollRows, declarations] = employeeIds.length
            ? await Promise.all([
                prisma.payroll.findMany({
                    where: {
                        employeeId: { in: employeeIds },
                        status: { in: PROCESSED_STATUSES },
                        OR: periodFilter,
                    },
                    select: {
                        employeeId: true,
                        month: true,
                        year: true,
                        grossSalary: true,
                        deductionsBreakdown: true,
                    },
                }),
                prisma.taxDeclaration.findMany({
                    where: { employeeId: { in: employeeIds }, financialYear, status: 'approved' },
                    include: { investments: true },
                }),
            ])
            : [[], []];

        const rowsByEmployee = new Map<string, any[]>();
        for (const row of payrollRows as any[]) {
            const list = rowsByEmployee.get(row.employeeId) || [];
            list.push(row);
            rowsByEmployee.set(row.employeeId, list);
        }
        const declarationByEmployee = new Map<string, any>(
            (declarations as any[]).map(declaration => [declaration.employeeId, declaration])
        );

        const result: Form16GenerationResult = { generated: 0, skipped: [] };

        for (const employee of employees as any[]) {
            const existing = await prisma.form16Statement.findUnique({
                where: { employeeId_financialYear: { employeeId: employee.id, financialYear } },
                select: { id: true, status: true },
            });
            if (existing?.status === 'issued') {
                result.skipped.push({ employeeId: employee.id, employeeCode: employee.employeeId, reason: 'issued' });
                continue;
            }

            const rows = rowsByEmployee.get(employee.id) || [];
            if (rows.length === 0) {
                result.skipped.push({ employeeId: employee.id, employeeCode: employee.employeeId, reason: 'no_payroll' });
                continue;
            }

            const snapshot = this.buildSnapshot({
                company,
                employee,
                payrollRows: rows,
                declaration: declarationByEmployee.get(employee.id) || null,
                financialYear,
                startYear,
            });

            await prisma.form16Statement.upsert({
                where: { employeeId_financialYear: { employeeId: employee.id, financialYear } },
                update: { ...snapshot, status: 'generated', generatedById: userId, generatedAt: new Date() },
                create: {
                    companyId,
                    employeeId: employee.id,
                    financialYear,
                    ...snapshot,
                    status: 'generated',
                    generatedById: userId,
                    generatedAt: new Date(),
                },
            });
            result.generated += 1;
        }

        return result;
    }

    /** Explicit ids (company-scoped, 404 on miss) ya FY me processed|paid payroll wale employees. */
    private static async resolveEmployees(companyId: string, employeeIds: unknown, periodFilter: Prisma.PayrollWhereInput['OR']) {
        if (employeeIds !== undefined && employeeIds !== null) {
            if (!Array.isArray(employeeIds)) throw new Form16Error(400, 'employeeIds must be an array');
            const ids = [...new Set(employeeIds)];
            if (ids.some(id => typeof id !== 'string' || !id)) {
                throw new Form16Error(400, 'Invalid employee id');
            }
            if (ids.length === 0) return [];
            const employees = await prisma.employee.findMany({
                where: { id: { in: ids as string[] }, companyId },
                select: EMPLOYEE_PDF_SELECT,
            });
            if (employees.length !== ids.length) throw new Form16Error(404, 'Employee not found');
            return employees;
        }

        return prisma.employee.findMany({
            where: {
                companyId,
                payrolls: { some: { status: { in: PROCESSED_STATUSES }, OR: periodFilter } },
            },
            select: EMPLOYEE_PDF_SELECT,
            orderBy: { createdAt: 'asc' },
        });
    }

    /** Part A + Part B snapshot (frozen mapping, spec §4.5). */
    private static buildSnapshot(args: {
        company: any;
        employee: any;
        payrollRows: any[];
        declaration: any;
        financialYear: string;
        startYear: number;
    }) {
        const { company, employee, payrollRows, declaration, financialYear, startYear } = args;

        const regime = declaration?.regime || 'new';
        const investmentsDeclared = round2(
            (declaration?.investments || [])
                .filter((investment: any) => investment.status === 'approved' && investment.approvedAmount != null)
                .reduce((sum: number, investment: any) => sum + (Number(investment.approvedAmount) || 0), 0)
        );

        let grossSalary = 0;
        let totalTds = 0;
        const quarters: Form16QuarterTds = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };
        for (const row of payrollRows) {
            grossSalary += Number(row.grossSalary) || 0;
            const tax = PayrollService.sumTaxFromBreakdown(row.deductionsBreakdown as Record<string, unknown> | null);
            totalTds += tax;
            const quarter = this.quarterOf(Number(row.month));
            if (quarter) quarters[quarter] += tax;
        }
        grossSalary = round2(grossSalary);
        totalTds = round2(totalTds);

        // Part B = wahi math jo TDS engine use karta hai (D7-T08 pure function), recompute nahi.
        const breakdown = PayrollService.computeIndiaTdsBreakdown({
            regime,
            annualGross: grossSalary,
            annualInvestments: investmentsDeclared,
        });

        const partA: Form16PartA = {
            employerName: company.name,
            employerLegalName: company.legalName || company.name,
            employerAddress: companyAddress(company),
            employerTan: company.tan ?? null,
            employerPan: company.pan ?? null,
            employeeName: employeeName(employee),
            employeePan: employee.panNumber ?? null,
            employeeAddress: employee.permanentAddress || employee.currentAddress || null,
            employeeCode: employee.employeeId,
            designation: employee.position?.title ?? null,
            financialYear,
            assessmentYear: this.assessmentYear(startYear),
            quarters: {
                Q1: round2(quarters.Q1),
                Q2: round2(quarters.Q2),
                Q3: round2(quarters.Q3),
                Q4: round2(quarters.Q4),
            },
            totalTds,
        };

        const partB: Form16PartB = {
            regime,
            salary17_1: grossSalary,
            perquisites17_2: 0,
            profitsInLieu17_3: 0,
            standardDeduction: regime === 'new' ? 75000 : 50000,
            investmentsDeclared,
            investmentsConsidered: regime === 'old' ? Math.min(investmentsDeclared, 200000) : 0,
            taxableIncome: round2(breakdown.taxableIncome),
            taxBeforeRebate: round2(breakdown.taxBeforeRebate),
            rebate87A: round2(breakdown.rebate),
            surchargeRate: breakdown.surchargeRate,
            surcharge: round2(breakdown.surcharge),
            cess: round2(breakdown.cess),
            totalTax: breakdown.totalTax,
            tdsDeducted: totalTds,
            balancePayable: round2(Math.max(0, breakdown.totalTax - totalTds)),
        };

        return {
            regime,
            grossSalary,
            totalTds,
            totalTax: breakdown.totalTax,
            partA,
            partB,
        };
    }

    // ── List / preflight ────────────────────────────────────────────────────

    /** GET / - FY ke statements, paginated (default current FY). */
    static async listStatements(companyId: string, scopeWhere: Prisma.Form16StatementWhereInput, query: any) {
        await this.assertIndiaCompany(companyId);
        const financialYear = await this.resolveFinancialYear(companyId, query?.financialYear);
        const { page, limit } = parsePagination(query);

        const and: Prisma.Form16StatementWhereInput[] = [];
        if (Object.keys(scopeWhere).length > 0) and.push(scopeWhere);
        const where: Prisma.Form16StatementWhereInput = { companyId, financialYear, AND: and };

        const [data, total] = await Promise.all([
            prisma.form16Statement.findMany({
                where,
                include: {
                    employee: {
                        select: { id: true, firstName: true, lastName: true, employeeId: true, panNumber: true },
                    },
                },
                orderBy: [{ financialYear: 'desc' }, { createdAt: 'desc' }],
                skip: (page - 1) * limit,
                take: limit,
            }),
            prisma.form16Statement.count({ where }),
        ]);

        return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    }

    /** GET /preflight - missing data report, CompliancePreflightResult jaisa shape. */
    static async preflight(companyId: string, query: any) {
        await this.assertIndiaCompany(companyId);
        const financialYear = await this.resolveFinancialYear(companyId, query?.financialYear);
        const startYear = this.parseFinancialYear(financialYear);
        const periodFilter = this.fiscalYearPeriodFilter(startYear);

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { name: true, address: true, tan: true, pan: true },
        });

        const companyMissing: string[] = [];
        if (!company?.tan) companyMissing.push('tan');
        if (!company?.pan) companyMissing.push('pan');
        if (!company?.name) companyMissing.push('name');
        if (!company?.address) companyMissing.push('address');

        const employees = await prisma.employee.findMany({
            where: { companyId, status: 'active' },
            select: { id: true, firstName: true, lastName: true, panNumber: true },
            orderBy: { createdAt: 'asc' },
        });
        const ids = employees.map((employee: any) => employee.id);

        const [payrollEmployees, declarations] = ids.length
            ? await Promise.all([
                prisma.payroll.findMany({
                    where: {
                        employeeId: { in: ids },
                        status: { in: PROCESSED_STATUSES },
                        OR: periodFilter,
                    },
                    select: { employeeId: true },
                    distinct: ['employeeId'],
                }),
                prisma.taxDeclaration.findMany({
                    where: { employeeId: { in: ids }, financialYear, status: 'approved' },
                    select: { employeeId: true },
                }),
            ])
            : [[], []];

        const hasPayroll = new Set((payrollEmployees as any[]).map(row => row.employeeId));
        const hasDeclaration = new Set((declarations as any[]).map(row => row.employeeId));

        return {
            country: 'IN',
            formType: 'form16',
            companyMissing,
            employees: (employees as any[]).map(employee => ({
                id: employee.id,
                name: employeeName(employee),
                missing: [
                    ...(employee.panNumber ? [] : ['pan']),
                    ...(hasDeclaration.has(employee.id) ? [] : ['approvedDeclaration']),
                    ...(hasPayroll.has(employee.id) ? [] : ['noPayroll']),
                ],
            })),
        };
    }

    // ── Detail / PDF / self-service ────────────────────────────────────────

    /** GET /:employeeId/:financialYear - snapshot JSON (company + scope scoped). */
    static async getStatement(
        companyId: string,
        employeeId: string,
        financialYearInput: unknown,
        scopeWhere: Prisma.Form16StatementWhereInput = {}
    ) {
        await this.assertIndiaCompany(companyId);
        const financialYear = this.normalizeFinancialYear(financialYearInput);
        const employee = await this.findEmployee(companyId, employeeId);

        const statement = await prisma.form16Statement.findFirst({
            where: { companyId, employeeId: employee.id, financialYear, ...scopeWhere },
            include: {
                employee: { select: { id: true, firstName: true, lastName: true, employeeId: true } },
            },
        });
        if (!statement) throw new Form16Error(404, 'Form-16 statement not found');
        return statement;
    }

    /** GET /mine - apne statements (sab statuses), downloadable sirf issued par. */
    static async getMine(companyId: string, userId: string) {
        await this.assertIndiaCompany(companyId);
        const employee = await prisma.employee.findUnique({ where: { userId }, select: { id: true } });
        if (!employee) return [];

        const statements = await prisma.form16Statement.findMany({
            where: { companyId, employeeId: employee.id },
            orderBy: [{ financialYear: 'desc' }, { createdAt: 'desc' }],
        });
        return (statements as any[]).map(statement => ({
            ...statement,
            downloadable: statement.status === 'issued',
        }));
    }

    /** HR PDF - generated ya issued statement dono ke liye. */
    static async getStatementPdf(
        companyId: string,
        employeeId: string,
        financialYear: unknown,
        scopeWhere: Prisma.Form16StatementWhereInput = {}
    ): Promise<Buffer> {
        const statement: any = await this.getStatement(companyId, employeeId, financialYear, scopeWhere);
        const company = await this.getCompanyForSnapshot(companyId);
        return this.renderStatementPdf(statement, company);
    }

    /** Self PDF - sirf issued statement (spec §4.5). */
    static async getMyStatementPdf(companyId: string, userId: string, financialYearInput: unknown): Promise<Buffer> {
        await this.assertIndiaCompany(companyId);
        const financialYear = this.normalizeFinancialYear(financialYearInput);

        const notIssued = new Form16Error(404, `Form-16 for ${financialYear} has not been issued yet`);
        const employee = await prisma.employee.findUnique({ where: { userId }, select: { id: true } });
        if (!employee) throw notIssued;

        const statement = await prisma.form16Statement.findFirst({
            where: { companyId, employeeId: employee.id, financialYear },
            include: { employee: { select: EMPLOYEE_PDF_SELECT } },
        });
        if (!statement || statement.status !== 'issued') throw notIssued;

        const company = await this.getCompanyForSnapshot(companyId);
        return this.renderStatementPdf(statement, company);
    }

    /** Two-page Part A / Part B HTML ko Gotenberg par bhejta hai (no letterhead overlay). */
    private static async renderStatementPdf(statement: any, company: any): Promise<Buffer> {
        const html = this.buildPdfHtml(statement, company);
        return PDFService.generateGenericPDF(html, { company, employee: statement.employee });
    }

    static buildPdfHtml(statement: any, company: any): string {
        const partA = (statement.partA || {}) as Form16PartA;
        const partB = (statement.partB || {}) as Form16PartB;
        const quarters = partA.quarters || { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };

        const margins = [
            company?.pdfMarginTop ?? 180,
            company?.pdfMarginRight ?? 40,
            company?.pdfMarginBottom ?? 80,
            company?.pdfMarginLeft ?? 40,
        ];

        const row = (label: string, value: unknown) =>
            `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value ?? '-')}</td></tr>`;
        const numRow = (label: string, value: unknown) =>
            `<tr><th>${escapeHtml(label)}</th><td class="num">${inr(value)}</td></tr>`;

        const certificateLine = statement.certificateNo
            ? `<p class="center muted">Certificate No: ${escapeHtml(statement.certificateNo)}</p>`
            : '';

        return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
    @page { size: A4; margin: ${margins[0]}px ${margins[1]}px ${margins[2]}px ${margins[3]}px; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #111; }
    .page { page-break-after: always; }
    .page:last-child { page-break-after: auto; }
    h1 { font-size: 16px; text-align: center; margin: 0 0 2px; letter-spacing: 1px; }
    .center { text-align: center; }
    .muted { color: #555; font-size: 10px; }
    h2 { font-size: 12px; margin: 12px 0 5px; border-bottom: 1px solid #444; padding-bottom: 2px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
    th, td { border: 1px solid #999; padding: 4px 6px; text-align: left; vertical-align: top; }
    thead th { background: #f0f0f0; }
    tbody th { width: 45%; background: #fafafa; font-weight: normal; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .footer { margin-top: 10px; font-size: 9px; color: #555; }
    .signature { margin-top: 28px; text-align: right; }
</style>
</head>
<body>
<div class="page">
    <h1>FORM 16</h1>
    <p class="center muted">PART A - Certificate under section 203 of the Income-tax Act, 1961</p>
    ${certificateLine}
    <h2>Employer</h2>
    <table>
        ${row('Name', partA.employerName)}
        ${row('Legal name', partA.employerLegalName)}
        ${row('Address', partA.employerAddress)}
        ${row('TAN', partA.employerTan || 'Not available')}
        ${row('PAN', partA.employerPan || 'Not available')}
    </table>
    <h2>Employee</h2>
    <table>
        ${row('Name', partA.employeeName)}
        ${row('PAN', partA.employeePan || 'PAN not available')}
        ${row('Address', partA.employeeAddress || '-')}
        ${row('Employee code', partA.employeeCode)}
        ${row('Designation', partA.designation || '-')}
        ${row('Financial year', partA.financialYear)}
        ${row('Assessment year', partA.assessmentYear)}
    </table>
    <h2>Quarter-wise TDS deducted</h2>
    <table>
        <thead><tr><th>Quarter</th><th>Period</th><th class="num">TDS</th></tr></thead>
        <tbody>
            <tr><td>Q1</td><td>April - June</td><td class="num">${inr(quarters.Q1)}</td></tr>
            <tr><td>Q2</td><td>July - September</td><td class="num">${inr(quarters.Q2)}</td></tr>
            <tr><td>Q3</td><td>October - December</td><td class="num">${inr(quarters.Q3)}</td></tr>
            <tr><td>Q4</td><td>January - March</td><td class="num">${inr(quarters.Q4)}</td></tr>
            <tr><th>Total</th><td></td><td class="num">${inr(partA.totalTds)}</td></tr>
        </tbody>
    </table>
</div>
<div class="page">
    <h1>FORM 16</h1>
    <p class="center muted">PART B - Statement of salary paid and tax deducted</p>
    ${certificateLine}
    <h2>Computation</h2>
    <table>
        <tbody>
            ${row('Regime', partB.regime)}
            ${numRow('Salary (17(1))', partB.salary17_1)}
            ${numRow('Perquisites (17(2))', partB.perquisites17_2)}
            ${numRow('Profits in lieu of salary (17(3))', partB.profitsInLieu17_3)}
            ${numRow('Standard deduction', partB.standardDeduction)}
            ${numRow('Investments declared', partB.investmentsDeclared)}
            ${numRow('Investments considered', partB.investmentsConsidered)}
            ${numRow('Taxable income', partB.taxableIncome)}
            ${numRow('Tax before rebate', partB.taxBeforeRebate)}
            ${numRow('Rebate u/s 87A', partB.rebate87A)}
            ${row('Surcharge rate', `${(Number(partB.surchargeRate || 0) * 100).toFixed(0)}%`)}
            ${numRow('Surcharge', partB.surcharge)}
            ${numRow('Health & education cess', partB.cess)}
            ${numRow('Total tax', partB.totalTax)}
            ${numRow('TDS deducted', partB.tdsDeducted)}
            ${numRow('Balance payable', partB.balancePayable)}
        </tbody>
    </table>
    <div class="footer">
        Part B reproduces the payroll TDS engine computation (same pure function); it is not a legal
        recomputation. HRA/10(13A) etc. are reported as declared, with the same 2L aggregate cap the engine applies.
        ${statement.status === 'issued' ? 'This certificate is issued and locked.' : 'This statement is generated, not yet issued.'}
    </div>
    <div class="signature">
        <div>For ${escapeHtml(company?.name || '')}</div>
        <div style="margin-top: 26px;">Authorised Signatory</div>
    </div>
</div>
</body>
</html>`;
    }

    // ── Issue ──────────────────────────────────────────────────────────────

    /**
     * POST /:employeeId/:financialYear/issue - certificate number assign karke lock.
     * Counter per company+FY; unique guard [companyId, certificateNo] par P2002 retry (max 3).
     */
    static async issueStatement(companyId: string, userId: string, employeeId: string, financialYearInput: unknown) {
        await this.assertIndiaCompany(companyId);
        const financialYear = this.normalizeFinancialYear(financialYearInput);
        const employee = await this.findEmployee(companyId, employeeId);

        const statement = await prisma.form16Statement.findFirst({
            where: { companyId, employeeId: employee.id, financialYear },
            select: { id: true, status: true },
        });
        if (!statement) throw new Form16Error(404, 'Form-16 statement not found');
        if (statement.status === 'issued') throw new Form16Error(409, 'Statement already issued');

        let issued: any = null;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                issued = await prisma.$transaction(async (tx: any) => {
                    const count = await tx.form16Statement.count({
                        where: { companyId, financialYear, certificateNo: { not: null } },
                    });
                    const certificateNo = `F16-${financialYear}-${String(count + 1).padStart(4, '0')}`;
                    const updated = await tx.form16Statement.updateMany({
                        where: { id: statement.id, status: 'generated' },
                        data: { certificateNo, status: 'issued', issuedAt: new Date() },
                    });
                    if (updated.count === 0) throw new Form16Error(409, 'Statement already issued');
                    return tx.form16Statement.findUnique({ where: { id: statement.id } });
                });
                break;
            } catch (error: any) {
                if (error?.code !== 'P2002' || attempt === 2) throw error;
            }
        }

        if (employee.userId) {
            void notifyUserEvent(employee.userId, 'form16_ready', {
                title: 'Form-16 ready',
                message: `Your Form-16 for ${financialYear} has been issued.`,
                link: '/payroll/my-payslips',
                emailSubject: `Form-16 for ${financialYear} is ready`,
            }).catch(error => console.error('Form-16 ready notification failed:', error));
        }

        return issued;
    }
}

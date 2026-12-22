import type { AxiosResponse } from 'axios';
import api from '../api';

/**
 * D7-T16: Form-16 API module (spec docs/superpowers/specs/2026-12-20-hrms-payroll-depth.md §4.5).
 *
 * Shapes mirror the backend contract exactly:
 * backend/src/routes/payroll-tax-forms.routes.ts (mounted at `/api/payroll/form16`)
 * + backend/src/services/form16.service.ts.
 *
 * Form-16 is India-only: every endpoint answers 501
 * `Form-16 is only available for Indian payroll` when the company country is
 * not IN. HR list/detail/PDF/issue need `Payroll.read|update`; the `/mine*`
 * endpoints are self-service (no permission module) and only the issued
 * statement is downloadable.
 */

/** Prisma `Decimal` columns serialize as strings in JSON. */
export type Form16Money = number | string;

export type Form16Status = 'generated' | 'issued';

export interface Form16QuarterTds {
    Q1: number;
    Q2: number;
    Q3: number;
    Q4: number;
}

/** Part A snapshot (employer/employee identity + quarter-wise TDS). */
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

/** Part B snapshot - reproduces the payroll TDS engine, not a legal recomputation. */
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

export interface Form16EmployeeRef {
    id: string;
    firstName: string;
    lastName: string;
    employeeId: string;
    panNumber?: string | null;
}

export interface Form16Statement {
    id: string;
    companyId: string;
    employeeId: string;
    /** India FY string, e.g. `2025-26`. */
    financialYear: string;
    /** `F16-{financialYear}-{NNNN}`, assigned at issue. */
    certificateNo: string | null;
    regime: string;
    status: Form16Status;
    grossSalary: Form16Money;
    totalTds: Form16Money;
    totalTax: Form16Money;
    partA?: Form16PartA | null;
    partB?: Form16PartB | null;
    generatedById?: string | null;
    generatedAt: string;
    issuedAt?: string | null;
    createdAt: string;
    updatedAt: string;
    /** Included by the HR list/detail; absent on `/mine`. */
    employee?: Form16EmployeeRef;
}

/** `GET /mine` row: every status, `downloadable` only when issued. */
export interface Form16MineStatement extends Form16Statement {
    downloadable: boolean;
}

export interface Form16Pagination {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
}

export interface Form16ListResponse {
    data: Form16Statement[];
    pagination: Form16Pagination;
}

/** `GET /preflight` - mirrors CompliancePreflightResult (missing data report). */
export interface Form16PreflightResult {
    country: string;
    formType: string;
    /** Company-level fields needed by Form-16 but missing (e.g. `tan`, `pan`). */
    companyMissing: string[];
    /** All active employees; `missing` may be empty when nothing is missing. */
    employees: Array<{ id: string; name: string; missing: string[] }>;
}

export interface Form16GenerationResult {
    generated: number;
    skipped: Array<{ employeeId: string; employeeCode: string; reason: 'issued' | 'no_payroll' }>;
}

export interface Form16ListParams {
    financialYear?: string;
    page?: number;
    limit?: number;
}

const BASE = '/payroll/form16';

export const payrollTaxFormsApi = {
    /** GET / - HR list for one FY (defaults to the current FY server-side), paginated. */
    list: (params: Form16ListParams = {}): Promise<Form16ListResponse> =>
        api.get<Form16ListResponse>(BASE, { params }).then((response) => response.data),

    /** GET /preflight?financialYear - missing company/employee data report. */
    preflight: (financialYear?: string): Promise<Form16PreflightResult> =>
        api
            .get<Form16PreflightResult>(`${BASE}/preflight`, {
                params: financialYear ? { financialYear } : undefined,
            })
            .then((response) => response.data),

    /** POST /generate - generate/refresh snapshots for an FY (issued statements are skipped). */
    generate: (body: { financialYear: string; employeeIds?: string[] }): Promise<Form16GenerationResult> =>
        api.post<Form16GenerationResult>(`${BASE}/generate`, body).then((response) => response.data),

    /** GET /:employeeId/:financialYear - snapshot JSON. */
    getStatement: (employeeId: string, financialYear: string): Promise<Form16Statement> =>
        api.get<Form16Statement>(`${BASE}/${employeeId}/${financialYear}`).then((response) => response.data),

    /** GET /:employeeId/:financialYear/pdf - PDF for generated or issued statements (blob). */
    downloadPdf: (employeeId: string, financialYear: string): Promise<AxiosResponse<Blob>> =>
        api.get(`${BASE}/${employeeId}/${financialYear}/pdf`, { responseType: 'blob' }),

    /** POST /:employeeId/:financialYear/issue - assign certificate number + lock. */
    issue: (employeeId: string, financialYear: string): Promise<Form16Statement> =>
        api
            .post<Form16Statement>(`${BASE}/${employeeId}/${financialYear}/issue`)
            .then((response) => response.data),

    /** GET /mine - own statements (all statuses, `downloadable` only when issued). */
    getMine: (): Promise<Form16MineStatement[]> =>
        api.get<Form16MineStatement[]>(`${BASE}/mine`).then((response) => response.data),

    /** GET /mine/:financialYear/pdf - own issued statement PDF (404 until issued). */
    downloadMinePdf: (financialYear: string): Promise<AxiosResponse<Blob>> =>
        api.get(`${BASE}/mine/${financialYear}/pdf`, { responseType: 'blob' }),
};

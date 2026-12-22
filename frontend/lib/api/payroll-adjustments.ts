import api from '../api';
import type { Paginated } from './payroll-loans';

/**
 * D7-T14: Salary revisions, arrears & bonus API module (spec §4.2, §4.3, §6.2).
 *
 * Backend: `backend/src/routes/payroll-adjustment.routes.ts` (mounted at
 * `/api/payroll` after the main payroll router). Money fields are Prisma
 * `Decimal(12,2)` and serialize as strings in JSON.
 */

/** Prisma Decimal serializes as a string; tolerate a plain number too. */
export type Money = number | string;

export type AdjustmentStatus = 'pending' | 'included' | 'settled' | 'cancelled';
export type RevisionStatus = 'applied' | 'cancelled';
export type BonusType = 'statutory' | 'performance' | 'festival' | 'referral' | 'other';

export interface AdjustmentEmployeeRef {
    id: string;
    firstName: string;
    lastName: string;
    employeeId: string;
}

export interface SalaryRevision {
    id: string;
    employeeId: string;
    employee?: AdjustmentEmployeeRef;
    effectiveDate: string;
    previousCtc: Money | null;
    newCtc: Money;
    previousMonthlyGross: Money;
    newMonthlyGross: Money;
    templateId: string | null;
    status: RevisionStatus | string;
    notes: string | null;
    createdById: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface ArrearsRow {
    id: string;
    employeeId: string;
    employee?: AdjustmentEmployeeRef;
    revisionId: string | null;
    month: number;
    year: number;
    amount: Money;
    adjustedAmount: Money;
    reason: string | null;
    status: AdjustmentStatus | string;
    payrollId: string | null;
    createdById: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface BonusRow {
    id: string;
    employeeId: string;
    employee?: AdjustmentEmployeeRef;
    type: BonusType | string;
    amount: Money;
    month: number;
    year: number;
    reason: string | null;
    taxable: boolean;
    status: AdjustmentStatus | string;
    payrollId: string | null;
    createdById: string | null;
    createdAt: string;
    updatedAt: string;
}

/** GET /payroll/revisions/:id - revision + the arrears it generated. */
export interface RevisionDetail extends SalaryRevision {
    arrears: ArrearsRow[];
}

export interface ListParams {
    employeeId?: string;
    status?: string;
    year?: number;
    type?: string;
    page?: number;
    limit?: number;
}

/** POST /payroll/revisions - exactly one of templateId / components is required. */
export interface ApplyRevisionInput {
    employeeId: string;
    effectiveDate: string;
    ctc: number;
    netSalary: number;
    templateId?: string;
    components?: Array<{ componentId: string; monthlyAmount: number }>;
    notes?: string;
}

export interface ApplyRevisionResult {
    revision: SalaryRevision;
    arrearsCreated: number;
    totalArrears: number;
}

/** POST /payroll/arrears - signed amount, reason required. */
export interface ManualArrearInput {
    employeeId: string;
    month: number;
    year: number;
    amount: number;
    reason: string;
}

export interface CreateBonusInput {
    employeeId: string;
    type: BonusType;
    amount: number;
    month: number;
    year: number;
    reason?: string;
    taxable?: boolean;
}

export interface StatutoryPreviewInput {
    employeeId: string;
    financialYear: string;
    rate?: number;
    wageCeiling?: number;
}

/** POST /payroll/bonuses/statutory-preview - suggestion only, nothing persisted. */
export interface StatutoryBonusPreview {
    eligible: boolean;
    rate: number;
    eligibleMonths: number;
    eligibleBasic: number;
    suggestedAmount: number;
}

export const payrollAdjustmentsApi = {
    // ── Revisions ────────────────────────────────────────────────────────────
    /** GET /payroll/revisions */
    listRevisions: async (params: ListParams = {}) => {
        const response = await api.get<Paginated<SalaryRevision>>('/payroll/revisions', { params });
        return response.data;
    },

    /** GET /payroll/revisions/:id */
    getRevision: async (id: string) => {
        const response = await api.get<RevisionDetail>(`/payroll/revisions/${id}`);
        return response.data;
    },

    /** POST /payroll/revisions - applies the structure + generates arrears. */
    applyRevision: async (data: ApplyRevisionInput) => {
        const response = await api.post<ApplyRevisionResult>('/payroll/revisions', data);
        return response.data;
    },

    // ── Arrears ──────────────────────────────────────────────────────────────
    /** GET /payroll/arrears */
    listArrears: async (params: ListParams = {}) => {
        const response = await api.get<Paginated<ArrearsRow>>('/payroll/arrears', { params });
        return response.data;
    },

    /** POST /payroll/arrears - manual arrear (revisionId = null). */
    createArrear: async (data: ManualArrearInput) => {
        const response = await api.post<ArrearsRow>('/payroll/arrears', data);
        return response.data;
    },

    /** POST /payroll/arrears/:id/cancel - pending only (409 otherwise). */
    cancelArrear: async (id: string) => {
        const response = await api.post<ArrearsRow>(`/payroll/arrears/${id}/cancel`);
        return response.data;
    },

    // ── Bonus ────────────────────────────────────────────────────────────────
    /** GET /payroll/bonuses */
    listBonuses: async (params: ListParams = {}) => {
        const response = await api.get<Paginated<BonusRow>>('/payroll/bonuses', { params });
        return response.data;
    },

    /** POST /payroll/bonuses */
    createBonus: async (data: CreateBonusInput) => {
        const response = await api.post<BonusRow>('/payroll/bonuses', data);
        return response.data;
    },

    /** POST /payroll/bonuses/statutory-preview - suggestion only. */
    statutoryPreview: async (data: StatutoryPreviewInput) => {
        const response = await api.post<StatutoryBonusPreview>('/payroll/bonuses/statutory-preview', data);
        return response.data;
    },

    /** POST /payroll/bonuses/:id/cancel - pending only (409 otherwise). */
    cancelBonus: async (id: string) => {
        const response = await api.post<BonusRow>(`/payroll/bonuses/${id}/cancel`);
        return response.data;
    },
};

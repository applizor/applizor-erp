import api from '../api';

/**
 * D7-T15: FnF settlement API client (spec §4.4).
 *
 * Routes live at /api/payroll/fnf (backend/src/routes/payroll-fnf.routes.ts):
 * preview -> draft -> approved -> paid, with draft|approved -> cancelled.
 * List envelope: `{ data, pagination: { page, limit, total, totalPages } }`.
 * Error body: `{ error }`.
 */

export type FnFStatus = 'draft' | 'approved' | 'paid' | 'cancelled';

/** Prisma Decimal fields serialize as strings in JSON; plain numbers elsewhere. */
export type Money = number | string;

export interface FnFLine {
    label: string;
    amount: number;
    ids?: string[];
}

/** Itemized snapshot persisted in `FnFSettlement.lines`. */
export interface FnFLines {
    earnings: FnFLine[];
    deductions: FnFLine[];
    meta?: {
        tenureYears?: number;
        lastGross?: number;
        arrearsIds?: string[];
        bonusIds?: string[];
        loanIds?: string[];
    };
    grossPayable?: number;
    totalDeductions?: number;
    netPayable?: number;
}

/** POST /payroll/fnf/preview response (FnfService.preview). */
export interface FnFPreview {
    employeeId: string;
    lastWorkingDay: string;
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
    lines: FnFLines;
    warnings: string[];
}

export interface FnFEmployeeSummary {
    id: string;
    firstName: string;
    lastName: string;
    employeeId: string;
    userId?: string | null;
}

export interface FnFExitDetail {
    id: string;
    lastWorkingDay?: string | null;
    resignationDate?: string | null;
    clearanceDetails?: Record<string, { status?: string } | undefined> | null;
    fnfStatus?: string | null;
}

/** Persisted settlement row (GET /payroll/fnf/:id and every mutation response). */
export interface FnFSettlement {
    id: string;
    companyId: string;
    employeeId: string;
    exitDetailId?: string | null;
    lastWorkingDay: string;
    status: FnFStatus;
    gratuity: Money;
    leaveEncashment: Money;
    arrearsAmount: Money;
    bonusAmount: Money;
    otherEarnings: Money;
    noticeRecovery: Money;
    loanRecovery: Money;
    tds: Money;
    otherDeductions: Money;
    grossPayable: Money;
    totalDeductions: Money;
    netPayable: Money;
    lines?: FnFLines | null;
    notes?: string | null;
    journalEntryId?: string | null;
    approvedById?: string | null;
    approvedAt?: string | null;
    paidAt?: string | null;
    createdById?: string | null;
    createdAt: string;
    updatedAt: string;
    employee?: FnFEmployeeSummary;
    exitDetail?: FnFExitDetail | null;
}

export interface FnFListParams {
    status?: FnFStatus | '';
    year?: number | '';
    employeeId?: string;
    page?: number;
    limit?: number;
}

export interface PaginationMeta {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
}

export interface FnFListResponse {
    data: FnFSettlement[];
    pagination: PaginationMeta;
}

/** Preview/create body (manual overrides are optional; notice suggestion is server-side). */
export interface FnFComputeInput {
    employeeId: string;
    lastWorkingDay?: string;
    otherEarnings?: number;
    noticeRecovery?: number;
    tds?: number;
    otherDeductions?: number;
}

export interface FnFCreateInput extends FnFComputeInput {
    notes?: string;
}

/** PATCH /payroll/fnf/:id body (draft only). */
export interface FnFUpdateInput {
    otherEarnings?: number;
    noticeRecovery?: number;
    tds?: number;
    otherDeductions?: number;
    notes?: string | null;
}

/** POST /payroll/fnf/:id/pay body. */
export interface FnFPayInput {
    paymentDate?: string;
    bankAccountId?: string;
}

/** Server `{ error }` message, else the caller's fallback. */
export const fnfErrorMessage = (error: unknown, fallback: string): string => {
    const message = (error as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
    return typeof message === 'string' && message ? message : fallback;
};

export const payrollFnfApi = {
    preview: async (data: FnFComputeInput): Promise<FnFPreview> => {
        const response = await api.post<FnFPreview>('/payroll/fnf/preview', data);
        return response.data;
    },

    create: async (data: FnFCreateInput): Promise<FnFSettlement> => {
        const response = await api.post<FnFSettlement>('/payroll/fnf', data);
        return response.data;
    },

    list: async (params: FnFListParams = {}): Promise<FnFListResponse> => {
        const response = await api.get<FnFListResponse>('/payroll/fnf', {
            params: {
                ...(params.status ? { status: params.status } : {}),
                ...(params.year ? { year: params.year } : {}),
                ...(params.employeeId ? { employeeId: params.employeeId } : {}),
                page: params.page ?? 1,
                limit: params.limit ?? 20,
            },
        });
        return response.data;
    },

    getById: async (id: string): Promise<FnFSettlement> => {
        const response = await api.get<FnFSettlement>(`/payroll/fnf/${id}`);
        return response.data;
    },

    update: async (id: string, data: FnFUpdateInput): Promise<FnFSettlement> => {
        const response = await api.patch<FnFSettlement>(`/payroll/fnf/${id}`, data);
        return response.data;
    },

    approve: async (id: string): Promise<FnFSettlement> => {
        const response = await api.post<FnFSettlement>(`/payroll/fnf/${id}/approve`);
        return response.data;
    },

    cancel: async (id: string): Promise<FnFSettlement> => {
        const response = await api.post<FnFSettlement>(`/payroll/fnf/${id}/cancel`);
        return response.data;
    },

    pay: async (id: string, data: FnFPayInput = {}): Promise<FnFSettlement> => {
        const response = await api.post<FnFSettlement>(`/payroll/fnf/${id}/pay`, data);
        return response.data;
    },

    downloadPdf: async (id: string): Promise<Blob> => {
        const response = await api.get<Blob>(`/payroll/fnf/${id}/pdf`, { responseType: 'blob' });
        return response.data;
    },
};

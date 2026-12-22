import api from '../api';

/**
 * D7-T13: Loans & advances API module (spec §4.1, §6.1).
 *
 * Backend: `backend/src/routes/payroll-loan.routes.ts` (mounted at
 * `/api/payroll/loans`). Money fields are Prisma `Decimal(12,2)`, which
 * serialize as strings in JSON - callers must normalize with `Number(...)`
 * before formatting (see `Money`).
 */

/** Prisma Decimal serializes as a string; tolerate a plain number too. */
export type Money = number | string;

export type LoanType = 'loan' | 'advance';
export type LoanStatus = 'pending' | 'active' | 'closed' | 'cancelled';
export type LoanInstallmentStatus = 'pending' | 'included' | 'paid' | 'settled';

export interface LoanEmployeeRef {
    id: string;
    firstName: string;
    lastName: string;
    employeeId: string;
}

export interface LoanInstallment {
    id: string;
    loanId: string;
    installmentNo: number;
    dueMonth: number;
    dueYear: number;
    principalDue: Money;
    interestDue: Money;
    totalDue: Money;
    status: LoanInstallmentStatus | string;
    payrollId: string | null;
    paidAt: string | null;
}

export interface EmployeeLoan {
    id: string;
    employeeId: string;
    employee?: LoanEmployeeRef;
    loanNumber: string;
    type: LoanType | string;
    principal: Money;
    annualRate: Money;
    tenureMonths: number;
    emiAmount: Money;
    outstandingPrincipal: Money;
    disbursedOn: string;
    firstEmiMonth: number;
    firstEmiYear: number;
    status: LoanStatus | string;
    reason: string | null;
    bankAccountId: string | null;
    approvedById: string | null;
    approvedAt: string | null;
    closedAt: string | null;
    createdAt: string;
    updatedAt: string;
    installments?: LoanInstallment[];
}

export interface PaginationMeta {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
}

export interface Paginated<T> {
    data: T[];
    pagination: PaginationMeta;
}

export interface LoanListParams {
    status?: string;
    type?: string;
    employeeId?: string;
    q?: string;
    page?: number;
    limit?: number;
}

/** POST /payroll/loans - validation rules live in spec §4.1 / loan.service.ts. */
export interface CreateLoanInput {
    employeeId: string;
    type: LoanType;
    principal: number;
    annualRate: number;
    tenureMonths: number;
    disbursedOn: string;
    firstEmiMonth: number;
    firstEmiYear: number;
    reason?: string;
    bankAccountId?: string;
}

/** POST /payroll/loans/settle response (D7-D7 retry). */
export interface LoanSettlementResult {
    settled: number;
    skipped: number;
    errors: Array<{ payrollId: string; error: string }>;
}

export const payrollLoansApi = {
    /** GET /payroll/loans - paginated, scope-filtered list. */
    list: async (params: LoanListParams = {}) => {
        const response = await api.get<Paginated<EmployeeLoan>>('/payroll/loans', { params });
        return response.data;
    },

    /** GET /payroll/loans/:id - detail with the EMI schedule. */
    getById: async (id: string) => {
        const response = await api.get<EmployeeLoan>(`/payroll/loans/${id}`);
        return response.data;
    },

    /** GET /payroll/loans/mine - self-service (no Loan permission needed). */
    mine: async () => {
        const response = await api.get<EmployeeLoan[]>('/payroll/loans/mine');
        return response.data;
    },

    /** POST /payroll/loans - creates a pending loan. */
    create: async (data: CreateLoanInput) => {
        const response = await api.post<EmployeeLoan>('/payroll/loans', data);
        return response.data;
    },

    /** POST /payroll/loans/:id/approve - schedule + disbursement journal. */
    approve: async (id: string) => {
        const response = await api.post<EmployeeLoan>(`/payroll/loans/${id}/approve`);
        return response.data;
    },

    /** POST /payroll/loans/:id/cancel - pending loans only. */
    cancel: async (id: string, reason?: string) => {
        const response = await api.post<EmployeeLoan>(
            `/payroll/loans/${id}/cancel`,
            reason ? { reason } : {}
        );
        return response.data;
    },

    /** POST /payroll/loans/settle - retry settlement for a payroll period. */
    settle: async (month: number, year: number) => {
        const response = await api.post<LoanSettlementResult>('/payroll/loans/settle', { month, year });
        return response.data;
    },
};

import api from '../api';

// Expense API shapes follow docs/superpowers/specs/2026-12-18-accounting-screens-contract.md §2.
// Money fields are Prisma Decimals serialized as JSON strings.

export type ExpenseStatus = 'pending' | 'under_review' | 'approved' | 'rejected' | 'paid';

export interface ExpenseEmployeeSummary {
  firstName: string;
  lastName: string;
  employeeId: string;
  department?: { name: string } | null;
}

export interface ExpenseApproverSummary {
  firstName: string;
  lastName: string;
  employeeId: string;
}

export interface ExpenseApproval {
  id: string;
  expenseId: string;
  approverId: string;
  level: number;
  status: 'pending' | 'approved' | 'rejected';
  comments: string | null;
  actionAt: string | null;
  createdAt: string;
  approver: ExpenseApproverSummary;
}

export interface Expense {
  id: string;
  companyId: string;
  employeeId: string;
  title: string;
  description: string | null;
  category: string;
  amount: string;
  currency: string;
  receiptUrl: string | null;
  expenseDate: string;
  status: ExpenseStatus;
  currentLevel: number;
  totalLevels: number;
  rejectionReason: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
  employee?: ExpenseEmployeeSummary | null;
  approvals: ExpenseApproval[];
}

/** Row from GET /expenses/pending-approvals: expense fields + the caller's active step. */
export interface PendingApprovalExpense extends Expense {
  activeApprovalId: string;
  approvalLevel: number;
}

export interface ExpenseListParams {
  status?: ExpenseStatus | '';
  category?: string;
}

export interface ExpenseActionInput {
  action: 'approve' | 'reject';
  comments?: string;
  rejectionReason?: string;
}

export interface ExpenseActionResponse {
  message: string;
  expense: Expense;
}

export interface CreateExpenseInput {
  title: string;
  category: string;
  amount: number;
  expenseDate: string;
  description?: string;
  currency?: string;
  receiptUrl?: string;
}

export const expensesApi = {
  getAll: (params?: ExpenseListParams) =>
    api.get<Expense[]>('/expenses', { params }).then(res => res.data),

  getById: (id: string) =>
    api.get<Expense>(`/expenses/${id}`).then(res => res.data),

  create: (data: CreateExpenseInput) =>
    api.post<Expense>('/expenses', data).then(res => res.data),

  getPendingApprovals: () =>
    api.get<PendingApprovalExpense[]>('/expenses/pending-approvals').then(res => res.data),

  takeAction: (id: string, data: ExpenseActionInput) =>
    api.post<ExpenseActionResponse>(`/expenses/${id}/action`, data).then(res => res.data),
};

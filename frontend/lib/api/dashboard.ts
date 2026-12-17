import api from '../api';

/**
 * GET /dashboard/summary contract (backend: dashboard.controller.ts, getDashboardSummary).
 * Single company-scoped aggregate call replacing the old 8 capped list fetches.
 * `?period=6m|12m|ytd` (backend default 12m; invalid values fall back to 12m).
 */
export type DashboardPeriod = '6m' | '12m' | 'ytd';

export interface RevenueByMonthPoint {
  /** UTC month key, `YYYY-MM`. Zero-filled for every month in the selected period. */
  month: string;
  /** Sum of invoice totals (sent/partial/paid) dated in the month. */
  revenue: number;
  /** Sum of successful payment amounts collected in the month. */
  collections: number;
}

export interface LeadPipelineStage {
  /** Lead status for closed leads (won/lost), otherwise the kanban stage. */
  stage: string;
  count: number;
}

export interface TopClient {
  clientId: string;
  name: string;
  /** Invoice total across sent/partial/paid/overdue invoices (top 5). */
  billed: number;
}

export interface ReceivablesAgingBucket {
  /** Fixed buckets from the backend: 0-30 | 31-60 | 61-90 | 91+ */
  bucket: string;
  /** Outstanding (total - paidAmount) of open invoices in the bucket. */
  amount: number;
  count: number;
}

export interface FinancialPulse {
  /** Debtor ledger balance. */
  receivables: number;
  /** Income ledger accounts minus expense ledger accounts. */
  netIncome: number;
  /** Output GST accounts minus input GST accounts. */
  gstPayable: number;
}

export interface DashboardSummary {
  projects: {
    byStatus: Record<string, number>;
    total: number;
  };
  /** Backend aggregates open tasks only (done/completed/cancelled excluded) — no `total` field. */
  tasks: {
    byStatus: Record<string, number>;
    open: number;
  };
  invoices: {
    pendingCount: number;
    totalDue: number;
    /** Invoice count per status across all company invoices (`status → count`). */
    byStatus: Record<string, number>;
  };
  clients: number;
  employeesActive: number;
  leadsOpen: number;
  revenueByMonth: RevenueByMonthPoint[];
  leadPipeline: LeadPipelineStage[];
  topClients: TopClient[];
  receivablesAging: ReceivablesAgingBucket[];
  financialPulse: FinancialPulse;
}

export const dashboardApi = {
  getSummary: async (period?: DashboardPeriod): Promise<DashboardSummary> => {
    const response = await api.get('/dashboard/summary', {
      params: period ? { period } : undefined,
    });
    return response.data;
  },
};

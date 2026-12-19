import type { AxiosResponse } from 'axios';
import api from '../api';

export interface LedgerAccount {
    id: string;
    code: string;
    name: string;
    type: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
    balance: number;
    isActive: boolean;
}

export interface JournalEntry {
    id: string;
    date: string;
    description: string;
    reference: string;
    status: string;
    lines: JournalLine[];
}

export interface JournalLine {
    id: string;
    accountId: string;
    debit: number;
    credit: number;
    reconciledAt?: string | null;
    account?: LedgerAccount;
}

// ---------------------------------------------------------------------------
// Credit notes (POST/GET /accounting/credit-notes)
// ---------------------------------------------------------------------------

export interface CreditNoteTaxRow {
    name: string;
    amount: number;
}

export type CreditNoteStatus = 'draft' | 'applied';

export interface CreditNoteInvoiceSummary {
    id: string;
    invoiceNumber: string;
    total: string;
    paidAmount: string;
    status: string;
}

export interface CreditNoteClientSummary {
    id: string;
    name: string;
    gstin?: string | null;
}

export interface CreditNoteJournalRef {
    id: string;
    reference: string;
    status: string;
    date: string;
}

export interface CreditNote {
    id: string;
    companyId: string;
    clientId: string;
    invoiceId: string | null;
    creditNoteNumber: string;
    creditNoteDate: string;
    reason: string;
    status: CreditNoteStatus;
    amount: string;
    taxAmount: string;
    totalAmount: string;
    appliedAmount: string;
    currency: string;
    taxBreakup: CreditNoteTaxRow[] | null;
    notes: string | null;
    journalEntryId: string | null;
    appliedAt: string | null;
    createdById: string;
    createdAt: string;
    updatedAt: string;
    invoice: CreditNoteInvoiceSummary | null;
    client: CreditNoteClientSummary | null;
    journalEntry: CreditNoteJournalRef | null;
}

export interface CreditNoteInput {
    invoiceId?: string;
    clientId?: string;
    creditNoteDate: string;
    reason: string;
    amount: number;
    taxAmount: number;
    taxBreakup?: CreditNoteTaxRow[];
    currency?: string;
    notes?: string;
}

export interface CreditNoteListParams {
    status?: CreditNoteStatus | '';
    invoiceId?: string;
    clientId?: string;
    from?: string;
    to?: string;
    limit?: number;
}

// ---------------------------------------------------------------------------
// Reconciliation (/accounting/reconciliation*)
// ---------------------------------------------------------------------------

export interface ReconciliationJournalRef {
    id: string;
    date: string;
    description: string | null;
    reference: string | null;
}

export interface ReconciliationLine {
    id: string;
    journalEntryId: string;
    accountId: string;
    debit: string;
    credit: string;
    description: string | null;
    reconciledAt: string | null;
    journalEntry: ReconciliationJournalRef;
}

export interface ReconciliationSnapshot {
    account: { id: string; code: string; name: string };
    asOn: string;
    balance: number;
    totalEntries: number;
    unreconciledCount: number;
    entries: ReconciliationLine[];
    unreconciledEntries: ReconciliationLine[];
}

export interface ReconciliationMarkResult {
    message: string;
    reconciled: number;
    ignored: number;
}

export interface ReconciliationUnmarkResult {
    message: string;
    unreconciled: number;
    blocked: number;
    ignored: number;
}

export interface BankStatementMatchedJournalLine {
    id: string;
    debit: number;
    credit: number;
    journalEntry: ReconciliationJournalRef;
}

export interface BankStatementLine {
    id: string;
    statementId: string;
    date: string;
    description: string | null;
    reference: string | null;
    debit: string;
    credit: string;
    matchedLineId: string | null;
    matchedAt: string | null;
    matchedLine?: BankStatementMatchedJournalLine | null;
}

export interface BankStatementSummary {
    id: string;
    accountId: string;
    fileName: string;
    statementFrom: string;
    statementTo: string;
    openingBalance: string;
    closingBalance: string;
    createdAt: string;
    lineCount: number;
    matchedCount: number;
    account: { id: string; code: string; name: string };
}

export interface BankStatementDetail {
    id: string;
    companyId: string;
    accountId: string;
    fileName: string;
    statementFrom: string;
    statementTo: string;
    openingBalance: string;
    closingBalance: string;
    createdAt: string;
    account: { id: string; code: string; name: string };
    lines: BankStatementLine[];
}

export interface BankStatementImportLine {
    date: string;
    description: string;
    reference?: string;
    debit?: number;
    credit?: number;
    amount?: number;
}

export interface BankStatementImportInput {
    accountId: string;
    fileName?: string;
    openingBalance?: number;
    closingBalance?: number;
    csv?: string;
    lines?: BankStatementImportLine[];
}

export interface StatementLineMatchResult {
    id: string;
    matchedLineId: string;
    matchedAt: string;
    difference: number;
    journalLine: BankStatementMatchedJournalLine;
}

// ---------------------------------------------------------------------------
// GSTR-1 export (/accounting/reports/gstr-1)
// ---------------------------------------------------------------------------

export interface Gstr1Tax {
    name: string;
    rate: number;
    amount: number;
}

export interface Gstr1B2bRow {
    invoiceNumber: string;
    invoiceDate: string;
    clientName: string;
    clientGstin: string | null;
    placeOfSupply: string | null;
    invoiceValue: number;
    taxableValue: number;
    cgst: number;
    sgst: number;
    igst: number;
    totalTax: number;
    taxes: Gstr1Tax[];
}

export interface Gstr1B2csRow {
    type: string;
    taxRate: number;
    taxableValue: number;
    cgst: number;
    sgst: number;
    igst: number;
    totalTax: number;
}

export interface Gstr1CdnrRow {
    creditNoteNumber: string;
    creditNoteDate: string;
    clientName: string;
    clientGstin: string | null;
    reason: string;
    taxableValue: number;
    cgst: number;
    sgst: number;
    igst: number;
    totalTax: number;
    totalAmount: number;
}

export interface Gstr1CdnurRow {
    creditNoteNumber: string;
    creditNoteDate: string;
    clientName: string;
    reason: string;
    taxableValue: number;
    cgst: number;
    sgst: number;
    igst: number;
    totalTax: number;
    totalAmount: number;
}

export interface Gstr1Summary {
    invoiceCount: number;
    b2bCount: number;
    b2csCount: number;
    creditNoteCount: number;
    invoiceValue: number;
    taxableValue: number;
    cgst: number;
    sgst: number;
    igst: number;
    totalTax: number;
    creditNoteValue: number;
    creditNoteTaxableValue: number;
    creditNoteCgst: number;
    creditNoteSgst: number;
    creditNoteIgst: number;
}

export interface Gstr1Data {
    gstin: string;
    companyName: string;
    period: string;
    periodStart: string;
    periodEnd: string;
    generatedAt: string;
    summary: Gstr1Summary;
    b2b: Gstr1B2bRow[];
    b2cs: Gstr1B2csRow[];
    cdnr: Gstr1CdnrRow[];
    cdnur: Gstr1CdnurRow[];
}

// ---------------------------------------------------------------------------
// D10 reports: day book / cash flow / GSTR-3B / account statement
// ---------------------------------------------------------------------------

export type DayBookStatus = 'posted' | 'draft' | 'all';

export interface ReportDateRangeParams {
    startDate: string;
    endDate: string;
}

export interface DayBookParams extends ReportDateRangeParams {
    accountId?: string;
    search?: string;
    status?: DayBookStatus;
    page?: number;
    limit?: number;
}

export interface DayBookLine {
    id: string;
    accountId: string;
    code: string;
    name: string;
    description: string | null;
    debit: number;
    credit: number;
}

export interface DayBookEntry {
    id: string;
    date: string;
    reference: string | null;
    description: string | null;
    status: string;
    totalDebit: number;
    totalCredit: number;
    lines: DayBookLine[];
}

export interface DayBookReport {
    period: { startDate: string; endDate: string };
    filters: { accountId: string | null; search: string | null; status: DayBookStatus };
    totals: { debit: number; credit: number; entryCount: number; lineCount: number };
    entries: DayBookEntry[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
}

export type CashFlowSectionKey = 'operating' | 'investing' | 'financing' | 'unclassified';

export interface CashFlowAccountBalance {
    id: string;
    code: string;
    name: string;
    openingBalance: number;
    closingBalance: number;
}

export interface CashFlowSummary {
    openingBalance: number;
    totalInflow: number;
    totalOutflow: number;
    netChange: number;
    closingBalance: number;
}

export interface CashFlowLine {
    accountId: string;
    code: string;
    name: string;
    type: string;
    inflow: number;
    outflow: number;
    net: number;
}

export interface CashFlowSection {
    inflow: number;
    outflow: number;
    net: number;
    lines: CashFlowLine[];
}

export interface CashFlowReport {
    period: { startDate: string; endDate: string };
    cashAccounts: CashFlowAccountBalance[];
    summary: CashFlowSummary;
    sections: Record<CashFlowSectionKey, CashFlowSection>;
    meta: { entryCount: number; generatedAt: string };
}

export interface Gstr3bTaxHeads {
    cgst: number;
    sgst: number;
    igst: number;
}

export interface Gstr3bOutward extends Gstr3bTaxHeads {
    invoiceCount: number;
    taxableValue: number;
}

export interface Gstr3bCreditNotes extends Gstr3bTaxHeads {
    count: number;
    taxableValue: number;
}

export interface Gstr3bReport {
    period: { startDate: string; endDate: string };
    gstin: string | null;
    companyName: string | null;
    outward: Gstr3bOutward;
    creditNotes: Gstr3bCreditNotes;
    netOutward: Gstr3bTaxHeads;
    itc: Gstr3bTaxHeads;
    netPayable: Gstr3bTaxHeads;
    note: string;
}

const downloadBlob = (blob: Blob, filename: string) => {
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
};

/** Client-side CSV helper (Excel-friendly UTF-8 BOM). */
export const downloadCsv = (filename: string, headers: string[], rows: (string | number)[][]) => {
    const escape = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = '\uFEFF' + [headers, ...rows].map(r => r.map(escape).join(',')).join('\n');
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), filename);
};

export const accountingApi = {
    getAccounts: async () => {
        const response = await api.get<LedgerAccount[]>('/accounting/accounts');
        return response.data;
    },

    createAccount: async (data: { code: string; name: string; type: string }) => {
        const response = await api.post<LedgerAccount>('/accounting/accounts', data);
        return response.data;
    },

    updateAccount: async (
        id: string,
        data: { code?: string; name?: string; type?: string; isActive?: boolean }
    ) => {
        const response = await api.put<LedgerAccount>(`/accounting/accounts/${id}`, data);
        return response.data;
    },

    deleteAccount: async (id: string) => {
        const response = await api.delete(`/accounting/accounts/${id}`);
        return response.data;
    },

    createJournalEntry: async (data: any) => {
        const response = await api.post('/accounting/entries', data);
        return response.data;
    },

    updateJournalEntry: async (id: string, data: any) => {
        const response = await api.put(`/accounting/journal/${id}`, data);
        return response.data;
    },

    getTrialBalance: async () => {
        const response = await api.get<LedgerAccount[]>('/accounting/accounts');
        return response.data;
    },

    getGeneralLedger: async (accountId: string, startDate: string, endDate: string) => {
        const response = await api.get(`/accounting/reports/general-ledger/${accountId}`, {
            params: { startDate, endDate }
        });
        return response.data;
    },

    getBalanceSheet: async () => {
        const response = await api.get<LedgerAccount[]>('/accounting/reports/balance-sheet');
        return response.data;
    },

    getProfitAndLoss: async (startDate: string, endDate: string) => {
        const response = await api.get<any>('/accounting/reports/profit-loss', {
            params: { startDate, endDate }
        });
        return response.data;
    },

    getGstSummary: (startDate: string, endDate: string) =>
        api.get(`/accounting/reports/gst-summary?startDate=${startDate}&endDate=${endDate}`).then(res => res.data),

    getAgingReport: (type: 'ar' | 'ap' = 'ar') =>
        api.get('/accounting/reports/aging', { params: { type } }).then(res => res.data),

    // ---- Credit notes ----
    getCreditNotes: (params?: CreditNoteListParams) =>
        api.get<CreditNote[]>('/accounting/credit-notes', { params }).then(res => res.data),

    getCreditNote: (id: string) =>
        api.get<CreditNote>(`/accounting/credit-notes/${id}`).then(res => res.data),

    createCreditNote: (data: CreditNoteInput) =>
        api.post<CreditNote>('/accounting/credit-notes', data).then(res => res.data),

    updateCreditNote: (id: string, data: Partial<CreditNoteInput>) =>
        api.put<CreditNote>(`/accounting/credit-notes/${id}`, data).then(res => res.data),

    deleteCreditNote: (id: string) =>
        api.delete(`/accounting/credit-notes/${id}`).then(res => res.data),

    applyCreditNote: (id: string) =>
        api.post<CreditNote>(`/accounting/credit-notes/${id}/apply`).then(res => res.data),

    // ---- Reconciliation ----
    getReconciliationSnapshot: (accountId: string, asOn?: string) =>
        api.get<ReconciliationSnapshot>('/accounting/reconciliation', {
            params: { accountId, asOn }
        }).then(res => res.data),

    markReconciled: (lineIds: string[]) =>
        api.post<ReconciliationMarkResult>('/accounting/reconciliation/mark', { lineIds }).then(res => res.data),

    unmarkReconciled: (lineIds: string[]) =>
        api.post<ReconciliationUnmarkResult>('/accounting/reconciliation/unmark', { lineIds }).then(res => res.data),

    getBankStatements: (accountId?: string) =>
        api.get<BankStatementSummary[]>('/accounting/reconciliation/statements', {
            params: accountId ? { accountId } : undefined
        }).then(res => res.data),

    getBankStatement: (id: string) =>
        api.get<BankStatementDetail>(`/accounting/reconciliation/statements/${id}`).then(res => res.data),

    importBankStatement: (data: BankStatementImportInput) =>
        api.post<BankStatementDetail>('/accounting/reconciliation/statements', data).then(res => res.data),

    deleteBankStatement: (id: string) =>
        api.delete(`/accounting/reconciliation/statements/${id}`).then(res => res.data),

    matchStatementLine: (lineId: string, journalLineId: string) =>
        api.post<StatementLineMatchResult>(
            `/accounting/reconciliation/statements/lines/${lineId}/match`,
            { journalLineId }
        ).then(res => res.data),

    unmatchStatementLine: (lineId: string) =>
        api.post<BankStatementLine>(`/accounting/reconciliation/statements/lines/${lineId}/unmatch`).then(res => res.data),

    // ---- GSTR-1 export ----
    getGstr1: (startDate: string, endDate: string) =>
        api.get<Gstr1Data>('/accounting/reports/gstr-1', {
            params: { startDate, endDate, format: 'json' }
        }).then(res => res.data),

    downloadGstr1Csv: async (startDate: string, endDate: string) => {
        const response = await api.get('/accounting/reports/gstr-1', {
            params: { startDate, endDate, format: 'csv' },
            responseType: 'blob'
        });
        const disposition: string = response.headers?.['content-disposition'] || '';
        const match = disposition.match(/filename="?([^";]+)"?/i);
        const fallbackPeriod = `${endDate.slice(5, 7)}${endDate.slice(0, 4)}`;
        const filename = match?.[1] || `GSTR1_${fallbackPeriod}.csv`;
        downloadBlob(response.data as Blob, filename);
    },

    // ---- D10 reports: day book / cash flow / GSTR-3B / statement ----
    getDayBook: (params: DayBookParams) =>
        api.get<DayBookReport>('/accounting/reports/day-book', { params }).then(res => res.data),

    /** Day book CSV (full Axios response so the caller can read the truncation header). */
    downloadDayBook: (params: DayBookParams): Promise<AxiosResponse<Blob>> =>
        api.get('/accounting/reports/day-book', {
            params: { ...params, format: 'csv' },
            responseType: 'blob'
        }),

    getCashFlow: (params: ReportDateRangeParams) =>
        api.get<CashFlowReport>('/accounting/reports/cash-flow', { params }).then(res => res.data),

    /** Cash-flow statement CSV (full Axios response). */
    downloadCashFlow: (params: ReportDateRangeParams): Promise<AxiosResponse<Blob>> =>
        api.get('/accounting/reports/cash-flow', {
            params: { ...params, format: 'csv' },
            responseType: 'blob'
        }),

    /** Account statement CSV with server-side running balance (full Axios response). */
    downloadStatement: (
        accountId: string,
        params: ReportDateRangeParams
    ): Promise<AxiosResponse<Blob>> =>
        api.get(`/accounting/reports/statement/${accountId}`, {
            params,
            responseType: 'blob'
        }),

    getGstr3b: (params: ReportDateRangeParams) =>
        api.get<Gstr3bReport>('/accounting/reports/gstr-3b', { params }).then(res => res.data),

    /** GSTR-3B summary CSV (full Axios response). */
    downloadGstr3bCsv: (params: ReportDateRangeParams): Promise<AxiosResponse<Blob>> =>
        api.get('/accounting/reports/gstr-3b', {
            params: { ...params, format: 'csv' },
            responseType: 'blob'
        }),

    getJournalEntries: () => api.get('/accounting/journal').then(res => res.data),

    reconcileLedger: () => api.post('/accounting/reconcile').then(res => res.data),

    deleteJournalEntry: (id: string) => api.delete(`/accounting/journal/${id}`).then(res => res.data),

    exportReport: async (
        type: string,
        startDate?: string,
        endDate?: string,
        opts?: { format?: 'pdf' | 'csv' | 'excel'; agingType?: 'ar' | 'ap' }
    ) => {
        const format = opts?.format || 'pdf';
        const response = await api.get('/accounting/reports/export', {
            params: {
                type,
                startDate,
                endDate,
                format,
                agingType: opts?.agingType
            },
            responseType: 'blob'
        });
        return response.data as Blob;
    },

    downloadExport: async (
        type: string,
        filename: string,
        startDate?: string,
        endDate?: string,
        opts?: { format?: 'pdf' | 'csv' | 'excel'; agingType?: 'ar' | 'ap' }
    ) => {
        const blob = await accountingApi.exportReport(type, startDate, endDate, opts);
        downloadBlob(blob, filename);
    },
};

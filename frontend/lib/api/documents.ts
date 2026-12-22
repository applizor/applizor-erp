import api from '../api';

export interface DocumentTemplate {
    id: string;
    companyId: string;
    name: string;
    description?: string;
    type: string; // OfferLetter, Payslip
    filePath: string;
    letterheadMode: 'NONE' | 'FIRST_PAGE' | 'ALL_PAGES';
    isActive: boolean;
    createdAt: string;
}

export const documentTemplatesApi = {
    getAll: async () => {
        const response = await api.get('/document-templates');
        return response.data;
    },
    upload: async (formData: FormData) => {
        const response = await api.post('/document-templates', formData, {
            headers: { 'Content-Type': 'multipart/form-data' }
        });
        return response.data;
    },
    delete: async (id: string) => {
        const response = await api.delete(`/document-templates/${id}`);
        return response.data;
    }
};

// ─── Bulk generation (D12-B5) ────────────────────────────────────────────────
// Contract: POST /documents/bulk-generate
// (backend/src/controllers/document-bulk.controller.ts). The endpoint always
// answers HTTP 200 with per-item results once the request itself is valid;
// request-level problems (validation, permission, unknown template) reject.

/** Server cap per request (backend MAX_BULK_ITEMS). */
export const BULK_GENERATE_MAX_ITEMS = 25;

export interface BulkGenerateRequest {
    templateId: string;
    employeeIds: string[];
    saveAsDraft?: boolean;
    useLetterhead?: boolean;
}

export type BulkGenerateItemStatus = 'succeeded' | 'skipped' | 'not_found' | 'failed';

export interface BulkGenerateItemResult {
    id: string;
    status: BulkGenerateItemStatus;
    documentId?: string;
    reason?: string;
    error?: string;
}

export interface BulkGenerateSummary {
    requested: number;
    succeeded: number;
    skipped: number;
    notFound: number;
    failed: number;
}

export interface BulkGenerateResponse {
    summary: BulkGenerateSummary;
    results: BulkGenerateItemResult[];
}

export const documentBulkApi = {
    /** Generate one document per employee from a single template (1–25 employees). */
    generate: async (payload: BulkGenerateRequest): Promise<BulkGenerateResponse> => {
        const response = await api.post('/documents/bulk-generate', payload);
        return response.data;
    }
};

import api from '@/lib/api';

/**
 * Types mirror the frozen API contract in
 * `docs/superpowers/specs/2026-12-18-email-template-editor.md` §4.
 * Do not add fields here that the backend does not return.
 */

// ── Templates ────────────────────────────────────────────────────────────────

export interface EmailTemplate {
    id: string;
    companyId: string;
    name: string;
    subject: string;
    body: string;
    /** Stored in `EmailTemplate.type`; a registry key or a legacy value like `other`. */
    type: string;
    isActive: boolean;
    createdAt: string;
    updatedAt: string;
    /** Only present on list items (§4.2): another row with the same (companyId, type) exists. */
    duplicateType?: boolean;
}

export interface EmailTemplatePagination {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
}

/** `GET /settings/email-templates` envelope (§4.2). */
export interface EmailTemplateListResponse {
    templates: EmailTemplate[];
    pagination: EmailTemplatePagination;
}

export interface ListEmailTemplatesParams {
    /** int ≥ 1, default 1 */
    page?: number;
    /** 1–100, default 25 */
    limit?: number;
    /** name/subject/type contains, case-insensitive */
    search?: string;
    /** exact type */
    type?: string;
    isActive?: 'true' | 'false';
}

/** `POST /settings/email-templates` request (§4.5). */
export interface CreateEmailTemplatePayload {
    type: string;
    name: string;
    subject: string;
    body: string;
    isActive?: boolean;
}

/**
 * `PUT /settings/email-templates/:id` request (§4.6): partial, at least one
 * editable field. `type` is immutable and intentionally not part of this shape.
 */
export interface UpdateEmailTemplatePayload {
    name?: string;
    subject?: string;
    body?: string;
    isActive?: boolean;
}

/** `DELETE /settings/email-templates/:id` response (§4.7). */
export interface DeleteEmailTemplateResponse {
    message: string;
}

// ── Registry metadata ────────────────────────────────────────────────────────

export type EmailTemplateCategory = 'Finance' | 'Sales' | 'Legal' | 'Recruitment';
/** `reserved` = no sender consumes the template yet. */
export type EmailTemplateTypeStatus = 'active' | 'reserved';

export interface EmailTemplateVariable {
    key: string;
    label: string;
    sample: string;
}

export interface EmailTemplatePreviewMeta {
    title: string;
    /** Key of the existing `THEMES` map in the backend email service. */
    themeKey: string;
    heroLabel: string;
}

export interface EmailTemplateDefaultContent {
    name: string;
    subject: string;
    body: string;
}

export interface EmailTemplateTypeMeta {
    /** Stored in `EmailTemplate.type`. */
    key: string;
    label: string;
    category: EmailTemplateCategory;
    status: EmailTemplateTypeStatus;
    variables: EmailTemplateVariable[];
    preview: EmailTemplatePreviewMeta;
    defaultTemplate: EmailTemplateDefaultContent;
}

/** `GET /settings/email-templates/types` envelope (§4.3). */
export interface EmailTemplateTypesResponse {
    types: EmailTemplateTypeMeta[];
}

// ── Preview ──────────────────────────────────────────────────────────────────

/** `POST /settings/email-templates/preview` request (§4.8). Renders a draft; nothing is stored. */
export interface PreviewRequest {
    type: string;
    subject?: string;
    body?: string;
    variables?: Record<string, string>;
}

export interface PreviewResponse {
    subject: string;
    html: string;
    unknownPlaceholders: string[];
}

// ── Client ───────────────────────────────────────────────────────────────────

const BASE_PATH = '/settings/email-templates';

export const emailTemplateApi = {
    list: async (params?: ListEmailTemplatesParams): Promise<EmailTemplateListResponse> => {
        const response = await api.get<EmailTemplateListResponse>(BASE_PATH, { params });
        return response.data;
    },

    types: async (): Promise<EmailTemplateTypeMeta[]> => {
        const response = await api.get<EmailTemplateTypesResponse>(`${BASE_PATH}/types`);
        return response.data.types;
    },

    get: async (id: string): Promise<EmailTemplate> => {
        const response = await api.get<EmailTemplate>(`${BASE_PATH}/${id}`);
        return response.data;
    },

    create: async (payload: CreateEmailTemplatePayload): Promise<EmailTemplate> => {
        const response = await api.post<EmailTemplate>(BASE_PATH, payload);
        return response.data;
    },

    update: async (id: string, payload: UpdateEmailTemplatePayload): Promise<EmailTemplate> => {
        const response = await api.put<EmailTemplate>(`${BASE_PATH}/${id}`, payload);
        return response.data;
    },

    remove: async (id: string): Promise<DeleteEmailTemplateResponse> => {
        const response = await api.delete<DeleteEmailTemplateResponse>(`${BASE_PATH}/${id}`);
        return response.data;
    },

    preview: async (payload: PreviewRequest): Promise<PreviewResponse> => {
        const response = await api.post<PreviewResponse>(`${BASE_PATH}/preview`, payload);
        return response.data;
    },

    installPresets: async (overwrite = false): Promise<{ created: number; updated: number; total: number }> => {
        const response = await api.post<{ created: number; updated: number; total: number }>(
            `${BASE_PATH}/install-presets`,
            { overwrite }
        );
        return response.data;
    },
};

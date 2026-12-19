import api from '../api';
import type { DealStage } from '../deal-stages';

/**
 * D8 CRM deals API client (§3 of
 * docs/superpowers/specs/2026-12-19-crm-deals-pipeline.md).
 *
 * Every request goes through the shared axios client (`lib/api.ts`) so the
 * Bearer token and 401 handling stay in one place. Money fields (`value`,
 * quotation/invoice `total`) are Prisma Decimals serialized as strings by the
 * API; `expectedCloseDate` is a date-only ISO string.
 */

export type DealPriority = 'low' | 'medium' | 'high';
export type DealSortField = 'createdAt' | 'updatedAt' | 'expectedCloseDate' | 'value';
export type DealSortOrder = 'asc' | 'desc';
export type DealActivityType = 'call' | 'email' | 'meeting' | 'note' | 'task';
export type DealActivityStatus = 'pending' | 'completed';

/** `{id,name}` relation summary returned on detail/kanban cards (§3.2/§3.5). */
export interface DealRef {
    id: string;
    name: string;
}

/** Deal scalars (§2.3). Relation summaries appear only where noted. */
export interface Deal {
    id: string;
    companyId: string;
    name: string;
    description: string | null;
    leadId: string | null;
    clientId: string | null;
    stage: DealStage;
    /** Decimal serialized as string, e.g. `"150000.00"`; null counts as 0 in totals. */
    value: string | null;
    currency: string;
    probability: number;
    expectedCloseDate: string | null;
    closedAt: string | null;
    lostReason: string | null;
    source: string | null;
    priority: DealPriority;
    tags: string[];
    ownerId: string | null;
    createdById: string | null;
    createdAt: string;
    updatedAt: string;
    /** Present on `GET /deals/:id` and kanban cards only. */
    lead?: DealRef | null;
    client?: DealRef | null;
    owner?: DealRef | null;
}

export interface DealPagination {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
}

/** `GET /deals` filters (§3.2). */
export interface DealListParams {
    stage?: DealStage;
    ownerId?: string;
    clientId?: string;
    leadId?: string;
    /** Max 100 chars; matches name, client name and lead name. */
    search?: string;
    /** createdAt window, inclusive dates (`YYYY-MM-DD`). */
    from?: string;
    to?: string;
    sortBy?: DealSortField;
    sortOrder?: DealSortOrder;
    page?: number;
    limit?: number;
}

export interface DealListResponse {
    deals: Deal[];
    pagination: DealPagination;
}

/** `POST /deals` body (§3.2). `stage` is intentionally absent: new deals start at qualification. */
export interface CreateDealInput {
    name: string;
    description?: string | null;
    leadId?: string | null;
    clientId?: string | null;
    value?: string | number | null;
    currency?: string;
    probability?: number;
    expectedCloseDate?: string | null;
    source?: string | null;
    priority?: DealPriority;
    tags?: string[];
    ownerId?: string | null;
}

/** `PUT /deals/:id` whitelist; `stage`/`leadId` are rejected by the API (§3.2). */
export interface UpdateDealInput {
    name?: string;
    description?: string | null;
    value?: string | number | null;
    currency?: string;
    probability?: number;
    expectedCloseDate?: string | null;
    source?: string | null;
    priority?: DealPriority;
    tags?: string[];
    ownerId?: string | null;
    clientId?: string | null;
}

/** `PUT /deals/:id/stage` body (§3.3). */
export interface MoveDealStageInput {
    stage: DealStage;
    /** Stored only when the target stage is `lost` (§4.1). */
    lostReason?: string | null;
}

/** `{ message, deal }` from create/update/stage-move. */
export interface DealMutationResponse {
    message: string;
    deal: Deal;
}

export interface DealDeleteResponse {
    message: string;
}

export interface DealLinkedQuotation {
    id: string;
    quotationNumber: string;
    title: string;
    status: string;
    total: string;
    currency: string;
    convertedToInvoiceId: string | null;
}

export interface DealLinkedInvoice {
    id: string;
    invoiceNumber: string;
    status: string;
    total: string;
    currency: string;
}

/** `GET /deals/:id`: scalars + latest 20 activities + linked quotations/invoices (§3.2). */
export interface DealDetail extends Deal {
    activities: DealActivity[];
    quotations: DealLinkedQuotation[];
    invoices: DealLinkedInvoice[];
}

export interface DealDetailResponse {
    deal: DealDetail;
}

export interface DealKanbanParams {
    ownerId?: string;
    search?: string;
}

export interface DealKanbanColumn {
    deals: Deal[];
    /** Full filtered column count; `deals` is capped at 200. */
    count: number;
    totalValue: string;
    /** True when the column holds more cards than the 200 returned. */
    truncated: boolean;
}

/** `GET /deals/kanban`: all five stages are always present (§3.5). */
export interface DealKanbanResponse {
    columns: Record<DealStage, DealKanbanColumn>;
}

export interface DealMetricsParams {
    from?: string;
    to?: string;
    ownerId?: string;
}

export interface DealMetricsStageBucket {
    stage: DealStage;
    count: number;
    totalValue: string;
    weightedValue: string;
}

export interface DealMetricsOwnerBucket {
    ownerId: string | null;
    ownerName: string;
    openCount: number;
    openValue: string;
    wonCount: number;
    wonValue: string;
}

/** `GET /deals/metrics` (§3.5). */
export interface DealMetrics {
    period: { from: string | null; to: string | null; ownerId: string | null };
    open: { count: number; totalValue: string; weightedValue: string };
    byStage: DealMetricsStageBucket[];
    won: { count: number; totalValue: string };
    lost: { count: number; totalValue: string };
    /** won / (won + lost) × 100; 0 when nothing is closed. */
    winRate: number;
    averageWonValue: string;
    byOwner: DealMetricsOwnerBucket[];
}

export interface DealActivity {
    id: string;
    dealId: string;
    /** `call|email|meeting|note|task` plus system entries (`stage_change`, `created`). */
    type: string;
    title: string;
    description: string | null;
    outcome: string | null;
    scheduledAt: string | null;
    completedAt: string | null;
    dueDate: string | null;
    assignedTo: string | null;
    createdBy: string;
    status: DealActivityStatus;
    createdAt: string;
    updatedAt: string;
}

/** `POST /deals/:id/activities` body (§3.6). */
export interface CreateDealActivityInput {
    type?: DealActivityType;
    title: string;
    description?: string | null;
    outcome?: string | null;
    scheduledAt?: string | null;
    dueDate?: string | null;
    assignedTo?: string | null;
}

/** `PUT /deals/:id/activities/:activityId` whitelist (§3.6). */
export interface UpdateDealActivityInput {
    type?: DealActivityType;
    title?: string;
    description?: string | null;
    outcome?: string | null;
    scheduledAt?: string | null;
    dueDate?: string | null;
    assignedTo?: string | null;
    status?: DealActivityStatus;
}

export interface CompleteDealActivityInput {
    outcome?: string;
}

export interface DealActivitiesResponse {
    activities: DealActivity[];
}

/** `{ message, activity }` from activity create/update/complete. */
export interface DealActivityMutationResponse {
    message: string;
    activity: DealActivity;
}

export interface DealActivityDeleteResponse {
    message: string;
}

/** `POST /leads/:id/convert-to-deal` body (§3.4); every field optional. */
export interface ConvertLeadToDealInput {
    name?: string;
    value?: string | number;
    expectedCloseDate?: string | null;
    ownerId?: string;
}

export interface ConvertLeadToDealResponse {
    message: string;
    deal: Deal;
    /** True on the idempotent second call (200): the deal already existed. */
    alreadyConverted: boolean;
}

export const dealsApi = {
    list: (params?: DealListParams): Promise<DealListResponse> =>
        api.get<DealListResponse>('/deals', { params }).then((res) => res.data),

    kanban: (params?: DealKanbanParams): Promise<DealKanbanResponse> =>
        api.get<DealKanbanResponse>('/deals/kanban', { params }).then((res) => res.data),

    metrics: (params?: DealMetricsParams): Promise<DealMetrics> =>
        api.get<DealMetrics>('/deals/metrics', { params }).then((res) => res.data),

    get: (id: string): Promise<DealDetailResponse> =>
        api.get<DealDetailResponse>(`/deals/${id}`).then((res) => res.data),

    create: (input: CreateDealInput): Promise<DealMutationResponse> =>
        api.post<DealMutationResponse>('/deals', input).then((res) => res.data),

    update: (id: string, input: UpdateDealInput): Promise<DealMutationResponse> =>
        api.put<DealMutationResponse>(`/deals/${id}`, input).then((res) => res.data),

    moveStage: (id: string, input: MoveDealStageInput): Promise<DealMutationResponse> =>
        api.put<DealMutationResponse>(`/deals/${id}/stage`, input).then((res) => res.data),

    delete: (id: string): Promise<DealDeleteResponse> =>
        api.delete<DealDeleteResponse>(`/deals/${id}`).then((res) => res.data),

    listActivities: (dealId: string): Promise<DealActivitiesResponse> =>
        api.get<DealActivitiesResponse>(`/deals/${dealId}/activities`).then((res) => res.data),

    createActivity: (
        dealId: string,
        input: CreateDealActivityInput
    ): Promise<DealActivityMutationResponse> =>
        api
            .post<DealActivityMutationResponse>(`/deals/${dealId}/activities`, input)
            .then((res) => res.data),

    updateActivity: (
        dealId: string,
        activityId: string,
        input: UpdateDealActivityInput
    ): Promise<DealActivityMutationResponse> =>
        api
            .put<DealActivityMutationResponse>(
                `/deals/${dealId}/activities/${activityId}`,
                input
            )
            .then((res) => res.data),

    deleteActivity: (dealId: string, activityId: string): Promise<DealActivityDeleteResponse> =>
        api
            .delete<DealActivityDeleteResponse>(`/deals/${dealId}/activities/${activityId}`)
            .then((res) => res.data),

    completeActivity: (
        dealId: string,
        activityId: string,
        input?: CompleteDealActivityInput
    ): Promise<DealActivityMutationResponse> =>
        api
            .post<DealActivityMutationResponse>(
                `/deals/${dealId}/activities/${activityId}/complete`,
                input ?? {}
            )
            .then((res) => res.data),

    /** Lead → deal conversion (§3.4). Lives under `/leads`; idempotent (201 then 200). */
    convertLead: (
        leadId: string,
        input?: ConvertLeadToDealInput
    ): Promise<ConvertLeadToDealResponse> =>
        api
            .post<ConvertLeadToDealResponse>(`/leads/${leadId}/convert-to-deal`, input ?? {})
            .then((res) => res.data),
};

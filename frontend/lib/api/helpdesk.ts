import type { AxiosResponse } from 'axios';
import api from '../api';

/**
 * Helpdesk API wrappers (spec: docs/superpowers/specs/2026-12-19-helpdesk-upgrade.md).
 *
 * Every request goes through the shared axios client (`lib/api.ts`) so the
 * Bearer token and 401 handling stay in one place. Shapes mirror §5.5 of the
 * spec; fields the backend adds in later sub-tasks are optional here so the UI
 * keeps compiling while the ticket graph lands in order.
 */

export type TicketStatus = 'open' | 'in-progress' | 'resolved' | 'closed';
export type TicketPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TicketSlaState = 'breached' | 'on_track' | 'met' | 'none';
export type TicketSort = `${'createdAt' | 'updatedAt' | 'priority'}:${'asc' | 'desc'}`;

/** List/export filters (§5.1). `all`/`in_progress` are accepted by the API as written. */
export interface TicketListParams {
    status?: TicketStatus | 'all' | 'in_progress';
    priority?: TicketPriority;
    assignedToId?: string;
    mine?: boolean;
    q?: string;
    slaState?: TicketSlaState;
    sort?: TicketSort;
    page?: number;
    pageSize?: number;
}

/** Shared list envelope (§5.0): `{ data, total, page, pageSize }`. */
export interface PaginatedResponse<T> {
    data: T[];
    total: number;
    page: number;
    pageSize: number;
}

export interface TicketPerson {
    id: string;
    firstName: string;
    lastName: string;
    email?: string;
}

/** `client` / `clientMember` blocks on portal tickets (§5.5). */
export interface TicketRef {
    id: string;
    name: string;
}

/** Ticket summary row (§5.5). */
export interface TicketSummary {
    id: string;
    subject: string;
    category?: string;
    priority: string;
    status: string;
    /** `staff | portal`; absent until the portal-ticket migration lands. */
    source?: string;
    createdAt: string;
    updatedAt?: string;
    resolvedAt?: string | null;
    createdById?: string | null;
    creator: TicketPerson | null;
    client?: TicketRef | null;
    clientMember?: TicketRef | null;
    assignedToId?: string | null;
    assignee: TicketPerson | null;
    /** Contract field; the current list rows still expose Prisma `_count` (below). */
    messageCount?: number;
    firstResponseDueAt?: string | null;
    resolutionDueAt?: string | null;
    firstRespondedAt?: string | null;
    slaState?: TicketSlaState;
    /**
     * Transitional: until the §5.5 summary serializer lands, `GET /tickets`
     * returns raw Prisma rows whose only message count is `_count.messages`.
     * The UI reads `messageCount` first and falls back to this.
     */
    _count?: { messages: number };
}

export type TicketListResponse = PaginatedResponse<TicketSummary>;

/** `GET /auth` list row (company users for the assignee filter). */
export interface CompanyUserOption {
    id: string;
    email: string;
    name: string;
    isActive?: boolean;
}

export interface CreateTicketInput {
    subject: string;
    description: string;
    category?: string;
    priority?: TicketPriority;
}

/** SLA policy row (§4.4): one per priority, lazily seeded by the backend on first GET. */
export interface SlaPolicy {
    id: string;
    companyId?: string;
    priority: TicketPriority;
    firstResponseMinutes: number;
    resolutionMinutes: number;
    isActive: boolean;
    createdAt?: string;
    updatedAt?: string;
}

/** `PUT /tickets/sla-policies/:priority` body (§5.1); minutes are validated 1-525600 server-side. */
export interface UpdateSlaPolicyInput {
    firstResponseMinutes: number;
    resolutionMinutes: number;
    isActive?: boolean;
}

export const helpdeskApi = {
    listTickets: (params: TicketListParams): Promise<TicketListResponse> =>
        api.get<TicketListResponse>('/tickets', { params }).then((res) => res.data),

    /** CSV export with the same filters as the list (never paginated). */
    exportTickets: (params: TicketListParams): Promise<AxiosResponse<Blob>> =>
        api.get('/tickets/export', { params, responseType: 'blob' }),

    createTicket: (input: CreateTicketInput): Promise<TicketSummary> =>
        api.post<TicketSummary>('/tickets', input).then((res) => res.data),

    /** Company users for the assignee filter (existing `GET /auth` list endpoint). */
    listAssignees: (): Promise<CompanyUserOption[]> =>
        api.get<CompanyUserOption[]>('/auth').then((res) => res.data),

    /** SLA policies for all four priorities (backend seeds the default matrix on first read). */
    listSlaPolicies: (): Promise<SlaPolicy[]> =>
        api.get<SlaPolicy[]>('/tickets/sla-policies').then((res) => res.data),

    updateSlaPolicy: (priority: TicketPriority, input: UpdateSlaPolicyInput): Promise<SlaPolicy> =>
        api.put<SlaPolicy>(`/tickets/sla-policies/${priority}`, input).then((res) => res.data),
};

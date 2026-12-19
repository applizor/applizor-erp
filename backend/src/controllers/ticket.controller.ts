import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { NotificationService } from '../services/notification.service';
import { notifyUserEvent } from '../services/notification-preference.service';
import { notifyNewTicket, notifyTicketReply, notifyTicketSlaBreach } from '../services/email.service';
import { REPORT_EXPORT_ROW_CAP, sendCsv } from '../utils/report';

/**
 * Helpdesk ko dekhnay wale users (assignee/support): company-scoped roles
 * jinke paas Ticket update scope 'all' ya 'added' hai.
 */
export const resolveSupportUsers = async (companyId: string, excludeUserId?: string) => {
    return prisma.user.findMany({
        where: {
            companyId,
            isActive: true,
            ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
            roles: {
                some: {
                    role: {
                        permissions: {
                            some: { module: 'Ticket', updateLevel: { in: ['all', 'added'] } },
                        },
                    },
                },
            },
        },
        select: { id: true, email: true },
    });
};

const TICKET_STATUSES = ['open', 'in-progress', 'resolved', 'closed'];
const TICKET_PRIORITIES = ['low', 'medium', 'high', 'urgent'];

/** `in_progress` write par accept hota hai, store `in-progress` hota hai (§3.8). */
const normalizeTicketStatus = (value: string): string | null => {
    const normalized = value === 'in_progress' ? 'in-progress' : value;
    return TICKET_STATUSES.includes(normalized) ? normalized : null;
};

/**
 * Internal notes visibility (§3.2): Ticket.update holder AND (update scope `all`
 * ya assignee). Ticket creators without update permission aur portal users never.
 */
export const canViewInternalNotes = (user: any, ticket: { assignedToId?: string | null }): boolean =>
    PermissionService.hasBasicPermission(user, 'Ticket', 'update') &&
    (PermissionService.getPermissionScope(user, 'Ticket', 'update').all || ticket.assignedToId === user.id);

/** SLA clock calendar time (UTC instants) me chalti hai - koi business-hours math nahi (§6.3). */
export const addMinutes = (date: Date, minutes: number): Date => new Date(date.getTime() + minutes * 60 * 1000);

/** Active SLA policy for company+priority, warna null. */
export const getActiveSlaPolicy = async (companyId: string, priority: string) => {
    const policy = await prisma.helpdeskSlaPolicy.findUnique({
        where: { companyId_priority: { companyId, priority } },
    });
    return policy && policy.isActive ? policy : null;
};

/**
 * Helpdesk Ticket Controller (Enhanced)
 * Supports: Tickets, Replies (Thread), Status Workflow, Permissions
 */

// --- 1. Create Ticket ---
export const createTicket = async (req: AuthRequest, res: Response) => {
    try {
        const { subject, description, priority, category } = req.body;
        const user = req.user!;

        // Permission Check
        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'create')) {
            return res.status(403).json({ error: 'Access denied: Cannot create tickets' });
        }

        // Validation (§5.1)
        if (typeof subject !== 'string' || subject.trim().length === 0) {
            return res.status(400).json({ error: 'Subject is required' });
        }
        if (subject.length < 3 || subject.length > 200) {
            return res.status(400).json({ error: 'Subject must be 3-200 characters' });
        }
        if (typeof description !== 'string' || description.trim().length === 0) {
            return res.status(400).json({ error: 'Description is required' });
        }
        if (description.length > 20000) {
            return res.status(400).json({ error: 'Description must be at most 20000 characters' });
        }
        if (category !== undefined && category !== null && (typeof category !== 'string' || category.length > 50)) {
            return res.status(400).json({ error: 'Invalid category' });
        }
        if (priority !== undefined && !TICKET_PRIORITIES.includes(priority)) {
            return res.status(400).json({ error: 'Invalid priority' });
        }

        // SLA deadlines create par hi set hoti hain (agar active policy ho) - clock Ticket.createdAt se (§6.3).
        const effectivePriority = priority || 'medium';
        const createdAt = new Date();
        const slaPolicy = await getActiveSlaPolicy(user.companyId, effectivePriority);

        const ticket = await prisma.ticket.create({
            data: {
                companyId: user.companyId,
                subject,
                description,
                priority: effectivePriority,
                category: category || 'General',
                status: 'open',
                createdById: user.id,
                createdAt,
                firstResponseDueAt: slaPolicy ? addMinutes(createdAt, slaPolicy.firstResponseMinutes) : null,
                resolutionDueAt: slaPolicy ? addMinutes(createdAt, slaPolicy.resolutionMinutes) : null,
            }
        });

        // Notify Support (preference-aware in-app + email; fallback env address jab koi support user na ho)
        try {
            const supportUsers = await resolveSupportUsers(user.companyId, user.id);
            for (const agent of supportUsers) {
                await notifyUserEvent(agent.id, 'ticket_created', {
                    title: `New Ticket: ${ticket.subject}`,
                    message: `${user.firstName} ${user.lastName} created a support ticket.`,
                    link: `/helpdesk/${ticket.id}`,
                    emailSender: agent.email
                        ? (email) => notifyNewTicket(ticket, `${user.firstName} ${user.lastName}`, email)
                        : undefined,
                });
            }
            if (supportUsers.length === 0) {
                const supportEmail = process.env.SUPPORT_EMAIL || process.env.EMAIL_FROM || '';
                if (supportEmail) {
                    await notifyNewTicket(ticket, `${user.firstName} ${user.lastName}`, supportEmail);
                }
            }
        } catch (emailError) {
            console.error('Failed to send new ticket email:', emailError);
        }

        res.status(201).json(ticket);
    } catch (error) {
        console.error('Create Ticket Error:', error);
        res.status(500).json({ error: 'Failed to create ticket' });
    }
};

// --- 2. Get Tickets (filters + pagination + CSV export) ---

const TICKET_SORT_FIELDS = ['createdAt', 'updatedAt', 'priority'];
const TICKET_SLA_STATES = ['breached', 'on_track', 'met', 'none'];
const PRIORITY_RANK: Record<string, number> = { low: 0, medium: 1, high: 2, urgent: 3 };

type TicketSort = { field: 'createdAt' | 'updatedAt' | 'priority'; direction: 'asc' | 'desc' };

interface TicketListFilters {
    status?: string;
    priority?: string;
    assignedToId?: string;
    mine: boolean;
    q: string;
    slaState?: string;
    sort: TicketSort;
}

/** Query params ko list/export ke shared filters me parse karta hai (§5.1). */
const parseTicketFilters = (query: any): TicketListFilters => {
    const rawStatus = typeof query?.status === 'string' ? query.status : undefined;
    const q = typeof query?.q === 'string' ? query.q.trim().slice(0, 100) : '';
    const rawSlaState = typeof query?.slaState === 'string' ? query.slaState : undefined;

    const [rawSortField, rawSortDir] = (typeof query?.sort === 'string' ? query.sort : '').split(':');
    const sortField = TICKET_SORT_FIELDS.includes(rawSortField) ? rawSortField : 'createdAt';
    const sort: TicketSort = {
        field: sortField as TicketSort['field'],
        direction: rawSortDir === 'asc' ? 'asc' : 'desc',
    };

    return {
        status: rawStatus && rawStatus !== 'all'
            ? (rawStatus === 'in_progress' ? 'in-progress' : rawStatus)
            : undefined,
        priority: typeof query?.priority === 'string' && query.priority ? query.priority : undefined,
        assignedToId: typeof query?.assignedToId === 'string' && query.assignedToId ? query.assignedToId : undefined,
        mine: query?.mine === 'true',
        q,
        slaState: rawSlaState && TICKET_SLA_STATES.includes(rawSlaState) ? rawSlaState : undefined,
        sort,
    };
};

/** `page` (default 1) / `pageSize` (default 20, max 100); invalid → null. */
const parseTicketPagination = (query: any): { page: number; pageSize: number } | null => {
    const parse = (value: unknown, fallback: number): number | null => {
        if (value === undefined || value === '') return fallback;
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
    };
    const page = parse(query?.page, 1);
    const pageSize = parse(query?.pageSize, 20);
    if (page === null || pageSize === null || pageSize > 100) return null;
    return { page, pageSize };
};

/** List/export ka where clause: company + scope + filters (detail ke saath shared rule). */
const buildTicketWhere = async (user: any, filters: TicketListFilters) => {
    const scopeFilter = await PermissionService.getScopedWhereClause(
        user,
        'Ticket',
        'read',
        'Ticket',
        'createdById',
        'assignedToId'
    );

    const where: any = { companyId: user.companyId };
    if (filters.status) where.status = filters.status;
    if (filters.priority) where.priority = filters.priority;
    if (filters.assignedToId) where.assignedToId = filters.assignedToId;
    if (filters.mine) where.OR = [{ createdById: user.id }, { assignedToId: user.id }];
    if (filters.q) where.subject = { contains: filters.q, mode: 'insensitive' };

    return { AND: [where, scopeFilter] };
};

/**
 * §6.3 slaState. SLA columns abhi schema me nahi hain (D6-B5/B6) - helper unhe
 * optional maanta hai, is liye aaj har ticket `none` deta hai aur baad me bina
 * change ke real values par kaam karega.
 */
export const computeSlaState = (ticket: any, now: Date = new Date()): string => {
    const resolutionDueAt = ticket.resolutionDueAt ? new Date(ticket.resolutionDueAt) : null;
    const firstResponseDueAt = ticket.firstResponseDueAt ? new Date(ticket.firstResponseDueAt) : null;
    const breached = Boolean(ticket.firstResponseBreachedAt || ticket.resolutionBreachedAt);
    const resolved = ticket.status === 'resolved' || ticket.status === 'closed';

    if (!resolutionDueAt) return 'none';
    if (resolved) return breached ? 'breached' : 'met';
    if (breached) return 'breached';
    if (resolutionDueAt < now) return 'breached';
    if (firstResponseDueAt && !ticket.firstRespondedAt && firstResponseDueAt < now) return 'breached';
    return 'on_track';
};

/** slaState filter aur semantic priority sort in-memory chahiye (DB columns abhi nahi). */
const needsInMemoryTicketQuery = (filters: TicketListFilters) =>
    Boolean(filters.slaState) || filters.sort.field === 'priority';

const sortTicketRows = (rows: any[], sort: TicketSort): any[] => {
    const factor = sort.direction === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
        if (sort.field === 'priority') {
            return ((PRIORITY_RANK[a.priority] ?? -1) - (PRIORITY_RANK[b.priority] ?? -1)) * factor;
        }
        return (new Date(a[sort.field]).getTime() - new Date(b[sort.field]).getTime()) * factor;
    });
};

const TICKET_LIST_INCLUDE = {
    creator: { select: { id: true, firstName: true, lastName: true, email: true } },
    assignee: { select: { id: true, firstName: true, lastName: true } },
    // Portal tickets (D6-B7): creator null ho sakta hai, client/clientMember dikhte hain.
    client: { select: { id: true, name: true } },
    clientMember: { select: { id: true, name: true } },
    _count: { select: { messages: true } },
} as const;

const TICKET_CSV_HEADERS = [
    'id', 'subject', 'category', 'priority', 'status', 'source', 'assignee', 'creator', 'client',
    'createdAt', 'resolvedAt', 'firstResponseDueAt', 'resolutionDueAt', 'slaState',
];

const ticketToCsvRow = (ticket: any) => {
    const fullName = (person: any) =>
        person ? `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim() : '';
    const iso = (value: any) => (value ? new Date(value).toISOString() : '');

    return [
        ticket.id,
        ticket.subject,
        ticket.category ?? '',
        ticket.priority ?? '',
        ticket.status ?? '',
        ticket.source ?? 'staff',
        fullName(ticket.assignee),
        fullName(ticket.creator),
        ticket.client?.name ?? '',
        iso(ticket.createdAt),
        iso(ticket.resolvedAt),
        iso(ticket.firstResponseDueAt),
        iso(ticket.resolutionDueAt),
        computeSlaState(ticket),
    ];
};

export const getTickets = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;

        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const pagination = parseTicketPagination(req.query);
        if (!pagination) return res.status(400).json({ error: 'Invalid page or pageSize' });

        const filters = parseTicketFilters(req.query);
        const where = await buildTicketWhere(user, filters);
        const { page, pageSize } = pagination;

        if (needsInMemoryTicketQuery(filters)) {
            const rows = await prisma.ticket.findMany({ where, include: TICKET_LIST_INCLUDE });
            const filtered = filters.slaState
                ? rows.filter((row) => computeSlaState(row) === filters.slaState)
                : rows;
            const sorted = sortTicketRows(filtered, filters.sort);

            return res.json({
                data: sorted.slice((page - 1) * pageSize, page * pageSize),
                total: sorted.length,
                page,
                pageSize,
            });
        }

        const [total, data] = await Promise.all([
            prisma.ticket.count({ where }),
            prisma.ticket.findMany({
                where,
                include: TICKET_LIST_INCLUDE,
                orderBy: { [filters.sort.field]: filters.sort.direction },
                skip: (page - 1) * pageSize,
                take: pageSize,
            }),
        ]);

        res.json({ data, total, page, pageSize });
    } catch (error) {
        console.error('Get Tickets Error:', error);
        res.status(500).json({ error: 'Failed to fetch tickets' });
    }
};

// --- 2c. SLA Policies (D6-B5) ---

const SLA_PRIORITIES = ['urgent', 'high', 'medium', 'low'];
const SLA_MAX_MINUTES = 525600;

/** Default matrix (§4.4). */
const SLA_DEFAULT_MINUTES: Record<string, { firstResponseMinutes: number; resolutionMinutes: number }> = {
    urgent: { firstResponseMinutes: 60, resolutionMinutes: 480 },
    high: { firstResponseMinutes: 240, resolutionMinutes: 1440 },
    medium: { firstResponseMinutes: 480, resolutionMinutes: 2880 },
    low: { firstResponseMinutes: 1440, resolutionMinutes: 4320 },
};

const isValidSlaMinutes = (value: any): boolean =>
    Number.isInteger(value) && value >= 1 && value <= SLA_MAX_MINUTES;

export const getSlaPolicies = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;

        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Lazy defaults: pehli read par matrix upsert hoti hai, ek transaction me (§4.4).
        const policies = await prisma.$transaction(
            SLA_PRIORITIES.map((priority) => prisma.helpdeskSlaPolicy.upsert({
                where: { companyId_priority: { companyId: user.companyId, priority } },
                update: {},
                create: { companyId: user.companyId, priority, ...SLA_DEFAULT_MINUTES[priority] },
            }))
        );

        res.json(policies);
    } catch (error) {
        console.error('Get SLA Policies Error:', error);
        res.status(500).json({ error: 'Failed to fetch SLA policies' });
    }
};

export const updateSlaPolicy = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        const { priority } = req.params;

        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }
        if (!SLA_PRIORITIES.includes(priority)) {
            return res.status(404).json({ error: 'SLA policy not found' });
        }

        const { firstResponseMinutes, resolutionMinutes, isActive } = req.body || {};
        if (!isValidSlaMinutes(firstResponseMinutes) || !isValidSlaMinutes(resolutionMinutes)) {
            return res.status(400).json({ error: 'Invalid SLA minutes' });
        }
        if (isActive !== undefined && typeof isActive !== 'boolean') {
            return res.status(400).json({ error: 'isActive must be a boolean' });
        }

        // companyId hamesha auth context se; body se kabhi nahi.
        const policy = await prisma.helpdeskSlaPolicy.upsert({
            where: { companyId_priority: { companyId: user.companyId, priority } },
            update: {
                firstResponseMinutes,
                resolutionMinutes,
                ...(isActive !== undefined ? { isActive } : {}),
            },
            create: {
                companyId: user.companyId,
                priority,
                firstResponseMinutes,
                resolutionMinutes,
                isActive: isActive ?? true,
            },
        });

        res.json(policy);
    } catch (error) {
        console.error('Update SLA Policy Error:', error);
        res.status(500).json({ error: 'Failed to update SLA policy' });
    }
};

// --- 2d. SLA breach check (scheduler job, D6-B6) ---

/**
 * Har 10 minute chalne wala breach check (§6.3): unresolved tickets me se due
 * ho chuke first-response/resolution stamps set karta hai (idempotent) aur
 * assignee (ya support users) ko notify karta hai. Returns rows updated.
 */
export const checkTicketSlaBreaches = async (): Promise<number> => {
    const now = new Date();

    const dueTickets = await prisma.ticket.findMany({
        where: {
            status: { notIn: ['resolved', 'closed'] },
            OR: [
                { firstResponseDueAt: { lt: now }, firstRespondedAt: null, firstResponseBreachedAt: null },
                { resolutionDueAt: { lt: now }, resolutionBreachedAt: null },
            ],
        },
        take: 200,
        include: {
            assignee: { select: { id: true, email: true } },
        },
    });

    let processed = 0;

    for (const ticket of dueTickets) {
        const breachData: { firstResponseBreachedAt?: Date; resolutionBreachedAt?: Date } = {};
        if (ticket.firstResponseDueAt && ticket.firstResponseDueAt < now && !ticket.firstRespondedAt && !ticket.firstResponseBreachedAt) {
            breachData.firstResponseBreachedAt = now;
        }
        if (ticket.resolutionDueAt && ticket.resolutionDueAt < now && !ticket.resolutionBreachedAt) {
            breachData.resolutionBreachedAt = now;
        }
        if (Object.keys(breachData).length === 0) continue;

        // Idempotent: conditional update, dobara run par count 0 (notify bhi nahi).
        const updated = await prisma.ticket.updateMany({
            where: {
                id: ticket.id,
                ...(breachData.firstResponseBreachedAt
                    ? { firstResponseBreachedAt: null, firstRespondedAt: null, firstResponseDueAt: { lt: now } }
                    : {}),
                ...(breachData.resolutionBreachedAt
                    ? { resolutionBreachedAt: null, resolutionDueAt: { lt: now } }
                    : {}),
            },
            data: breachData,
        });
        if (updated.count === 0) continue;
        processed += updated.count;

        try {
            const recipients = ticket.assignee
                ? [{ id: ticket.assignee.id, email: ticket.assignee.email }]
                : await resolveSupportUsers(ticket.companyId);
            const breachLabel = breachData.resolutionBreachedAt ? 'resolution' : 'first response';

            for (const recipient of recipients) {
                await notifyUserEvent(recipient.id, 'ticket_sla_breach', {
                    title: `SLA breach on ticket: ${ticket.subject}`,
                    message: `Ticket #${ticket.id.slice(0, 8)} breached its ${breachLabel} SLA.`,
                    link: `/helpdesk/${ticket.id}`,
                    emailSender: recipient.email
                        ? (email) => notifyTicketSlaBreach({ ...ticket, ...breachData }, email)
                        : undefined,
                });
            }
        } catch (notificationError) {
            // Notification failure job ko fail nahi karta; breach stamp already persist hai.
            console.error('SLA breach notification failed:', notificationError);
        }
    }

    return processed;
};

// --- 2b. Export Tickets (CSV, same filters as list) ---
export const exportTickets = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;

        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const filters = parseTicketFilters(req.query);
        const where = await buildTicketWhere(user, filters);

        let rows: any[];
        if (needsInMemoryTicketQuery(filters)) {
            rows = await prisma.ticket.findMany({ where, include: TICKET_LIST_INCLUDE });
            if (filters.slaState) rows = rows.filter((row) => computeSlaState(row) === filters.slaState);
            rows = sortTicketRows(rows, filters.sort);
        } else {
            rows = await prisma.ticket.findMany({
                where,
                include: TICKET_LIST_INCLUDE,
                orderBy: { [filters.sort.field]: filters.sort.direction },
                // Cap+1: sendCsv truncation detect karke X-Export-Truncated lagata hai.
                take: REPORT_EXPORT_ROW_CAP + 1,
            });
        }

        return sendCsv(res, {
            filename: 'tickets',
            headers: TICKET_CSV_HEADERS,
            rows: rows.map(ticketToCsvRow),
        });
    } catch (error) {
        console.error('Export Tickets Error:', error);
        res.status(500).json({ error: 'Failed to export tickets' });
    }
};

// --- 3. Get Single Ticket (with Messages) ---
export const getTicketById = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user!;

        // We check read permission first
        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Direct access par bhi wahi scope re-check jo list par hai (404 leak nahi karta).
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user,
            'Ticket',
            'read',
            'Ticket',
            'createdById',
            'assignedToId'
        );

        const ticket = await prisma.ticket.findFirst({
            where: { AND: [{ id, companyId: user.companyId }, scopeFilter] },
            include: {
                creator: { select: { id: true, firstName: true, lastName: true } },
                assignee: { select: { id: true, firstName: true, lastName: true } },
                // Portal tickets (D6-B7): creator null ho sakta hai, client/clientMember dikhte hain.
                client: { select: { id: true, name: true } },
                clientMember: { select: { id: true, name: true } },
                // §5.5 detail: ticket-level attachments (messageId null) alag,
                // per-message attachments messages ke andar.
                attachments: {
                    where: { messageId: null },
                    select: { id: true, fileName: true, fileSize: true, mimeType: true },
                    orderBy: { createdAt: 'asc' }
                },
                messages: {
                    include: {
                        sender: { select: { id: true, firstName: true, lastName: true } },
                        client: { select: { id: true, name: true } },
                        clientMember: { select: { id: true, name: true } },
                        attachments: {
                            select: { id: true, fileName: true, fileSize: true, mimeType: true },
                            orderBy: { createdAt: 'asc' }
                        }
                    },
                    orderBy: { createdAt: 'asc' }
                }
            }
        });

        if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

        // Internal notes (§3.2 / §6.2): server-side filter, rule ek hi jagah.
        const canSeeInternal = canViewInternalNotes(user, ticket);

        const toAttachmentDto = (attachment: any) => ({
            id: attachment.id,
            fileName: attachment.fileName,
            fileSize: attachment.fileSize,
            mimeType: attachment.mimeType,
            downloadUrl: `/api/tickets/${id}/attachments/${attachment.id}`,
        });

        const messages = (canSeeInternal ? ticket.messages : ticket.messages.filter((m: any) => !m.isInternal))
            .map((message: any) => {
                // §5.5 message shape: staff sender, ya client/client-member sender.
                const { client, clientMember, ...rest } = message;
                return {
                    ...rest,
                    sender: rest.sender ?? null,
                    clientSender: client ? { id: client.id, name: client.name } : null,
                    memberSender: clientMember ? { id: clientMember.id, name: clientMember.name } : null,
                    attachments: (rest.attachments ?? []).map(toAttachmentDto),
                };
            });

        // §5.5 detail: sla block + slaState (policy minutes sirf policy row se).
        const slaPolicy = await getActiveSlaPolicy(user.companyId, ticket.priority);
        const slaState = computeSlaState(ticket);

        res.json({
            ...ticket,
            attachments: (ticket.attachments ?? []).map(toAttachmentDto),
            messages,
            slaState,
            sla: {
                policy: slaPolicy
                    ? {
                        firstResponseMinutes: slaPolicy.firstResponseMinutes,
                        resolutionMinutes: slaPolicy.resolutionMinutes,
                    }
                    : null,
                firstResponseDueAt: ticket.firstResponseDueAt ?? null,
                resolutionDueAt: ticket.resolutionDueAt ?? null,
                firstRespondedAt: ticket.firstRespondedAt ?? null,
                firstResponseBreachedAt: ticket.firstResponseBreachedAt ?? null,
                resolutionBreachedAt: ticket.resolutionBreachedAt ?? null,
                state: slaState,
            },
        });
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch ticket' });
    }
};

// --- 4. Update Ticket (Status, Assignee) ---
const TICKET_UPDATABLE_FIELDS = ['subject', 'description', 'priority', 'status', 'category', 'assignedToId'] as const;

export const updateTicket = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const body = req.body || {};
        const user = req.user!;

        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Scope re-check (list/detail jaisa hi where clause; bahar wala 404).
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user,
            'Ticket',
            'update',
            'Ticket',
            'createdById',
            'assignedToId'
        );

        const existing = await prisma.ticket.findFirst({
            where: { AND: [{ id, companyId: user.companyId }, scopeFilter] }
        });
        if (!existing) return res.status(404).json({ error: 'Ticket not found' });

        // Mass-assignment band: sirf whitelisted fields.
        const data: Record<string, any> = {};
        for (const field of TICKET_UPDATABLE_FIELDS) {
            if (body[field] === undefined) continue;
            if (field !== 'assignedToId' && typeof body[field] !== 'string') {
                return res.status(400).json({ error: `Invalid value for ${field}` });
            }
            data[field] = body[field];
        }

        if (data.status !== undefined) {
            const normalized = normalizeTicketStatus(data.status);
            if (!normalized) return res.status(400).json({ error: 'Invalid status' });
            data.status = normalized;
            // resolvedAt single resolution timestamp (§6.1): resolve/close par set,
            // reopen par clear. Breach timestamps isse touch nahi hote.
            if (normalized === 'resolved' || normalized === 'closed') {
                if (!existing.resolvedAt) data.resolvedAt = new Date();
            } else {
                data.resolvedAt = null;
            }
        }

        if (data.priority !== undefined && !TICKET_PRIORITIES.includes(data.priority)) {
            return res.status(400).json({ error: 'Invalid priority' });
        }

        // Priority change → SLA deadlines recompute (§6.3). Sirf unresolved ticket par;
        // breach timestamps kabhi clear nahi hote.
        if (data.priority !== undefined && data.priority !== existing.priority) {
            const effectiveStatus = data.status ?? existing.status;
            if (effectiveStatus !== 'resolved' && effectiveStatus !== 'closed') {
                const slaPolicy = await getActiveSlaPolicy(user.companyId, data.priority);
                if (slaPolicy) {
                    const ticketCreatedAt = new Date(existing.createdAt);
                    data.resolutionDueAt = addMinutes(ticketCreatedAt, slaPolicy.resolutionMinutes);
                    if (!existing.firstRespondedAt) {
                        data.firstResponseDueAt = addMinutes(ticketCreatedAt, slaPolicy.firstResponseMinutes);
                    }
                }
            }
        }

        if (data.assignedToId !== undefined) {
            if (data.assignedToId === null || data.assignedToId === '') {
                data.assignedToId = null;
            } else {
                if (typeof data.assignedToId !== 'string') {
                    return res.status(400).json({ error: 'Invalid assignee' });
                }
                const assignee = await prisma.user.findFirst({
                    where: { id: data.assignedToId, companyId: user.companyId },
                    select: { id: true }
                });
                if (!assignee) return res.status(400).json({ error: 'Assignee not found in this company' });
            }
        }

        if (Object.keys(data).length === 0) return res.json(existing);

        const ticket = await prisma.ticket.update({
            where: { id },
            data
        });

        // Assignee badla → naye assignee ko in-app notification (§5.1 / §7).
        if (data.assignedToId && data.assignedToId !== existing.assignedToId) {
            await notifyUserEvent(data.assignedToId, 'ticket_assigned', {
                title: `Ticket assigned: ${ticket.subject}`,
                message: `Ticket #${ticket.id.slice(0, 8)} has been assigned to you.`,
                link: `/helpdesk/${ticket.id}`,
            });
        }

        res.json(ticket);
    } catch (error) {
        console.error('Update Ticket Error:', error);
        res.status(500).json({ error: 'Failed to update ticket' });
    }
};

// --- 5. Add Reply (Thread) ---
export const addReply = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { content, isInternal } = req.body;
        const user = req.user!;

        // Reply ke liye read permission + wahi scope jo detail/list par hai (§5.1).
        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const scopeFilter = await PermissionService.getScopedWhereClause(
            user,
            'Ticket',
            'read',
            'Ticket',
            'createdById',
            'assignedToId'
        );

        const ticketExists = await prisma.ticket.findFirst({
            where: { AND: [{ id, companyId: user.companyId }, scopeFilter] }
        });
        if (!ticketExists) return res.status(404).json({ error: 'Ticket not found' });

        // Content validation (§5.1)
        if (typeof content !== 'string' || content.trim().length === 0) {
            return res.status(400).json({ error: 'Message content is required' });
        }
        if (content.length > 20000) {
            return res.status(400).json({ error: 'Message content must be at most 20000 characters' });
        }

        // Internal note sirf Ticket.update wale post kar sakte hain (§6.2).
        const internal = Boolean(isInternal);
        if (internal && !PermissionService.hasBasicPermission(user, 'Ticket', 'update')) {
            return res.status(403).json({ error: 'Access denied: cannot post internal notes' });
        }

        // First response stamp (§6.3): pehla public staff message jo creator ka nahi.
        // Portal tickets (createdById null) par koi bhi staff public message counts.
        const now = new Date();
        const stampsFirstResponse =
            !internal &&
            !ticketExists.firstRespondedAt &&
            (ticketExists.createdById === null || ticketExists.createdById !== user.id);

        // Message insert + ticket update ek hi transaction me (§6.3).
        const message = await prisma.$transaction(async (tx) => {
            const created = await tx.ticketMessage.create({
                data: {
                    ticketId: id,
                    senderId: user.id,
                    content,
                    isInternal: internal
                },
                include: {
                    sender: { select: { id: true, firstName: true, lastName: true } }
                }
            });

            await tx.ticket.update({
                where: { id },
                data: {
                    updatedAt: now,
                    ...(stampsFirstResponse ? { firstRespondedAt: now } : {}),
                }
            });

            return created;
        });

        // Internal note par koi notification nahi (§6.2 / §7 matrix).
        if (!internal) {
            // Notify relevant party (preference-aware; sender ko chhod kar creator + assignee)
            try {
                const ticket = await prisma.ticket.findUnique({
                    where: { id },
                    include: {
                        creator: { select: { id: true, email: true, firstName: true } },
                        assignee: { select: { id: true, email: true, firstName: true } }
                    }
                });

                if (ticket) {
                    const recipients = new Map<string, { id: string; email: string; firstName: string }>();
                    for (const candidate of [ticket.creator, ticket.assignee]) {
                        if (candidate && candidate.id !== user.id) recipients.set(candidate.id, candidate);
                    }

                    for (const recipient of recipients.values()) {
                        await notifyUserEvent(recipient.id, 'ticket_reply', {
                            title: `New reply on ticket: ${ticket.subject}`,
                            message: `${user.firstName} ${user.lastName} replied to ticket #${ticket.id.slice(0, 8)}.`,
                            link: `/helpdesk/${ticket.id}`,
                            emailSender: recipient.email
                                ? (email) => notifyTicketReply(ticket, message, email)
                                : undefined,
                        });
                    }

                    // Koi staff recipient nahi (e.g. assignee unassigned) → purana support fallback.
                    if (recipients.size === 0) {
                        const supportEmail = process.env.SUPPORT_EMAIL || '';
                        if (supportEmail) await notifyTicketReply(ticket, message, supportEmail);
                    }
                }
            } catch (emailError) {
                console.error('Failed to send ticket reply email:', emailError);
            }
        }

        res.json(message);
    } catch (error) {
        res.status(500).json({ error: 'Failed to add reply' });
    }
};

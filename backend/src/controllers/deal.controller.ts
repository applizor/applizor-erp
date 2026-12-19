import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import {
  DEAL_CREATE_FIELDS,
  DEAL_KANBAN_COLUMN_CAP,
  DEAL_SEARCH_MAX_LENGTH,
  DEAL_STAGES,
  DEAL_UPDATE_FIELDS,
  computeDealMetrics,
  computeDealStageUpdate,
  dealStageActivityTitle,
  formatDealMoney,
  isDealStage,
  parseDealCurrency,
  parseDealExpectedCloseDate,
  parseDealLostReason,
  parseDealName,
  parseDealPriority,
  parseDealProbability,
  parseDealTags,
  parseDealValue,
  parseOptionalText,
  pickDealFields,
} from '../utils/deal';

/**
 * D8 CRM deals - CRUD (§3.2).
 * Scope rules (§3.0/§6): har handler pehle permission, phir scope; by-id miss = 404.
 */

const SORT_FIELDS = ['createdAt', 'updatedAt', 'expectedCloseDate', 'value'] as const;
type SortField = (typeof SORT_FIELDS)[number];

/** §3.6: activity type/status contract. */
export const DEAL_ACTIVITY_TYPES = ['call', 'email', 'meeting', 'note', 'task'] as const;
export const DEAL_ACTIVITY_STATUSES = ['pending', 'completed'] as const;

const isSortField = (value: unknown): value is SortField =>
  typeof value === 'string' && (SORT_FIELDS as readonly string[]).includes(value);

/** 500 response: details sirf non-production me (spec §3.9). */
const serverError = (res: Response, message: string, error: any) =>
  res.status(500).json({
    error: message,
    ...(process.env.NODE_ENV !== 'production' ? { details: error?.message } : {}),
  });

const userName = (user: { id: string; firstName: string; lastName: string }) => ({
  id: user.id,
  name: `${user.firstName} ${user.lastName}`.trim(),
});

/** Relation id caller company me exist karta hai? (§6.2 - raw FK assignment forbidden) */
const existsInCompany = async (
  model: 'lead' | 'client' | 'user',
  id: string,
  companyId: string
): Promise<boolean> => {
  if (model === 'lead') return !!(await prisma.lead.findFirst({ where: { id, companyId } }));
  if (model === 'client') return !!(await prisma.client.findFirst({ where: { id, companyId } }));
  return !!(await prisma.user.findFirst({ where: { id, companyId } }));
};

/** YYYY-MM-DD ya ISO datetime -> Date (invalid = null). */
const parseDateBoundary = (value: unknown): Date | null => {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const raw = value.trim();
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00.000Z` : raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/** createdAt window: from inclusive 00:00Z, date-only `to` = next day exclusive (§3.2/§3.5). */
const createdAtWindow = (fromRaw: unknown, toRaw: unknown): Record<string, Date> => {
  const window: Record<string, Date> = {};
  const from = parseDateBoundary(fromRaw);
  if (from) window.gte = from;
  const toStr = typeof toRaw === 'string' ? toRaw.trim() : '';
  const to = parseDateBoundary(toStr);
  if (to) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(toStr)) window.lt = new Date(to.getTime() + 24 * 60 * 60 * 1000);
    else window.lte = to;
  }
  return window;
};

/** search: name | client.name | lead.name, case-insensitive; contract cap 100 chars. */
const dealSearchClause = (search: unknown) => {
  const term = typeof search === 'string' ? search.trim().slice(0, DEAL_SEARCH_MAX_LENGTH) : '';
  if (!term) return null;
  return [
    { name: { contains: term, mode: 'insensitive' as const } },
    { client: { name: { contains: term, mode: 'insensitive' as const } } },
    { lead: { name: { contains: term, mode: 'insensitive' as const } } },
  ];
};

export const createDeal = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'Deal', 'create')) {
      return res.status(403).json({ error: 'Access denied: No create rights for Deal' });
    }

    const body = pickDealFields(req.body, DEAL_CREATE_FIELDS);

    const name = parseDealName(body.name);
    if (!name.ok) return res.status(400).json({ error: name.error });

    const value = parseDealValue(body.value);
    if (!value.ok) return res.status(400).json({ error: value.error });

    const currency = parseDealCurrency(body.currency);
    if (!currency.ok) return res.status(400).json({ error: currency.error });

    const probability = parseDealProbability(body.probability);
    if (!probability.ok) return res.status(400).json({ error: probability.error });

    const expectedCloseDate = parseDealExpectedCloseDate(body.expectedCloseDate);
    if (!expectedCloseDate.ok) return res.status(400).json({ error: expectedCloseDate.error });

    const priority = parseDealPriority(body.priority);
    if (!priority.ok) return res.status(400).json({ error: priority.error });

    const tags = parseDealTags(body.tags);
    if (!tags.ok) return res.status(400).json({ error: tags.error });

    // Relations: sirf caller company ke records.
    let leadId: string | null = null;
    if (body.leadId !== undefined && body.leadId !== null) {
      if (typeof body.leadId !== 'string' || !(await existsInCompany('lead', body.leadId, user.companyId))) {
        return res.status(400).json({ error: 'Invalid lead' });
      }
      leadId = body.leadId;
    }

    let clientId: string | null = null;
    if (body.clientId !== undefined && body.clientId !== null) {
      if (typeof body.clientId !== 'string' || !(await existsInCompany('client', body.clientId, user.companyId))) {
        return res.status(400).json({ error: 'Invalid client' });
      }
      clientId = body.clientId;
    }

    let ownerId: string = userId;
    if (body.ownerId !== undefined && body.ownerId !== null) {
      if (typeof body.ownerId !== 'string' || !(await existsInCompany('user', body.ownerId, user.companyId))) {
        return res.status(400).json({ error: 'Invalid owner' });
      }
      ownerId = body.ownerId;
    }

    const deal = await prisma.deal.create({
      data: {
        companyId: user.companyId,
        name: name.value,
        description: typeof body.description === 'string' ? body.description : null,
        leadId,
        clientId,
        // Naya deal hamesha qualification se shuru hota hai (§3.2) - body ka stage ignore.
        stage: 'qualification',
        value: value.value ?? null,
        currency: currency.value ?? 'INR',
        probability: probability.value ?? 0,
        expectedCloseDate: expectedCloseDate.value ?? null,
        source: typeof body.source === 'string' ? body.source : null,
        priority: priority.value ?? 'medium',
        tags: tags.value ?? [],
        ownerId,
        createdById: userId,
      },
    });

    res.status(201).json({ message: 'Deal created successfully', deal });
  } catch (error: any) {
    console.error('Create deal error:', error);
    serverError(res, 'Failed to create deal', error);
  }
};

export const getDeals = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'Deal', 'read')) {
      return res.status(403).json({ error: 'Access denied: No read rights for Deal' });
    }

    const scopeFilter = await PermissionService.getScopedWhereClause(
      user, 'Deal', 'read', 'Deal', 'createdById', 'ownerId'
    );

    const where: any = {
      companyId: user.companyId,
      AND: [scopeFilter],
    };

    if (typeof req.query.stage === 'string' && req.query.stage) where.stage = req.query.stage;
    if (typeof req.query.ownerId === 'string' && req.query.ownerId) where.ownerId = req.query.ownerId;
    if (typeof req.query.clientId === 'string' && req.query.clientId) where.clientId = req.query.clientId;
    if (typeof req.query.leadId === 'string' && req.query.leadId) where.leadId = req.query.leadId;

    // search: name | client.name | lead.name, case-insensitive; contract cap 100 chars.
    const searchClause = dealSearchClause(req.query.search);
    if (searchClause) where.OR = searchClause;

    // from/to: createdAt inclusive dates (date-only `to` = next day exclusive).
    const createdAt = createdAtWindow(req.query.from, req.query.to);
    if (Object.keys(createdAt).length > 0) where.createdAt = createdAt;

    // Pagination: invalid values defaults par gir jaate hain (spec §3.8).
    const page = Math.max(1, parseInt(String(req.query.page ?? ''), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? ''), 10) || 10));

    const sortBy: SortField = isSortField(req.query.sortBy) ? req.query.sortBy : 'createdAt';
    const sortOrder: 'asc' | 'desc' = req.query.sortOrder === 'asc' ? 'asc' : 'desc';
    // expectedCloseDate par nulls hamesha last (§3.2).
    const orderBy: any = sortBy === 'expectedCloseDate'
      ? [{ expectedCloseDate: { sort: sortOrder, nulls: 'last' } }, { createdAt: 'desc' }]
      : { [sortBy]: sortOrder };

    const [deals, total] = await Promise.all([
      prisma.deal.findMany({
        where,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.deal.count({ where }),
    ]);

    res.json({
      deals,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error: any) {
    console.error('Get deals error:', error);
    serverError(res, 'Failed to fetch deals', error);
  }
};

export const getDeal = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'Deal', 'read')) {
      return res.status(403).json({ error: 'Access denied: No read rights for Deal' });
    }

    const { id } = req.params;

    const scopeFilter = await PermissionService.getScopedWhereClause(
      user, 'Deal', 'read', 'Deal', 'createdById', 'ownerId'
    );

    const deal = await prisma.deal.findFirst({
      where: { AND: [{ id }, scopeFilter] },
      include: {
        lead: { select: { id: true, name: true } },
        client: { select: { id: true, name: true } },
        owner: { select: { id: true, firstName: true, lastName: true } },
        activities: { orderBy: { createdAt: 'desc' }, take: 20 },
        quotations: {
          select: {
            id: true,
            quotationNumber: true,
            title: true,
            status: true,
            total: true,
            currency: true,
            convertedToInvoiceId: true,
          },
        },
      },
    });

    if (!deal) {
      return res.status(404).json({ error: 'Deal not found' });
    }

    // Linked invoices: quotations[].convertedToInvoiceId (tenant-scoped, missing ids skipped).
    const invoiceIds = deal.quotations
      .map((q) => q.convertedToInvoiceId)
      .filter((invoiceId): invoiceId is string => !!invoiceId);
    const invoices = invoiceIds.length > 0
      ? await prisma.invoice.findMany({
          where: { id: { in: invoiceIds }, companyId: user.companyId },
          select: { id: true, invoiceNumber: true, status: true, total: true, currency: true },
        })
      : [];

    res.json({
      deal: {
        ...deal,
        owner: deal.owner ? userName(deal.owner) : null,
        invoices,
      },
    });
  } catch (error: any) {
    console.error('Get deal error:', error);
    serverError(res, 'Failed to get deal', error);
  }
};

export const updateDeal = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'Deal', 'update')) {
      return res.status(403).json({ error: 'Access denied: No update rights for Deal' });
    }

    const { id } = req.params;
    const body: any = req.body ?? {};

    // stage/leadId generic update se kabhi change nahi ho sakte (§3.2).
    if (Object.prototype.hasOwnProperty.call(body, 'stage')) {
      return res.status(400).json({ error: 'stage is updated via PUT /deals/:id/stage' });
    }
    if (Object.prototype.hasOwnProperty.call(body, 'leadId')) {
      return res.status(400).json({ error: 'leadId cannot be changed' });
    }

    const scopeFilter = await PermissionService.getScopedWhereClause(
      user, 'Deal', 'update', 'Deal', 'createdById', 'ownerId'
    );

    const existing = await prisma.deal.findFirst({ where: { AND: [{ id }, scopeFilter] } });
    if (!existing) {
      return res.status(404).json({ error: 'Deal not found' });
    }

    const picked = pickDealFields(body, DEAL_UPDATE_FIELDS);
    const data: any = {};

    if ('name' in picked) {
      const name = parseDealName(picked.name);
      if (!name.ok) return res.status(400).json({ error: name.error });
      data.name = name.value;
    }

    if ('description' in picked) {
      const description = parseOptionalText(picked.description);
      if (description.ok && description.value !== undefined) data.description = description.value;
    }

    if ('value' in picked) {
      const value = parseDealValue(picked.value);
      if (!value.ok) return res.status(400).json({ error: value.error });
      data.value = value.value;
    }

    if ('currency' in picked) {
      const currency = parseDealCurrency(picked.currency);
      if (!currency.ok) return res.status(400).json({ error: currency.error });
      data.currency = currency.value;
    }

    if ('probability' in picked) {
      const probability = parseDealProbability(picked.probability);
      if (!probability.ok) return res.status(400).json({ error: probability.error });
      data.probability = probability.value;
    }

    if ('expectedCloseDate' in picked) {
      const expectedCloseDate = parseDealExpectedCloseDate(picked.expectedCloseDate);
      if (!expectedCloseDate.ok) return res.status(400).json({ error: expectedCloseDate.error });
      data.expectedCloseDate = expectedCloseDate.value;
    }

    if ('source' in picked) {
      const source = parseOptionalText(picked.source);
      if (source.ok && source.value !== undefined) data.source = source.value;
    }

    if ('priority' in picked) {
      const priority = parseDealPriority(picked.priority);
      if (!priority.ok) return res.status(400).json({ error: priority.error });
      data.priority = priority.value;
    }

    if ('tags' in picked) {
      const tags = parseDealTags(picked.tags);
      if (!tags.ok) return res.status(400).json({ error: tags.error });
      data.tags = tags.value;
    }

    if ('ownerId' in picked) {
      if (picked.ownerId === null) {
        data.ownerId = null;
      } else if (
        typeof picked.ownerId === 'string' &&
        (await existsInCompany('user', picked.ownerId, user.companyId))
      ) {
        data.ownerId = picked.ownerId;
      } else {
        return res.status(400).json({ error: 'Invalid owner' });
      }
    }

    if ('clientId' in picked) {
      if (picked.clientId === null) {
        data.clientId = null;
      } else if (
        typeof picked.clientId === 'string' &&
        (await existsInCompany('client', picked.clientId, user.companyId))
      ) {
        data.clientId = picked.clientId;
      } else {
        return res.status(400).json({ error: 'Invalid client' });
      }
    }

    const deal = await prisma.deal.update({ where: { id }, data });

    res.json({ message: 'Deal updated successfully', deal });
  } catch (error: any) {
    console.error('Update deal error:', error);
    serverError(res, 'Failed to update deal', error);
  }
};

export const deleteDeal = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'Deal', 'delete')) {
      return res.status(403).json({ error: 'Access denied: No delete rights for Deal' });
    }

    const { id } = req.params;

    const scopeFilter = await PermissionService.getScopedWhereClause(
      user, 'Deal', 'delete', 'Deal', 'createdById', 'ownerId'
    );

    const existing = await prisma.deal.findFirst({ where: { AND: [{ id }, scopeFilter] } });
    if (!existing) {
      return res.status(404).json({ error: 'Deal not found' });
    }

    // Financial traceability: linked quotation ho to delete block (§4.4).
    const linkedQuotations = await prisma.quotation.count({
      where: { dealId: id, companyId: user.companyId },
    });
    if (linkedQuotations > 0) {
      return res.status(409).json({ error: 'Deal has linked quotations. Unlink or delete them first.' });
    }

    await prisma.deal.delete({ where: { id } });

    res.json({ message: 'Deal deleted successfully' });
  } catch (error: any) {
    console.error('Delete deal error:', error);
    serverError(res, 'Failed to delete deal', error);
  }
};

/** §3.3 + §4.1: stage move with won/lost/reopen side effects and activity trail. */
export const updateDealStage = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'Deal', 'update')) {
      return res.status(403).json({ error: 'Access denied: No update rights for Deal' });
    }

    const { id } = req.params;
    const { stage, lostReason } = req.body ?? {};

    // Scope pehle: cross-tenant id par invalid body bhi 404 hi de (no existence leak).
    const scopeFilter = await PermissionService.getScopedWhereClause(
      user, 'Deal', 'update', 'Deal', 'createdById', 'ownerId'
    );

    const existing = await prisma.deal.findFirst({ where: { AND: [{ id }, scopeFilter] } });
    if (!existing) {
      return res.status(404).json({ error: 'Deal not found' });
    }

    if (!isDealStage(stage)) {
      return res.status(400).json({ error: 'Invalid stage' });
    }

    const parsedLostReason = parseDealLostReason(lostReason);
    if (!parsedLostReason.ok) {
      return res.status(400).json({ error: parsedLostReason.error });
    }

    const transition = computeDealStageUpdate(existing, stage, {
      lostReason: parsedLostReason.value,
    });

    // Same stage: no-op, koi activity row nahi (§3.3).
    if (!transition.changed) {
      return res.json({ message: 'Deal stage unchanged', deal: existing });
    }

    const deal = await prisma.$transaction(async (tx) => {
      const updated = await tx.deal.update({ where: { id }, data: transition.update });
      await tx.dealActivity.create({
        data: {
          dealId: id,
          type: 'stage_change',
          title: dealStageActivityTitle(existing.stage, stage),
          createdBy: userId,
        },
      });
      return updated;
    });

    res.json({ message: 'Deal stage updated', deal });
  } catch (error: any) {
    console.error('Update deal stage error:', error);
    serverError(res, 'Failed to update deal', error);
  }
};

// ============================================
// Deal activities (§3.6) - DealActivity me companyId nahi hai,
// is liye har route parent Deal ko Deal.read scope me resolve karta hai.
// ============================================

/** Parent deal ko read scope me dhoondo (cross-tenant id = 404). */
const resolveParentDealForRead = async (user: any, dealId: string) => {
  const scopeFilter = await PermissionService.getScopedWhereClause(
    user, 'Deal', 'read', 'Deal', 'createdById', 'ownerId'
  );
  return prisma.deal.findFirst({ where: { AND: [{ id: dealId }, scopeFilter] } });
};

/** activityId sirf :id wale deal ka ho - warna 404 (koi leak nahi). */
const findActivityOfDeal = async (dealId: string, activityId: string) =>
  prisma.dealActivity.findFirst({ where: { id: activityId, dealId } });

/** ISO date/datetime; undefined = untouched, null = clear, invalid = !ok. */
const parseActivityDate = (
  input: unknown
): { ok: true; value: Date | null | undefined } | { ok: false } => {
  if (input === undefined) return { ok: true, value: undefined };
  if (input === null) return { ok: true, value: null };
  if (typeof input !== 'string' || input.trim() === '') return { ok: false };
  const parsed = new Date(input.trim());
  if (Number.isNaN(parsed.getTime())) return { ok: false };
  return { ok: true, value: parsed };
};

export const getDealActivities = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'DealActivity', 'read')) {
      return res.status(403).json({ error: 'Access denied: No read rights for DealActivity' });
    }

    const { id } = req.params;
    const parent = await resolveParentDealForRead(user, id);
    if (!parent) {
      return res.status(404).json({ error: 'Deal not found' });
    }

    const activities = await prisma.dealActivity.findMany({
      where: { dealId: id },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    res.json({ activities });
  } catch (error: any) {
    console.error('Get deal activities error:', error);
    serverError(res, 'Failed to fetch activities', error);
  }
};

export const addDealActivity = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'DealActivity', 'create')) {
      return res.status(403).json({ error: 'Access denied: No create rights for DealActivity' });
    }

    const { id } = req.params;
    const parent = await resolveParentDealForRead(user, id);
    if (!parent) {
      return res.status(404).json({ error: 'Deal not found' });
    }

    const { type, title, description, outcome, scheduledAt, dueDate, assignedTo } = req.body ?? {};

    let activityType = 'note';
    if (type !== undefined) {
      if (typeof type !== 'string' || !(DEAL_ACTIVITY_TYPES as readonly string[]).includes(type)) {
        return res.status(400).json({ error: 'Invalid activity type' });
      }
      activityType = type;
    }

    if (typeof title !== 'string' || title.trim().length === 0) {
      return res.status(400).json({ error: 'Activity title is required' });
    }

    const scheduled = parseActivityDate(scheduledAt);
    if (!scheduled.ok) {
      return res.status(400).json({ error: 'Invalid scheduledAt' });
    }
    const due = parseActivityDate(dueDate);
    if (!due.ok) {
      return res.status(400).json({ error: 'Invalid dueDate' });
    }

    let assigneeId: string | null = null;
    if (assignedTo !== undefined && assignedTo !== null) {
      if (typeof assignedTo !== 'string' || !(await existsInCompany('user', assignedTo, user.companyId))) {
        return res.status(400).json({ error: 'Invalid assignee' });
      }
      assigneeId = assignedTo;
    }

    const activity = await prisma.dealActivity.create({
      data: {
        dealId: id,
        type: activityType,
        title: title.trim(),
        description: typeof description === 'string' ? description : null,
        outcome: typeof outcome === 'string' ? outcome : null,
        scheduledAt: scheduled.value ?? null,
        dueDate: due.value ?? null,
        assignedTo: assigneeId,
        createdBy: userId,
        status: 'pending',
      },
    });

    res.status(201).json({ message: 'Activity created successfully', activity });
  } catch (error: any) {
    console.error('Add deal activity error:', error);
    serverError(res, 'Failed to add activity', error);
  }
};

export const updateDealActivity = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'DealActivity', 'update')) {
      return res.status(403).json({ error: 'Access denied: No update rights for DealActivity' });
    }

    const { id, activityId } = req.params;
    const parent = await resolveParentDealForRead(user, id);
    if (!parent) {
      return res.status(404).json({ error: 'Deal not found' });
    }

    const existing = await findActivityOfDeal(id, activityId);
    if (!existing) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    const body: any = req.body ?? {};
    const data: any = {};

    if ('type' in body) {
      if (typeof body.type !== 'string' || !(DEAL_ACTIVITY_TYPES as readonly string[]).includes(body.type)) {
        return res.status(400).json({ error: 'Invalid activity type' });
      }
      data.type = body.type;
    }

    if ('title' in body) {
      if (typeof body.title !== 'string' || body.title.trim().length === 0) {
        return res.status(400).json({ error: 'Activity title is required' });
      }
      data.title = body.title.trim();
    }

    if ('description' in body) {
      data.description = typeof body.description === 'string' ? body.description : null;
    }

    if ('outcome' in body) {
      data.outcome = typeof body.outcome === 'string' ? body.outcome : null;
    }

    if ('scheduledAt' in body) {
      const scheduled = parseActivityDate(body.scheduledAt);
      if (!scheduled.ok) {
        return res.status(400).json({ error: 'Invalid scheduledAt' });
      }
      data.scheduledAt = scheduled.value;
    }

    if ('dueDate' in body) {
      const due = parseActivityDate(body.dueDate);
      if (!due.ok) {
        return res.status(400).json({ error: 'Invalid dueDate' });
      }
      data.dueDate = due.value;
    }

    if ('assignedTo' in body) {
      if (body.assignedTo === null) {
        data.assignedTo = null;
      } else if (
        typeof body.assignedTo === 'string' &&
        (await existsInCompany('user', body.assignedTo, user.companyId))
      ) {
        data.assignedTo = body.assignedTo;
      } else {
        return res.status(400).json({ error: 'Invalid assignee' });
      }
    }

    if ('status' in body) {
      if (!(DEAL_ACTIVITY_STATUSES as readonly unknown[]).includes(body.status)) {
        return res.status(400).json({ error: 'Invalid activity status' });
      }
      data.status = body.status;
      if (body.status === 'completed') {
        // completedAt sirf pehli baar set hota hai.
        if (!existing.completedAt) data.completedAt = new Date();
      } else {
        // pending par wapas = completedAt clear (§3.6).
        data.completedAt = null;
      }
    }

    const activity = await prisma.dealActivity.update({ where: { id: activityId }, data });

    res.json({ message: 'Activity updated successfully', activity });
  } catch (error: any) {
    console.error('Update deal activity error:', error);
    serverError(res, 'Failed to update activity', error);
  }
};

export const deleteDealActivity = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'DealActivity', 'delete')) {
      return res.status(403).json({ error: 'Access denied: No delete rights for DealActivity' });
    }

    const { id, activityId } = req.params;
    const parent = await resolveParentDealForRead(user, id);
    if (!parent) {
      return res.status(404).json({ error: 'Deal not found' });
    }

    const existing = await findActivityOfDeal(id, activityId);
    if (!existing) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    // Hard delete (§4.4).
    await prisma.dealActivity.delete({ where: { id: activityId } });

    res.json({ message: 'Activity deleted successfully' });
  } catch (error: any) {
    console.error('Delete deal activity error:', error);
    serverError(res, 'Failed to delete activity', error);
  }
};

export const completeDealActivity = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'DealActivity', 'update')) {
      return res.status(403).json({ error: 'Access denied: No update rights for DealActivity' });
    }

    const { id, activityId } = req.params;
    const parent = await resolveParentDealForRead(user, id);
    if (!parent) {
      return res.status(404).json({ error: 'Deal not found' });
    }

    const existing = await findActivityOfDeal(id, activityId);
    if (!existing) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    const { outcome } = req.body ?? {};
    const data: any = {};

    // Idempotent: already completed par completedAt overwrite nahi hota.
    if (existing.status !== 'completed') {
      data.status = 'completed';
      data.completedAt = new Date();
    }
    if (outcome !== undefined) {
      data.outcome = outcome;
    }

    if (Object.keys(data).length === 0) {
      return res.json({ message: 'Activity completed', activity: existing });
    }

    const activity = await prisma.dealActivity.update({ where: { id: activityId }, data });

    res.json({ message: 'Activity completed', activity });
  } catch (error: any) {
    console.error('Complete deal activity error:', error);
    serverError(res, 'Failed to complete activity', error);
  }
};

// ============================================
// Kanban board + pipeline metrics (§3.5)
// ============================================

export const getDealKanban = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'Deal', 'read')) {
      return res.status(403).json({ error: 'Access denied: No read rights for Deal' });
    }

    const scopeFilter = await PermissionService.getScopedWhereClause(
      user, 'Deal', 'read', 'Deal', 'createdById', 'ownerId'
    );

    const baseWhere: any = { companyId: user.companyId, AND: [scopeFilter] };
    if (typeof req.query.ownerId === 'string' && req.query.ownerId) {
      baseWhere.ownerId = req.query.ownerId;
    }
    const searchClause = dealSearchClause(req.query.search);
    if (searchClause) baseWhere.OR = searchClause;

    // Har column: full filtered count/sum + pehle 200 cards (order stable).
    const entries = await Promise.all(
      DEAL_STAGES.map(async (stage) => {
        const where = { ...baseWhere, stage };
        const [aggregate, deals] = await Promise.all([
          prisma.deal.aggregate({
            where,
            _count: { _all: true },
            _sum: { value: true },
          }),
          prisma.deal.findMany({
            where,
            orderBy: [
              { expectedCloseDate: { sort: 'asc', nulls: 'last' } },
              { updatedAt: 'desc' },
            ],
            take: DEAL_KANBAN_COLUMN_CAP,
            include: {
              lead: { select: { id: true, name: true } },
              client: { select: { id: true, name: true } },
              owner: { select: { id: true, firstName: true, lastName: true } },
            },
          }),
        ]);

        const count = aggregate._count._all;
        return [
          stage,
          {
            deals: deals.map((deal) => ({
              ...deal,
              owner: deal.owner ? userName(deal.owner) : null,
            })),
            count,
            totalValue: formatDealMoney(aggregate._sum.value),
            truncated: count > DEAL_KANBAN_COLUMN_CAP,
          },
        ] as const;
      })
    );

    // Object.fromEntries stage order preserve karta hai (§2.2 order).
    res.json({ columns: Object.fromEntries(entries) });
  } catch (error: any) {
    console.error('Get deal kanban error:', error);
    serverError(res, 'Failed to fetch deals', error);
  }
};

export const getDealMetrics = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    if (!PermissionService.hasBasicPermission(user, 'Deal', 'read')) {
      return res.status(403).json({ error: 'Access denied: No read rights for Deal' });
    }

    const scopeFilter = await PermissionService.getScopedWhereClause(
      user, 'Deal', 'read', 'Deal', 'createdById', 'ownerId'
    );

    const where: any = { companyId: user.companyId, AND: [scopeFilter] };
    if (typeof req.query.ownerId === 'string' && req.query.ownerId) {
      where.ownerId = req.query.ownerId;
    }
    const createdAt = createdAtWindow(req.query.from, req.query.to);
    if (Object.keys(createdAt).length > 0) where.createdAt = createdAt;

    const deals = await prisma.deal.findMany({
      where,
      select: {
        stage: true,
        value: true,
        probability: true,
        ownerId: true,
        owner: { select: { firstName: true, lastName: true } },
      },
    });

    const metrics = computeDealMetrics(
      deals.map((deal) => ({
        stage: deal.stage,
        value: deal.value,
        probability: deal.probability,
        ownerId: deal.ownerId,
        ownerName: deal.owner
          ? `${deal.owner.firstName} ${deal.owner.lastName}`.trim()
          : null,
      }))
    );

    const periodValue = (raw: unknown): string | null => {
      if (typeof raw !== 'string' || raw.trim() === '') return null;
      return parseDateBoundary(raw) ? raw.trim() : null;
    };

    res.json({
      period: {
        from: periodValue(req.query.from),
        to: periodValue(req.query.to),
        ownerId: typeof req.query.ownerId === 'string' && req.query.ownerId ? req.query.ownerId : null,
      },
      ...metrics,
    });
  } catch (error: any) {
    console.error('Get deal metrics error:', error);
    serverError(res, 'Failed to fetch deals', error);
  }
};

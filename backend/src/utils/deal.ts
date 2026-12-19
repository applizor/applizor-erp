import { Prisma } from '@prisma/client';

/**
 * D8 CRM deals pipeline - shared constants aur pure validation helpers.
 * Spec: docs/superpowers/specs/2026-12-19-crm-deals-pipeline.md (§2.2, §3.8).
 *
 * Yahan sirf pure functions hain (DB access nahi) taaki unit-testable rahein.
 */

/** §2.2: fixed stage keys. Order = kanban columns aur metrics order. */
export const DEAL_STAGES = ['qualification', 'proposal', 'negotiation', 'won', 'lost'] as const;
export type DealStage = (typeof DEAL_STAGES)[number];

/** "Open" stages (won | lost closed hain). */
export const OPEN_DEAL_STAGES = ['qualification', 'proposal', 'negotiation'] as const;

export const DEAL_PRIORITIES = ['low', 'medium', 'high'] as const;

export const DEAL_NAME_MAX_LENGTH = 200;
export const DEAL_MAX_VALUE = new Prisma.Decimal('9999999999.99');
export const DEAL_TAGS_MAX = 20;
export const DEAL_TAG_MAX_LENGTH = 50;
export const DEAL_LOST_REASON_MAX_LENGTH = 500;
export const DEAL_SEARCH_MAX_LENGTH = 100;

/** Create body whitelist (§3.2). `stage` jaan-boojh kar nahi - naya deal hamesha qualification. */
export const DEAL_CREATE_FIELDS = [
  'name', 'description', 'leadId', 'clientId', 'value', 'currency', 'probability',
  'expectedCloseDate', 'source', 'priority', 'tags', 'ownerId',
] as const;

/** Update body whitelist (§3.2). `stage`/`leadId` yahan nahi - alag 400 messages. */
export const DEAL_UPDATE_FIELDS = [
  'name', 'description', 'value', 'currency', 'probability', 'expectedCloseDate',
  'source', 'priority', 'tags', 'ownerId', 'clientId',
] as const;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (error: string): Parsed<never> => ({ ok: false, error });

export const isDealStage = (value: unknown): value is DealStage =>
  typeof value === 'string' && (DEAL_STAGES as readonly string[]).includes(value);

export const isOpenDealStage = (value: unknown): boolean =>
  typeof value === 'string' && (OPEN_DEAL_STAGES as readonly string[]).includes(value);

/** §4.1: stage move par kaunse fields likhne hain (pure - unit-testable). */
export type DealStageUpdate = {
  stage: string;
  closedAt?: Date | null;
  probability?: number;
  lostReason?: string | null;
};

export type DealStageTransition =
  | { changed: false }
  | { changed: true; update: DealStageUpdate };

/**
 * §4.1 side effects (target stage determines state; saari 25 transitions allowed):
 * - won:       closedAt now() if null, probability forced 100, lostReason null
 * - lost:      closedAt now() if null, probability forced 0, lostReason body value (agar bheja) warna existing
 * - open stage (incl. reopen): closedAt null, lostReason null, probability unchanged
 * Same stage = no-op (koi activity nahi).
 */
export const computeDealStageUpdate = (
  deal: { stage: string; closedAt?: Date | null },
  targetStage: DealStage,
  options: { lostReason?: string | null; now?: Date } = {}
): DealStageTransition => {
  if (deal.stage === targetStage) return { changed: false };

  const now = options.now ?? new Date();
  const update: DealStageUpdate = { stage: targetStage };

  if (targetStage === 'won') {
    update.closedAt = deal.closedAt ?? now;
    update.probability = 100;
    update.lostReason = null;
  } else if (targetStage === 'lost') {
    update.closedAt = deal.closedAt ?? now;
    update.probability = 0;
    // "body value if sent, else existing": undefined par purana value untouched.
    if (options.lostReason !== undefined) update.lostReason = options.lostReason;
  } else {
    // Open stage / reopen: band deal dobara khulti hai; probability restore nahi hoti.
    update.closedAt = null;
    update.lostReason = null;
  }

  return { changed: true, update };
};

export const dealStageActivityTitle = (from: string, to: string): string =>
  `Stage changed ${from} → ${to}`;

/** §3.5: kanban column me max 200 cards (count/totalValue full column par). */
export const DEAL_KANBAN_COLUMN_CAP = 200;

/** Money ko 2dp HALF_UP string me format karo (JSON me decimals strings hote hain). */
export const formatDealMoney = (
  value: Prisma.Decimal | string | number | null | undefined
): string => {
  const decimal = value === null || value === undefined ? new Prisma.Decimal(0) : new Prisma.Decimal(value);
  return decimal.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
};

/** Metrics ke liye minimal deal row (DB select se map hota hai). */
export interface DealMetricRow {
  stage: string;
  value: Prisma.Decimal | string | number | null;
  probability: number;
  ownerId: string | null;
  ownerName?: string | null;
}

export interface DealMetrics {
  open: { count: number; totalValue: string; weightedValue: string };
  byStage: Array<{ stage: DealStage; count: number; totalValue: string; weightedValue: string }>;
  won: { count: number; totalValue: string };
  lost: { count: number; totalValue: string };
  winRate: number;
  averageWonValue: string;
  byOwner: Array<{
    ownerId: string | null;
    ownerName: string;
    openCount: number;
    openValue: string;
    wonCount: number;
    wonValue: string;
  }>;
}

/**
 * §3.5 pure metrics helper (Decimal math, ROUND_HALF_UP 2dp):
 * value = value ?? 0; weighted = value × probability / 100;
 * open = qualification|proposal|negotiation; byStage me hamesha saare 5 stages;
 * winRate = won/(won+lost)×100 (denominator 0 par 0); averageWonValue = wonTotal/wonCount;
 * byOwner openValue desc sorted, null owner = 'Unassigned'.
 */
export const computeDealMetrics = (deals: DealMetricRow[]): DealMetrics => {
  const zero = () => new Prisma.Decimal(0);
  const valueOf = (deal: DealMetricRow) =>
    deal.value === null || deal.value === undefined ? zero() : new Prisma.Decimal(deal.value as any);
  const weightedOf = (deal: DealMetricRow) =>
    valueOf(deal).mul(deal.probability ?? 0).div(100);

  const stageTotals = new Map<string, { count: number; total: Prisma.Decimal; weighted: Prisma.Decimal }>();
  for (const stage of DEAL_STAGES) stageTotals.set(stage, { count: 0, total: zero(), weighted: zero() });

  const open = { count: 0, total: zero(), weighted: zero() };
  const won = { count: 0, total: zero() };
  const lost = { count: 0, total: zero() };

  const owners = new Map<
    string,
    {
      ownerId: string | null;
      ownerName: string;
      openCount: number;
      openValue: Prisma.Decimal;
      wonCount: number;
      wonValue: Prisma.Decimal;
    }
  >();

  for (const deal of deals) {
    const value = valueOf(deal);
    const weighted = weightedOf(deal);

    const stageEntry = stageTotals.get(deal.stage);
    if (stageEntry) {
      stageEntry.count += 1;
      stageEntry.total = stageEntry.total.add(value);
      stageEntry.weighted = stageEntry.weighted.add(weighted);
    }

    const ownerKey = deal.ownerId ?? '__unassigned__';
    if (!owners.has(ownerKey)) {
      owners.set(ownerKey, {
        ownerId: deal.ownerId ?? null,
        ownerName: deal.ownerName?.trim() || 'Unassigned',
        openCount: 0,
        openValue: zero(),
        wonCount: 0,
        wonValue: zero(),
      });
    }
    const ownerEntry = owners.get(ownerKey)!;

    if (isOpenDealStage(deal.stage)) {
      open.count += 1;
      open.total = open.total.add(value);
      open.weighted = open.weighted.add(weighted);
      ownerEntry.openCount += 1;
      ownerEntry.openValue = ownerEntry.openValue.add(value);
    } else if (deal.stage === 'won') {
      won.count += 1;
      won.total = won.total.add(value);
      ownerEntry.wonCount += 1;
      ownerEntry.wonValue = ownerEntry.wonValue.add(value);
    } else if (deal.stage === 'lost') {
      lost.count += 1;
      lost.total = lost.total.add(value);
    }
  }

  const closedDenominator = won.count + lost.count;
  const winRate =
    closedDenominator === 0
      ? 0
      : new Prisma.Decimal(won.count)
          .div(closedDenominator)
          .mul(100)
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
          .toNumber();

  return {
    open: {
      count: open.count,
      totalValue: formatDealMoney(open.total),
      weightedValue: formatDealMoney(open.weighted),
    },
    byStage: DEAL_STAGES.map((stage) => {
      const entry = stageTotals.get(stage)!;
      return {
        stage,
        count: entry.count,
        totalValue: formatDealMoney(entry.total),
        weightedValue: formatDealMoney(entry.weighted),
      };
    }),
    won: { count: won.count, totalValue: formatDealMoney(won.total) },
    lost: { count: lost.count, totalValue: formatDealMoney(lost.total) },
    winRate,
    averageWonValue: won.count === 0 ? '0.00' : formatDealMoney(won.total.div(won.count)),
    byOwner: [...owners.values()]
      .sort((a, b) => b.openValue.cmp(a.openValue) || a.ownerName.localeCompare(b.ownerName))
      .map((entry) => ({
        ownerId: entry.ownerId,
        ownerName: entry.ownerName,
        openCount: entry.openCount,
        openValue: formatDealMoney(entry.openValue),
        wonCount: entry.wonCount,
        wonValue: formatDealMoney(entry.wonValue),
      })),
  };
};

/** name: required, trimmed, 1-200 chars. */
export const parseDealName = (input: unknown): Parsed<string> => {
  if (typeof input !== 'string' || input.trim().length === 0) return fail('Deal name is required');
  const name = input.trim();
  if (name.length > DEAL_NAME_MAX_LENGTH) return fail('Deal name must be 200 characters or less');
  return ok(name);
};

/**
 * value: optional, non-negative number/decimal string, max 9999999999.99,
 * >2 decimal places HALF_UP round. null = clear, undefined = untouched.
 */
export const parseDealValue = (
  input: unknown
): Parsed<Prisma.Decimal | null | undefined> => {
  if (input === undefined) return ok(undefined);
  if (input === null) return ok(null);
  if (typeof input !== 'number' && typeof input !== 'string') {
    return fail('Value must be a non-negative number');
  }
  if (typeof input === 'number' && !Number.isFinite(input)) {
    return fail('Value must be a non-negative number');
  }

  let decimal: Prisma.Decimal;
  try {
    decimal = new Prisma.Decimal(input);
  } catch {
    return fail('Value must be a non-negative number');
  }
  if (decimal.isNaN() || decimal.lt(0) || decimal.gt(DEAL_MAX_VALUE)) {
    return fail('Value must be a non-negative number');
  }
  return ok(decimal.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP));
};

/** currency: 3 uppercase letters (default controller me INR). */
export const parseDealCurrency = (input: unknown): Parsed<string | undefined> => {
  if (input === undefined) return ok(undefined);
  if (typeof input !== 'string' || !/^[A-Z]{3}$/.test(input)) return fail('Invalid currency');
  return ok(input);
};

/** probability: integer 0-100. */
export const parseDealProbability = (input: unknown): Parsed<number | undefined> => {
  if (input === undefined) return ok(undefined);
  const numeric = typeof input === 'string' && input.trim() !== '' ? Number(input) : input;
  if (typeof numeric !== 'number' || !Number.isInteger(numeric) || numeric < 0 || numeric > 100) {
    return fail('Probability must be between 0 and 100');
  }
  return ok(numeric);
};

/** expectedCloseDate: ISO date/datetime ya null; @db.Date ke liye time part drop hota hai. */
export const parseDealExpectedCloseDate = (
  input: unknown
): Parsed<Date | null | undefined> => {
  if (input === undefined) return ok(undefined);
  if (input === null) return ok(null);
  if (typeof input !== 'string' || input.trim() === '') return fail('Invalid expected close date');
  const raw = input.trim();
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00.000Z` : raw);
  if (Number.isNaN(parsed.getTime())) return fail('Invalid expected close date');
  // Time part drop: sirf UTC calendar date rakho.
  return ok(new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate())));
};

/** priority: low | medium | high. */
export const parseDealPriority = (input: unknown): Parsed<string | undefined> => {
  if (input === undefined) return ok(undefined);
  if (typeof input !== 'string' || !(DEAL_PRIORITIES as readonly string[]).includes(input)) {
    return fail('Invalid priority');
  }
  return ok(input);
};

/** tags: array, max 20 strings, each max 50 chars. */
export const parseDealTags = (input: unknown): Parsed<string[] | undefined> => {
  if (input === undefined) return ok(undefined);
  if (
    !Array.isArray(input) ||
    input.length > DEAL_TAGS_MAX ||
    !input.every((tag) => typeof tag === 'string' && tag.length <= DEAL_TAG_MAX_LENGTH)
  ) {
    return fail('Invalid tags');
  }
  return ok(input as string[]);
};

/** lostReason: max 500 chars (sirf target stage lost par store hota hai - B3). */
export const parseDealLostReason = (
  input: unknown
): Parsed<string | null | undefined> => {
  if (input === undefined) return ok(undefined);
  if (input === null) return ok(null);
  if (typeof input !== 'string' || input.length > DEAL_LOST_REASON_MAX_LENGTH) {
    return fail('Lost reason must be 500 characters or less');
  }
  return ok(input);
};

/**
 * Free-text nullable fields (description/source): string -> value, null -> clear,
 * baaki types ignore (contract me inke liye koi error message nahi hai).
 */
export const parseOptionalText = (
  input: unknown
): Parsed<string | null | undefined> => {
  if (input === undefined) return ok(undefined);
  if (input === null) return ok(null);
  if (typeof input !== 'string') return ok(undefined);
  return ok(input);
};

/** Whitelist: body se sirf allowed fields copy karo (mass assignment guard). */
export const pickDealFields = (
  body: unknown,
  fields: readonly string[]
): Record<string, unknown> => {
  const picked: Record<string, unknown> = {};
  if (!body || typeof body !== 'object' || Array.isArray(body)) return picked;
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      picked[field] = (body as Record<string, unknown>)[field];
    }
  }
  return picked;
};

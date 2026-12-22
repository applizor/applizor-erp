import { Response } from 'express';
import Papa from 'papaparse';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';
import { escapeCsvFormula, withCsvBom } from '../utils/csv';
import { buildContentDisposition } from '../utils/http';
import { addDaysToDateKey, zonedTimeToUtc } from '../services/locale.service';

// D12-F1: Recruitment funnel report (read-only) + CSV export. Spec: §4 of
// docs/superpowers/specs/2026-12-20-lms-recruitment-documents-enhancements.md
//
// Bucketing intentionally DIVERGES from kanban.controller.ts (which filters each
// column independently, so one candidate can appear in several columns). Here a
// candidate lands in exactly one bucket by priority order, therefore
// `total === sum(stages)` always holds. Priority is locked by the spec §4.2:
// rejected > hired > offer > interview > screening > applied.

export type FunnelStageKey = 'applied' | 'screening' | 'interview' | 'offer' | 'hired' | 'rejected';

export interface FunnelStageDefinition {
  key: FunnelStageKey;
  label: string;
}

/** Response/CSV order is fixed (spec §4.1 example). */
export const FUNNEL_STAGES: FunnelStageDefinition[] = [
  { key: 'applied', label: 'Applied' },
  { key: 'screening', label: 'Screening' },
  { key: 'interview', label: 'Interview' },
  { key: 'offer', label: 'Offer' },
  { key: 'hired', label: 'Hired' },
  { key: 'rejected', label: 'Rejected' },
];

/**
 * Conversion chain. Rejected is terminal (spec §4.2) and never part of it;
 * hired is the end of the chain, so its `rate_to_next` is empty in the CSV.
 */
export const FUNNEL_CONVERSION_CHAIN: Array<{ from: FunnelStageKey; to: FunnelStageKey }> = [
  { from: 'applied', to: 'screening' },
  { from: 'screening', to: 'interview' },
  { from: 'interview', to: 'offer' },
  { from: 'offer', to: 'hired' },
];

export interface FunnelCandidateStageFields {
  status?: string | null;
  currentStage?: string | null;
}

/** Mutually-exclusive bucket for one candidate (priority order, spec §4.2). */
export function bucketCandidateStage(candidate: FunnelCandidateStageFields): FunnelStageKey {
  const status = (candidate.status ?? '').toLowerCase();
  const stage = (candidate.currentStage ?? '').toLowerCase();

  if (status === 'rejected') return 'rejected';
  if (status === 'hired') return 'hired';
  if (status === 'offer' || stage.includes('offer')) return 'offer';
  if (status === 'interview' || stage.includes('interview')) return 'interview';
  if (status === 'screening' || stage.includes('screening')) return 'screening';
  // `applied` is the fallback: status 'applied' or anything unknown.
  return 'applied';
}

export type FunnelStageCounts = Record<FunnelStageKey, number>;

export function computeStageCounts(candidates: FunnelCandidateStageFields[]): FunnelStageCounts {
  const counts: FunnelStageCounts = {
    applied: 0,
    screening: 0,
    interview: 0,
    offer: 0,
    hired: 0,
    rejected: 0,
  };
  for (const candidate of candidates) {
    counts[bucketCandidateStage(candidate)] += 1;
  }
  return counts;
}

/** `round(next/current*1000)/10` (one decimal); denominator 0 → 0, never NaN/Infinity. */
export function conversionRate(current: number, next: number): number {
  if (!current) return 0;
  return Math.round((next / current) * 1000) / 10;
}

export interface FunnelOfferCounts {
  pending: number;
  accepted: number;
  rejected: number;
}

/** Group OfferLetter.status; statuses outside pending/accepted/rejected are omitted. */
export function computeOfferCounts(statuses: Array<string | null | undefined>): FunnelOfferCounts {
  const counts: FunnelOfferCounts = { pending: 0, accepted: 0, rejected: 0 };
  for (const status of statuses) {
    const key = (status ?? '').toLowerCase();
    if (key === 'pending' || key === 'accepted' || key === 'rejected') counts[key] += 1;
  }
  return counts;
}

export const FUNNEL_CSV_HEADER = ['key', 'label', 'count', 'rate_to_next'];

/**
 * CSV rows: six stages in fixed order (rate only where a next chain stage
 * exists), then the three offer counters. Every string cell is neutralized
 * against formula injection before PapaParse serialization (spec §4.2).
 */
export function buildFunnelCsv(
  stages: Array<{ key: string; label: string; count: number }>,
  rateToNext: Partial<Record<string, number>>,
  offers: FunnelOfferCounts
): string {
  const rows: Array<Array<string | number>> = stages.map((stage) => [
    stage.key,
    stage.label,
    stage.count,
    rateToNext[stage.key] ?? '',
  ]);
  rows.push(
    ['offer_pending', 'Offer Pending', offers.pending, ''],
    ['offer_accepted', 'Offer Accepted', offers.accepted, ''],
    ['offer_rejected', 'Offer Rejected', offers.rejected, '']
  );

  const csv = Papa.unparse({
    fields: FUNNEL_CSV_HEADER,
    data: rows.map((row) => row.map((cell) => escapeCsvFormula(cell))),
  });
  return withCsvBom(csv);
}

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Strict 'YYYY-MM-DD' calendar date (rollover like 2026-02-30 rejected). */
export function isValidDateKey(key: string): boolean {
  if (!DATE_KEY_PATTERN.test(key)) return false;
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Company timezone; null/invalid → UTC (spec §4.2, not the Asia/Kolkata default). */
export function resolveCompanyTimezone(timezone?: string | null): string {
  if (!timezone) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return timezone;
  } catch {
    return 'UTC';
  }
}

/**
 * Inclusive local day range → UTC instants: `from` 00:00:00.000 local,
 * `to` 23:59:59.999 local (start of the next local day minus 1 ms, DST-safe).
 */
export function funnelRangeToInstants(
  from?: string,
  to?: string,
  timezone = 'UTC'
): { start?: Date; end?: Date } {
  const start = from ? zonedTimeToUtc(from, 0, 0, timezone) : undefined;
  const end = to
    ? new Date(zonedTimeToUtc(addDaysToDateKey(to, 1), 0, 0, timezone).getTime() - 1)
    : undefined;
  return { start, end };
}

// GET /api/recruitment/funnel?jobOpeningId&from&to&format=json|csv
export const getFunnelReport = async (req: AuthRequest, res: Response) => {
  try {
    if (!PermissionService.hasBasicPermission(req.user, 'Recruitment', 'read')) {
      return res.status(403).json({ error: 'Access denied: No read rights for Recruitment' });
    }

    const companyId = req.user?.companyId as string | undefined;
    if (!companyId) return res.status(400).json({ error: 'User/Company not found' });

    const fromKey = typeof req.query.from === 'string' && req.query.from ? req.query.from : undefined;
    const toKey = typeof req.query.to === 'string' && req.query.to ? req.query.to : undefined;
    const jobOpeningId =
      typeof req.query.jobOpeningId === 'string' && req.query.jobOpeningId ? req.query.jobOpeningId : undefined;
    const format = req.query.format === 'csv' ? 'csv' : 'json';

    if ((fromKey && !isValidDateKey(fromKey)) || (toKey && !isValidDateKey(toKey))) {
      return res.status(400).json({ error: 'from/to must be YYYY-MM-DD' });
    }
    if (fromKey && toKey && fromKey > toKey) {
      return res.status(400).json({ error: 'from must be before to' });
    }

    if (jobOpeningId) {
      // Malformed uuid ko DB tak bhejna Prisma error deta hai; not-found hi correct answer hai.
      const jobOpening = UUID_PATTERN.test(jobOpeningId)
        ? await prisma.jobOpening.findFirst({
            where: { id: jobOpeningId, companyId },
            select: { id: true },
          })
        : null;
      if (!jobOpening) return res.status(404).json({ error: 'Job opening not found' });
    }

    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { timezone: true },
    });
    const timezone = resolveCompanyTimezone(company?.timezone);

    const { start, end } = funnelRangeToInstants(fromKey, toKey, timezone);

    const candidates = await prisma.candidate.findMany({
      where: {
        companyId,
        ...(jobOpeningId ? { jobOpeningId } : {}),
        ...(start || end
          ? {
              createdAt: {
                ...(start ? { gte: start } : {}),
                ...(end ? { lte: end } : {}),
              },
            }
          : {}),
      },
      select: { status: true, currentStage: true, offerLetter: { select: { status: true } } },
    });

    const counts = computeStageCounts(candidates);
    const stages = FUNNEL_STAGES.map(({ key, label }) => ({ key, label, count: counts[key] }));
    const conversion = FUNNEL_CONVERSION_CHAIN.map(({ from, to }) => ({
      from,
      to,
      rate: conversionRate(counts[from], counts[to]),
    }));
    const offers = computeOfferCounts(candidates.map((candidate) => candidate.offerLetter?.status));

    if (format === 'csv') {
      const rateToNext: Partial<Record<string, number>> = {};
      for (const { from, rate } of conversion) rateToNext[from] = rate;

      const csv = buildFunnelCsv(stages, rateToNext, offers);
      const filename = `recruitment-funnel_${fromKey ?? 'all'}_${toKey ?? 'all'}.csv`;
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', buildContentDisposition(filename));
      return res.send(csv);
    }

    return res.json({
      // from/to null = no range filter (CSV filename uses `all` in that case).
      range: { from: fromKey ?? null, to: toKey ?? null, timezone },
      jobOpeningId: jobOpeningId ?? null,
      total: candidates.length,
      stages,
      conversion,
      offers,
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Get funnel report error:', error);
    return res.status(500).json({ error: 'Failed to generate funnel report' });
  }
};

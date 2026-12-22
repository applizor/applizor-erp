import Papa from 'papaparse';
import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import {
  FUNNEL_CONVERSION_CHAIN,
  FUNNEL_STAGES,
  bucketCandidateStage,
  buildFunnelCsv,
  computeOfferCounts,
  computeStageCounts,
  conversionRate,
  funnelRangeToInstants,
  getFunnelReport,
  isValidDateKey,
  resolveCompanyTimezone,
} from '@/controllers/funnel.controller';

// D12-F1: recruitment funnel report (§4). Buckets are mutually exclusive by
// priority, rates are one-decimal and never NaN, CSV carries the same numbers
// as JSON, and every lookup is tenant-scoped.

jest.mock('@/prisma/client', () => ({
  __esModule: true,
  default: {
    candidate: { findMany: jest.fn() },
    company: { findUnique: jest.fn() },
    jobOpening: { findFirst: jest.fn() },
  },
}));

jest.mock('@/services/permission.service', () => ({
  PermissionService: { hasBasicPermission: jest.fn() },
}));

const mockRes = () => {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.setHeader = jest.fn();
  res.send = jest.fn().mockReturnValue(res);
  return res;
};

const USER = { id: 'user-1', companyId: 'comp-1', roles: [] };
const req = (query: any = {}, user: any = USER) => ({ user, userId: user?.id, query } as any);

const candidateRow = (overrides: any = {}) => ({
  status: 'applied',
  currentStage: 'Applied',
  offerLetter: null,
  ...overrides,
});

// 8 candidates → applied 2, screening 2, interview 1, offer 1, hired 1, rejected 1.
const MIXED_CANDIDATES = [
  candidateRow({ status: 'applied', currentStage: 'Applied' }),
  candidateRow({ status: 'active', currentStage: 'Applied' }),
  candidateRow({ status: 'screening', currentStage: null }),
  candidateRow({ status: 'active', currentStage: 'Screening' }),
  candidateRow({ status: 'interview', currentStage: null, offerLetter: { status: 'accepted' } }),
  candidateRow({ status: 'active', currentStage: 'Offer negotiation', offerLetter: { status: 'pending' } }),
  candidateRow({ status: 'hired', currentStage: 'Hired', offerLetter: { status: 'accepted' } }),
  candidateRow({ status: 'rejected', currentStage: 'Offer', offerLetter: { status: 'rejected' } }),
];

beforeEach(() => {
  (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
  (prisma.candidate.findMany as jest.Mock).mockResolvedValue([]);
  (prisma.company.findUnique as jest.Mock).mockResolvedValue({ timezone: 'Asia/Kolkata' });
  (prisma.jobOpening.findFirst as jest.Mock).mockResolvedValue({ id: 'job-1' });
});

// ---------------------------------------------------------------------------
// Bucketing (mutually exclusive, priority locked)
// ---------------------------------------------------------------------------

describe('bucketCandidateStage', () => {
  it('rejected sabse pehle: status rejected stage text ko haraata hai', () => {
    expect(bucketCandidateStage({ status: 'rejected', currentStage: 'Offer' })).toBe('rejected');
    expect(bucketCandidateStage({ status: 'REJECTED', currentStage: 'Hired' })).toBe('rejected');
  });

  it('hired dusre number par: stage text interview ho tab bhi hired', () => {
    expect(bucketCandidateStage({ status: 'hired', currentStage: 'Interview' })).toBe('hired');
    expect(bucketCandidateStage({ status: 'Hired', currentStage: null })).toBe('hired');
  });

  it('offer status ya stage text se (case-insensitive contains)', () => {
    expect(bucketCandidateStage({ status: 'offer', currentStage: null })).toBe('offer');
    expect(bucketCandidateStage({ status: 'active', currentStage: 'Offer Sent' })).toBe('offer');
    expect(bucketCandidateStage({ status: 'active', currentStage: 'OFFER' })).toBe('offer');
  });

  it('interview status ya stage text se', () => {
    expect(bucketCandidateStage({ status: 'interview', currentStage: null })).toBe('interview');
    expect(bucketCandidateStage({ status: 'active', currentStage: 'Technical Interview' })).toBe('interview');
  });

  it('screening status ya stage text se', () => {
    expect(bucketCandidateStage({ status: 'screening', currentStage: null })).toBe('screening');
    expect(bucketCandidateStage({ status: 'active', currentStage: 'Screening Round 2' })).toBe('screening');
  });

  it('applied fallback: status applied, active+unknown stage, ya null fields', () => {
    expect(bucketCandidateStage({ status: 'applied', currentStage: 'Applied' })).toBe('applied');
    expect(bucketCandidateStage({ status: 'active', currentStage: 'Something else' })).toBe('applied');
    expect(bucketCandidateStage({ status: null, currentStage: null })).toBe('applied');
    expect(bucketCandidateStage({})).toBe('applied');
  });
});

describe('computeStageCounts', () => {
  it('har candidate exactly ek bucket me: counts ka sum = total (no double counting)', () => {
    const counts = computeStageCounts(MIXED_CANDIDATES);
    expect(counts).toEqual({
      applied: 2,
      screening: 2,
      interview: 1,
      offer: 1,
      hired: 1,
      rejected: 1,
    });
    const sum = Object.values(counts).reduce((a, b) => a + b, 0);
    expect(sum).toBe(MIXED_CANDIDATES.length);
  });

  it('empty input par saare zeros', () => {
    expect(computeStageCounts([])).toEqual({
      applied: 0,
      screening: 0,
      interview: 0,
      offer: 0,
      hired: 0,
      rejected: 0,
    });
  });
});

// ---------------------------------------------------------------------------
// Rates + offers
// ---------------------------------------------------------------------------

describe('conversionRate', () => {
  it('round(next/current*1000)/10: ek decimal, spec example values', () => {
    expect(conversionRate(120, 60)).toBe(50);
    expect(conversionRate(60, 40)).toBe(66.7);
    expect(conversionRate(40, 15)).toBe(37.5);
    expect(conversionRate(15, 10)).toBe(66.7);
  });

  it('denominator 0 par 0 (NaN/Infinity kabhi nahi)', () => {
    expect(conversionRate(0, 5)).toBe(0);
    expect(conversionRate(0, 0)).toBe(0);
  });

  it('numerator 0 par 0', () => {
    expect(conversionRate(7, 0)).toBe(0);
  });
});

describe('computeOfferCounts', () => {
  it('pending/accepted/rejected group; baaki statuses omit', () => {
    expect(
      computeOfferCounts(['pending', 'accepted', 'ACCEPTED', 'rejected', 'expired', 'declined', null, undefined])
    ).toEqual({ pending: 1, accepted: 2, rejected: 1 });
  });

  it('empty input par zero-filled shape', () => {
    expect(computeOfferCounts([])).toEqual({ pending: 0, accepted: 0, rejected: 0 });
  });
});

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

describe('buildFunnelCsv', () => {
  const stages = FUNNEL_STAGES.map(({ key, label }) => ({
    key,
    label,
    count: { applied: 120, screening: 60, interview: 40, offer: 15, hired: 10, rejected: 35 }[key] as number,
  }));
  const rates = { applied: 50, screening: 66.7, interview: 37.5, offer: 66.7 };
  const offers = { pending: 3, accepted: 8, rejected: 4 };

  const parse = (csv: string) => Papa.parse(csv.slice(1)).data as string[][];

  it('BOM + fixed header + 6 stage rows + 3 offer rows', () => {
    const csv = buildFunnelCsv(stages, rates, offers);
    expect(csv.startsWith('\uFEFF')).toBe(true);

    const rows = parse(csv);
    expect(rows[0]).toEqual(['key', 'label', 'count', 'rate_to_next']);
    expect(rows).toHaveLength(10);

    expect(rows[1]).toEqual(['applied', 'Applied', '120', '50']);
    expect(rows[2]).toEqual(['screening', 'Screening', '60', '66.7']);
    expect(rows[3]).toEqual(['interview', 'Interview', '40', '37.5']);
    expect(rows[4]).toEqual(['offer', 'Offer', '15', '66.7']);
    // hired chain ka end hai, rejected terminal: dono ki rate empty.
    expect(rows[5]).toEqual(['hired', 'Hired', '10', '']);
    expect(rows[6]).toEqual(['rejected', 'Rejected', '35', '']);

    expect(rows[7]).toEqual(['offer_pending', 'Offer Pending', '3', '']);
    expect(rows[8]).toEqual(['offer_accepted', 'Offer Accepted', '8', '']);
    expect(rows[9]).toEqual(['offer_rejected', 'Offer Rejected', '4', '']);
  });

  it('zero-state bhi valid CSV deta hai: header + zero counts', () => {
    const zeroStages = FUNNEL_STAGES.map(({ key, label }) => ({ key, label, count: 0 }));
    const rows = parse(buildFunnelCsv(zeroStages, {}, { pending: 0, accepted: 0, rejected: 0 }));
    expect(rows).toHaveLength(10);
    expect(rows.slice(1).every((row) => row[2] === '0' && row[3] === '')).toBe(true);
  });

  it('formula injection neutralized (string cell)', () => {
    const csv = buildFunnelCsv([{ key: 'applied', label: '=SUM(A1:A2)', count: 1 }], {}, {
      pending: 0,
      accepted: 0,
      rejected: 0,
    });
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).not.toMatch(/(^|,)="?=SUM/m);
  });
});

// ---------------------------------------------------------------------------
// Date keys, timezone, range bounds
// ---------------------------------------------------------------------------

describe('isValidDateKey', () => {
  it('sirf real YYYY-MM-DD calendar dates', () => {
    expect(isValidDateKey('2026-12-20')).toBe(true);
    expect(isValidDateKey('2026-02-30')).toBe(false); // rollover reject
    expect(isValidDateKey('2026-13-01')).toBe(false);
    expect(isValidDateKey('20-12-2026')).toBe(false);
    expect(isValidDateKey('2026-1-1')).toBe(false);
  });
});

describe('resolveCompanyTimezone', () => {
  it('valid timezone wahi rehta hai; null/invalid par UTC (Asia/Kolkata fallback nahi)', () => {
    expect(resolveCompanyTimezone('Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(resolveCompanyTimezone('America/New_York')).toBe('America/New_York');
    expect(resolveCompanyTimezone(null)).toBe('UTC');
    expect(resolveCompanyTimezone(undefined)).toBe('UTC');
    expect(resolveCompanyTimezone('Not/AZone')).toBe('UTC');
  });
});

describe('funnelRangeToInstants', () => {
  it('UTC me from 00:00:00.000 aur to 23:59:59.999 (inclusive day range)', () => {
    const { start, end } = funnelRangeToInstants('2026-11-20', '2026-12-20', 'UTC');
    expect(start?.toISOString()).toBe('2026-11-20T00:00:00.000Z');
    expect(end?.toISOString()).toBe('2026-12-20T23:59:59.999Z');
  });

  it('company timezone me local din ke bounds UTC instants me convert hote hain', () => {
    const { start, end } = funnelRangeToInstants('2026-11-20', '2026-12-20', 'Asia/Kolkata');
    expect(start?.toISOString()).toBe('2026-11-19T18:30:00.000Z');
    expect(end?.toISOString()).toBe('2026-12-20T18:29:59.999Z');
  });

  it('missing from/to par undefined bounds (no filter)', () => {
    expect(funnelRangeToInstants(undefined, undefined, 'UTC')).toEqual({ start: undefined, end: undefined });
  });
});

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

describe('getFunnelReport', () => {
  it('Recruitment/read permission nahi → 403 exact message, koi query nahi', async () => {
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
    const res = mockRes();

    await getFunnelReport(req(), res);

    expect(PermissionService.hasBasicPermission).toHaveBeenCalledWith(USER, 'Recruitment', 'read');
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: 'Access denied: No read rights for Recruitment' });
    expect(prisma.candidate.findMany).not.toHaveBeenCalled();
  });

  it('companyId na ho → 400 User/Company not found', async () => {
    const res = mockRes();
    await getFunnelReport(req({}, { id: 'u', roles: [] }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'User/Company not found' });
  });

  it('bad date → 400 from/to must be YYYY-MM-DD', async () => {
    const res = mockRes();
    await getFunnelReport(req({ from: '2026/11/20' }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'from/to must be YYYY-MM-DD' });
    expect(prisma.candidate.findMany).not.toHaveBeenCalled();
  });

  it('from > to → 400 from must be before to', async () => {
    const res = mockRes();
    await getFunnelReport(req({ from: '2026-12-21', to: '2026-12-20' }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'from must be before to' });
  });

  it('job opening dusri company ka / missing → 404 Job opening not found', async () => {
    (prisma.jobOpening.findFirst as jest.Mock).mockResolvedValue(null);
    const res = mockRes();
    const jobId = '11111111-1111-4111-8111-111111111111';

    await getFunnelReport(req({ jobOpeningId: jobId }), res);

    expect(prisma.jobOpening.findFirst).toHaveBeenCalledWith({
      where: { id: jobId, companyId: 'comp-1' },
      select: { id: true },
    });
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Job opening not found' });
  });

  it('malformed uuid DB tak nahi jata → 404', async () => {
    const res = mockRes();
    await getFunnelReport(req({ jobOpeningId: 'not-a-uuid' }), res);
    expect(prisma.jobOpening.findFirst).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Job opening not found' });
  });

  it('happy path JSON: range, total, stages sum, conversion chain, offers', async () => {
    (prisma.candidate.findMany as jest.Mock).mockResolvedValue(MIXED_CANDIDATES);
    const res = mockRes();

    await getFunnelReport(req({ from: '2026-11-20', to: '2026-12-20' }), res);

    const body = res.json.mock.calls[0][0];
    expect(body.range).toEqual({ from: '2026-11-20', to: '2026-12-20', timezone: 'Asia/Kolkata' });
    expect(body.jobOpeningId).toBeNull();
    expect(body.total).toBe(8);
    expect(body.stages).toEqual([
      { key: 'applied', label: 'Applied', count: 2 },
      { key: 'screening', label: 'Screening', count: 2 },
      { key: 'interview', label: 'Interview', count: 1 },
      { key: 'offer', label: 'Offer', count: 1 },
      { key: 'hired', label: 'Hired', count: 1 },
      { key: 'rejected', label: 'Rejected', count: 1 },
    ]);
    expect(body.stages.reduce((sum: number, s: any) => sum + s.count, 0)).toBe(body.total);
    expect(body.conversion).toEqual([
      { from: 'applied', to: 'screening', rate: 100 },
      { from: 'screening', to: 'interview', rate: 50 },
      { from: 'interview', to: 'offer', rate: 100 },
      { from: 'offer', to: 'hired', rate: 100 },
    ]);
    expect(body.conversion.map((c: any) => c.from)).toEqual(
      FUNNEL_CONVERSION_CHAIN.map((c) => c.from)
    );
    expect(body.offers).toEqual({ pending: 1, accepted: 2, rejected: 1 });
    expect(new Date(body.generatedAt).toISOString()).toBe(body.generatedAt);
  });

  it('zero-state: total 0, saare counts/rates 0, offers zeros', async () => {
    const res = mockRes();
    await getFunnelReport(req(), res);

    const body = res.json.mock.calls[0][0];
    expect(body.range).toEqual({ from: null, to: null, timezone: 'Asia/Kolkata' });
    expect(body.total).toBe(0);
    expect(body.stages.every((s: any) => s.count === 0)).toBe(true);
    expect(body.conversion.every((c: any) => c.rate === 0)).toBe(true);
    expect(body.offers).toEqual({ pending: 0, accepted: 0, rejected: 0 });
  });

  it('tenant filter + company-timezone date bounds + job filter query me jaate hain', async () => {
    const jobId = '22222222-2222-4222-8222-222222222222';
    const res = mockRes();

    await getFunnelReport(req({ from: '2026-11-20', to: '2026-12-20', jobOpeningId: jobId }), res);

    expect(prisma.candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          companyId: 'comp-1',
          jobOpeningId: jobId,
          createdAt: {
            gte: new Date('2026-11-19T18:30:00.000Z'),
            lte: new Date('2026-12-20T18:29:59.999Z'),
          },
        },
      })
    );
    expect(res.json.mock.calls[0][0].jobOpeningId).toBe(jobId);
  });

  it('CSV: text/csv + filename, BOM, aur wahi numbers jo JSON deta hai', async () => {
    (prisma.candidate.findMany as jest.Mock).mockResolvedValue(MIXED_CANDIDATES);

    const jsonRes = mockRes();
    await getFunnelReport(req({ from: '2026-11-20', to: '2026-12-20' }), jsonRes);
    const jsonBody = jsonRes.json.mock.calls[0][0];

    const csvRes = mockRes();
    await getFunnelReport(req({ from: '2026-11-20', to: '2026-12-20', format: 'csv' }), csvRes);

    expect(csvRes.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv');
    const disposition = csvRes.setHeader.mock.calls.find((c: any[]) => c[0] === 'Content-Disposition')[1];
    expect(disposition).toContain('recruitment-funnel_2026-11-20_2026-12-20.csv');

    const csv: string = csvRes.send.mock.calls[0][0];
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const rows = Papa.parse(csv.slice(1)).data as string[][];
    expect(rows[0]).toEqual(['key', 'label', 'count', 'rate_to_next']);

    // Stages: same counts + rates as JSON.
    for (const stage of jsonBody.stages) {
      const row = rows.find((r) => r[0] === stage.key)!;
      expect(Number(row[2])).toBe(stage.count);
      const conversion = jsonBody.conversion.find((c: any) => c.from === stage.key);
      expect(row[3]).toBe(conversion ? String(conversion.rate) : '');
    }

    // Offers: same counts as JSON.
    expect(rows.find((r) => r[0] === 'offer_pending')![2]).toBe(String(jsonBody.offers.pending));
    expect(rows.find((r) => r[0] === 'offer_accepted')![2]).toBe(String(jsonBody.offers.accepted));
    expect(rows.find((r) => r[0] === 'offer_rejected')![2]).toBe(String(jsonBody.offers.rejected));
    expect(prisma.candidate.findMany).toHaveBeenCalledTimes(2);
  });

  it('CSV filename bina range ke all_all hota hai', async () => {
    const res = mockRes();
    await getFunnelReport(req({ format: 'csv' }), res);
    const disposition = res.setHeader.mock.calls.find((c: any[]) => c[0] === 'Content-Disposition')[1];
    expect(disposition).toContain('recruitment-funnel_all_all.csv');
  });
});

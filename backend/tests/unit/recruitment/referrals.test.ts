import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import {
  CANDIDATE_REFERRAL_SELECT,
  createReferral,
  deleteReferral,
  getReferrals,
  isRewardStatus,
  parseRewardAmount,
  updateReferral,
  validateRewardTransition,
} from '@/controllers/referral.controller';
import {
  createCandidate,
  createPublicCandidate,
  getCandidateById,
  getCandidates,
  issueCaptchaChallenge,
} from '@/controllers/candidate.controller';

// D12-R1: recruitment referrals (§6.2). Covers the reward state machine,
// tenant-scoped lookups, duplicate mapping (pre-check + P2002), pagination,
// candidate create hook, candidate list/get shape and the public-apply
// whitelist. Prisma is mocked; these are unit tests (no Postgres).

jest.mock('@/prisma/client', () => {
  const instance: any = {
    candidate: { findFirst: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn() },
    referral: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    employee: { findFirst: jest.fn() },
    user: { findUnique: jest.fn() },
    jobOpening: { findFirst: jest.fn() },
  };
  instance.$transaction = jest.fn(async (arg: any) =>
    typeof arg === 'function' ? arg(instance) : Promise.all(arg)
  );
  return { __esModule: true, default: instance, __instance: instance };
});

jest.mock('@/services/permission.service', () => ({
  PermissionService: { hasBasicPermission: jest.fn() },
}));

jest.mock('@/services/recruitment.service', () => ({
  RecruitmentService: { parseResume: jest.fn(), getMatchScore: jest.fn() },
}));

const p: any = prisma;
const permission = PermissionService.hasBasicPermission as jest.Mock;

const USER = { id: 'user-1', companyId: 'comp-1', roles: [] };

const mockRes = () => {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

const req = (overrides: any = {}) =>
  ({
    params: {},
    body: {},
    query: {},
    user: USER,
    userId: USER.id,
    ...overrides,
  } as any);

beforeEach(() => {
  permission.mockReturnValue(true);

  // jest config resetMocks wipes the factory implementation, isliye har test me re-arm.
  p.$transaction.mockImplementation(async (arg: any) =>
    typeof arg === 'function' ? arg(p) : Promise.all(arg)
  );

  p.candidate.findFirst.mockResolvedValue(null);
  p.candidate.findMany.mockResolvedValue([]);
  p.candidate.findUnique.mockResolvedValue(null);
  p.candidate.create.mockImplementation(async ({ data }: any) => ({ id: 'cand-new', ...data }));

  p.referral.findFirst.mockResolvedValue(null);
  p.referral.findMany.mockResolvedValue([]);
  p.referral.count.mockResolvedValue(0);
  p.referral.create.mockImplementation(async ({ data }: any) => ({ id: 'ref-1', ...data }));
  p.referral.update.mockImplementation(async ({ data }: any) => ({ id: 'ref-1', ...data }));
  p.referral.delete.mockResolvedValue({ id: 'ref-1' });

  p.employee.findFirst.mockResolvedValue(null);
  p.user.findUnique.mockResolvedValue({ id: USER.id, companyId: USER.companyId });
  p.jobOpening.findFirst.mockResolvedValue(null);
});

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

describe('parseRewardAmount', () => {
  it('undefined untouched, null clears', () => {
    expect(parseRewardAmount(undefined)).toEqual({ ok: true, value: undefined });
    expect(parseRewardAmount(null)).toEqual({ ok: true, value: null });
  });

  it('number aur decimal string accept (zero bhi)', () => {
    expect(parseRewardAmount(5000)).toEqual({ ok: true, value: 5000 });
    expect(parseRewardAmount('5000.50')).toEqual({ ok: true, value: 5000.5 });
    expect(parseRewardAmount(0)).toEqual({ ok: true, value: 0 });
    expect(parseRewardAmount('0')).toEqual({ ok: true, value: 0 });
  });

  it('negative, NaN, Infinity, garbage reject', () => {
    for (const input of [-1, '-5', NaN, Infinity, -Infinity, 'abc', '', '  ', '1e3', true, {}, []]) {
      expect(parseRewardAmount(input)).toEqual({ ok: false });
    }
  });
});

describe('isRewardStatus', () => {
  it('sirf pending|eligible|paid|void', () => {
    for (const status of ['pending', 'eligible', 'paid', 'void']) expect(isRewardStatus(status)).toBe(true);
    for (const status of ['done', 'PENDING', '', null, undefined, 1]) expect(isRewardStatus(status)).toBe(false);
  });
});

describe('validateRewardTransition (state machine)', () => {
  it('same status no-op (har status)', () => {
    for (const status of ['pending', 'eligible', 'paid', 'void']) {
      expect(validateRewardTransition(status, status, 'applied', null)).toEqual({ ok: true });
    }
  });

  it('pending → eligible sirf hired candidate par (case-insensitive)', () => {
    expect(validateRewardTransition('pending', 'eligible', 'interview', null)).toEqual({
      ok: false,
      error: 'Referral can become eligible only after the candidate is hired',
    });
    expect(validateRewardTransition('pending', 'eligible', 'Hired', null)).toEqual({ ok: true });
    expect(validateRewardTransition('pending', 'eligible', null, null)).toEqual({
      ok: false,
      error: 'Referral can become eligible only after the candidate is hired',
    });
  });

  it('eligible → paid sirf positive amount par', () => {
    expect(validateRewardTransition('eligible', 'paid', 'hired', null)).toEqual({
      ok: false,
      error: 'rewardAmount is required before marking paid',
    });
    expect(validateRewardTransition('eligible', 'paid', 'hired', 0)).toEqual({
      ok: false,
      error: 'rewardAmount is required before marking paid',
    });
    expect(validateRewardTransition('eligible', 'paid', 'hired', 5000)).toEqual({ ok: true });
  });

  it('pending|eligible → void allowed', () => {
    expect(validateRewardTransition('pending', 'void', 'applied', null)).toEqual({ ok: true });
    expect(validateRewardTransition('eligible', 'void', 'hired', 100)).toEqual({ ok: true });
  });

  it('paid/void terminal: koi aur status nahi', () => {
    expect(validateRewardTransition('paid', 'eligible', 'hired', 100)).toEqual({
      ok: false,
      error: 'Referral reward is already paid',
    });
    expect(validateRewardTransition('void', 'pending', 'hired', 100)).toEqual({
      ok: false,
      error: 'Referral reward is already void',
    });
  });

  it('backward / skip transitions reject', () => {
    expect(validateRewardTransition('eligible', 'pending', 'hired', 100)).toEqual({
      ok: false,
      error: 'Invalid reward status transition',
    });
    expect(validateRewardTransition('pending', 'paid', 'hired', 100)).toEqual({
      ok: false,
      error: 'Invalid reward status transition',
    });
  });
});

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

describe('referral permissions', () => {
  it('create: Recruitment/update required, exact 403 message, koi lookup nahi', async () => {
    permission.mockReturnValue(false);
    const res = mockRes();

    await createReferral(req({ params: { candidateId: 'cand-1' }, body: { referringEmployeeId: 'emp-1' } }), res);

    expect(permission).toHaveBeenCalledWith(USER, 'Recruitment', 'update');
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: 'Access denied: No update rights for Recruitment' });
    expect(p.candidate.findFirst).not.toHaveBeenCalled();
  });

  it('list: Recruitment/read required', async () => {
    permission.mockReturnValue(false);
    const res = mockRes();

    await getReferrals(req(), res);

    expect(permission).toHaveBeenCalledWith(USER, 'Recruitment', 'read');
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: 'Access denied: No read rights for Recruitment' });
    expect(p.referral.findMany).not.toHaveBeenCalled();
  });

  it('update: Recruitment/update required', async () => {
    permission.mockReturnValue(false);
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' } }), res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: 'Access denied: No update rights for Recruitment' });
    expect(p.referral.findFirst).not.toHaveBeenCalled();
  });

  it('delete: Recruitment/delete required', async () => {
    permission.mockReturnValue(false);
    const res = mockRes();

    await deleteReferral(req({ params: { id: 'ref-1' } }), res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: 'Access denied: No delete rights for Recruitment' });
    expect(p.referral.delete).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// POST /candidates/:candidateId/referral
// ---------------------------------------------------------------------------

describe('createReferral', () => {
  it('cross-tenant / missing candidate → 404, employee lookup nahi', async () => {
    const res = mockRes();

    await createReferral(req({ params: { candidateId: 'cand-x' }, body: { referringEmployeeId: 'emp-1' } }), res);

    expect(p.candidate.findFirst).toHaveBeenCalledWith({
      where: { id: 'cand-x', companyId: 'comp-1' },
      select: { id: true },
    });
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Candidate not found' });
    expect(p.employee.findFirst).not.toHaveBeenCalled();
  });

  it('dusri company ka employee → 404 Referring employee not found', async () => {
    p.candidate.findFirst.mockResolvedValue({ id: 'cand-1' });
    p.employee.findFirst.mockResolvedValue(null);
    const res = mockRes();

    await createReferral(req({ params: { candidateId: 'cand-1' }, body: { referringEmployeeId: 'emp-other' } }), res);

    expect(p.employee.findFirst).toHaveBeenCalledWith({
      where: { id: 'emp-other', companyId: 'comp-1' },
      select: { id: true },
    });
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Referring employee not found' });
    expect(p.referral.create).not.toHaveBeenCalled();
  });

  it('missing referringEmployeeId bhi 404 (koi id leak nahi)', async () => {
    p.candidate.findFirst.mockResolvedValue({ id: 'cand-1' });
    const res = mockRes();

    await createReferral(req({ params: { candidateId: 'cand-1' }, body: {} }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Referring employee not found' });
  });

  it('invalid rewardAmount → 400, koi lookup nahi', async () => {
    const res = mockRes();

    await createReferral(req({ params: { candidateId: 'cand-1' }, body: { referringEmployeeId: 'emp-1', rewardAmount: -5 } }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'rewardAmount must be a non-negative number' });
    expect(p.candidate.findFirst).not.toHaveBeenCalled();
  });

  it('duplicate referral → 409 Candidate already has a referral', async () => {
    p.candidate.findFirst.mockResolvedValue({ id: 'cand-1' });
    p.employee.findFirst.mockResolvedValue({ id: 'emp-1' });
    p.referral.findFirst.mockResolvedValue({ id: 'ref-existing' });
    const res = mockRes();

    await createReferral(req({ params: { candidateId: 'cand-1' }, body: { referringEmployeeId: 'emp-1' } }), res);

    expect(p.referral.findFirst).toHaveBeenCalledWith({
      where: { candidateId: 'cand-1', companyId: 'comp-1' },
      select: { id: true },
    });
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: 'Candidate already has a referral' });
    expect(p.referral.create).not.toHaveBeenCalled();
  });

  it('concurrent duplicate (P2002) bhi 409 me map hota hai', async () => {
    p.candidate.findFirst.mockResolvedValue({ id: 'cand-1' });
    p.employee.findFirst.mockResolvedValue({ id: 'emp-1' });
    p.referral.create.mockRejectedValue({ code: 'P2002' });
    const res = mockRes();

    await createReferral(req({ params: { candidateId: 'cand-1' }, body: { referringEmployeeId: 'emp-1' } }), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: 'Candidate already has a referral' });
  });

  it('happy path: tenant-scoped create, amount string number ban jata hai, 201', async () => {
    p.candidate.findFirst.mockResolvedValue({ id: 'cand-1' });
    p.employee.findFirst.mockResolvedValue({ id: 'emp-1' });
    const res = mockRes();

    await createReferral(
      req({ params: { candidateId: 'cand-1' }, body: { referringEmployeeId: 'emp-1', rewardAmount: '5000.50', notes: 'walk-in' } }),
      res
    );

    expect(p.referral.create).toHaveBeenCalledWith({
      data: {
        companyId: 'comp-1',
        candidateId: 'cand-1',
        referringEmployeeId: 'emp-1',
        rewardAmount: 5000.5,
        notes: 'walk-in',
      },
    });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 'ref-1' }));
  });

  it('amount/notes optional: defaults null', async () => {
    p.candidate.findFirst.mockResolvedValue({ id: 'cand-1' });
    p.employee.findFirst.mockResolvedValue({ id: 'emp-1' });
    const res = mockRes();

    await createReferral(req({ params: { candidateId: 'cand-1' }, body: { referringEmployeeId: 'emp-1' } }), res);

    expect(p.referral.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ rewardAmount: null, notes: null }),
    });
  });
});

// ---------------------------------------------------------------------------
// GET /referrals
// ---------------------------------------------------------------------------

describe('getReferrals', () => {
  it('default pagination page 1 / limit 20', async () => {
    const res = mockRes();

    await getReferrals(req(), res);

    expect(p.referral.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: 'comp-1' }, skip: 0, take: 20 })
    );
    expect(res.json).toHaveBeenCalledWith({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 });
  });

  it('invalid limit (0, 101, abc, 1.5) → 400 Invalid limit', async () => {
    for (const limit of ['0', '101', 'abc', '1.5', '-1']) {
      const res = mockRes();
      await getReferrals(req({ query: { limit } }), res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'Invalid limit' });
      expect(p.referral.findMany).not.toHaveBeenCalled();
    }
  });

  it('invalid page → 400 Invalid page', async () => {
    const res = mockRes();
    await getReferrals(req({ query: { page: '0' } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid page' });
  });

  it('filters + pagination + totalPages', async () => {
    p.referral.count.mockResolvedValue(42);
    p.referral.findMany.mockResolvedValue([{ id: 'ref-1' }]);
    const res = mockRes();

    await getReferrals(
      req({ query: { rewardStatus: 'paid', employeeId: 'emp-1', candidateStatus: 'hired', page: '2', limit: '10' } }),
      res
    );

    expect(p.referral.count).toHaveBeenCalledWith({
      where: {
        companyId: 'comp-1',
        rewardStatus: 'paid',
        referringEmployeeId: 'emp-1',
        candidate: { status: 'hired' },
      },
    });
    expect(p.referral.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'comp-1' }),
        skip: 10,
        take: 10,
      })
    );
    expect(res.json).toHaveBeenCalledWith({
      data: [{ id: 'ref-1' }],
      total: 42,
      page: 2,
      limit: 10,
      totalPages: 5,
    });
  });

  it('limit max 100 accepted', async () => {
    const res = mockRes();
    await getReferrals(req({ query: { limit: '100' } }), res);
    expect(p.referral.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100 }));
  });
});

// ---------------------------------------------------------------------------
// PUT /referrals/:id
// ---------------------------------------------------------------------------

describe('updateReferral', () => {
  const referralRow = (overrides: any = {}) => ({
    id: 'ref-1',
    companyId: 'comp-1',
    candidateId: 'cand-1',
    referringEmployeeId: 'emp-1',
    rewardAmount: null,
    rewardStatus: 'pending',
    notes: null,
    candidate: { status: 'applied' },
    ...overrides,
  });

  it('cross-tenant / missing → 404 Referral not found', async () => {
    p.referral.findFirst.mockResolvedValue(null);
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-x' }, body: { rewardStatus: 'void' } }), res);

    expect(p.referral.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'ref-x', companyId: 'comp-1' } })
    );
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Referral not found' });
  });

  it('invalid rewardAmount → 400', async () => {
    p.referral.findFirst.mockResolvedValue(referralRow());
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { rewardAmount: 'abc' } }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'rewardAmount must be a non-negative number' });
    expect(p.referral.update).not.toHaveBeenCalled();
  });

  it('invalid rewardStatus → 400', async () => {
    p.referral.findFirst.mockResolvedValue(referralRow());
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { rewardStatus: 'done' } }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid rewardStatus' });
  });

  it('pending → eligible bina hired candidate: 409 exact message', async () => {
    p.referral.findFirst.mockResolvedValue(referralRow({ candidate: { status: 'interview' } }));
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { rewardStatus: 'eligible' } }), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: 'Referral can become eligible only after the candidate is hired' });
    expect(p.referral.update).not.toHaveBeenCalled();
  });

  it('pending → eligible hired candidate par 200', async () => {
    p.referral.findFirst.mockResolvedValue(referralRow({ candidate: { status: 'Hired' } }));
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { rewardStatus: 'eligible' } }), res);

    expect(p.referral.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'ref-1' }, data: { rewardStatus: 'eligible' } })
    );
    expect(res.json).toHaveBeenCalled();
  });

  it('eligible → paid bina amount: 409 exact message', async () => {
    p.referral.findFirst.mockResolvedValue(referralRow({ rewardStatus: 'eligible', candidate: { status: 'hired' } }));
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { rewardStatus: 'paid' } }), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: 'rewardAmount is required before marking paid' });
  });

  it('eligible → paid existing amount ke saath 200', async () => {
    p.referral.findFirst.mockResolvedValue(
      referralRow({ rewardStatus: 'eligible', rewardAmount: '1500.00', candidate: { status: 'hired' } })
    );
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { rewardStatus: 'paid' } }), res);

    expect(p.referral.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { rewardStatus: 'paid' } })
    );
    expect(res.json).toHaveBeenCalled();
  });

  it('eligible → paid same request me amount set ho to 200', async () => {
    p.referral.findFirst.mockResolvedValue(referralRow({ rewardStatus: 'eligible', candidate: { status: 'hired' } }));
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { rewardStatus: 'paid', rewardAmount: 500 } }), res);

    expect(p.referral.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { rewardAmount: 500, rewardStatus: 'paid' } })
    );
  });

  it('pending → void allowed', async () => {
    p.referral.findFirst.mockResolvedValue(referralRow());
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { rewardStatus: 'void' } }), res);

    expect(p.referral.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { rewardStatus: 'void' } })
    );
  });

  it('paid terminal: status change 409', async () => {
    p.referral.findFirst.mockResolvedValue(referralRow({ rewardStatus: 'paid', rewardAmount: '100.00' }));
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { rewardStatus: 'eligible' } }), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: 'Referral reward is already paid' });
  });

  it('paid par amount edit bhi 409 (terminal)', async () => {
    p.referral.findFirst.mockResolvedValue(referralRow({ rewardStatus: 'paid', rewardAmount: '100.00' }));
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { rewardAmount: 200 } }), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: 'Referral reward is already paid' });
    expect(p.referral.update).not.toHaveBeenCalled();
  });

  it('void terminal: 409 Referral reward is already void', async () => {
    p.referral.findFirst.mockResolvedValue(referralRow({ rewardStatus: 'void' }));
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { rewardStatus: 'pending' } }), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: 'Referral reward is already void' });
  });

  it('same status no-op 200', async () => {
    p.referral.findFirst.mockResolvedValue(referralRow({ rewardStatus: 'paid', rewardAmount: '100.00' }));
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { rewardStatus: 'paid' } }), res);

    expect(res.status).not.toHaveBeenCalledWith(409);
    expect(p.referral.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { rewardStatus: 'paid' } })
    );
  });

  it('notes edit allowed even on paid (sirf status/amount terminal)', async () => {
    p.referral.findFirst.mockResolvedValue(referralRow({ rewardStatus: 'paid', rewardAmount: '100.00' }));
    const res = mockRes();

    await updateReferral(req({ params: { id: 'ref-1' }, body: { notes: 'paid via payroll' } }), res);

    expect(p.referral.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { notes: 'paid via payroll' } })
    );
  });
});

// ---------------------------------------------------------------------------
// DELETE /referrals/:id
// ---------------------------------------------------------------------------

describe('deleteReferral', () => {
  it('cross-tenant / missing → 404, delete nahi', async () => {
    p.referral.findFirst.mockResolvedValue(null);
    const res = mockRes();

    await deleteReferral(req({ params: { id: 'ref-x' } }), res);

    expect(p.referral.findFirst).toHaveBeenCalledWith({
      where: { id: 'ref-x', companyId: 'comp-1' },
      select: { id: true },
    });
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Referral not found' });
    expect(p.referral.delete).not.toHaveBeenCalled();
  });

  it('success → 200 message', async () => {
    p.referral.findFirst.mockResolvedValue({ id: 'ref-1' });
    const res = mockRes();

    await deleteReferral(req({ params: { id: 'ref-1' } }), res);

    expect(p.referral.delete).toHaveBeenCalledWith({ where: { id: 'ref-1' } });
    expect(res.json).toHaveBeenCalledWith({ message: 'Referral deleted successfully' });
  });
});

// ---------------------------------------------------------------------------
// Candidate integration
// ---------------------------------------------------------------------------

describe('candidate create hook', () => {
  it('referringEmployeeId ke saath: employee company-scoped + candidate/referral ek transaction me', async () => {
    p.employee.findFirst.mockResolvedValue({ id: 'emp-1' });
    const res = mockRes();

    await createCandidate(
      req({ body: { firstName: 'A', lastName: 'B', email: 'a@x.com', referringEmployeeId: 'emp-1' } }),
      res
    );

    expect(p.employee.findFirst).toHaveBeenCalledWith({
      where: { id: 'emp-1', companyId: 'comp-1' },
      select: { id: true },
    });
    expect(p.$transaction).toHaveBeenCalled();
    expect(p.candidate.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ companyId: 'comp-1' }),
    });
    expect(p.referral.create).toHaveBeenCalledWith({
      data: { companyId: 'comp-1', candidateId: 'cand-new', referringEmployeeId: 'emp-1' },
    });
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('referringEmployeeId ke bina: koi transaction / referral nahi', async () => {
    const res = mockRes();

    await createCandidate(req({ body: { firstName: 'A', lastName: 'B', email: 'a@x.com' } }), res);

    expect(p.$transaction).not.toHaveBeenCalled();
    expect(p.referral.create).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('dusri company ka employee → 404, candidate create nahi', async () => {
    p.employee.findFirst.mockResolvedValue(null);
    const res = mockRes();

    await createCandidate(
      req({ body: { firstName: 'A', lastName: 'B', email: 'a@x.com', referringEmployeeId: 'emp-other' } }),
      res
    );

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Referring employee not found' });
    expect(p.candidate.create).not.toHaveBeenCalled();
    expect(p.$transaction).not.toHaveBeenCalled();
  });
});

describe('candidate list/get referral shape', () => {
  it('getCandidates include referral select (exact §6.2 shape)', async () => {
    const res = mockRes();

    await getCandidates(req(), res);

    expect(p.candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: 'comp-1' },
        include: {
          jobOpening: { select: { title: true } },
          referral: { select: CANDIDATE_REFERRAL_SELECT },
        },
      })
    );
  });

  it('getCandidateById include referral select', async () => {
    p.candidate.findFirst.mockResolvedValue({ id: 'cand-1' });
    const res = mockRes();

    await getCandidateById(req({ params: { id: 'cand-1' } }), res);

    expect(p.candidate.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cand-1', companyId: 'comp-1' },
        include: expect.objectContaining({
          referral: { select: CANDIDATE_REFERRAL_SELECT },
        }),
      })
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 'cand-1' }));
  });

  it('referral select me sirf locked fields hain', () => {
    expect(CANDIDATE_REFERRAL_SELECT).toEqual({
      id: true,
      rewardStatus: true,
      rewardAmount: true,
      referringEmployee: { select: { id: true, firstName: true, lastName: true, employeeId: true } },
    });
  });
});

describe('public apply whitelist', () => {
  it('referral fields ignore hote hain, referral row nahi banti', async () => {
    const { question, token } = issueCaptchaChallenge();
    const match = question.match(/(\d+)\s*\+\s*(\d+)/)!;
    p.jobOpening.findFirst.mockResolvedValue({ id: 'job-1', companyId: 'comp-1' });
    const res = mockRes();

    await createPublicCandidate(
      {
        body: {
          firstName: 'A',
          lastName: 'B',
          email: 'a@x.com',
          jobOpeningId: 'job-1',
          website: '',
          captchaChallenge: token,
          captchaAnswer: Number(match[1]) + Number(match[2]),
          referringEmployeeId: 'emp-1',
          rewardAmount: 5000,
          rewardStatus: 'paid',
        },
      } as any,
      res
    );

    expect(res.status).toHaveBeenCalledWith(201);
    expect(p.employee.findFirst).not.toHaveBeenCalled();
    expect(p.referral.create).not.toHaveBeenCalled();
    const data = p.candidate.create.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('referringEmployeeId');
    expect(data).not.toHaveProperty('rewardAmount');
    expect(data).not.toHaveProperty('rewardStatus');
  });
});

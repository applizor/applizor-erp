/**
 * D8-B2: deal validation helpers (§3.8) - pure functions, no mocks needed.
 */
import {
  DEAL_CREATE_FIELDS,
  DEAL_MAX_VALUE,
  DEAL_STAGES,
  DEAL_UPDATE_FIELDS,
  isDealStage,
  isOpenDealStage,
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
} from '@/utils/deal';

describe('deal constants', () => {
  it('stage keys exactly §2.2 order', () => {
    expect(DEAL_STAGES).toEqual(['qualification', 'proposal', 'negotiation', 'won', 'lost']);
  });

  it('isDealStage only accepts the fixed set', () => {
    for (const stage of DEAL_STAGES) expect(isDealStage(stage)).toBe(true);
    expect(isDealStage('closed')).toBe(false);
    expect(isDealStage(null)).toBe(false);
    expect(isDealStage(3)).toBe(false);
  });

  it('isOpenDealStage: won/lost closed hain', () => {
    expect(isOpenDealStage('qualification')).toBe(true);
    expect(isOpenDealStage('proposal')).toBe(true);
    expect(isOpenDealStage('negotiation')).toBe(true);
    expect(isOpenDealStage('won')).toBe(false);
    expect(isOpenDealStage('lost')).toBe(false);
  });
});

describe('parseDealName', () => {
  it('required', () => {
    expect(parseDealName(undefined)).toEqual({ ok: false, error: 'Deal name is required' });
    expect(parseDealName('   ')).toEqual({ ok: false, error: 'Deal name is required' });
    expect(parseDealName(12)).toEqual({ ok: false, error: 'Deal name is required' });
  });

  it('trims and accepts 1-200 chars', () => {
    expect(parseDealName('  Acme rollout  ')).toEqual({ ok: true, value: 'Acme rollout' });
    expect(parseDealName('x'.repeat(200)).ok).toBe(true);
  });

  it('rejects > 200 chars', () => {
    expect(parseDealName('x'.repeat(201))).toEqual({
      ok: false,
      error: 'Deal name must be 200 characters or less',
    });
  });
});

describe('parseDealValue', () => {
  it('undefined stays undefined, null clears', () => {
    expect(parseDealValue(undefined)).toEqual({ ok: true, value: undefined });
    expect(parseDealValue(null)).toEqual({ ok: true, value: null });
  });

  it('accepts numbers and decimal strings', () => {
    const fromString = parseDealValue('150000.00');
    const fromNumber = parseDealValue(100);
    expect(fromString.ok && fromString.value?.toString()).toBe('150000');
    expect(fromNumber.ok && fromNumber.value?.toString()).toBe('100');
  });

  it('rejects negative, non-numeric, non-finite', () => {
    for (const input of ['-1', -1, 'abc', '', NaN, Infinity, true, {}]) {
      expect(parseDealValue(input)).toEqual({ ok: false, error: 'Value must be a non-negative number' });
    }
  });

  it('enforces the max value boundary', () => {
    expect(DEAL_MAX_VALUE.toString()).toBe('9999999999.99');
    expect(parseDealValue('9999999999.99').ok).toBe(true);
    expect(parseDealValue('10000000000')).toEqual({
      ok: false,
      error: 'Value must be a non-negative number',
    });
  });

  it('rounds > 2dp HALF_UP', () => {
    const up = parseDealValue('1.005');
    const down = parseDealValue('1.004');
    expect(up.ok && up.value?.toString()).toBe('1.01');
    expect(down.ok && down.value?.toString()).toBe('1');
  });
});

describe('parseDealCurrency', () => {
  it('3 uppercase letters only', () => {
    expect(parseDealCurrency(undefined)).toEqual({ ok: true, value: undefined });
    expect(parseDealCurrency('INR')).toEqual({ ok: true, value: 'INR' });
    for (const input of ['inr', 'IN', 'INRR', '12A', null, 42]) {
      expect(parseDealCurrency(input)).toEqual({ ok: false, error: 'Invalid currency' });
    }
  });
});

describe('parseDealProbability', () => {
  it('integer 0-100', () => {
    expect(parseDealProbability(undefined)).toEqual({ ok: true, value: undefined });
    expect(parseDealProbability(0)).toEqual({ ok: true, value: 0 });
    expect(parseDealProbability(100)).toEqual({ ok: true, value: 100 });
    expect(parseDealProbability('25')).toEqual({ ok: true, value: 25 });
    for (const input of [-1, 101, 1.5, 'abc', null]) {
      expect(parseDealProbability(input)).toEqual({
        ok: false,
        error: 'Probability must be between 0 and 100',
      });
    }
  });
});

describe('parseDealExpectedCloseDate', () => {
  it('undefined / null pass through', () => {
    expect(parseDealExpectedCloseDate(undefined)).toEqual({ ok: true, value: undefined });
    expect(parseDealExpectedCloseDate(null)).toEqual({ ok: true, value: null });
  });

  it('accepts YYYY-MM-DD and ISO datetime (time dropped)', () => {
    const dateOnly = parseDealExpectedCloseDate('2026-12-31');
    expect(dateOnly.ok && dateOnly.value?.toISOString()).toBe('2026-12-31T00:00:00.000Z');

    const withTime = parseDealExpectedCloseDate('2026-12-31T15:30:45Z');
    expect(withTime.ok && withTime.value?.toISOString()).toBe('2026-12-31T00:00:00.000Z');
  });

  it('rejects invalid input', () => {
    for (const input of ['not-a-date', '', 12345]) {
      expect(parseDealExpectedCloseDate(input)).toEqual({
        ok: false,
        error: 'Invalid expected close date',
      });
    }
  });
});

describe('parseDealPriority', () => {
  it('low | medium | high only', () => {
    expect(parseDealPriority(undefined)).toEqual({ ok: true, value: undefined });
    for (const input of ['low', 'medium', 'high']) {
      expect(parseDealPriority(input)).toEqual({ ok: true, value: input });
    }
    for (const input of ['urgent', 'LOW', null, 1]) {
      expect(parseDealPriority(input)).toEqual({ ok: false, error: 'Invalid priority' });
    }
  });
});

describe('parseDealTags', () => {
  it('array of <= 20 strings, each <= 50 chars', () => {
    expect(parseDealTags(undefined)).toEqual({ ok: true, value: undefined });
    expect(parseDealTags([])).toEqual({ ok: true, value: [] });
    expect(parseDealTags(['enterprise', 'inbound'])).toEqual({ ok: true, value: ['enterprise', 'inbound'] });
    expect(parseDealTags(Array.from({ length: 20 }, (_, i) => `t${i}`)).ok).toBe(true);
  });

  it('rejects bad shapes', () => {
    for (const input of [
      'not-an-array',
      ['ok', 5],
      Array.from({ length: 21 }, (_, i) => `t${i}`),
      ['x'.repeat(51)],
      null,
    ]) {
      expect(parseDealTags(input)).toEqual({ ok: false, error: 'Invalid tags' });
    }
  });
});

describe('parseDealLostReason', () => {
  it('<= 500 chars, null clears', () => {
    expect(parseDealLostReason(undefined)).toEqual({ ok: true, value: undefined });
    expect(parseDealLostReason(null)).toEqual({ ok: true, value: null });
    expect(parseDealLostReason('x'.repeat(500)).ok).toBe(true);
    expect(parseDealLostReason('x'.repeat(501))).toEqual({
      ok: false,
      error: 'Lost reason must be 500 characters or less',
    });
    expect(parseDealLostReason(7)).toEqual({
      ok: false,
      error: 'Lost reason must be 500 characters or less',
    });
  });
});

describe('parseOptionalText', () => {
  it('string -> value, null -> clear, baaki ignore', () => {
    expect(parseOptionalText(undefined)).toEqual({ ok: true, value: undefined });
    expect(parseOptionalText(null)).toEqual({ ok: true, value: null });
    expect(parseOptionalText('hello')).toEqual({ ok: true, value: 'hello' });
    expect(parseOptionalText(42)).toEqual({ ok: true, value: undefined });
  });
});

describe('pickDealFields (mass assignment guard)', () => {
  it('create whitelist: stage aur unknown fields ignore', () => {
    const picked = pickDealFields(
      { name: 'Acme', value: '10', stage: 'won', leadId: 'l1', lostReason: 'x', hacker: true },
      DEAL_CREATE_FIELDS
    );
    expect(picked).toEqual({ name: 'Acme', value: '10', leadId: 'l1' });
  });

  it('update whitelist: stage/leadId shaamil nahi', () => {
    const picked = pickDealFields(
      { name: 'Acme', stage: 'won', leadId: 'l1', clientId: 'c1', ownerId: null },
      DEAL_UPDATE_FIELDS
    );
    expect(picked).toEqual({ name: 'Acme', clientId: 'c1', ownerId: null });
  });

  it('non-object body -> empty', () => {
    expect(pickDealFields(undefined, DEAL_CREATE_FIELDS)).toEqual({});
    expect(pickDealFields('str', DEAL_CREATE_FIELDS)).toEqual({});
    expect(pickDealFields([1, 2], DEAL_CREATE_FIELDS)).toEqual({});
  });
});

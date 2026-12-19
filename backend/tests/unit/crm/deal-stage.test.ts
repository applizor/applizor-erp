/**
 * D8-B3: §4.1 stage side effects - pure helper, no mocks needed.
 */
import { computeDealStageUpdate, dealStageActivityTitle } from '@/utils/deal';

const NOW = new Date('2026-12-19T10:00:00.000Z');

describe('computeDealStageUpdate', () => {
  it('same stage = no-op (koi update nahi, koi activity nahi)', () => {
    for (const stage of ['qualification', 'proposal', 'negotiation', 'won', 'lost'] as const) {
      expect(computeDealStageUpdate({ stage }, stage, { now: NOW })).toEqual({ changed: false });
    }
  });

  it('open -> open: closedAt/lostReason clear, probability untouched', () => {
    const result = computeDealStageUpdate(
      { stage: 'qualification', closedAt: null },
      'proposal',
      { now: NOW }
    );
    expect(result).toEqual({
      changed: true,
      update: { stage: 'proposal', closedAt: null, lostReason: null },
    });
    // probability key bilkul nahi honi chahiye (unchanged)
    expect(result.changed && 'probability' in result.update).toBe(false);
  });

  it('won: closedAt now() if null, probability 100, lostReason null', () => {
    const result = computeDealStageUpdate(
      { stage: 'negotiation', closedAt: null },
      'won',
      { now: NOW }
    );
    expect(result).toEqual({
      changed: true,
      update: { stage: 'won', closedAt: NOW, probability: 100, lostReason: null },
    });
  });

  it('won: pehle se closedAt set ho to overwrite nahi hota', () => {
    const closedAt = new Date('2026-12-01T00:00:00.000Z');
    const result = computeDealStageUpdate({ stage: 'lost', closedAt }, 'won', { now: NOW });
    expect(result.changed && result.update.closedAt).toEqual(closedAt);
  });

  it('lost: probability 0, closedAt set, body ka lostReason store hota hai', () => {
    const result = computeDealStageUpdate(
      { stage: 'proposal', closedAt: null },
      'lost',
      { lostReason: 'Budget cut', now: NOW }
    );
    expect(result).toEqual({
      changed: true,
      update: { stage: 'lost', closedAt: NOW, probability: 0, lostReason: 'Budget cut' },
    });
  });

  it('lost: reason na bheja jaye to purana lostReason untouched (key absent)', () => {
    const result = computeDealStageUpdate({ stage: 'proposal' }, 'lost', { now: NOW });
    expect(result.changed && 'lostReason' in result.update).toBe(false);
  });

  it('lost: explicitly null bheja jaye to clear hota hai', () => {
    const result = computeDealStageUpdate({ stage: 'proposal' }, 'lost', {
      lostReason: null,
      now: NOW,
    });
    expect(result.changed && result.update.lostReason).toBeNull();
  });

  it('reopen (won -> open): closedAt/lostReason clear, probability restore nahi', () => {
    const result = computeDealStageUpdate(
      { stage: 'won', closedAt: new Date('2026-12-01T00:00:00.000Z') },
      'negotiation',
      { now: NOW }
    );
    expect(result).toEqual({
      changed: true,
      update: { stage: 'negotiation', closedAt: null, lostReason: null },
    });
    expect(result.changed && 'probability' in result.update).toBe(false);
  });

  it('won -> lost: closedAt preserve, probability 0 (target-stage row lagta hai)', () => {
    const closedAt = new Date('2026-12-05T00:00:00.000Z');
    const result = computeDealStageUpdate({ stage: 'won', closedAt }, 'lost', { now: NOW });
    expect(result).toEqual({
      changed: true,
      update: { stage: 'lost', closedAt, probability: 0 },
    });
  });

  it('lost -> won: closedAt preserve, probability 100, lostReason null', () => {
    const closedAt = new Date('2026-12-05T00:00:00.000Z');
    const result = computeDealStageUpdate({ stage: 'lost', closedAt }, 'won', { now: NOW });
    expect(result).toEqual({
      changed: true,
      update: { stage: 'won', closedAt, probability: 100, lostReason: null },
    });
  });
});

describe('dealStageActivityTitle', () => {
  it('exact format: Stage changed <from> → <to>', () => {
    expect(dealStageActivityTitle('qualification', 'proposal')).toBe(
      'Stage changed qualification → proposal'
    );
    expect(dealStageActivityTitle('negotiation', 'won')).toBe('Stage changed negotiation → won');
  });
});

/**
 * D8-B6: §3.5 metrics formulas - pure helper, no mocks needed.
 */
import { computeDealMetrics, DEAL_STAGES, formatDealMoney, type DealMetricRow } from '@/utils/deal';

const row = (overrides: Partial<DealMetricRow> = {}): DealMetricRow => ({
  stage: 'qualification',
  value: '100.00',
  probability: 10,
  ownerId: 'owner-1',
  ownerName: 'Asha',
  ...overrides,
});

describe('formatDealMoney', () => {
  it('2dp HALF_UP string, null = 0', () => {
    expect(formatDealMoney(null)).toBe('0.00');
    expect(formatDealMoney(undefined)).toBe('0.00');
    expect(formatDealMoney('150000')).toBe('150000.00');
    expect(formatDealMoney('1.005')).toBe('1.01');
    expect(formatDealMoney('1.004')).toBe('1.00');
  });
});

describe('computeDealMetrics', () => {
  it('empty input: saare 5 stages zeros ke saath, winRate 0, average 0', () => {
    expect(computeDealMetrics([])).toEqual({
      open: { count: 0, totalValue: '0.00', weightedValue: '0.00' },
      byStage: DEAL_STAGES.map((stage) => ({
        stage,
        count: 0,
        totalValue: '0.00',
        weightedValue: '0.00',
      })),
      won: { count: 0, totalValue: '0.00' },
      lost: { count: 0, totalValue: '0.00' },
      winRate: 0,
      averageWonValue: '0.00',
      byOwner: [],
    });
  });

  it('byStage: per-stage sums, order §2.2, stages hamesha present', () => {
    const metrics = computeDealMetrics([
      row({ value: '100.10', probability: 10 }),
      row({ value: '200.20', probability: 20 }),
      row({ stage: 'won', value: '1000.00', probability: 100 }),
    ]);

    expect(metrics.byStage.map((s) => s.stage)).toEqual([...DEAL_STAGES]);
    expect(metrics.byStage[0]).toEqual({
      stage: 'qualification',
      count: 2,
      totalValue: '300.30',
      weightedValue: '50.05', // 10.01 + 40.04
    });
    expect(metrics.byStage.find((s) => s.stage === 'won')).toEqual({
      stage: 'won',
      count: 1,
      totalValue: '1000.00',
      weightedValue: '1000.00',
    });
    expect(metrics.byStage.find((s) => s.stage === 'negotiation')).toEqual({
      stage: 'negotiation',
      count: 0,
      totalValue: '0.00',
      weightedValue: '0.00',
    });
  });

  it('weighted = value × probability / 100, 2dp HALF_UP', () => {
    const metrics = computeDealMetrics([
      row({ value: '0.01', probability: 50 }), // 0.005 -> 0.01
      row({ value: '1000', probability: 25 }), // 250
    ]);
    expect(metrics.open.weightedValue).toBe('250.01');
    expect(metrics.open.totalValue).toBe('1000.01');
  });

  it('null value 0 ginaata hai (count me include, sum me nahi)', () => {
    const metrics = computeDealMetrics([row({ value: null, probability: 10 })]);
    expect(metrics.open).toEqual({ count: 1, totalValue: '0.00', weightedValue: '0.00' });
  });

  it('open sirf qualification|proposal|negotiation; won/lost alag', () => {
    const metrics = computeDealMetrics([
      row({ stage: 'qualification', value: '100' }),
      row({ stage: 'proposal', value: '200' }),
      row({ stage: 'negotiation', value: '300' }),
      row({ stage: 'won', value: '1000' }),
      row({ stage: 'lost', value: '400' }),
    ]);
    expect(metrics.open.count).toBe(3);
    expect(metrics.open.totalValue).toBe('600.00');
    expect(metrics.won).toEqual({ count: 1, totalValue: '1000.00' });
    expect(metrics.lost).toEqual({ count: 1, totalValue: '400.00' });
  });

  it('winRate: won/(won+lost)×100, denominator 0 par 0', () => {
    expect(
      computeDealMetrics([
        row({ stage: 'won' }),
        row({ stage: 'won' }),
        row({ stage: 'lost' }),
      ]).winRate
    ).toBe(66.67);

    expect(
      computeDealMetrics([row({ stage: 'won' }), row({ stage: 'lost' }), row({ stage: 'lost' })]).winRate
    ).toBe(33.33);

    // 1/(1+7) = 12.5 - exact number, trailing zero nahi
    expect(
      computeDealMetrics([
        row({ stage: 'won' }),
        ...Array.from({ length: 7 }, () => row({ stage: 'lost' })),
      ]).winRate
    ).toBe(12.5);

    expect(computeDealMetrics([row({ stage: 'qualification' })]).winRate).toBe(0);
  });

  it('averageWonValue = wonTotal/wonCount, no won par 0', () => {
    expect(
      computeDealMetrics([
        row({ stage: 'won', value: '1000' }),
        row({ stage: 'won', value: '500' }),
      ]).averageWonValue
    ).toBe('750.00');

    expect(computeDealMetrics([row({ stage: 'lost', value: '10' })]).averageWonValue).toBe('0.00');

    // 1700/3 = 566.666... -> 566.67 HALF_UP
    expect(
      computeDealMetrics([
        row({ stage: 'won', value: '1000' }),
        row({ stage: 'won', value: '500' }),
        row({ stage: 'won', value: '200' }),
      ]).averageWonValue
    ).toBe('566.67');
  });

  it('byOwner: group, Unassigned, openValue desc, lost ignore', () => {
    const metrics = computeDealMetrics([
      row({ ownerId: 'owner-1', ownerName: 'Asha', value: '100' }),
      row({ ownerId: 'owner-1', ownerName: 'Asha', stage: 'won', value: '1000' }),
      row({ ownerId: 'owner-2', ownerName: 'Ravi', value: '300' }),
      row({ ownerId: null, ownerName: null, value: '50' }),
      row({ ownerId: 'owner-2', ownerName: 'Ravi', stage: 'lost', value: '999' }),
    ]);

    expect(metrics.byOwner).toEqual([
      { ownerId: 'owner-2', ownerName: 'Ravi', openCount: 1, openValue: '300.00', wonCount: 0, wonValue: '0.00' },
      { ownerId: 'owner-1', ownerName: 'Asha', openCount: 1, openValue: '100.00', wonCount: 1, wonValue: '1000.00' },
      { ownerId: null, ownerName: 'Unassigned', openCount: 1, openValue: '50.00', wonCount: 0, wonValue: '0.00' },
    ]);
  });

  it('byOwner tie par ownerName asc (deterministic)', () => {
    const metrics = computeDealMetrics([
      row({ ownerId: 'b', ownerName: 'Zed', value: '100' }),
      row({ ownerId: 'a', ownerName: 'Asha', value: '100' }),
    ]);
    expect(metrics.byOwner.map((o) => o.ownerName)).toEqual(['Asha', 'Zed']);
  });
});

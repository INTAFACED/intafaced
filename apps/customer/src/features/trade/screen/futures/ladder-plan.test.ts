import { describe, expect, it } from 'vitest';
import { ladderTotals, planLadder } from './ladder-plan';

const ETH = { tickSize: '0.1', lotSize: '0.0001', priceSignificantFigures: 5, minOrderNotional: '10' };
const draft = (start: string, end: string, count: string) => ({ start, end, count });

describe('a ladder plan (#16157)', () => {
  it('three buys from 1450 to 1350 share 0.5 ETH: 1450, 1400, 1350, the first rungs taking the remainder', () => {
    expect(planLadder(draft('1450', '1350', '3'), '0.5', ETH, false)).toEqual({
      ok: true,
      rungs: [
        { price: '1450', size: '0.1667' },
        { price: '1400', size: '0.1667' },
        { price: '1350', size: '0.1666' },
      ],
    });
  });

  it('an upward ladder rounds each inner price down toward its start, onto the price step', () => {
    const plan = planLadder(draft('100', '101', '4'), '4', { ...ETH, tickSize: '0.01', priceSignificantFigures: null }, false);
    expect(plan.ok && plan.rungs.map((r) => r.price)).toEqual(['100', '100.33', '100.66', '101']);
  });

  it('a downward ladder rounds each inner price up toward its start', () => {
    const plan = planLadder(draft('101', '100', '4'), '4', { ...ETH, tickSize: '0.01', priceSignificantFigures: null }, false);
    expect(plan.ok && plan.rungs.map((r) => r.price)).toEqual(['101', '100.67', '100.34', '100']);
  });

  it('the shares always add up to the size typed', () => {
    const plan = planLadder(draft('1450', '1350', '7'), '0.5', ETH, false);
    expect(plan.ok && plan.rungs.reduce((a, r) => a + Number(r.size) * 1e4, 0)).toBe(5000);
  });

  it.each([
    [draft('', '1350', '3'), '0.5', 'no_start'],
    [draft('1450', '', '3'), '0.5', 'no_end'],
    [draft('1450', '1350', '2.5'), '0.5', 'no_count'],
    [draft('1450', '1350', '1'), '0.5', 'count_range'],
    [draft('1450', '1350', '21'), '0.5', 'count_range'],
    [draft('1450', '1350', '3'), '', 'no_size'],
    [draft('1450', '1350', '3'), '0.00001', 'size_off_step'],
    [draft('1450.05', '1350', '3'), '0.5', 'price_off_step'],
    [draft('1450', '1450', '3'), '0.5', 'same_price'],
    [draft('1450', '1450.2', '4'), '0.5', 'too_narrow'],
    [draft('1450', '1350', '3'), '0.0002', 'rung_below_lot'],
    [draft('1450', '1350', '3'), '0.015', 'rung_below_minimum'],
  ])('refuses %j at size %s: %s', (asked, size, reason) => {
    expect(planLadder(asked, size, ETH, false)).toMatchObject({ ok: false, reason });
  });

  it('a reduce-only ladder is not held to the opening minimum', () => {
    expect(planLadder(draft('1450', '1350', '3'), '0.015', ETH, true).ok).toBe(true);
  });
});

describe('a ladder’s totals before review (#16157)', () => {
  const market = {
    marginTiers: undefined,
    maintenanceMarginRate: { known: true, value: '0.01' },
    maxLeverageBps: 500000,
    makerFeeBps: { known: true, value: '1.5' },
    takerFeeBps: { known: true, value: '4.5' },
  } as never;
  const rungs = [
    { price: '1450', size: '0.2' },
    { price: '1400', size: '0.2' },
    { price: '1350', size: '0.1' },
  ];
  const base = {
    market,
    side: 'buy' as const,
    book: { bestBid: '1500', bestAsk: '1501' },
    position: { leverageBps: 100000, marginMode: 'cross' as const },
    builderFeeBps: null,
    reduceOnly: false,
  };

  it('adds every order’s value, margin at the leverage in force, and resting (maker) fee', () => {
    expect(ladderTotals(rungs, { ...base, held: undefined })).toEqual({ value: '705', margin: '70.5', fee: '0.10575' });
  });

  it('counts only the part that opens against a short already held', () => {
    expect(ladderTotals(rungs, { ...base, held: { side: 'short', size: '0.25' } })?.margin).toBe('35.25');
  });
});

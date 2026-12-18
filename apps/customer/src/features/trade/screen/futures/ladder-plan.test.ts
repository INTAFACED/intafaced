import { describe, expect, it } from 'vitest';
import { ladderTotals, planLadder } from './ladder-plan';

const ETH = { tickSize: '0.1', lotSize: '0.0001', priceSignificantFigures: 5, minOrderNotional: '10' };
const draft = (start: string, end: string, count: string) => ({ start, end, count });

describe('a ladder plan (#16157)', () => {
  // Catches: rungs whose sizes don't add up to the size typed, or whose ends move off the prices typed; the sizes are bigint lot arithmetic no type or other test checks.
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

  // Catches: an inner rung rounded off the venue's price step, or past its neighbour toward the far end, which the venue refuses after signing; nothing else rounds ladder prices.
  it('inner prices land on the price step, rounded toward the start whichever way the ladder runs', () => {
    const fine = { ...ETH, tickSize: '0.01', priceSignificantFigures: null };
    const up = planLadder(draft('100', '101', '4'), '4', fine, false);
    const down = planLadder(draft('101', '100', '4'), '4', fine, false);
    expect(up.ok && up.rungs.map((r) => r.price)).toEqual(['100', '100.33', '100.66', '101']);
    expect(down.ok && down.rungs.map((r) => r.price)).toEqual(['101', '100.67', '100.34', '100']);
  });

  // Catches: a ladder sent with two orders at one price, an empty order, or one under the venue's minimum, each refused by the venue only after the trader signs; the plan alone checks them.
  it.each([
    [draft('1450', '1450.2', '4'), '0.5', 'too_narrow'],
    [draft('1450', '1350', '3'), '0.0002', 'rung_below_lot'],
    [draft('1450', '1350', '3'), '0.015', 'rung_below_minimum'],
  ])('refuses %j at size %s: %s', (asked, size, reason) => {
    expect(planLadder(asked, size, ETH, false)).toMatchObject({ ok: false, reason });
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

  // Catches: the ladder's margin or fees shown for one order, or at the taker rate, so a trader is told less than the ladder takes; ticketSummary's own tests price one order.
  it('adds every order’s value, margin at the leverage in force, and resting (maker) fee', () => {
    expect(ladderTotals(rungs, { ...base, held: undefined })).toEqual({ value: '705', margin: '70.5', fee: '0.10575' });
  });

  // Catches: margin counted twice for the part of a ladder that closes a held short; openingShare's tests see one order only.
  it('counts only the part that opens against a short already held', () => {
    expect(ladderTotals(rungs, { ...base, held: { side: 'short', size: '0.25' } })?.margin).toBe('35.25');
  });
});

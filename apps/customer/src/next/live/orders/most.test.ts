// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { add } from '../../base/dec';
import { shownOpenSums } from '../../base/dollars';
import type { Draft } from '../../plug';
import { withMoreFree, type Facts } from './facts';
import { judgeOpen, leveragePreview } from './rules';

const known = <T>(value: T) => ({ known: true as const, value });
const tier = { fromNotional: '0', maxLeverageBps: 400_000, maintenanceRate: '0.0125', maintenanceDeduction: '0' };
/** 1,000 free with nothing open. The mark is 100, and at the market an order may get half a percent past the best price. */
const facts = (x: number, over: object = {}, free = '1000') =>
  ({
    owner: '0xaa',
    status: { venue: { id: 'sim' }, builder: { feeBps: '1' }, exitsWithEntry: true, closeSlippageBps: 1000 },
    market: {
      symbol: 'X-PERP',
      kind: 'perpetual',
      quoteAsset: 'USDC',
      status: 'open',
      tickSize: '0.01',
      lotSize: '0.01',
      minOrderNotional: '10',
      orderTypes: ['market', 'limit'],
      timeInForce: ['GTC', 'IOC', 'ALO'],
      triggerSources: ['mark'],
      marginModes: ['cross'],
      maxLeverageBps: 400_000,
      marginTiers: known([tier]),
      mark: known('100'),
      takerFeeBps: known('4.5'),
      makerFeeBps: known('1.5'),
      ...over,
    },
    best: { symbol: 'X-PERP', bid: '99.95', ask: '100.05' },
    capBps: '50',
    leverage: { symbol: 'X-PERP', leverageBps: x * 10_000, marginMode: 'cross' },
    positions: [],
    orders: [],
    summary: { asset: 'USDC', equity: free, free, usedMargin: '0', crossAvailable: known(free) },
    soFar: null,
    feeAllowed: true,
    stopsAllowed: true,
    ownRule: null,
  }) as never as Facts;
type Open = Extract<Draft, { do: 'open' }>;
const open = (side: 'long' | 'short', share: string, over: Partial<Open> = {}): Open => ({
  do: 'open',
  market: 'X-PERP',
  side,
  kind: 'market',
  size: { in: 'free', amount: share },
  stop: 'none',
  target: 'none',
  ...over,
});
/** What the exchange asks for a size filled at this price while the mark is 100: the margin, what the order lost already, and the fees. */
const asks = (size: number, price: number, x: number, bps = 5.5) =>
  (size * 100) / x + size * Math.abs(price - 100) + size * price * (bps / 10_000);

// Catches: a Max that the exchange turns down, because the fee or a worse price than the one on the screen didn't fit any more.
describe('a share of the most that fits', () => {
  it.each([
    ['long', 5, 100.55],
    ['long', 40, 100.55],
    ['short', 5, 99.45],
    ['short', 40, 99.45],
  ] as const)('is the biggest %s at %dx that fits at its worst price', (side, x, worst) => {
    const { order, problems, preview } = judgeOpen(open(side, '1'), facts(x));
    expect(problems).toEqual([]);
    expect(Number(order!.price)).toBeCloseTo(worst, 1);
    const [size, price] = [Number(order!.size), Number(order!.price)];
    expect(asks(size, price, x)).toBeLessThanOrEqual(1000);
    expect(asks(size + 0.02, price, x)).toBeGreaterThan(1000);
    expect(preview.size).toBe(order!.size);
  });

  it('takes the margin at the limit for an order that rests', () => {
    // 90 / 10 and 1.5 + 1 in 10,000 of 90: 9.0225 for each
    expect(judgeOpen(open('long', '1', { kind: 'limit', price: '90' }), facts(10)).order?.size).toBe('110.83');
  });

  it('stays so small that the stop comes before the liquidation, and the share is taken of that', () => {
    const stopped = (share: string) => judgeOpen(open('long', share, { stop: '95' }), facts(40));
    const [bare, whole, half] = [judgeOpen(open('long', '1'), facts(40)), stopped('1'), stopped('0.5')];
    // The very most leaves the stop close to the liquidation, and the order says so.
    expect(whole.problems).toMatchObject([{ code: 'next.stop_close_to_liquidation', weight: 'warns' }]);
    expect(Number(whole.order!.size)).toBeLessThan(Number(bare.order!.size));
    const more = (Number(whole.order!.size) + 0.01).toFixed(2);
    expect(judgeOpen(open('long', '1', { stop: '95', size: { in: 'base', amount: more } }), facts(40)).problems).toMatchObject([
      { code: 'next.stop_past_liquidation' },
    ]);
    expect(Number(half.order!.size)).toBe(Math.floor(Number(whole.order!.size) * 50) / 100);
  });

  it('says the stop comes too late, and not that the order is small, when it would at every size', () => {
    const alone = facts(40, { marginModes: ['isolated'] });
    const f = { ...alone, leverage: { ...alone.leverage!, marginMode: 'isolated' } } as Facts;
    for (const share of ['1', '0.1'])
      expect(judgeOpen(open('long', share, { stop: '95' }), f)).toMatchObject({
        order: null,
        problems: [{ code: 'next.stop_past_liquidation', field: 'stop' }],
      });
  });

  it.each([
    ['0.001', facts(5), 'trade.below_min_notional'],
    ['1', facts(5, {}, '0'), 'next.nothing_fits'],
    ['1', facts(5, { minOrderNotional: null }, '0.1'), 'next.margin_short'],
    ['1', facts(5, { takerFeeBps: { known: false } }), 'next.most_unread'],
    ['1.01', facts(5), 'next.size_share'],
    ['1', { ...facts(5), summary: null }, 'next.account_unread'],
  ] as const)('says in words why there is no size (%#)', (share, f, code) => {
    const { order, problems } = judgeOpen(open('long', share), f as Facts);
    expect(order).toBeNull();
    expect(problems.map((one) => one.code)).toContain(code);
    expect(problems.every((one) => one.words.endsWith('.'))).toBe(true);
  });
});

// Catches: a long of far too much money told that it "would close near" a price above the one of now, and nothing about the money.
it('says how much is missing for an order that is too big, before anything about its stop', () => {
  const { problems, order, preview } = judgeOpen(open('long', '1', { size: { in: 'quote', amount: '900000' }, stop: '98' }), facts(5));
  expect(order).toBeNull();
  expect(preview.liquidation.after).toBeNull();
  expect(preview.noLiquidationAfter).toBeUndefined();
  expect(problems.map(({ code, words }) => [code, words])).toEqual([
    ['next.margin_short', expect.stringMatching(/^You need 179,\d{3}\.\d{2} USDC more in your trading account for this size\.$/)],
  ]);
});

// Catches: a size, value, fee or total of the ticket that is rounded, or rounded the other way (#17294): the ledger's own rounding is
// tested elsewhere, a figure is only text to a type, and the other tests compare a size or a part of the fee, never the whole of it.
it.each([
  // 500.55 / 100.55 = 4.978; 4.97 at 100.05, and 5.5 in 10,000 of 4.97 at 100.55
  [
    { side: 'long', kind: 'market' },
    { size: '4.97', value: '497.2485', fee: '0.274853425', feeParts: { venue: '0.224880075', platform: '0.04997335' } },
    '166.577833333333333335',
    // 497 / 3 at the mark; 5.5 in 10,000 of 497.2485, and the 0.2485 it pays above the mark
    { marginUsed: '165.666666666666666667', free: '833.811346658333333333', equity: '999.478013325' },
  ],
  // 500.55 / 99.95 = 5.008; 5 at 99.95, and 5.5 in 10,000 of 5 at 99.46
  [
    { side: 'short', kind: 'market' },
    { size: '5', value: '499.75', fee: '0.273515', feeParts: { venue: '0.223785', platform: '0.04973' } },
    '165.76666666666666667',
    // 500 / 3 at the mark; 5.5 in 10,000 of 499.75, and the 0.25 it gets less than the mark
    { marginUsed: '166.666666666666666667', free: '832.808470833333333333', equity: '999.4751375' },
  ],
  // 500.55 / 99.37 = 5.037; it rests, so 2.5 in 10,000
  [
    { side: 'long', kind: 'limit', price: '99.37' },
    { size: '5.03', value: '499.8311', fee: '0.124957775', feeParts: { venue: '0.074974665', platform: '0.04998311' } },
    '166.610366666666666671',
    // it pays nothing until it fills
    { marginUsed: '166.610366666666666671', free: '833.389633333333333329', equity: '1000' },
  ],
] as const)('works out the size, value, fee and total of 500.55 USDC to the last digit (%#)', (over, figures, margin, after) => {
  const { order, preview } = judgeOpen(open('long', '1', { ...over, size: { in: 'quote', amount: '500.55' } }), facts(3));
  expect(order?.size).toBe(figures.size);
  // The margin is a third, rounded up. It is asked for at the worst price, and set aside as the exchange counts it.
  expect(preview).toMatchObject({ ...figures, margin, after });
});

// Catches: "All of it $6,139.67" over $6,066.54 free and $73.79 set aside, sixty-six cents apart: what a trade with its own margin pays above the mark
// was gone from the one and still in the other (the beta, 29 December 2026).
describe('an order with margin of its own', () => {
  const at = { marginMode: 'isolated' } as const;
  it.each([
    ['long', '100.05'],
    ['short', '99.95'],
    // The price it gets is better than the mark.
    ['long', '99.9'],
    ['short', '100.1'],
  ] as const)('a %s at %s leaves what is free and what is set aside to come to all of it', (side, price) => {
    for (const practice of [true, false])
      for (const x of [3, 5, 40]) {
        const f = facts(x, { marginModes: ['isolated'], feed: { known: false } });
        const status = { ...f.status, venue: { ...f.status.venue, practice } };
        const { preview } = judgeOpen(open(side, '1', { ...at, size: { in: 'quote', amount: '500' } }), {
          ...f,
          status,
          leverage: { ...f.leverage!, ...at },
          best: { symbol: 'X-PERP', bid: price, ask: price },
        } as Facts);
        const { equity, free, marginUsed } = preview.after;
        expect(add(free!, marginUsed!)).toBe(equity);
        const shown = shownOpenSums(preview);
        expect(add(shown.freeAfter!, shown.marginUsedAfter!)).toBe(shown.equityAfter);
        // What the exchange takes from the account: the margin at the mark and what was paid above it. The fee comes out of that margin.
        const [size, off] = [Number(preview.size), side === 'long' ? Number(price) - 100 : 100 - Number(price)];
        expect(Number(free)).toBeCloseTo(1000 - (size * 100) / x - size * off, 9);
        expect(Number(marginUsed)).toBeCloseTo((size * 100) / x - size * Number(price) * 0.00055, 9);
      }
  });
});

// Catches: a share or a warning worked out from what a cross order may use, for one with margin of its own or in another list of markets.
describe('what is free in this market', () => {
  const split = (over: object = {}) => {
    const f = facts(10, { marginModes: ['cross', 'isolated'], ...over });
    const summary = { ...f.summary!, freeIsolated: '400', freeOn: [{ dex: 'xyz', free: '100' }] };
    return { ...f, summary } as Facts;
  };
  const half = (f: Facts, over: Partial<Open> = {}) => {
    const { preview, problems } = judgeOpen(open('long', '0.5', over), f);
    return { before: preview.before?.free, value: Number(preview.value), short: problems.some((one) => one.code === 'next.margin_short') };
  };
  it('a share is one of what the exchange lets this order use', () => {
    const [cross, isolated, stock] = [half(split()), half(split(), { marginMode: 'isolated' }), half(split({ symbol: 'xyz:X-PERP' }))];
    expect([cross.before, isolated.before, stock.before]).toEqual(['1000', '400', '100']);
    expect(isolated.value / cross.value).toBeCloseTo(0.4, 2);
    expect(stock.value / cross.value).toBeCloseTo(0.1, 1);
  });
  it('more than that is refused, with what is missing', () => {
    const asks = (f: Facts, over: Partial<Open> = {}) => half(f, { size: { in: 'quote', amount: '6000' }, ...over }).short;
    expect([asks(split()), asks(split(), { marginMode: 'isolated' }), asks(split({ symbol: 'xyz:X-PERP' }))]).toEqual([false, true, true]);
  });
  it('a higher leverage first fills what was short', () => {
    const f = facts(5);
    const trade = { symbol: 'X-PERP', side: 'long', size: '60', margin: '1200', marginMode: 'cross', leverageBps: 50_000 };
    const summary = { ...f.summary!, equity: '1000', free: '0', usedMargin: '1200' };
    const now = { ...f, positions: [{ ...trade, liquidationPrice: { known: false } }], summary } as never as Facts;
    const after = (difference: string) =>
      leveragePreview(now, { symbol: 'X-PERP', leverageBps: 100_000, marginMode: 'cross' }, difference).after.free;
    expect([after('-600'), after('-150')]).toEqual(['400', '0']);
  });
  it('a cancelled order gives its margin back in each of them', () => {
    const f = split();
    expect(withMoreFree(f, 5n * 10n ** 18n)).toMatchObject({
      free: '1005',
      freeIsolated: '405',
      freeOn: [{ dex: 'xyz', free: '105' }],
    });
    expect(withMoreFree({ ...f, summary: { ...f.summary!, free: null } }, 1n)!.free).toBeNull();
  });
});

// Catches: an order that goes out with its stop a hair before the liquidation, so that the first fee or fill puts the liquidation in front.
it('turns down a stop at the liquidation, offers the size that clears it, and warns of one that is only close', () => {
  const sized = (amount: string, stop: string, unit: 'base' | 'quote' = 'base') =>
    judgeOpen(open('long', '1', { size: { in: unit, amount }, stop }), facts(20));
  const end = Number(sized('150', '99').preview.liquidation.after);
  const near = (share: number) => (Math.ceil(end * (1 + share) * 100) / 100).toFixed(2);
  const hair = sized('150', near(0.0005));
  expect(hair.order).toBeNull();
  expect(hair.problems).toMatchObject([{ code: 'next.stop_past_liquidation', weight: 'stops' }]);
  const { fits } = hair.problems[0]!;
  expect(Number(fits)).toBeGreaterThan(0);
  const taken = sized(fits!, near(0.0005), 'quote');
  expect([taken.problems, Number(taken.order!.size) < 150]).toEqual([[], true]);
  const close = sized('150', near(0.004));
  expect(close.order).not.toBeNull();
  expect(close.problems).toMatchObject([{ code: 'next.stop_close_to_liquidation', weight: 'warns' }]);
  expect(sized('150', near(0.01)).problems).toEqual([]);
});

it('a letter in the stop is said beside the stop, and no button for a part of the money breaks on it', () => {
  for (const [side, stop] of [
    ['long', '96s'],
    ['short', '104s'],
  ] as const) {
    const judged = judgeOpen(open(side, '0.25', { stop }), facts(10));
    expect(judged.order).toBeNull();
    expect(judged.problems.map((one) => one.code)).toContain('trade.exit.not_number');
  }
});

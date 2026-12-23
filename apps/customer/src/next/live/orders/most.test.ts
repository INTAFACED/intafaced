// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Draft } from '../../plug';
import type { Facts } from './facts';
import { judgeOpen } from './rules';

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
    summary: { equity: free, free, usedMargin: '0', crossAvailable: known(free) },
    soFar: null,
    feeAllowed: true,
    stopsAllowed: true,
    pausedUntil: null,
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
    expect(whole.problems).toEqual([]);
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
  const { problems, order } = judgeOpen(open('long', '1', { size: { in: 'quote', amount: '900000' }, stop: '98' }), facts(5));
  expect(order).toBeNull();
  expect(problems.map(({ code, words }) => [code, words])).toEqual([
    ['next.margin_short', expect.stringMatching(/^You need 179,\d{3}\.\d{2} USDC more in your trading account for this size\.$/)],
  ]);
});

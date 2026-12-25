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
    // Same worst price for margin, fee, and Available after: 1000 - 166.577833333333333335 - 0.274853425 = 833.147313241666666665
    { marginUsed: '166.577833333333333335', free: '833.147313241666666665', equity: '999.725146575' },
  ],
  // 500.55 / 99.95 = 5.008; 5 at 99.95, and 5.5 in 10,000 of 5 at 99.46
  [
    { side: 'short', kind: 'market' },
    { size: '5', value: '499.75', fee: '0.273515', feeParts: { venue: '0.223785', platform: '0.04973' } },
    '165.76666666666666667',
    // Same worst price for margin, fee, and Available after: 1000 - 165.76666666666666667 - 0.273515 = 833.95981833333333333
    { marginUsed: '165.76666666666666667', free: '833.95981833333333333', equity: '999.726485' },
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
  // Margin, fee, and Available after all use the same price so Now - Margin - Fee = Available after.
  expect(preview).toMatchObject({ ...figures, margin, after });
});

// Catches: Now $2,188.09 - Margin $1,499.96 - Fee $0.75 showing Available after $695.53 instead of $687.38 on isolated market orders.
it('keeps Now - Margin - Fee equal to Available after at the same worst price on isolated market orders', () => {
  const ethFacts = {
    ...facts(
      1,
      {
        symbol: 'ETH-PERP',
        tickSize: '0.1',
        lotSize: '0.0001',
        marginModes: ['cross', 'isolated'],
        mark: known('1573.5'),
        takerFeeBps: known('4'),
        makerFeeBps: known('1'),
      },
      '2188.09',
    ),
    best: { symbol: 'ETH-PERP', bid: '1573.5', ask: '1573.6' },
    leverage: { symbol: 'ETH-PERP', leverageBps: 10_000, marginMode: 'isolated' as const },
  } as never as Facts;
  const { preview } = judgeOpen(
    {
      do: 'open',
      market: 'ETH-PERP',
      side: 'long',
      kind: 'market',
      size: { in: 'quote', amount: '1500' },
      stop: '1542',
      target: 'none',
    },
    ethFacts,
  );
  // 1500 / 1581.4 = 0.94852 -> 0.9485 ETH; margin = 0.9485 * 1581.4 = 1499.9579 ($1,499.96); fee = 5 bps = 0.74997895 ($0.75)
  expect(preview.size).toBe('0.9485');
  expect(preview.worst).toBe('1581.4');
  expect(preview.margin).toBe('1499.9579');
  expect(preview.fee).toBe('0.74997895');
  // 2188.09 - 1499.9579 - 0.74997895 = 687.38212105 ($687.38), never $695.53
  expect(preview.after.free).toBe('687.38212105');
  expect(preview.after.marginUsed).toBe('1499.9579');
  expect(preview.after.equity).toBe('2187.34002105');
});

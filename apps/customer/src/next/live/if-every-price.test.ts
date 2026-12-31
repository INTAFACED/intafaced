/** The line of "if every price moves" is made in one go, and says to the last digit what one price after the other said. TEST figures. */
import { expect, it } from 'vitest';
import { hurtFixture, stopOrder, waitingOrder } from '../../features/trade/risk/__fixtures__/hurt-fixture';
import type { HurtAccount } from '../../features/trade/risk/hurt';
import type { VenuePosition } from '../../features/trade/venue-api';
import { add, mul } from '../base/dec';
import type { Account, Dec, Holding, Known, Live, Market, Order, Owned, Plug, Position, Quote } from '../plug';
import { alsoOf } from '../base/also';
import type { Also } from '../plug/also';
import type { AloneRun } from '../plug/alone';
import { countedOf, ifAll, ifEach, projectAll, readNow, uncountedWords } from '../ui/sheet/rows';
import { whatIf } from './act';

const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });

/** Three trades that share a margin, with a stop, a target and one with neither, and a buy that waits in a market of its own. */
const MARKS: Readonly<Record<string, Dec>> = { 'BTC-PERP': '49357.3', 'ETH-PERP': '1581.07', 'HYPE-PERP': '69.013', 'SOL-PERP': '60.102' };
const trade = (symbol: string, side: 'long' | 'short', size: Dec, entryPrice: Dec, unrealisedPnl: Dec): VenuePosition => ({
  symbol,
  side,
  size,
  entryPrice,
  markPrice: MARKS[symbol]!,
  unrealisedPnl,
  marginMode: 'cross',
  margin: '300',
  leverageBps: 100_000,
  liquidationPrice: { known: false },
});
const held = [
  trade('BTC-PERP', 'long', '0.0213', '49341.7', '0.33228'),
  trade('ETH-PERP', 'short', '0.537', '1590.33', '4.97262'),
  trade('HYPE-PERP', 'long', '6.11', '69.0121', '0.005499'),
];
const listed = hurtFixture('isolated').markets!.find((one) => one.symbol === 'ETH-PERP')!;
const account: HurtAccount = {
  positions: held,
  orders: [
    stopOrder('BTC-PERP', 'sell', '47100', '0.0213'),
    {
      ...stopOrder('ETH-PERP', 'buy', '1430', '0.537'),
      trigger: { price: '1430', source: 'mark', role: 'take_profit', state: 'waiting', triggeredAt: null, failure: null },
    },
    waitingOrder({ symbol: 'SOL-PERP', side: 'buy', price: '55.5', amount: '3', remaining: '3' }),
  ],
  protections: [],
  markets: Object.entries(MARKS).map(([symbol, value]) => ({ ...listed, symbol, mark: { known: true, value } }) as typeof listed),
  mode: 'standard',
  crossAvailable: '5800',
};
const holding = (asset: string, amount: Dec, price: Dec, where: Holding['where']): Holding => ({
  asset,
  name: null,
  amount,
  price,
  value: mul(amount, price, 'half-up'),
  change24h: null,
  where,
});
const exit = (trigger: Dec) => partial<NonNullable<Position['stop']>>({ trigger });
const plug: Plug = partial<Plug>({
  account: live(partial<Account>({ everything: '9997.501238' })),
  positions: live(
    held.map((one) =>
      partial<Position>({
        market: one.symbol,
        side: one.side,
        size: one.size,
        mark: one.markPrice,
        stop: one.symbol === 'BTC-PERP' ? exit('47100') : null,
        target: one.symbol === 'ETH-PERP' ? exit('1430') : null,
      }),
    ),
  ),
  holdings: live([
    holding('USDC', '7000', '1', 'trading'),
    holding('XRP', '997.13', '0.8028', 'trading'),
    holding('ETH', '0.31', '1580.9', 'wallet'),
  ]),
  owned: live([partial<Owned>({ market: 'XRP-USDC', asset: 'XRP', guards: [{ price: '0.7411', size: '900.1' }], stop: exit('0.7411') })]),
  orders: live([
    partial<Order>({ id: '1', market: 'SOL-PERP', kind: 'limit', side: 'buy', price: '55.5', size: '3', filled: '0' }),
    partial<Order>({ id: '2', market: 'LINK-USDC', kind: 'limit', side: 'buy', price: '7.3', size: '41', filled: '0' }),
    partial<Order>({ id: '3', market: 'XRP-USDC', kind: 'limit', side: 'sell', price: '0.8811', size: '97.03', filled: '0' }),
  ]),
  quotes: live(
    Object.fromEntries(
      [...Object.entries(MARKS), ['LINK-USDC', '7.802'], ['XRP-USDC', '0.8028']].map(([id, mark]) => [id, partial<Quote>({ mark })]),
    ),
  ),
  markets: live([
    ...Object.keys(MARKS).map((id) => partial<Market>({ id, base: id.slice(0, -5), quote: 'USDC', kind: 'perp' })),
    ...['LINK', 'XRP'].map((base) => partial<Market>({ id: `${base}-USDC`, base, quote: 'USDC', kind: 'spot' })),
  ]),
  whatIf: (prices) => whatIf(prices, { account, sums: { equity: '7000', free: '5800', marginUsed: '900' } }),
});
const BENDS = [-0.0457, -0.0769, -0.0956, 0.0975, -0.0643].flatMap((x) => [x - 0.0002, x + 0.0002]);
const MOVES = [...Array.from({ length: 41 }, (_, i) => -0.2 + (i / 40) * 0.4), ...BENDS].sort((a, b) => a - b);
/** What main said at each of them before the line was made in one go (846a04f88), one price after the other. */
const BEFORE = [
  -286.0704928, -271.17217166, -256.27385052, -241.37552938, -226.47720824, -211.5788871, -196.68056596, -181.78224482, -166.88392368,
  -151.98560254, -137.0872814, -130.8299865212, -130.3607437896, -126.90043716, -120.49246192, -118.6341491004, -118.2651015668,
  -110.31491628, -103.807911358, -103.4122384364, -99.87307824, -91.2409802, -87.7018200036, -87.110673377, -76.58081176, -57.43560882,
  -38.29040588, -19.14520294, 0, 19.14520294, 38.29040588, 57.43560882, 76.58081176, 95.7260147, 114.87121764, 134.01642058, 153.16162352,
  172.30682646, 186.2828246062, 187.035673397, 191.25991, 209.6261561, 227.9924022, 246.3586483, 264.7248944, 283.0911405, 301.4573866,
  319.8236327, 338.1898788, 356.5561249, 374.922371,
];

// Catches: a figure of the line that moved by a digit, or a stop, a target, a coin or a waiting order that the line no longer counts.
it('says the same fifty figures as before, with trades, a stop, a target, owned coins and waiting orders', () => {
  const n = readNow(plug),
    all = ifEach(plug, n, MOVES);
  expect(all.map((x) => x.change)).toEqual(BEFORE);
  // And each of them is what somebody reads who points at that price.
  expect(all).toEqual(MOVES.map((move) => ifAll(plug, n, move)));
  // The account has all of it on the way.
  expect(all[0]!.ends.map((x) => x.ends)).toEqual(['stop', 'target', null]);
  expect(all[0]!.opened.map((x) => x.market)).toEqual(['SOL-PERP']);
  expect(all[0]!.own.map((x) => x.asset)).toEqual(['XRP', 'LINK']);
});

// Catches: a total that counts the money of an idea, beside a fall that leaves out what the idea would lose (beta, 31 Dec 2026).
it('counts what an idea holds at each of those prices, and says nothing while that isn’t known', () => {
  const holds: AloneRun['holds'] = [{ side: 'long', size: '0.1', coin: 'BTC', stop: { at: '47000', loss: '240' } }];
  const withIdea = (runs: Known<readonly AloneRun[]>): Plug => ({ ...plug, also: live<Also>(alsoOf({ runs })) });
  const idea = withIdea({ is: 'known', at: 0, value: [partial<AloneRun>({ id: 'i', coin: 'BTC', state: 'running', holds, made: null })] });
  const n = readNow(idea);
  expect(countedOf(idea)).toBe('all');
  for (const [move, makes] of [
    ['-0.2', '-240'],
    ['-0.01', '-49.3573'],
    ['0.2', '987.146'],
  ] as const) {
    const [before, now] = [projectAll(plug, n, move), projectAll(idea, n, move)];
    expect(now.byIdeas).toBe(makes);
    expect(now.change).toBe(add(before.change!, makes));
    // Of the account's own trades and coins nothing else is said than before.
    expect([now.trades, now.coins, now.ends]).toEqual([before.trades, before.coins, before.ends]);
  }
  expect(projectAll(idea, n, '-0.2', { symbol: 'ETH', markets: ['ETH-PERP'] }).byIdeas).toBe('0');
  expect(countedOf(withIdea({ is: 'loading' }))).toBe('reading');
  const dark = withIdea({ is: 'unknown', why: '' });
  expect(countedOf(dark)).toBe('unread');
  expect(uncountedWords(dark)).toBe('What your ideas hold can’t be read right now, so this isn’t known.');
  // Catches: what a copied trader holds called an idea's.
  const copy = { ...partial<AloneRun>({ id: 'c', state: 'running', holds: null, made: null }), what: 'copy', coin: null } as const;
  const copied: Plug = { ...plug, also: live<Also>(alsoOf({ runs: { is: 'known', at: 0, value: [copy] } })) };
  expect(countedOf(copied)).toBe('unread');
  expect(uncountedWords(copied)).toBe('What your copied traders hold can’t be read right now, so this isn’t known.');
});

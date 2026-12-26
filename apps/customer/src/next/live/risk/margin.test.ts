import { describe, expect, it } from 'vitest';
import { hurtFixture, stopOrder, waitingOrder } from '../../../features/trade/risk/__fixtures__/hurt-fixture';
import { moveBy, percentMove, type HurtAccount } from '../../../features/trade/risk/hurt';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import { mul } from '../../base/dec';
import { byLoss } from '../../base/trade-risk';
import { whatIf } from '../act';
import type { Risked } from './margin';

/** The exchange keeps 1 % of a position here, in one step. */
const tiers = { known: true, value: [{ minNotional: '0', maxLeverageBps: 500_000, maintenanceRate: '0.01', maintenanceDeduction: '0' }] };
const market = (symbol: string) =>
  ({
    ...hurtFixture('isolated').markets!.find((one) => one.symbol === 'ETH-PERP')!,
    symbol,
    tickSize: '0.01',
    marginTiers: tiers,
  }) as NonNullable<HurtAccount['markets']>[number];
const held = (symbol: string, over: Partial<VenuePosition> = {}): VenuePosition => ({
  symbol,
  side: 'long',
  size: '50',
  entryPrice: '100',
  markPrice: '100',
  unrealisedPnl: '0',
  marginMode: 'cross',
  margin: '500',
  leverageBps: 100_000,
  liquidationPrice: { known: false },
  ...over,
});
/** 1,000 dollars behind what is open. Two longs of 5,000 want 50 each kept, so 900 is left above that. */
const account = (positions: VenuePosition[], orders: VenueOrder[] = [], more: Partial<Risked> = {}): Risked => ({
  positions,
  orders,
  protections: [],
  markets: ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'].map(market),
  mode: 'standard',
  crossAvailable: '900',
  ...more,
});
const at = (own: HurtAccount, prices: Record<string, string>) =>
  whatIf(prices, { account: own, sums: { equity: '1000', free: '0', marginUsed: '1000' } });
const [BTC, ETH] = ['BTC-PERP', 'ETH-PERP'];
const both = (price: string) => ({ [BTC]: price, [ETH]: price });
const ends = (own: HurtAccount, prices: Record<string, string>) => at(own, prices).positions.map((one) => one.ends);

// Catches: two longs that each survive a fall alone, told as surviving it together, while the exchange closes both.
describe('trades that share a margin fall together', () => {
  // Alone: 1,000 − 50 × d = 0.5 × (100 − d) + 50, so each of them holds until 81.82, and the exchange says so.
  const two = account([BTC, ETH].map((one) => held(one, { liquidationPrice: { known: true, value: '81.8182' } })));
  it('each alone holds at 85, both together are gone before 91', () => {
    expect(ends(two, { [BTC]: '85' })).toEqual([null, null]);
    expect(at(two, { [BTC]: '85' }).unsure).toBeUndefined();
    // Together: 1,000 − 100 × d = 1 × (100 − d), so at d = 9.0909 there is nothing left above what must be kept.
    const then = at(two, both('85'));
    expect(then.positions).toMatchObject([
      { ends: 'liquidation', price: '90.91', profit: expect.stringMatching(/^-454\.5/) },
      { ends: 'liquidation', price: '90.91', profit: expect.stringMatching(/^-454\.5/) },
    ]);
    // 909.09 is lost by then, and the exchange may keep the last 90.91 as well: all of the 1,000.
    expect(then.change).toMatch(/^-909/);
    expect(Number(then.worst)).toBeCloseTo(-1000, 0);
    expect(ends(two, both('91'))).toEqual([null, null]);
    expect(at(two, both('91'))).toMatchObject({ change: '-900' });
  });
  it('a short that gains beside a long carries it past its own liquidation price', () => {
    const hedged = account([
      held(BTC, { liquidationPrice: { known: true, value: '81.8182' } }),
      held(ETH, { side: 'short', liquidationPrice: { known: true, value: '117.8218' } }),
    ]);
    expect(ends(hedged, { [BTC]: '80' })).toEqual(['liquidation', 'liquidation']);
    expect(at(hedged, both('80'))).toMatchObject({ change: '0', positions: [{ ends: null }, { ends: null }] });
  });
  it('a stop that fills on the way keeps the rest, and one with a limit can’t be counted on', () => {
    const stopped = (type?: string) => account(two.positions.slice(), [stopOrder(BTC, 'sell', '95', '50', type)]);
    // 250 is lost at 95 and 600 at 88: 150 is left, and the one that is still open wants 44 kept.
    expect(at(stopped(), both('88')).positions).toMatchObject([
      { ends: 'stop', price: '95' },
      { ends: null, price: '88' },
    ]);
    expect(at(stopped(), both('88')).unsure).toBeUndefined();
    expect(at(stopped('limit'), both('88')).unsure).toBe(true);
  });
  // Catches Home charging all 50 to the stop or treating the two moves as simultaneous.
  it('compares the stopped part and the remainder, retaining the shared margin behind each move', () => {
    const own = account(two.positions.slice(), [stopOrder(BTC, 'sell', '98', '25')]);
    const trades = own.positions.map((p) => ({ market: p.symbol, side: p.side, mark: p.markPrice, guardsRead: 'known' as const }));
    const compare = (percent: number) => byLoss((prices) => at(own, prices), trades, percent);
    // 25 lose 2 at the stop. The other 25 lose 5. The unprotected trade loses the full 250.
    expect(compare(5).map((r) => [r.trade.market, r.change])).toEqual([
      [ETH, '-250'],
      [BTC, '-175'],
    ]);
    // A fall in ETH can force both trades out, the same fall in BTC cannot.
    expect(compare(20).map((r) => [r.trade.market, r.liquidated])).toEqual([
      [ETH, [BTC, ETH]],
      [BTC, []],
    ]);
  });
  it('an order that adds on the way brings it nearer', () => {
    const more = account(two.positions.slice(0, 1), [waitingOrder({ symbol: BTC, side: 'buy', price: '95', remaining: '50' })], {
      crossAvailable: '950',
    });
    // Alone at 85: 750 is lost and 250 is left. With 50 more from 95: 1,250 is lost.
    expect(ends({ ...more, orders: [] }, { [BTC]: '85' })).toEqual([null]);
    expect(at(more, { [BTC]: '85' }).positions).toMatchObject([{ ends: 'liquidation', fills: 1 }]);
  });
  it('one with a margin of its own goes alone', () => {
    const own = account(
      [held(BTC, { marginMode: 'isolated', margin: '500', liquidationPrice: { known: true, value: '90.91' } }), held(ETH)],
      [],
      {
        crossAvailable: '950',
      },
    );
    expect(at(own, both('88')).positions).toMatchObject([
      { ends: 'liquidation', price: '90.91' },
      { ends: null, price: '88' },
    ]);
  });
  it('says that it can’t be ruled out where the exchange doesn’t say enough', () => {
    const blind = { ...two, mode: null, crossAvailable: null, markets: null };
    expect(at(blind, both('95')).unsure).toBe(true);
    expect(at(blind, both('105')).unsure).toBeUndefined();
    // Its own price is the right one while nothing else moves.
    expect(at(blind, { [BTC]: '85' }).unsure).toBeUndefined();
    expect(ends(blind, { [BTC]: '80' })).toContain('liquidation');
  });
});

// Catches: Home saying that they survive a fall of which "What can hurt me?" says that it liquidates them.
it.each(['isolated', 'sharedStocks', 'ownBesideShared', 'mixed', 'twoAccounts'] as const)(
  'says the same as “What can hurt me?”: %s',
  (name) => {
    const own = hurtFixture(name);
    for (const percent of ['5', '10', '20', '35', '60', '90'])
      for (const falls of [true, false]) {
        const by = `${falls ? '0' : '1'}.${falls ? String(100 - Number(percent)).padStart(2, '0') : percent.padStart(2, '0')}`;
        const then = at(own, Object.fromEntries(own.positions.map((one) => [one.symbol, mul(one.markPrice, by, 'half-up')])));
        const gone = moveBy(own, () => percentMove(percent, falls))
          .closes.filter((one) => one.by === 'liquidation')
          .map((one) => one.position.symbol)
          .sort();
        expect([
          percent,
          falls,
          then.positions
            .filter((one) => one.ends === 'liquidation')
            .map((one) => one.market)
            .sort(),
        ]).toEqual([percent, falls, gone]);
      }
  },
);

// Catches: "what if it falls to 0" answered with nothing, or with a sum that breaks on a price of nought.
it('a price of nothing closes a long by force and pays a short in full', () => {
  expect(ends(account([held(BTC)]), { [BTC]: '0' })).toEqual(['liquidation']);
  const short = at(account([held(BTC, { side: 'short' })]), { [BTC]: '0' });
  expect(short.change).toBe('5000');
  expect(short.positions[0]).toMatchObject({ ends: null, profit: '5000', price: '0' });
});

// Catches: "If every price falls 10%" that adds up the open trades alone, while a buy waits on the way down with a stop under it (#19144).
describe('an order that waits where no trade is open', () => {
  const SOL = 'SOL-PERP';
  const listed = [BTC, ETH, SOL].map((symbol) => ({ ...market(symbol), mark: { known: true, value: '100' } as const }));
  const from = (positions: VenuePosition[], orders: VenueOrder[], more: Partial<Risked> = {}) =>
    account(positions, orders, { markets: listed, ...more });
  const buy = (price: string, remaining: string, more: Partial<VenueOrder> = {}) =>
    waitingOrder({
      symbol: SOL,
      side: 'buy',
      price,
      amount: remaining,
      remaining,
      locked: String((Number(price) * Number(remaining)) / 5),
      ...more,
    });
  const behind = (order: VenueOrder, parent: string | null = 'c1'): VenueOrder => ({
    ...order,
    venueClientOrderId: null,
    waitsForEntry: true,
    parentClientOrderId: parent,
  });
  const stop = (price: string, size: string, type?: string) => behind(stopOrder(SOL, 'sell', price, size, type));
  /** One BTC long of 1,000, which loses 100 of it at 90. */
  const one = (orders: VenueOrder[], more: Partial<Risked> = {}) =>
    from([held(BTC, { size: '10' })], orders, { crossAvailable: '990', ...more });
  const fall = (own: HurtAccount, price: string) => at(own, { [BTC]: price, [SOL]: price });

  it('counts from its own price, up to its stop', () => {
    const own = one([buy('94', '20'), stop('91', '20')]);
    // Not met yet: the BTC long alone.
    expect(fall(own, '95')).toMatchObject({ change: '-50', equity: '950', positions: [{ market: BTC }] });
    // 20 bought at 94 stand at 92.
    expect(fall(own, '92')).toMatchObject({
      change: '-120',
      positions: [
        { market: BTC, profit: '-80' },
        { market: SOL, opens: true, profit: '-40', ends: null, price: '92', fills: 1 },
      ],
    });
    // And they are sold at 91, wherever the price goes from there.
    for (const price of ['90', '80'])
      expect(fall(own, price).positions[1]).toEqual({
        market: SOL,
        opens: true,
        profit: '-60',
        ends: 'stop',
        price: '91',
        fills: 1,
        met: [
          { what: 'buy', price: '94' },
          { what: 'stop', price: '91' },
        ],
        toStop: null,
      });
    expect(fall(own, '90')).toMatchObject({ change: '-160', openProfit: '-160', equity: '840' });
    expect(fall(own, '90').unsure).toBeUndefined();
    expect(fall(own, '90').leftOut).toBeUndefined();
    // A rise never meets a buy that waits below.
    expect(fall(own, '110')).toMatchObject({ change: '100', positions: [{ market: BTC }] });
  });
  it('counts for somebody who has no trade open, and a sale on the way up as a short', () => {
    const none = from([], [buy('94', '20'), stop('91', '20')], { crossAvailable: '1000' });
    expect(at(none, { [SOL]: '90' })).toMatchObject({ change: '-60', equity: '940' });
    const target = behind(stopOrder(SOL, 'buy', '104', '20'));
    const sale = from([], [buy('106', '20', { side: 'sell' }), target], { crossAvailable: '1000' });
    expect(at(sale, { [SOL]: '110' })).toMatchObject({ change: '-80', positions: [{ opens: true, ends: null }] });
  });
  it('adds up several, each with its own stop, and one that rests just beyond the price of now', () => {
    const second = buy('92', '10', { venueOrderId: '2', venueClientOrderId: 'c2' });
    const own = from([], [buy('94', '20'), stop('91', '20'), second, behind(stopOrder(SOL, 'sell', '89', '10'), 'c2')]);
    // 20 × (91 − 94) and 10 × (90 − 92)
    expect(at(own, { [SOL]: '90' })).toMatchObject({ change: '-80', positions: [{ ends: null, fills: 2 }] });
    expect(at(from([], [buy('100.2', '10')]), { [SOL]: '99' }).change).toBe('-12');
  });
  it('names an order that nobody can count, and leaves it out', () => {
    const [first, second] = [buy('94', '20', { venueClientOrderId: null }), buy('92', '10', { venueClientOrderId: null })];
    const whose = behind(stopOrder(SOL, 'sell', '91', '20'), null);
    expect(fall(one([first, second, whose]), '90')).toMatchObject({ change: '-100', leftOut: [SOL] });
    // With one order there it can only be its own.
    expect(fall(one([first, whose]), '90')).toMatchObject({ change: '-160' });
    const unread = one([buy('94', '20')], { markets: listed.slice(0, 1) });
    expect(fall(unread, '90')).toMatchObject({ change: '-100', leftOut: [SOL] });
  });
  it('says so where the exchange may close it by force, and fills nothing once the margin is gone', () => {
    const apart = (leverageBps: number, orders: VenueOrder[]) =>
      one(orders, { set: new Map([[SOL, { marginMode: 'isolated', leverageBps }]]) });
    // 5 times its own margin: it brings 18.80 for each, which is gone before 75, and before that it holds.
    const bare = apart(50_000, [buy('94', '20')]);
    expect(fall(bare, '85').positions[1]).toMatchObject({ ends: null, profit: '-180' });
    const [, closed] = fall(bare, '75').positions;
    expect(closed).toMatchObject({ opens: true, ends: 'liquidation' });
    expect(Number(closed!.price)).toBeGreaterThan(75.2);
    expect(Number(closed!.price)).toBeLessThan(79);
    // Its stop closes it first, but not where the leverage leaves less room than that.
    expect(fall(apart(50_000, [buy('94', '20'), stop('91', '20')]), '75').positions[1]).toMatchObject({ ends: 'stop', profit: '-60' });
    expect(fall(apart(400_000, [buy('94', '20'), stop('91', '20')]), '75').positions[1]).toMatchObject({ ends: 'liquidation' });
    // With the margin of the whole account behind it, or while nobody knows, none of that is said.
    for (const set of [undefined, new Map([[SOL, { marginMode: 'cross' as const, leverageBps: 400_000 }]])])
      expect(fall(one([buy('94', '20'), stop('91', '20')], { set }), '75')).toMatchObject({
        positions: [{}, { ends: 'stop' }],
      });
    expect(fall(one([buy('94', '20'), stop('91', '20')]), '75').unsure).toBeUndefined();
    const two = from(
      [BTC, ETH].map((symbol) => held(symbol)),
      [buy('89', '20')],
    );
    // Both are closed at 90.91, so the order at 89 never fills.
    const gone = at(two, { ...both('85'), [SOL]: '85' });
    expect(gone.positions.map((x) => [x.market, x.ends])).toEqual([
      [BTC, 'liquidation'],
      [ETH, 'liquidation'],
    ]);
  });
});

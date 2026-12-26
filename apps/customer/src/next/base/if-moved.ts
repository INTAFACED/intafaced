/**
 * What a move does to what somebody owns and trades together: of one coin, or of everything at once. This is the one sum behind the search line
 * ("what if btc falls 10%"), Home's line, the move that can be changed by hand, and what the reading says about it.
 */
import type { Dec, Holding, Market, MarketId, Order, Owned, Plug, Position, WhatIf } from '../plug.ts';
import { abs, add, cmp, div, max, min, mul, sub } from './dec.ts';
import { waitingSize } from './distance.ts';

/** What waits on a coin: the stop our service watches, or an order that rests at the exchange. */
export interface Waits {
  readonly what: 'buy' | 'sell' | 'stop';
  readonly price: Dec;
  readonly size: Dec;
}
/** A coin somebody has, or would have once their order fills, with what waits on it. */
export interface Coin extends Pick<Holding, 'asset' | 'value'> {
  readonly market?: MarketId;
  readonly amount?: Dec;
  readonly price?: Dec | null;
  readonly waits?: readonly Waits[];
}
/** A coin at the other price, where something of it was bought or sold on the way. */
export interface CoinThere {
  readonly asset: string;
  readonly market: MarketId | null;
  /** All of it: what was held, what was sold on the way and what was bought. */
  readonly change: Dec;
  /** What fills on the way, the nearest first. `makes`: what was bought, at the price it stands at then. */
  readonly met: readonly (Waits & { readonly makes: Dec | null })[];
  /** What is left there, bought ones included. */
  readonly left: Dec;
  /** The dollars that were got for what was sold, less those that were paid. */
  readonly cash: Dec;
  /** Nothing that is worth saying is left: it was all sold at a stop, or by a sale that waited. */
  readonly ends: 'stop' | 'target' | null;
}

export interface IfMoved {
  /** Both together. Null, like `trades`: what it does to the open trades can't be worked out now. */
  readonly change: Dec | null;
  readonly trades: Dec | null;
  /** What the coins themselves make or lose. One without a price now isn't counted. */
  readonly coins: Dec;
  /** It can't be ruled out that some of them are closed by force on the way. */
  readonly unsure: boolean;
  /** Only where some are closed by force: `change` when the exchange keeps what was left behind them too. Null: not known. */
  readonly worst?: Dec | null;
  /** Each trade there: at its stop, at its target, closed by force, or still open. One that a waiting order opens on the way `opens`. */
  readonly ends: WhatIf['positions'];
  /** The markets of waiting orders that would open a trade and are in none of these sums, because nobody can say what they make. */
  readonly leftOut: readonly MarketId[];
  /** The coins of which something is sold or bought on the way. */
  readonly own: readonly CoinThere[];
}

/** The coin that a market buys and sells for dollars. Null: it is a market of futures, or one that is paid in something else. */
export const coinIn = (m: Market | undefined): string | null => (m?.kind === 'spot' && m.quote === 'USDC' ? m.base : null);
/** An order that rests on a coin's own market. One that waits for another, or that closes a trade, is no such order. */
export const resting = (orders: readonly Order[]): { market: MarketId; side: Order['side']; price: Dec; size: Dec }[] =>
  orders.flatMap((o) =>
    o.kind === 'limit' && o.price && !o.trigger && (o.role ?? 'entry') === 'entry' && !o.waitsFor && !o.closesOnly
      ? [{ market: o.market, side: o.side, price: o.price, size: waitingSize(o) }]
      : [],
  );
/** A market where an order waits that would open a trade. `mark`: null where it has no price here, so nobody can say what the order does. */
export interface Opening {
  readonly market: MarketId;
  readonly mark: Dec | null;
}
/** Those of a trader. A coin is bought and not opened, so it is no such market (`resting`), and neither is one where a trade is open already. */
export const openingIn = (
  orders: readonly Order[],
  held: (market: MarketId) => boolean,
  marketOf: (market: MarketId) => Market | undefined,
  markOf: (market: MarketId) => Dec | null | undefined,
): Opening[] =>
  [...new Set(orders.flatMap((o) => ((o.role ?? 'entry') === 'entry' && !o.waitsFor && !o.closesOnly ? [o.market] : [])))].flatMap(
    (market) => (held(market) || marketOf(market)?.kind === 'spot' ? [] : [{ market, mark: markOf(market) ?? null }]),
  );
/** "XRP", "XRP and SOL", "XRP, SOL and ETH". */
export const listed = (names: readonly string[]): string =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
/** Which waiting orders a sum leaves out, in a few words. Empty: none. */
export const leftOutWords = (names: readonly string[]): string =>
  names.length ? `the waiting ${listed(names)} order${names.length > 1 ? 's aren’t' : ' isn’t'} counted` : '';
/** What the open trades alone make there: what a waiting order's trade makes is in `trades`, and stands in no row of them. */
export const heldOnly = ({ trades, ends }: Pick<IfMoved, 'ends'> & { trades: Dec }): Dec =>
  sub(trades, add('0', ...ends.flatMap((one) => (one.opens ? [one.profit] : []))));
export const guarding = (owned: readonly Owned[] | null): { market: MarketId; price: Dec; size: Dec }[] =>
  (owned ?? []).flatMap((x) =>
    (x.guards ?? (x.stop ? [{ price: x.stop.trigger, size: mul(x.size, x.stop.covers ?? '1', 'floor') }] : [])).map((one) => ({
      market: x.market,
      ...one,
    })),
  );
/**
 * The coins with what waits on each. Only those in the trading account can be sold or bought there; a coin that isn't held yet and has a
 * buy that waits is among them with nothing in it. `coinIn`: which coin a market trades, null for every other kind of market.
 */
export function withWaits(
  holdings: readonly (Pick<Holding, 'asset' | 'amount' | 'price' | 'value' | 'onItsWay'> & { readonly where?: Holding['where'] })[],
  orders: ReturnType<typeof resting>,
  stops: ReturnType<typeof guarding>,
  coinIn: (market: MarketId) => string | null,
  priceIn: (market: MarketId) => Dec | null,
): Coin[] {
  const by = new Map<string, { market: MarketId; waits: Waits[] }>();
  const put = (market: MarketId, one: Waits): void => {
    const asset = coinIn(market);
    if (asset === null || cmp(one.size, '0') <= 0) return;
    const there = by.get(asset) ?? { market, waits: [] };
    there.waits.push(one);
    by.set(asset, there);
  };
  for (const { market, side, price, size } of orders) put(market, { what: side, price, size });
  for (const { market, price, size } of stops) put(market, { what: 'stop', price, size });
  const all = holdings.map((one): Coin => {
    const there = one.where === 'trading' && !one.onItsWay ? by.get(one.asset) : undefined;
    if (there) by.delete(one.asset);
    return { asset: one.asset, value: one.value, amount: one.amount, price: one.price, ...there };
  });
  const bought = [...by].flatMap(([asset, { market, waits }]): Coin[] => {
    const price = priceIn(market);
    return price && waits.some((one) => one.what === 'buy') ? [{ asset, market, value: '0', amount: '0', price, waits }] : [];
  });
  return [...all, ...bought];
}

/** The same price, in the units of this coin. The future of a cheap coin counts it by the thousand. */
const NEAR = '0.02';
/** One coin once its price has moved, with what fills on the way there: the nearest first, and never more sold than there is. Before fees. */
function coinThere(one: Coin, move: Dec, to: Dec | null): CoinThere {
  const { asset, market = null, value, amount, price: now, waits = [] } = one,
    still = (): CoinThere => ({ asset, market, change: mul(value!, move, 'half-up'), met: [], left: amount ?? '0', cash: '0', ends: null }),
    price = now ?? (amount && cmp(amount, '0') > 0 ? div(value!, amount, 'half-up') : null);
  if (!price || amount === undefined) return still();
  const by = mul(price, add('1', move), 'half-up'),
    at = to !== null && cmp(abs(sub(by, to)), mul(to, NEAR, 'floor')) <= 0 ? to : by,
    falls = cmp(move, '0') < 0,
    way = waits
      .filter((x) => (falls ? x.what !== 'sell' && cmp(x.price, at) >= 0 : x.what === 'sell' && cmp(x.price, at) <= 0))
      .sort((a, b) => (falls ? cmp(b.price, a.price) : cmp(a.price, b.price)));
  let left = amount,
    cash: Dec = '0';
  const met = way.flatMap((x): CoinThere['met'] => {
    if (x.what === 'buy') {
      left = add(left, x.size);
      cash = sub(cash, mul(x.size, x.price, 'half-up'));
      return [{ ...x, makes: mul(x.size, sub(at, x.price), 'half-up') }];
    }
    const size = min(x.size, max(left, '0'));
    if (cmp(size, '0') <= 0) return [];
    left = sub(left, size);
    cash = add(cash, mul(size, x.price, 'half-up'));
    return [{ ...x, size, makes: null }];
  });
  if (!met.length && at === by) return still();
  const last = met.findLast((x) => x.what !== 'buy');
  return {
    asset,
    market,
    change: sub(add(mul(left, at, 'half-up'), cash), value!),
    met,
    left,
    cash,
    ends: last && cmp(mul(left, '100', 'floor'), amount) < 0 ? (last.what === 'stop' ? 'stop' : 'target') : null,
  };
}
/** What the trading lot loses from now if all its stops fill, in the same order as a price move. */
export function coinAtStops(x: Owned): { change: Dec; fees: boolean } | null {
  const s = x.stop;
  if (x.stopsRead !== 'known' || !s || x.value === null || (s.covers !== undefined && cmp(s.covers, '1') < 0)) return null;
  if (s.ahead != null) return { change: s.ahead, fees: true };
  const waits = guarding([x]).map(({ price, size }) => ({ price, size, what: 'stop' as const }));
  const sold = coinThere({ asset: x.asset, amount: x.size, value: x.value, waits }, '-1', null);
  const last = sold.met.at(-1);
  if (!last) return null;
  // covers is authoritative: the exchange can sell every whole lot and still leave dust. Mark it at the last stop.
  const left = mul(sold.left, last.price, 'half-up');
  if (s.result != null && x.cost != null && sold.met.every((g) => cmp(g.price, s.trigger) === 0)) {
    const paid = mul(x.cost, sub(x.size, sold.left), 'half-up');
    return { change: sub(add(paid, s.result, left), x.value), fees: true };
  }
  return { change: add(sold.change, left), fees: false };
}
/**
 * `move`: "-0.1" is 10 % down. `trades` and `coins` are those that move with it, and `opening` the markets where an order waits that would open
 * a trade: once its price is met it makes or loses like any other. `to`: the price that was named for one coin, so that an order at exactly that
 * price is met.
 */
export function ifMoved(
  whatIf: Plug['whatIf'],
  trades: readonly Pick<Position, 'market' | 'mark'>[],
  coins: readonly Coin[],
  move: Dec,
  opening: readonly Opening[] = [],
  to: Dec | null = null,
): IfMoved {
  const at = add('1', move);
  const goes = [...opening, ...trades].flatMap(({ market, mark }) => (mark === null ? [] : [[market, mul(mark, at, 'half-up')] as const]));
  const there = goes.length ? whatIf(Object.fromEntries(goes)) : null;
  const own = coins.filter((one) => one.asset !== 'USDC' && one.value !== null).map((one) => coinThere(one, move, to));
  const made = there ? (there.change ?? null) : '0';
  const held = add('0', ...own.map((one) => one.change));
  return {
    change: made === null ? null : add(made, held),
    trades: made,
    coins: held,
    ends: there?.positions ?? [],
    leftOut: [...opening.flatMap(({ market, mark }) => (mark === null ? [market] : [])), ...(there?.leftOut ?? [])],
    own: own.filter((one) => one.met.length > 0),
    unsure: there?.unsure === true,
    ...(there?.worst === undefined ? {} : { worst: there.worst === null ? null : add(there.worst, held) }),
  };
}

/** Who is closed by force, in a few words. Empty: nobody, and that is sure. */
export const forced = (names: readonly string[], unsure: boolean): string =>
  names.length ? `${names.join(', ')}${unsure ? ', and more can’t be ruled out' : ''}` : unsure ? 'can’t be ruled out' : '';

/**
 * What a move does to what somebody owns and trades together: of one coin, or of everything at once. This is the one sum behind the search line
 * ("what if btc falls 10%"), Home's line, the move that can be changed by hand, and what the reading says about it.
 */
import type { Dec, Holding, Market, MarketId, Order, Owned, Plug, Position, WhatIf } from '../plug.ts';
import { abs, add, cmp, div, max, min, mul, sub } from './dec.ts';
import { feesOf, netThere } from './at-price.ts';
import { forAll } from './cover.ts';
import { waitingSize } from './distance.ts';

/** What waits on a coin: the stop our service watches, or an order that rests at the exchange. */
export interface Waits {
  readonly what: 'buy' | 'sell' | 'stop';
  readonly price: Dec;
  readonly size: Dec;
  /** What all of it pays when it fills. Not there: not known. */
  readonly fee?: Dec;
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
  /** Only where something fills: whether its fees are in these figures, as in `WhatIf`. */
  readonly fees?: WhatIf['fees'];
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
  /** Only where something fills on the way: whether its fees are counted, as in `WhatIf`. */
  readonly fees?: WhatIf['fees'];
  /** Each open trade there: at its stop, at its target, closed by force, or still open. */
  readonly ends: WhatIf['positions'];
  /** Where a waiting order opens a trade on the way. What it makes is in `trades`. */ readonly opened: NonNullable<WhatIf['opened']>;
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
/** An order that would open a trade, or add to one: it closes nothing, and waits for no other order. */
export const entry = (o: Order): boolean => (o.role ?? 'entry') === 'entry' && !o.closesOnly && !o.waitsFor;
/** What the open trades alone make there: what a waiting order's trade makes is in `trades`, and stands in no row of them. */
export const heldOnly = ({ opened }: Pick<IfMoved, 'opened'>, trades: Dec): Dec =>
  sub(trades, add('0', ...opened.flatMap(({ profit, ...one }) => (profit === null ? [] : [netThere({ ...one, profit })]))));
export const guarding = (owned: readonly Owned[] | null): { market: MarketId; price: Dec; size: Dec; fee?: Dec }[] =>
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
  for (const { market, ...one } of stops) put(market, { what: 'stop', ...one });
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
/** One coin once its price has moved, with what fills on the way there: the nearest first, and never more sold than there is. What fills pays its fee. */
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
  const fees: boolean[] = [];
  const pays = (x: Waits, size: Dec): Dec => {
    fees.push(x.fee !== undefined);
    return x.fee === undefined ? '0' : size === x.size ? x.fee : div(mul(x.fee, size, 'ceil'), x.size, 'ceil');
  };
  const met = way.flatMap((x): CoinThere['met'] => {
    if (x.what === 'buy') {
      left = add(left, x.size);
      cash = sub(cash, add(mul(x.size, x.price, 'half-up'), pays(x, x.size)));
      return [{ ...x, makes: mul(x.size, sub(at, x.price), 'half-up') }];
    }
    const size = min(x.size, max(left, '0'));
    if (cmp(size, '0') <= 0) return [];
    left = sub(left, size);
    cash = add(cash, sub(mul(size, x.price, 'half-up'), pays(x, size)));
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
    ...(fees.length ? { fees: feesOf(fees) } : {}),
    ends: last && cmp(mul(left, '100', 'floor'), amount) < 0 ? (last.what === 'stop' ? 'stop' : 'target') : null,
  };
}
/** What the trading lot loses from now if all its stops fill, in the same order as a price move. */
export function coinAtStops(x: Owned): { change: Dec; fees: boolean } | null {
  const s = x.stop;
  if (x.stopsRead !== 'known' || !s || x.value === null || !forAll(s)) return null;
  if (s.ahead != null) return { change: s.ahead, fees: true };
  const waits = guarding([x]).map(({ market: _market, ...one }) => ({ ...one, what: 'stop' as const }));
  const sold = coinThere({ asset: x.asset, amount: x.size, value: x.value, waits }, '-1', null);
  const last = sold.met.at(-1);
  if (!last) return null;
  // covers is authoritative: the exchange can sell every whole lot and still leave dust. Mark it at the last stop.
  const left = mul(sold.left, last.price, 'half-up');
  if (sold.fees === true) return { change: add(sold.change, left), fees: true };
  if (s.result != null && x.cost != null && sold.met.every((g) => cmp(g.price, s.trigger) === 0)) {
    const paid = mul(x.cost, sub(x.size, sold.left), 'half-up');
    return { change: sub(add(paid, s.result, left), x.value), fees: true };
  }
  return { change: add(sold.change, left), fees: false };
}
/**
 * `move`: "-0.1" is 10 % down. `trades` and `coins` are those that move with it, and `opening` the markets where an order waits that would open
 * a trade: that one needs margin too. `to`: the price that was named for one coin, so that an order at exactly that price is met.
 */
export const ifMoved = (
  whatIf: Plug['whatIf'],
  trades: readonly Pick<Position, 'market' | 'mark'>[],
  coins: readonly Coin[],
  move: Dec,
  opening: readonly Opening[] = [],
  to: Dec | null = null,
): IfMoved => movesOf(whatIf, trades, coins, opening)(move, to);
interface Opening {
  readonly market: MarketId;
  readonly mark: Dec | null;
}
/** The same for many moves of one account, such as a line: what is the same for all of them is made once. */
export function movesOf(
  whatIf: Plug['whatIf'],
  trades: readonly Pick<Position, 'market' | 'mark'>[],
  coins: readonly Coin[],
  opening: readonly Opening[] = [],
): (move: Dec, to?: Dec | null) => IfMoved {
  const marks = [...opening, ...trades].flatMap(({ market, mark }) => (mark === null ? [] : [{ market, mark }]));
  // Without a price nobody can ask what the order makes, so it is told as one that isn't counted.
  const unpriced = opening.flatMap(({ market, mark }) => (mark === null ? [{ market, profit: null, met: [], ends: null }] : []));
  const priced = coins.filter((one) => one.asset !== 'USDC' && one.value !== null);
  return (move, to = null) => moved(whatIf, marks, unpriced, priced, move, to);
}
function moved(
  whatIf: Plug['whatIf'],
  marks: readonly { readonly market: MarketId; readonly mark: Dec }[],
  unpriced: IfMoved['opened'],
  coins: readonly Coin[],
  move: Dec,
  to: Dec | null,
): IfMoved {
  const at = add('1', move);
  const there = marks.length ? whatIf(Object.fromEntries(marks.map(({ market, mark }) => [market, mul(mark, at, 'half-up')]))) : null;
  const own = coins.map((one) => coinThere(one, move, to));
  const made = there ? (there.change ?? null) : '0';
  const held = add('0', ...own.map((one) => one.change));
  const fees = feesOf([there?.fees, ...own.map((one) => one.fees)]);
  return {
    change: made === null ? null : add(made, held),
    trades: made,
    coins: held,
    ends: there?.positions ?? [],
    opened: [...(there?.opened ?? []), ...unpriced],
    own: own.filter((one) => one.met.length > 0),
    unsure: there?.unsure === true,
    ...(fees === undefined ? {} : { fees }),
    ...(there?.worst === undefined ? {} : { worst: there.worst === null ? null : add(there.worst, held) }),
  };
}

/** Who is closed by force, in a few words. Empty: nobody, and that is sure. */
export const forced = (names: readonly string[], unsure: boolean): string =>
  names.length ? `${names.join(', ')}${unsure ? ', and more can’t be ruled out' : ''}` : unsure ? 'can’t be ruled out' : '';

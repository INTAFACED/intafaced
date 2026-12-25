/** What stands on the sheet: one line for each thing, and what each of them says at any moment. It reads the plug and draws nothing. */
import { add, toPixel } from '../../base/dec.ts';
import { coinIn, guarding, ifMoved, resting, withWaits, type Coin, type CoinThere } from '../../base/if-moved.ts';
import { countedIn, inCents, totalOf } from '../../base/total.ts';
import type { Asset, Board, Figures } from '../../plug/markets.ts';
import type { Place } from '../../plug/money.ts';
import type { Dec, Holding, Market, MarketId, Order, Plug, Position, Quote, Trade, WhatIf } from '../../plug.ts';
import { held } from './figures.ts';

export type Kind = 'trade' | 'coin' | 'dollars' | 'watch' | 'done';
export interface Row {
  id: string;
  kind: Kind;
  market: MarketId | null;
  asset: Asset | null;
  symbol: string;
  name: string;
  share: boolean;
}
/** Which lines a sheet shows. Beside another sheet it leaves out what stands there. */
export type Room = 'home' | 'alone' | 'markets' | 'coins' | 'shares';

export interface Own extends Pick<Holding, 'asset' | 'name' | 'amount' | 'value'> {
  /** What it is worth as it is written (`inCents`). */
  cents: Dec | null;
  day: Dec | null;
  bought: Holding['bought'] | undefined;
}
/** One unpriced piece leaves the sum unknown, even beside a fully priced piece of the same coin. */
export const sumKnown = (a: Dec | null, b: Dec | null | undefined): Dec | null => (a === null || b == null ? null : add(a, b));
function ownOf(all: readonly Holding[]): Map<string, Own> {
  const out = new Map<string, Own>();
  for (const h of all) {
    if (h.asset === 'USDC') continue;
    const o = out.get(h.asset);
    out.set(h.asset, {
      asset: h.asset,
      name: o?.name ?? h.name,
      amount: o ? add(o.amount, h.amount) : h.amount,
      value: o ? sumKnown(o.value, h.value) : h.value,
      cents: o ? sumKnown(o.cents, inCents(h)) : inCents(h),
      day: o ? sumKnown(o.day, h.day) : (h.day ?? null),
      bought: o ? undefined : h.bought,
    });
  }
  return out;
}
/** Everything of now that the rows need, read once for a whole round of drawing. */
export interface Now {
  quotes: Readonly<Record<MarketId, Quote>>;
  positions: ReadonlyMap<MarketId, Position>;
  /** One for each thing in each place, with what is on its way there in it. */
  holdings: ReadonlyMap<string, Holding>;
  /** The same as they were read: what is on its way to a place stands beside what lies there. */
  each: readonly Holding[];
  /** What they own of each thing, wherever it lies. */
  coins: ReadonlyMap<string, Own>;
  places: ReadonlyMap<string, Place>;
  orders: readonly Order[];
  /** What a move of the prices does something to, each coin with the stops and the orders that wait on it. */
  lying: readonly Coin[];
  markets: ReadonlyMap<MarketId, Market>;
  board: Board | null;
  /** The trades that are over. */
  over: ReadonlyMap<string, Trade>;
  all: number;
}
function inPlaces(holdings: readonly Holding[]): ReadonlyMap<string, Holding> {
  const by = new Map<string, Holding>();
  for (const h of holdings) {
    const key = `${h.asset}|${h.where}`,
      was = by.get(key);
    by.set(
      key,
      was
        ? {
            ...(was.onItsWay ? h : was),
            amount: add(was.amount, h.amount),
            value: sumKnown(was.value, h.value),
            cents: sumKnown(inCents(was), inCents(h)) ?? undefined,
          }
        : h,
    );
  }
  return by;
}
export function readNow(plug: Plug): Now {
  const { account, holdings: own } = plug.seen ?? plug,
    holdings = countedIn(held(own.read()) ?? []),
    a = held(account.read()),
    quotes = held(plug.quotes.read()) ?? {},
    orders = held(plug.orders.read()) ?? [],
    markets = new Map((held(plug.markets.read()) ?? []).map((m) => [m.id, m]));
  return {
    quotes,
    positions: new Map((held(plug.positions.read()) ?? []).map((p) => [p.market, p])),
    holdings: inPlaces(holdings),
    each: holdings,
    coins: ownOf(holdings),
    places: new Map((held(plug.money?.places.read()) ?? []).map((p) => [p.where, p])),
    orders,
    lying: withWaits(
      holdings,
      resting(orders),
      guarding(held(plug.owned?.read())),
      (id) => coinIn(markets.get(id)),
      (id) => quotes[id]?.mark ?? null,
    ),
    markets,
    over: new Map((held(plug.trades?.read()) ?? []).slice(0, 80).map((t) => [t.id, t])),
    board: held(plug.daily?.board?.read()),
    all: toPixel((a && totalOf(a)) ?? '0'),
  };
}

export const markOf = (n: Now, r: Row): number | null => {
  const q = r.market ? n.quotes[r.market] : undefined;
  return q ? toPixel(q.mark) : null;
};
export const figuresOf = (n: Now, r: Row): Figures | undefined => (r.asset ? n.board?.rows[r.asset.id] : undefined);

/** Where something happens by itself, as a share of the price now. */
export interface Mark {
  at: number;
  kind: 'stop' | 'target' | 'liquidation' | 'buy' | 'sell';
  price: number;
}
export function marksOf(n: Now, r: Row): Mark[] {
  const mark = markOf(n, r);
  if (!mark || r.kind === 'dollars' || r.kind === 'done') return [];
  const out: Mark[] = [],
    put = (kind: Mark['kind'], price: string | null | undefined): void => {
      if (price) out.push({ kind, price: toPixel(price), at: toPixel(price) / mark - 1 });
    };
  if (r.kind === 'trade') {
    const p = n.positions.get(r.market!);
    if (!p) return out;
    put('stop', p.stop?.trigger);
    put('target', p.target?.trigger);
    put('liquidation', p.liquidation);
    for (const o of n.orders) if (o.market === p.market && o.kind === 'limit') put(o.side, o.price);
  } else if (r.asset)
    for (const o of n.orders)
      if (o.kind === 'limit' && r.asset.markets.includes(o.market) && !n.positions.has(o.market)) put(o.side, o.price);
  return out;
}
/** One coin, company or metal, with all its markets. */
type One = Pick<Asset, 'symbol' | 'markets'>;
/** The whole account when every price moves by the same share. The engine works out the trades, with their stops and targets. */
export interface If {
  move: number;
  change: number;
  /** Of that, in the open trades. */ trades: number;
  ends: WhatIf['positions'];
  /** The coins of which something is sold or bought on the way. */ own: readonly CoinThere[];
  /** It can't be ruled out that some of them are closed by force. */ unsure: boolean;
  /** Where some are: all of it when the exchange keeps what was left behind them too. Null: not known. */ worst?: number | null;
}
/**
 * Whether the trades and every coin are there to be counted. What "if every price moves" makes is a sum over all of them: with the trading account
 * still being read it would be a nought, or the coins alone (#17643, #17612). What stood at the last visit isn't enough, because it has no trades.
 */
export type Counted = 'all' | 'reading' | 'unread';
export function countedOf(plug: Plug): Counted {
  const is = [plug.account, plug.positions, plug.holdings].map((one) => one.read().is);
  const gaps = plug.money?.gaps.read();
  if (is.includes('loading') || gaps?.is === 'loading') return 'reading';
  if (is.some((state) => state !== 'known') || (gaps && gaps.is !== 'known')) return 'unread';
  return gaps?.value.some((one) => one.id === 'trading') ? 'unread' : 'all';
}
/** What stands where a move of everything can't be counted. Trades of a moment ago stand beside it, so "can't be read" would be wrong then. */
export const uncountedWords = (plug: Plug): string =>
  countedOf(plug) === 'reading'
    ? 'Reading your trades…'
    : 'value' in plug.positions.read()
      ? 'Waiting for the newest figures. It comes back by itself.'
      : 'Your trades can’t be read right now, so this isn’t known.';
/** Use the exchange's exact figures for the account, before converting to pixels for the line. `only`: the price of nothing else moves. */
export function projectAll(plug: Plug, n: Now, move: Dec | number, only?: One) {
  const opening = n.orders.flatMap(({ market }) => {
    const mark = n.positions.has(market) || (only && !only.markets.includes(market)) ? null : n.quotes[market]?.mark;
    return mark ? [{ market, mark }] : [];
  });
  return ifMoved(
    plug.whatIf,
    [...n.positions.values()].filter((p) => !only || only.markets.includes(p.market)),
    n.lying.filter((c) => !only || c.asset === only.symbol),
    typeof move === 'string' ? move : move.toFixed(12),
    opening,
  );
}
/** Whether a move of this one thing alone would change what they have: a trade in it, what they own of it, or a buy that fills on the way. */
export const touches = (plug: Plug, n: Now, only: One, move: number): boolean =>
  [...n.positions.keys()].some((id) => only.markets.includes(id)) ||
  n.lying.some((c) => c.asset === only.symbol && c.amount !== undefined && toPixel(c.amount) > 0) ||
  projectAll(plug, n, move, only).own.length > 0;
export function ifAll(plug: Plug, n: Now, move: number, only?: One): If {
  const x = projectAll(plug, n, move, only);
  const trades = toPixel(x.trades ?? '0');
  return {
    move,
    change: toPixel(x.change ?? x.coins),
    trades,
    ends: x.ends,
    own: x.own,
    unsure: x.unsure,
    ...(x.worst === undefined ? {} : { worst: x.worst === null ? null : toPixel(x.worst) }),
  };
}

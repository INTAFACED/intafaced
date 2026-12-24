/** What stands on the sheet: one line for each thing, and what each of them says at any moment. It reads the plug and draws nothing. */
import { add, toPixel } from '../../base/dec.ts';
import { guarding, ifMoved, resting, withWaits, type Coin, type CoinThere } from '../../base/if-moved.ts';
import { countedIn, totalOf } from '../../base/total.ts';
import type { Asset, Board, Figures } from '../../plug/markets.ts';
import type { Place } from '../../plug/money.ts';
import type { Holding, Market, MarketId, Order, Plug, Position, Quote, Trade, WhatIf } from '../../plug.ts';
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
export interface Part {
  id: string;
  kind: Kind;
  name: string;
  heads: readonly string[];
  rows: readonly Row[];
}
/** Which lines a sheet shows. Beside another sheet it leaves out what stands there. */
export type Room = 'home' | 'alone' | 'markets' | 'coins' | 'shares';
/** The least a line needs in height. What is over goes to the open trades first. */
export const LOW: Record<Kind | 'title', number> = { trade: 42, coin: 26, dollars: 26, watch: 26, done: 26, title: 31 };

export interface Own {
  asset: string;
  name: string | null;
  amount: number;
  value: number;
  day: number | null;
  bought: Holding['bought'] | undefined;
}
function ownOf(all: readonly Holding[]): Map<string, Own> {
  const out = new Map<string, Own>();
  for (const h of all) {
    if (h.asset === 'USDC') continue;
    const o = out.get(h.asset),
      day = h.day === null || h.day === undefined ? null : Number(h.day);
    out.set(
      h.asset,
      o
        ? {
            ...o,
            amount: o.amount + toPixel(h.amount),
            value: o.value + Number(h.value ?? 0),
            day: o.day === null ? day : o.day + (day ?? 0),
            bought: undefined,
          }
        : { asset: h.asset, name: h.name, amount: toPixel(h.amount), value: Number(h.value ?? 0), day, bought: h.bought },
    );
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
/** The coin that a market buys and sells for dollars. Null: it is a market of futures, or one that is paid in something else. */
export const coinIn = (m: Market | undefined): string | null => (m?.kind === 'spot' && m.quote === 'USDC' ? m.base : null);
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
            value: was.value === null || h.value === null ? null : add(was.value, h.value),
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

const OWN: Record<Kind, readonly string[]> = {
  trade: ['Size', 'Worth', 'Price', '24 h', '24 h, $', 'Made so far', 'Nearest'],
  coin: ['Amount', 'Worth', 'Price', '24 h', '24 h, $', 'Of everything', 'Order'],
  dollars: ['', 'Worth', '', '', '', 'Can leave now', ''],
  done: ['Size', 'Worth', 'Got in at', 'Got out at', 'After', 'Made', 'Closed by'],
  watch: ['Traded, 24 h', 'Usual day', 'Price', '24 h', 'Week', 'Month', '× usual'],
};
const PLACE: Record<string, string> = { wallet: 'Your wallet', trading: 'Trading account', spending: 'Spending' };

/** Which lines there are, from the largest to the smallest. The figures inside them change without this. */
export function partsOf(plug: Plug, room: Room, found: readonly Asset[] | null, high: number): readonly Part[] {
  const daily = plug.daily,
    assets = held(daily?.assets.read()) ?? [],
    by = new Map<string, Asset>();
  for (const a of assets) {
    if (!by.has(a.symbol) || a.group === 'crypto') by.set(a.symbol, a);
  }
  const byMarket = new Map<string, Asset>();
  for (const a of assets) for (const m of a.markets) byMarket.set(m, a);
  const positions = held(plug.positions.read()) ?? [],
    holdings = held(plug.holdings.read()) ?? [],
    places = held(plug.money?.places.read()) ?? [];
  const row = (kind: Kind, a: Asset | null, market: MarketId | null, symbol: string, name: string, id: string): Row => ({
    id,
    kind,
    market,
    asset: a,
    symbol,
    name,
    share: a?.group === 'stock',
  });
  const watch = (a: Asset): Row => row('watch', a, a.main, a.symbol, a.name ?? '', `watch:${a.id}`);
  // What was found stands first and everything of theirs stays below it, so looking for something never empties the page.
  const seen = new Set<string>(),
    parts: Part[] = found
      ? [
          {
            id: 'found',
            kind: 'watch',
            name: !found.length ? 'Nothing goes by that name' : found.length > 12 ? `12 of ${found.length} found` : `${found.length} found`,
            heads: OWN.watch,
            rows: found.slice(0, 12).map((a) => ({ ...watch(a), id: `find:${a.id}` })),
          },
        ]
      : [];
  const trades = positions
    .map((p) => {
      const a = byMarket.get(p.market) ?? null;
      if (a) seen.add(a.id);
      return {
        w: Number(p.value),
        r: row('trade', a, p.market, a?.symbol ?? p.market.replace(/^.*:/, '').replace(/-.*$/, ''), a?.name ?? '', `trade:${p.market}`),
      };
    })
    .sort((a, b) => b.w - a.w);
  const coins = [...ownOf(holdings).values()]
    .map((h) => {
      const a = by.get(h.asset) ?? null;
      if (a) seen.add(a.id);
      return { w: h.value, r: row('coin', a, a?.main ?? null, h.asset, h.name ?? a?.name ?? '', `coin:${h.asset}`) };
    })
    .sort((a, b) => b.w - a.w);
  if (room !== 'home' && room !== 'alone') {
    const groups: readonly [string, string, (a: Asset) => boolean][] = [
      ['crypto', 'Coins', (a) => a.group === 'crypto'],
      ['stock', 'Shares', (a) => a.group === 'stock'],
      ['index', 'Indices', (a) => a.group === 'index'],
      ['metal', 'Metals and raw materials', (a) => a.group === 'metal' || a.group === 'commodity'],
      ['currency', 'Currencies', (a) => a.group === 'currency'],
    ];
    return [
      ...parts,
      ...groups
        .map(([id, name, is]): Part => ({ id, kind: 'watch', name, heads: OWN.watch, rows: assets.filter(is).map(watch) }))
        .filter((p) => p.rows.length && (room === 'markets' || (p.id === 'crypto') === (room === 'coins'))),
    ];
  }
  if (trades.length) parts.push({ id: 'trades', kind: 'trade', name: 'Open trades', heads: OWN.trade, rows: trades.map((x) => x.r) });
  if (coins.length) parts.push({ id: 'coins', kind: 'coin', name: 'Coins you own', heads: OWN.coin, rows: coins.map((x) => x.r) });
  const money = places.filter((p) => holdings.some((h) => h.asset === 'USDC' && h.where === p.where && Number(h.value) > 0));
  if (money.length)
    parts.push({
      id: 'dollars',
      kind: 'dollars',
      name: 'Dollars',
      heads: OWN.dollars,
      rows: money.map((p) => row('dollars', null, null, 'USDC', PLACE[p.where] ?? p.name, `dollars:${p.where}`)),
    });
  // What is left of the page goes to what they watch and then to what trades most.
  const listed = (held(plug.watchlist.read()) ?? []).flatMap((m) => {
    const a = byMarket.get(m);
    return a && !seen.has(a.id) ? [a] : [];
  });
  for (const a of listed) seen.add(a.id);
  const used = parts.reduce((n, p) => n + LOW.title + p.rows.length * LOW[p.kind], LOW.title),
    free = Math.max(room === 'home' ? 4 : 0, Math.floor((high - used) / LOW.watch));
  const rest =
      room === 'home' ? assets.filter((a) => !seen.has(a.id) && a.group !== 'currency').slice(0, Math.max(0, free - listed.length)) : [],
    rows = [...listed, ...rest].map(watch);
  if (rows.length)
    parts.push({
      id: 'watch',
      kind: 'watch',
      name: !rest.length ? 'You watch' : listed.length ? 'You watch, and most traded' : 'Most traded',
      heads: OWN.watch,
      rows,
    });
  const done =
    room === 'alone' ? (held(plug.trades?.read()) ?? []).slice(0, Math.max(0, free - (rows.length ? rows.length + 2 : 0) - 1)) : [];
  if (done.length)
    parts.push({
      id: 'done',
      kind: 'done',
      name: 'Finished trades',
      heads: OWN.done,
      rows: done.map((t) => {
        const a = byMarket.get(t.market) ?? null;
        return row('done', a, t.market, a?.symbol ?? t.market, a?.name ?? '', `done:${t.id}`);
      }),
    });
  return parts;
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
  if (is.includes('loading')) return 'reading';
  const gaps = held(plug.money?.gaps.read()) ?? [];
  return is.includes('unknown') || gaps.some((one) => one.id === 'trading') ? 'unread' : 'all';
}
export function ifAll(plug: Plug, n: Now, move: number): If {
  const opening = n.orders.flatMap(({ market }) => {
    const mark = n.positions.has(market) ? null : n.quotes[market]?.mark;
    return mark ? [{ market, mark }] : [];
  });
  const x = ifMoved(plug.whatIf, [...n.positions.values()], n.lying, move.toFixed(12), opening);
  const trades = toPixel(x.trades ?? '0');
  return {
    move,
    change: trades + toPixel(x.coins),
    trades,
    ends: x.ends,
    own: x.own,
    unsure: x.unsure,
    ...(x.worst === undefined ? {} : { worst: x.worst === null ? null : toPixel(x.worst) }),
  };
}

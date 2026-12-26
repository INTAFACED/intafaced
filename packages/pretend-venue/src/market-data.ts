import { cut, d, max, min, sum, text, type D } from './decimal.js';
import { moveMarks } from './engine.js';
import { lastUpTo } from './kept.js';
import { shown, type View } from './view.js';
import type { World } from './world.js';
import { isDict } from './dict.js';
import { sure } from '@intafaced/feature-kit';

/** Candles and public trades, worked out for the moment a server is at. */

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
/** External: every length counts from 1970, also a week (it opens on a Thursday) and a "month", which is 30 days. */
export const INTERVALS: Readonly<Record<string, number>> = {
  '1m': MINUTE,
  '3m': 3 * MINUTE,
  '5m': 5 * MINUTE,
  '15m': 15 * MINUTE,
  '30m': 30 * MINUTE,
  '1h': 60 * MINUTE,
  '2h': 120 * MINUTE,
  '4h': 240 * MINUTE,
  '8h': 480 * MINUTE,
  '12h': 720 * MINUTE,
  '1d': DAY,
  '3d': 3 * DAY,
  '1w': 7 * DAY,
  '1M': 30 * DAY,
};
/** External: the venue keeps so many candles of each length, counted back from now. */
const KEPT_CANDLES = 5_000;
const TRADES_SHOWN = 10;

/** A candle given by a test. Numbers are read only when somebody asks, so a year of minutes costs next to nothing. */
export type CandleRow = readonly [
  openTime: number,
  o: string | number,
  h: string | number,
  l: string | number,
  c: string | number,
  v: string | number,
];
export interface Candle {
  readonly t: number;
  readonly T: number;
  readonly s: string;
  readonly i: string;
  readonly o: string;
  readonly c: string;
  readonly h: string;
  readonly l: string;
  readonly v: string;
  readonly n: number;
}
/** What became of the price in one stretch of time: a trade, a candle, or several of them together. */
interface Piece {
  readonly at: number;
  readonly o: D;
  readonly h: D;
  readonly l: D;
  readonly c: D;
  readonly v: D;
  readonly n: number;
}

interface Given {
  readonly rows: Map<string, readonly CandleRow[]>;
  empty: 'left out' | 'flat';
}
const givenTo = new WeakMap<World, Given>();
function given(world: World): Given {
  let found = givenTo.get(world);
  if (!found) givenTo.set(world, (found = { rows: new Map(), empty: 'left out' }));
  return found;
}
function lengthOf(interval: string): number {
  const ms = Object.hasOwn(INTERVALS, interval) ? INTERVALS[interval] : undefined;
  if (ms === undefined) throw new Error(`the venue has no candles of ${interval}`);
  return ms;
}

// ---- what tests do ----

/**
 * Gives the world the candles of one market and length, oldest first; those given before are replaced. Each shows up as the clock passes
 * it. Longer candles are put together from them, unless those are given too.
 */
export function setCandles(world: World, { coin, interval, rows }: { coin: string; interval: string; rows: readonly CandleRow[] }): void {
  const ms = lengthOf(interval);
  world.mark(coin);
  for (const [i, [t]] of rows.entries()) {
    if (t % ms !== 0) throw new Error(`no ${interval} candle opens at ${t}`);
    if (i > 0 && t <= sure(rows[i - 1])[0]) throw new Error(`the candle of ${t} does not come after the one before it`);
  }
  given(world).rows.set(`${coin}|${interval}`, rows);
}
/**
 * Candles nobody traded in: `left out`, or `flat` at the last price, as the test network has them. There they show up only with the next
 * trade: the list always ends at the last candle that had one.
 */
export function emptyCandles(world: World, how: Given['empty']): void {
  given(world).empty = how;
}
/** Two strangers trade. The mark stays where it is. */
export function trade(world: World, { coin, price, size, side }: { coin: string; price: string; size: string; side: 'B' | 'A' }): void {
  world.step(() => {
    world.mark(coin);
    const users = [`0x${'7'.repeat(40)}`, `0x${'8'.repeat(40)}`];
    const [px, sz] = [text(d(price)), text(d(size))];
    world.addTrade({ coin, side, px, sz, time: world.now(), hash: world.hash(), tid: world.newTid(), users });
  });
}
/**
 * From now on the mark follows the given candles whenever the test moves the clock: open, low and high, close, each at its own moment, so
 * stops trigger on the way and in that order.
 */
export function play(world: World, coin: string, interval: string): void {
  if (!world.isManual) throw new Error('candles are played only in a world with its own clock; give it startAt');
  const ms = lengthOf(interval);
  const rows = given(world).rows.get(`${coin}|${interval}`);
  if (!rows) throw new Error(`no ${interval} candles of ${coin} were given`);
  const go = (price: D): void => {
    if (price !== world.mark(coin)) moveMarks(world, { [coin]: text(price) });
  };
  const start = world.now();
  let next = Math.max(
    0,
    lastUpTo(rows, ([t]) => t, start),
  );
  const running = rows[next];
  if (running && running[0] <= start) go(soFar(running, ms, start).c);

  const advance = world.advance.bind(world);
  world.advance = (by: number): void => {
    const end = world.now() + by;
    for (let row = rows[next]; row && row[0] <= end; row = rows[next]) {
      for (const { at, price } of path(row, ms)) {
        if (at <= world.now()) continue;
        if (at > end) return advance(end - world.now());
        advance(at - world.now());
        go(price);
      }
      next += 1;
    }
    advance(end - world.now());
  };
}

// ---- candles ----

/** How the price went through a candle: a rising one falls first, a falling one rises first. It reaches its close in its last millisecond. */
function path([t, o, h, l, c]: CandleRow, ms: number): { at: number; price: D }[] {
  const [open, high, low, close] = [d(o), d(h), d(l), d(c)];
  const [first, second] = close >= open ? [low, high] : [high, low];
  return [
    { at: t, price: open },
    { at: t + ms / 4, price: first },
    { at: t + ms / 2, price: second },
    { at: t + ms - 1, price: close },
  ];
}
/** A given candle as it is at this moment, also before it has closed. */
function soFar(row: CandleRow, ms: number, now: number): Piece {
  const [t, o, h, l, c, v] = row;
  const volume = d(v);
  // Nobody gives the number of trades: one for each price on the way.
  if (now >= t + ms - 1) return { at: t, o: d(o), h: d(h), l: d(l), c: d(c), v: volume, n: volume === 0n ? 0 : 4 };
  const passed = path(row, ms).filter(({ at }) => at <= now);
  const prices = passed.map((p) => p.price);
  const share = BigInt(passed.length);
  return {
    at: t,
    o: d(o),
    h: prices.reduce(max),
    l: prices.reduce(min),
    c: sure(prices.at(-1)),
    v: cut((volume * share) / 4n, 5),
    n: volume === 0n ? 0 : passed.length,
  };
}
function together(pieces: readonly Piece[], at: number): Piece {
  const [first, last] = [sure(pieces[0]), sure(pieces.at(-1))];
  return {
    at,
    o: first.o,
    h: pieces.map((p) => p.h).reduce(max),
    l: pieces.map((p) => p.l).reduce(min),
    c: last.c,
    v: sum(pieces.map((p) => p.v)),
    n: pieces.reduce((n, p) => n + p.n, 0),
  };
}

/** Everything that happened to the price from this moment on, as this server knows it, and the last thing before. */
function piecesFrom(world: World, { view, coin, ms, from }: { view: View; coin: string; ms: number; from: number }): Piece[] {
  const { rows: all } = given(world);
  // The longest given ones that fit into this length.
  const [short, size] = Object.entries(INTERVALS).findLast(([name, m]) => ms % m === 0 && all.has(`${coin}|${name}`)) ?? ['', 1];
  const rows = all.get(`${coin}|${short}`) ?? [];
  const isCovered = (time: number): boolean => {
    const row = rows[lastUpTo(rows, ([t]) => t, time)];
    return row !== undefined && time < row[0] + size;
  };
  const trades = shown(world.trades, view)
    .map((r) => r.row)
    .filter((r) => r.coin === coin && !isCovered(Number(r.time)))
    .map((r): Piece => {
      const [price, v] = [d(String(r.px)), d(String(r.sz))];
      return { at: Number(r.time), o: price, h: price, l: price, c: price, v, n: 1 };
    });
  let first = Math.max(
    0,
    lastUpTo(rows, ([t]) => t, from - 1),
  );
  while (first > 0 && d(sure(rows[first])[5]) === 0n) first -= 1;
  const candles = rows.slice(first, lastUpTo(rows, ([t]) => t, view.time) + 1).map((row) => soFar(row, size, view.time));
  const pieces = [...candles, ...trades].filter((p) => p.n > 0).sort((a, b) => a.at - b.at);
  return pieces.slice(
    Math.max(
      0,
      lastUpTo(pieces, (p) => p.at, from - 1),
    ),
  );
}

/** The candles that touch this stretch of time, oldest first, the one still forming with them. */
export function candles(
  world: World,
  {
    view,
    coin,
    interval,
    startTime,
    endTime = view.time,
    ms = lengthOf(interval),
  }: { view: View; coin: string; interval: string; startTime: number; endTime?: number | undefined; ms?: number | undefined },
): Candle[] {
  const opening = (time: number): number => time - (time % ms);
  const from = Math.max(opening(startTime), opening(view.time) - (KEPT_CANDLES - 1) * ms);
  const groups = new Map<number, Piece[]>();
  let last: { open: number; c: D } | null = null;
  for (const piece of piecesFrom(world, { view, coin, ms, from })) {
    const open = opening(piece.at);
    if (given(world).empty === 'flat' && last) {
      const { c } = last;
      for (let t = Math.max(last.open + ms, from); t < open; t += ms) groups.set(t, [{ at: t, o: c, h: c, l: c, c, v: 0n, n: 0 }]);
    }
    const group = groups.get(open);
    if (group) group.push(piece);
    else groups.set(open, [piece]);
    last = { open, c: piece.c };
  }
  return [...groups]
    .filter(([t]) => t >= from && t <= endTime)
    .map(([t, pieces]) => {
      const { o, c, h, l, v, n } = together(pieces, t);
      return { t, T: t + ms - 1, s: coin, i: interval, o: text(o), c: text(c), h: text(h), l: text(l), v: text(v), n };
    });
}

/** Public trades of one market, oldest first. */
export function tradesOf(world: World, view: View, coin: string): Record<string, unknown>[] {
  return shown(world.trades, view)
    .map((r) => r.row)
    .filter((r) => r.coin === coin);
}

/**
 * `candleSnapshot` and `recentTrades`. `undefined`: the venue cannot read this body (it answers 422). `null`: it has no such market
 * (it answers 500 with the body `null`).
 */
export function marketData(world: World, view: View, body: Record<string, unknown>): unknown {
  if (body.type === 'recentTrades') {
    if (typeof body.coin !== 'string') return undefined;
    return world.market(body.coin) ? tradesOf(world, view, body.coin).slice(-TRADES_SHOWN).reverse() : null;
  }
  if (body.type !== 'candleSnapshot' || !isDict(body.req)) return undefined;
  const { coin, interval, startTime, endTime } = body.req;
  const isTime = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
  if (typeof coin !== 'string' || typeof interval !== 'string' || !Object.hasOwn(INTERVALS, interval)) return undefined;
  if (!isTime(startTime) || !(isTime(endTime) || endTime === undefined || endTime === null)) return undefined;
  return world.market(coin) ? candles(world, { view, coin, interval, startTime, endTime: endTime ?? undefined }) : null;
}

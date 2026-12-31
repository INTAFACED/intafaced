import type { Strategy, Verdict } from '@intafaced/strategy-lab-contract';
import type { Facts, Tried } from '../../src/engine/trust.js';
import type { Candle } from '../../src/fx.js';

/**
 * The engine and the verdict worked out a second time, from the text of features/strategy-lab.md, with arithmetic of its own: whole numbers
 * of 1e-40, never rounded up. It takes only types from src.
 */

// ---- numbers ----

const S = 10n ** 40n;
/** The lab's amounts are whole numbers of 1e-18. */
export const mine = (theirs: bigint): bigint => theirs * 10n ** 22n;
export const n = (text: string): bigint => {
  const [whole = '0', part = ''] = text.replace('-', '').split('.');
  const value = BigInt(whole + part) * 10n ** BigInt(40 - part.length);
  return text.startsWith('-') ? -value : value;
};
export const theirs = (text: string): bigint => n(text) / 10n ** 22n;
export const x = (a: bigint, b: bigint): bigint => (a * b) / S;
export const per = (a: bigint, b: bigint): bigint => (a * S) / b;
export const num = (a: bigint): number => Number(a / 10n ** 20n) / 1e20;
const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);
export const most = (a: bigint, b: bigint): bigint => (a > b ? a : b);
export const HUNDRED = n('100');
const TEN = n('10');
function root(share: bigint): bigint {
  let [low, high] = [0n, 2n * S];
  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    if (middle * middle <= share * S) low = middle;
    else high = middle;
  }
  return low;
}

// ---- the test ----

export interface Wishes {
  readonly enterLong: boolean;
  readonly exitLong: boolean;
  readonly enterShort: boolean;
  readonly exitShort: boolean;
}
export interface Plan {
  readonly bars: readonly Candle[];
  readonly spanMs: number;
  readonly tradeFrom: number;
  readonly wishes: readonly Wishes[];
  readonly size: Strategy['size'];
  readonly stop: string;
  readonly target: string | null;
  readonly money: string;
  readonly costs: { readonly fee: string; readonly app: string; readonly spread: string; readonly slip: string; readonly delayMs: number };
  readonly funding: ReadonlyMap<number, string>;
  readonly decimals: number;
  readonly closeAtEnd: boolean;
}
export interface MyFill {
  readonly at: number;
  readonly size: bigint;
  readonly base: bigint;
  readonly price: bigint;
  readonly spread: bigint;
  readonly slip: bigint;
  readonly delay: bigint;
  readonly fees: bigint;
  /** What the money changed by. */
  readonly change: bigint;
}
export interface MyTrade {
  readonly decidedAt: number;
  readonly long: boolean;
  readonly entry: MyFill;
  readonly exit: MyFill | null;
  readonly why: string | null;
  readonly funding: bigint;
  readonly net: bigint;
}
export interface MyRun {
  readonly trades: MyTrade[];
  readonly equity: bigint[];
  readonly end: bigint;
  readonly skipped: number;
  readonly unknownHours: number;
  /** How often an entry was made smaller at its fill, and a sale's costs were more than its price. */
  readonly refitted: number;
  readonly cutSales: number;
  readonly ranOut: number;
}
const HOUR = 3_600_000;

export function reckon(p: Plan): MyRun {
  const { costs } = p;
  const [fee, app, half, slip] = [n(costs.fee) / 10_000n, n(costs.app) / 10_000n, n(costs.spread) / 20_000n, n(costs.slip) / 10_000n];
  const late = root(per(BigInt(costs.delayMs), BigInt(p.spanMs)));
  const step = 10n ** BigInt(40 - p.decimals);
  let cash = n(p.money);
  type Held = { long: boolean; entry: MyFill; decidedAt: number; stop: bigint; funding: bigint };
  let held = null as Held | null;
  let waiting = null as { close: string | null; open: { long: boolean; size: bigint } | null; decidedAt: number } | null;
  const trades: MyTrade[] = [];
  const equity: bigint[] = [];
  let [skipped, unknownHours, refitted, cutSales, ranOut] = [0, 0, 0, 0, 0];

  const fill = (at: number, buy: boolean, size: bigint, base: bigint, delay: bigint): MyFill => {
    // Against us: up for a buy, down for a sale, and a sale brings nothing at worst.
    const wanted = [x(base, half), x(base, slip), delay];
    let left = base;
    const move = wanted.map((w) => {
      const taken = buy ? w : least(w, left);
      left -= taken;
      return taken;
    });
    if (!buy && wanted.reduce((s, v) => s + v, 0n) > base) cutSales += 1;
    const all = move.reduce((s, v) => s + v, 0n);
    const price = buy ? base + all : base - all;
    const traded = x(size, price);
    const fees = buy ? x(traded, fee + app) : least(x(traded, fee + app), traded);
    const [spread, slipped, delayed] = move.map((m) => x(size, m)) as [bigint, bigint, bigint];
    return { at, size, base, price, spread, slip: slipped, delay: delayed, fees, change: (buy ? -traded : traded) - fees };
  };
  const leave = (h: Held, at: number, base: bigint, delay: bigint, why: string): void => {
    const exit = fill(at, !h.long, h.entry.size, base, delay);
    cash += exit.change;
    trades.push({
      decidedAt: h.decidedAt,
      long: h.long,
      entry: h.entry,
      exit,
      why,
      funding: h.funding,
      net: h.entry.change + exit.change - h.funding,
    });
    held = null;
  };

  for (const [i, bar] of p.bars.entries()) {
    const [open, high, low, close] = [bar.o, bar.h, bar.l, bar.c].map(mine) as [bigint, bigint, bigint, bigint];
    const runs = (buy: boolean): bigint => x(buy ? high - open : open - low, late);
    /** The rate is what longs pay to shorts, every full hour, on what the position is worth. */
    const fund = (hour: number, noCredit: boolean): void => {
      if (held === null || hour % HOUR !== 0) return;
      const rate = p.funding.get(hour);
      if (rate === undefined) return void (unknownHours += 1);
      const worth = x(x(held.entry.size, open), n(rate));
      const pays = held.long ? worth : -worth;
      if (noCredit && pays < 0n) return;
      held.funding += pays;
      cash -= pays;
    };
    fund(bar.t, false);

    if (waiting !== null) {
      const w = waiting;
      waiting = null;
      if (w.close !== null && held !== null) leave(held, bar.t, open, runs(!held.long), w.close);
      if (w.open !== null) {
        const { long } = w.open;
        let { size } = w.open;
        const need = (s: bigint): bigint => (long ? -fill(bar.t, true, s, open, runs(true)).change : x(s, open));
        if (need(size) > cash) {
          refitted += 1;
          size = cash <= 0n ? 0n : (per(cash, need(S)) / step) * step;
        }
        // Whatever it was decided at, it is sent at this price.
        if (x(size, open) < TEN) size = 0n;
        if (size === 0n) skipped += 1;
        else {
          const entry = fill(bar.t, long, size, open, runs(long));
          const away = x(open, n(p.stop) / 100n);
          held = { long, entry, decidedAt: w.decidedAt, stop: long ? open - away : open + away, funding: 0n };
          cash += entry.change;
        }
      }
    }

    const h = held as Held | null;
    // Five sixths of a long have to pay what is owed; a short has to be bought back with a sixth to spare.
    const dry =
      h === null || (h.long && cash >= 0n)
        ? null
        : h.long
          ? per(-6n * cash, 5n * h.entry.size)
          : per(6n * most(cash, 0n), 7n * h.entry.size);
    const edge = h === null ? 0n : dry === null ? h.stop : h.long ? most(h.stop, dry) : least(h.stop, dry);
    const hit = h !== null && (h.long ? low <= edge : high >= edge);
    if (h !== null && hit && edge !== h.stop) ranOut += 1;
    for (let at = (Math.floor(bar.t / HOUR) + 1) * HOUR; at < bar.t + p.spanMs; at += HOUR) fund(at, hit);
    if (h !== null && hit) leave(h, bar.t, h.long ? least(open, edge) : most(open, edge), 0n, 'stop');

    if (i < p.tradeFrom) continue;
    const now = held as Held | null;
    const worth = now === null ? 0n : x(now.entry.size, close) * (now.long ? 1n : -1n);
    equity.push(cash + worth);

    const w = p.wishes[i] as Wishes;
    const both = w.enterLong && w.enterShort;
    if (both) skipped += 1;
    const wanted = both ? null : w.enterLong ? 'long' : w.enterShort ? 'short' : null;
    const side = now === null ? null : now.long ? 'long' : 'short';
    let shut: string | null = null;
    if (now !== null) {
      const goal = p.target === null ? null : x(now.entry.price, n(p.target) / 100n);
      const there = goal !== null && (now.long ? close >= now.entry.price + goal : close <= now.entry.price - goal);
      if (wanted !== null && wanted !== side) shut = 'turned';
      else if (now.long ? w.exitLong : w.exitShort) shut = 'signal';
      else if (there) shut = 'target';
    }
    let order: { long: boolean; size: bigint } | null = null;
    if (wanted !== null && wanted !== side) {
      const money = cash + worth;
      const usd = 'usd' in p.size ? n(p.size.usd) : x(money, n(p.size.percentOfMoney) / 100n);
      const size = usd <= 0n ? 0n : (per(usd, close) / step) * step;
      if (usd > money || x(size, close) < TEN) skipped += 1;
      else order = { long: wanted === 'long', size };
    }
    if (shut !== null || order !== null) waiting = { close: shut, open: order, decidedAt: bar.t };
  }

  const last = p.bars.at(-1) as Candle;
  if (held !== null) {
    const h = held as Held;
    if (p.closeAtEnd) {
      const over = last.t + p.spanMs;
      const rate = p.funding.get(over);
      if (over % HOUR === 0 && rate === undefined) unknownHours += 1;
      if (over % HOUR === 0 && rate !== undefined) {
        const worth = x(x(h.entry.size, mine(last.c)), n(rate));
        h.funding += h.long ? worth : -worth;
        cash -= h.long ? worth : -worth;
      }
      leave(h, last.t, mine(last.c), 0n, 'end');
      equity[equity.length - 1] = cash;
    } else {
      const worth = x(h.entry.size, mine(last.c)) * (h.long ? 1n : -1n);
      trades.push({
        decidedAt: h.decidedAt,
        long: h.long,
        entry: h.entry,
        exit: null,
        why: null,
        funding: h.funding,
        net: h.entry.change + worth - h.funding,
      });
      cash += worth;
    }
  }
  return { trades, equity, end: cash, skipped, unknownHours, refitted, cutSales, ranOut };
}

export function fallOf(start: bigint, equity: readonly bigint[]): { percent: bigint; usd: bigint } {
  let [top, percent, usd] = [start, 0n, 0n];
  for (const m of equity) {
    top = most(top, m);
    usd = most(usd, top - m);
    percent = most(percent, per(x(top - m, HUNDRED), top));
  }
  return { percent, usd };
}

// ---- the verdict, as the table in the spec tells it ----

/** The normal curve by its own series, not by a fit. */
function below(z: number): number {
  if (Math.abs(z) > 8) return z > 0 ? 1 : 0;
  let [term, total] = [z, z];
  for (let k = 3; k < 400 && Math.abs(term) > 1e-18; k += 2) total += term *= (z * z) / k;
  return 0.5 + (total * Math.exp((-z * z) / 2)) / Math.sqrt(2 * Math.PI);
}
function curveAt(p: number): number {
  let [low, high] = [-8, 8];
  for (let i = 0; i < 50; i += 1) {
    const middle = (low + high) / 2;
    if (below(middle) < p) low = middle;
    else high = middle;
  }
  return low;
}
/** The deflated Sharpe ratio. The tries differ by the most they ever did, from the fifth on, and by what pure chance gives at least. */
function notLuck(shape: NonNullable<Facts['shape']>, tries: number, perCandle: readonly number[]): number {
  let spread = 1 / Math.sqrt(shape.count - 1);
  for (let k = 5; k <= perCandle.length; k += 1) {
    const some = perCandle.slice(0, k);
    const middle = some.reduce((s, v) => s + v, 0) / k;
    spread = Math.max(spread, Math.sqrt(some.reduce((s, v) => s + (v - middle) ** 2, 0) / k));
  }
  const euler = 0.577215664901532;
  const bar = tries < 2 ? 0 : spread * ((1 - euler) * curveAt(1 - 1 / tries) + euler * curveAt(1 - 1 / (tries * Math.E)));
  const { sharpe: s, skew, kurtosis, count } = shape;
  return below(((s - bar) * Math.sqrt(count - 1)) / Math.sqrt(Math.max(1e-12, 1 - skew * s + ((kurtosis - 1) / 4) * s * s)));
}
export function sureOfIt(f: Pick<Facts, 'kind' | 'shape' | 'days'>, t: Tried): number {
  if (f.shape === null) return 0;
  const { count } = f.shape;
  return f.kind === 'final'
    ? notLuck(f.shape, Math.max(1, t.finals), [])
    : notLuck(
        f.shape,
        t.tries,
        t.sharpes.map((s) => s * Math.sqrt(f.days / count)),
      );
}

/** Below what anybody pays: 2.4 bps less 40% of fee, half a bps of half the spread and the slippage, and a fifth of a second. */
export const tooCheap = (c: Facts['costs']): boolean =>
  Number(c.venueFeeBps) < 1.44 || Number(c.spreadBps) / 2 + Number(c.slippageBps) < 0.5 || c.delayMs < 200;

export function verdictOf(f: Facts, t: Tried): Verdict {
  const [net, best, held, doubled] = [f.net, f.bestTrade, f.held, f.netAtDoubleCosts].map(Number) as [number, number, number, number];
  if (f.caughtAt !== null || !f.same) return 'broken';
  if (net < 0 || (net === 0 && f.trades >= 30)) return f.kind === 'final' ? 'failed_held_back' : 'lost_money';
  if (f.trades < 30) return 'too_little';
  if (sureOfIt(f, t) < 0.95 || (f.luckIn100 ?? 0) > 5) return 'maybe_luck';
  const loses = [doubled, ...(f.netOfNeighbours ?? []).map(Number), ...f.netOfNudged.map(Number), net - best].some((v) => v <= 0);
  const holding = held > 0 && net <= held;
  if (
    loses ||
    holding ||
    typeof f.ranOutAt === 'string' ||
    tooCheap(f.costs) ||
    2 * f.crowdedEntries > f.trades ||
    f.numbers > 40 ||
    f.priceLevels > 5
  )
    return 'fragile';
  return f.noLuck === 'alike' || f.noLuck === 'money' || f.cuts === 0 || f.hoursWithoutFunding > 0 || f.netOfNudged.length === 0
    ? 'not_known'
    : 'nothing_against_it';
}
/** From the worst to the best. */
export const RANK: Record<Verdict, number> = {
  broken: 0,
  lost_money: 1,
  failed_held_back: 1,
  too_little: 2,
  maybe_luck: 3,
  fragile: 4,
  not_known: 5,
  nothing_against_it: 6,
};

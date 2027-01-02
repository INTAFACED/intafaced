import { abs, div, max, min, mul, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Bar, Bars, PriceAs } from './types.js';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** Where the last row stands that opened at or before a moment. Below zero: none did. */
function indexAt(rows: readonly Bar[], atMs: number): number {
  let [low, high] = [0, rows.length];
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((rows[middle]?.openMs ?? 0) <= atMs) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}
const at = (rows: readonly Bar[], atMs: number): Bar | undefined => rows[indexAt(rows, atMs)];

/** A price that was known at a moment: the end of a bar. */
export interface Last {
  readonly endMs: number;
  readonly close: Amount;
}

interface Range {
  readonly low: Amount;
  readonly high: Amount;
}
interface Between extends Range {
  readonly sure: Range | null;
}
/** A bar with its end. */
export interface Closed extends Bar {
  readonly endMs: number;
}
const rangeOf = (bars: readonly Bar[]): Range => ({
  low: bars.map(({ low }) => low).reduce(min),
  high: bars.map(({ high }) => high).reduce(max),
});
const rangeOrNone = (bars: readonly Bar[]): Range | null => (bars.length === 0 ? null : rangeOf(bars));

export interface Priced {
  readonly price: Amount;
  /** How long the bar was that it was read from. Zero: there was none. */
  readonly barMs: number;
}

interface Asked {
  readonly price: Amount;
  readonly side: 'buy' | 'sell';
  readonly tradedMs: number;
  readonly delayMs: number;
  readonly as: PriceAs;
}

/** What is known of one market's past prices, out of closed bars of several lengths. */
export class Prices {
  private readonly lengths: readonly Bars[];
  private readonly kept = new Map<number, Last | null>();
  private readonly hours = new Map<number, Between | null>();

  constructor(bars: readonly Bars[]) {
    this.lengths = [...bars].sort((a, b) => a.barMs - b.barMs);
  }

  /** The last price before a moment, from the shortest bars that end there. Null: nothing is known from before it. */
  last(atMs: number): Last | null {
    // No bar ends inside a minute, and every run over the same tape looks at the same moments.
    const minute = Math.floor(atMs / MINUTE_MS);
    const known = this.kept.get(minute);
    if (known !== undefined) return known;
    let newest: Last | null = null;
    for (const { barMs, rows } of this.lengths) {
      const bar = at(rows, atMs - barMs);
      if (bar && (newest === null || bar.openMs + barMs > newest.endMs)) newest = { endMs: bar.openMs + barMs, close: bar.close };
    }
    this.kept.set(minute, newest);
    return newest;
  }

  /** The most likely price at a moment: on the line through the shortest bar around it, or the last one before it. Null: none of about that time. */
  near(atMs: number, quietMs: number): Amount | null {
    for (const { barMs, rows } of this.lengths) {
      const bar = at(rows, atMs);
      if (bar && bar.openMs + barMs > atMs) return bar.open + ((bar.close - bar.open) * BigInt(atMs - bar.openMs)) / BigInt(barMs);
    }
    const last = this.last(atMs);
    return last && atMs - last.endMs <= quietMs ? last.close : null;
  }

  /**
   * The lowest and the highest price of a time, from the shortest bars that reach over all of it. Null: no bars do. The first and the last bar may
   * reach over its ends, so the price was perhaps never there within it: `sure` tells only of the bars that lie inside.
   */
  between(fromMs: number, untilMs: number): Between | null {
    // Every run over the same tape looks at the same full hours.
    if (untilMs - fromMs !== HOUR_MS || fromMs % HOUR_MS !== 0) return this.lookBetween(fromMs, untilMs);
    const known = this.hours.get(fromMs);
    if (known !== undefined) return known;
    const found = this.lookBetween(fromMs, untilMs);
    this.hours.set(fromMs, found);
    return found;
  }

  private lookBetween(fromMs: number, untilMs: number): Between | null {
    const all = this.across(fromMs, untilMs);
    if (all === null) return null;
    return { ...rangeOf(all), sure: rangeOrNone(all.filter(({ openMs, endMs }) => openMs >= fromMs && endMs <= untilMs)) };
  }

  /** The shortest bars that reach over all of a time, one after the other. Null: no bars do. */
  across(fromMs: number, untilMs: number): readonly Closed[] | null {
    for (const { barMs, rows } of this.lengths) {
      const inside: Closed[] = [];
      let reachedMs = fromMs;
      for (let index = Math.max(0, indexAt(rows, fromMs)); reachedMs < untilMs; index += 1) {
        const bar = rows[index];
        if (!bar || bar.openMs > reachedMs || bar.openMs + barMs <= reachedMs) break;
        reachedMs = bar.openMs + barMs;
        inside.push({ ...bar, endMs: reachedMs });
      }
      if (inside.length > 0 && reachedMs >= untilMs) return inside;
    }
    return null;
  }

  /** The shortest bars there are of a time, one after the other. Where none is, nobody traded, and the next one is the first price after that. */
  through(fromMs: number, untilMs: number): readonly Closed[] {
    const whole = this.across(fromMs, untilMs);
    if (whole) return whole;
    const inside: Closed[] = [];
    for (let reachedMs = fromMs; reachedMs < untilMs;) {
      let next: Closed | null = null;
      for (const { barMs, rows } of this.lengths) {
        const index = indexAt(rows, reachedMs);
        const now = rows[index];
        const bar = now && now.openMs + barMs > reachedMs ? now : rows[index + 1];
        // One that is open already stands before every one that opens later, and of two the shorter one tells more.
        if (bar && (next === null || Math.max(bar.openMs, reachedMs) < Math.max(next.openMs, reachedMs)))
          next = { ...bar, endMs: bar.openMs + barMs };
      }
      if (next === null || next.openMs >= untilMs) break;
      inside.push(next);
      reachedMs = next.endMs;
    }
    return inside;
  }

  /** The shortest bar that has a moment inside, if it isn't longer than `mostMs` and has ended. */
  barAt(atMs: number, mostMs: number): Closed | null {
    for (const { barMs, rows } of this.lengths) {
      const bar = barMs <= mostMs ? at(rows, atMs) : undefined;
      if (bar && bar.openMs + barMs > atMs) return { ...bar, endMs: bar.openMs + barMs };
    }
    return null;
  }

  /**
   * What somebody got who came `delayMs` after a trade at `price`.
   *
   * Of the past only bars are left: a minute for the last days, an hour for months ago. Two prices around the moment are known, and between two
   * known prices the most likely one lies on the line between them. `bad` and `good` are the ends of their price and of all the bars from the trade
   * on up to that moment: whichever way the price took inside them, theirs lies between the two, and nobody's worst gets better by being later. What
   * a market "usually" moves in ten seconds is no end, because traders trade when it moves.
   */
  after({ price, side, tradedMs, delayMs, as: asked }: Asked): Priced {
    const whenMs = tradedMs + delayMs;
    // At the same moment it is the same price.
    const as = delayMs === 0 ? 'theirs' : asked;
    for (const { barMs, rows } of this.lengths) {
      const index = indexAt(rows, whenMs);
      const bar = rows[index];
      if (!bar || bar.openMs + barMs <= whenMs) continue;
      if (as === 'theirs') return { price, barMs };
      const inside = bar.openMs <= tradedMs;
      const [from, fromMs] = inside ? [price, tradedMs] : [bar.open, bar.openMs];
      const endMs = bar.openMs + barMs;
      const likely = from + ((bar.close - from) * BigInt(whenMs - fromMs)) / BigInt(endMs - fromMs);
      if (as === 'likely') return { price: likely, barMs };
      const passed = [bar];
      for (let n = index - 1; ; n -= 1) {
        const before = rows[n];
        if (!before || before.openMs + barMs <= tradedMs) break;
        passed.push(before);
      }
      const { low, high } = rangeOf(passed);
      return { price: (as === 'bad') === (side === 'buy') ? max(price, high) : min(price, low), barMs };
    }
    return { price, barMs: 0 };
  }
}

const BPS = 10_000n * SCALE;
/** Worse by so many basis points, and rounded against whoever pays it. */
export const worse = (price: Amount, side: 'buy' | 'sell', bps: Amount): Amount =>
  side === 'buy' ? price + ceilDiv(price * bps, BPS) : price - ceilDiv(price * bps, BPS);
const ceilDiv = (a: bigint, b: bigint): bigint => (a > 0n ? (a + b - 1n) / b : a / b);

/** External: the exchange takes its fee cut to a millionth of a dollar (`packages/venue-practice/src/fees.ts`). */
const FEE_UNIT = SCALE / 1_000_000n;
export const feeOn = (dollars: Amount, bps: Amount): Amount => ((abs(dollars) * bps) / BPS / FEE_UNIT) * FEE_UNIT;

/** The same part of another amount as somebody's fee was of theirs. Below zero stays below zero. */
export const sameFee = (dollars: Amount, fee: Amount, of: Amount): Amount =>
  of === ZERO ? ZERO : mul(abs(dollars), div(fee, of, 'ceil'), 'ceil');

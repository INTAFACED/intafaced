import { abs, div, max, min, mul, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Bar, Bars, PriceAs } from './types.js';

const MINUTE_MS = 60_000;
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

/** The whole root below it. */
export function root(value: bigint): bigint {
  if (value < 2n) return value;
  let guess = 1n << BigInt((value.toString(2).length + 1) >> 1);
  for (;;) {
    const next = (guess + value / guess) >> 1n;
    if (next >= guess) return guess;
    guess = next;
  }
}

/** A price that was known at a moment: the end of a bar. */
export interface Last {
  readonly endMs: number;
  readonly close: Amount;
}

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

  /** The lowest and the highest price of a time, from the shortest bars that reach over all of it. Null: no bars do. */
  between(fromMs: number, untilMs: number): { readonly low: Amount; readonly high: Amount } | null {
    for (const { barMs, rows } of this.lengths) {
      const inside: Bar[] = [];
      let reachedMs = fromMs;
      for (let index = Math.max(0, indexAt(rows, fromMs)); reachedMs < untilMs; index += 1) {
        const bar = rows[index];
        if (!bar || bar.openMs > reachedMs || bar.openMs + barMs <= reachedMs) break;
        inside.push(bar);
        reachedMs = bar.openMs + barMs;
      }
      if (inside.length > 0 && reachedMs >= untilMs)
        return { low: inside.map(({ low }) => low).reduce(min), high: inside.map(({ high }) => high).reduce(max) };
    }
    return null;
  }

  /**
   * What somebody got who came `delayMs` after a trade at `price`.
   *
   * Of the past only bars are left: a minute for the last days, an hour for months ago. Two prices around the moment are known, and between two
   * known prices the most likely one lies on the line between them. `bad` moves that against the follower by what the market usually moves in so much
   * time: half of the bar's own height, times the root of the part of it that passed.
   */
  after({ price, side, tradedMs, delayMs, as }: Asked): Priced {
    const whenMs = tradedMs + delayMs;
    for (const { barMs, rows } of this.lengths) {
      const bar = at(rows, whenMs);
      if (!bar || bar.openMs + barMs <= whenMs) continue;
      if (as === 'theirs') return { price, barMs };
      const inside = bar.openMs <= tradedMs;
      const [from, fromMs] = inside ? [price, tradedMs] : [bar.open, bar.openMs];
      const endMs = bar.openMs + barMs;
      const likely = from + ((bar.close - from) * BigInt(whenMs - fromMs)) / BigInt(endMs - fromMs);
      if (as === 'likely') return { price: likely, barMs };
      const passed = root((BigInt(Math.min(delayMs, barMs)) * SCALE * SCALE) / BigInt(barMs));
      const usual = mul((bar.high - bar.low) / 2n, passed, 'ceil');
      return {
        price: side === 'buy' ? max(likely, min(likely + usual, bar.high)) : min(likely, max(likely - usual, bar.low)),
        barMs,
      };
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

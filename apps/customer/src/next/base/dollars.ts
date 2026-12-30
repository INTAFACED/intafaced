/**
 * How dollars are written and rounded where something is only expected: on the desk, on the Mac and on the phone alike, so that a row under a sentence
 * says the same amount as the sentence. What has already happened is rounded the ordinary way.
 */
import { abs, add, cmp, div, isZero, mul, round, sub } from './dec.ts';
import type { Dec, Preview, Short } from '../plug.ts';

/** What a trade would make, in cents: never shown better than it is. */
export const noBetter = (a: Dec): Dec => round(a, 2, 'floor');
/** What something would cost, in cents: never shown smaller than it is. */
export const noLess = (a: Dec): Dec => round(a, 2, 'ceil');
/** The engine counts in USDC; a person reads dollars. "10.38 USDC" becomes "$10.38", and "200.5 USDC" becomes "$200.50". */
export const dollars = (words: string): string =>
  words.replace(/(\d[\d,]*(?:\.\d+)?)\s*USDC\b/g, '$$$1').replace(/\$[\d,]+\.\d(?!\d)/g, (x) => `${x}0`);

const EPS = '0.000001';
const sameDec = (a: Dec, b: Dec): boolean => cmp(abs(sub(a, b)), EPS) < 0;

export interface ShownOpenSums {
  readonly margin: Dec | null;
  readonly fee: Dec | null;
  /** What own orders that already wait keep more once its leverage is set, below zero less. Absent: nothing changes for them. */
  readonly waits?: Dec;
  /** What of its margin is kept already, for own orders that wait on the other side. Absent: nothing. */
  readonly shares?: Dec;
  readonly freeAfter: Dec | null;
  readonly equityAfter: Dec | null;
  readonly marginUsedAfter: Dec | null;
  /** True when the order rests and pays its fee only once it fills (`after.free = before.free - margin`). */
  readonly feeOnFill: boolean;
}

/**
 * An account in whole cents as every screen writes it. What is free is rounded down: a cent that isn't there is never offered. Where free and set
 * aside are all of it, they still come to it as they are written: when nothing is reserved, the total is the same spendable amount.
 */
export function shownShort({ equity, free, marginUsed }: Short): Short {
  const all = equity && round(equity, 2, 'half-up'),
    left = free && noBetter(free),
    whole = equity != null && free != null && marginUsed != null && sameDec(add(free, marginUsed), equity);
  if (whole && isZero(marginUsed)) return { equity: left, free: left, marginUsed: '0' };
  return { equity: all, free: left, marginUsed: whole ? sub(all!, left!) : marginUsed && round(marginUsed, 2, 'half-up') };
}

/** No account was read. */
export const NO_SHORT: Short = { equity: null, free: null, marginUsed: null };
const EMPTY_SUMS: ShownOpenSums = {
  margin: null,
  fee: null,
  freeAfter: null,
  equityAfter: null,
  marginUsedAfter: null,
  feeOnFill: false,
};

/**
 * Whole-cent reconciled preview figures for an opening order so every line shown on Desk, Glass, and Phone
 * adds up to the exact cent (`Now - Margin - Fee - What waits keeps more + What is kept already = Available after`, `Free + Set aside = All of it`),
 * derived from `afterOpen`'s exchange-accurate sums (never overstating free money on shorts or high leverage).
 */
export function shownOpenSums(
  v: Partial<Pick<Preview, 'before' | 'after' | 'margin' | 'waits' | 'shares' | 'fee' | 'price' | 'worst'>> | null | undefined,
): ShownOpenSums {
  if (!v || !v.before || !v.after) return EMPTY_SUMS;
  const rawMargin = v.margin != null ? noLess(v.margin) : null;
  const rawFee = v.fee != null ? noLess(v.fee) : null;
  const [now, then] = [shownShort(v.before), shownShort(v.after)];
  const more = sub(v.waits ?? '0', v.shares ?? '0');
  const told = {
    ...(v.waits === undefined ? {} : { waits: noLess(v.waits) }),
    ...(v.shares === undefined ? {} : { shares: noBetter(v.shares) }),
  };
  const moreShown = sub(told.waits ?? '0', told.shares ?? '0');
  if (v.before.free == null || v.after.free == null || v.margin == null || rawMargin == null) {
    return {
      margin: rawMargin,
      fee: rawFee,
      ...told,
      freeAfter: then.free,
      equityAfter: then.equity,
      marginUsedAfter: then.marginUsed,
      feeOnFill: false,
    };
  }
  const { equity: nowEquity, marginUsed: nowUsed } = now;
  // What this order itself takes. What waits there already is told on a line of its own.
  const taken = sub(sub(v.before.free, v.after.free), more);
  const left = (takes: Dec): Dec => sub(sub(now.free!, takes), moreShown);

  // Resting limit / ladder order: only margin leaves free now; fee is paid once filled.
  const rests = sameDec(taken, v.margin) && (v.fee == null || cmp(v.fee, '0') > 0);
  if (rests && (v.after.equity == null || v.before.equity == null || sameDec(v.after.equity, v.before.equity))) {
    const freeAfter = left(rawMargin);
    const marginUsedAfter =
      nowUsed != null && v.after.marginUsed != null && sameDec(v.after.marginUsed, add(add(v.before.marginUsed!, v.margin), more))
        ? add(add(nowUsed, rawMargin), moreShown)
        : then.marginUsed;
    // An order that only locks money cannot change the displayed total.
    const equityAfter = nowEquity !== null && then.equity !== null && sameDec(v.after.equity!, v.before.equity!) ? nowEquity : then.equity;
    return { margin: rawMargin, fee: rawFee, ...told, freeAfter, equityAfter, marginUsedAfter, feeOnFill: v.fee != null };
  }

  // Immediate open order: align Margin + fee with the exact cash taken by `afterOpen`
  // (cross: margin + spread + fee; isolated: margin + spread with fee taken inside).
  if (v.fee != null && rawFee != null && cmp(taken, '0') > 0) {
    const hasWorstRatio =
      v.worst != null && v.price != null && cmp(v.worst, '0') > 0 && cmp(v.price, '0') > 0 && !sameDec(taken, add(v.margin, v.fee));
    const paidExact = hasWorstRatio ? div(mul(v.fee, v.price!, 'half-up'), v.worst!, 'ceil') : v.fee;
    const takenShown = noLess(taken);
    const feeShown = noLess(paidExact);
    if (cmp(takenShown, feeShown) >= 0) {
      const marginShown = sub(takenShown, feeShown);
      const freeAfter = left(takenShown);
      const marginUsedAfter = v.after.marginUsed != null ? round(v.after.marginUsed, 2, 'half-up') : null;
      const equityBalanced =
        nowEquity != null &&
        nowUsed != null &&
        v.before.equity != null &&
        v.before.marginUsed != null &&
        v.after.equity != null &&
        v.after.marginUsed != null &&
        marginUsedAfter != null &&
        sameDec(add(v.before.free, v.before.marginUsed), v.before.equity) &&
        sameDec(add(v.after.free, v.after.marginUsed), v.after.equity);
      const equityAfter = equityBalanced
        ? add(freeAfter, marginUsedAfter!)
        : v.after.equity != null
          ? round(v.after.equity, 2, 'half-up')
          : null;
      return { margin: marginShown, fee: feeShown, ...told, freeAfter, equityAfter, marginUsedAfter, feeOnFill: false };
    }
  }

  return {
    margin: rawMargin,
    fee: rawFee,
    ...told,
    freeAfter: then.free,
    equityAfter: then.equity,
    marginUsedAfter: then.marginUsed,
    feeOnFill: false,
  };
}

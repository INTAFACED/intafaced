/**
 * How dollars are written and rounded where something is only expected: on the desk, on the Mac and on the phone alike, so that a row under a sentence
 * says the same amount as the sentence. What has already happened is rounded the ordinary way.
 */
import { abs, add, cmp, div, max, min, mul, round, sub } from './dec.ts';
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

/** Free and set aside are all of it. */
const isWhole = ({ equity, free, marginUsed }: Short): boolean =>
  equity != null && free != null && marginUsed != null && sameDec(add(free, marginUsed), equity);

/**
 * An account in whole cents as every screen writes it. What is free is rounded down: a cent that isn't there is never offered. Where free and set
 * aside are all of it, they still come to it as they are written, so all of it is rounded down too: then it stays the same when an order only moves
 * money from the one to the other, and whole dollars that are set aside read as exactly that.
 */
export function shownShort({ equity, free, marginUsed }: Short): Short {
  const left = free && noBetter(free);
  if (isWhole({ equity, free, marginUsed })) {
    if (sameDec(marginUsed!, '0')) return { equity: left, free: left, marginUsed: '0' };
    const all = noBetter(equity!);
    return { equity: all, free: left, marginUsed: sub(all, left!) };
  }
  return { equity: equity && round(equity, 2, 'half-up'), free: left, marginUsed: marginUsed && round(marginUsed, 2, 'half-up') };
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

/** What all of it comes to afterwards, as it is written: never a cent above what stands there now, unless it really is more. */
function notAbove(before: Short, now: Short, after: Short, sum: Dec | null): Dec | null {
  if (sum == null || now.equity == null || before.equity == null || after.equity == null) return sum;
  if (sameDec(after.equity, before.equity)) return now.equity;
  return cmp(after.equity, before.equity) < 0 ? min(sum, now.equity) : sum;
}
/** The account afterwards, beside `now`: a figure that doesn't change is written the way it stands there, even where the others aren't known. */
function afterIn(before: Short, now: Short, after: Short): Short {
  const then = shownShort(after);
  if (isWhole(after)) return then;
  const same = before.marginUsed != null && after.marginUsed != null && sameDec(after.marginUsed, before.marginUsed);
  return { ...then, equity: notAbove(before, now, after, then.equity), marginUsed: same ? now.marginUsed : then.marginUsed };
}
/** What goes from free to set aside while all of it stays the same, as with a coin that is to be bought once its price is there. Null: anything else. */
function onlyKept(before: Short, after: Short): Dec | null {
  if (before.equity == null || before.free == null || before.marginUsed == null) return null;
  if (after.equity == null || after.free == null || after.marginUsed == null) return null;
  const kept = sub(before.free, after.free);
  return cmp(kept, '0') > 0 && sameDec(after.equity, before.equity) && sameDec(sub(after.marginUsed, before.marginUsed), kept)
    ? kept
    : null;
}
/** What stays free, as it is written. Rounding alone never makes it less than nothing: it is so only where an order needs more than there is. */
const leaves = (sum: Dec, exact: Dec): Dec => (cmp(exact, '0') < 0 ? sum : max('0', sum));
/** The same three figures once `takes` is set aside, in the cents its sentence says. */
function keeping(now: Short, after: Short, takes: Dec): Pick<ShownOpenSums, 'freeAfter' | 'equityAfter' | 'marginUsedAfter'> {
  const freeAfter = leaves(sub(now.free!, takes), after.free!);
  return { freeAfter, equityAfter: now.equity, marginUsedAfter: add(now.marginUsed!, sub(now.free!, freeAfter)) };
}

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
  const now = shownShort(v.before);
  const then = afterIn(v.before, now, v.after);
  const more = sub(v.waits ?? '0', v.shares ?? '0');
  const told = {
    ...(v.waits === undefined ? {} : { waits: noLess(v.waits) }),
    ...(v.shares === undefined ? {} : { shares: noBetter(v.shares) }),
  };
  const moreShown = sub(told.waits ?? '0', told.shares ?? '0');
  if (v.before.free == null || v.after.free == null || v.margin == null || rawMargin == null) {
    const kept = v.margin == null ? onlyKept(v.before, v.after) : null;
    if (kept !== null) return { margin: null, fee: rawFee, ...told, ...keeping(now, v.after, noLess(kept)), feeOnFill: false };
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
  const left = (takes: Dec): Dec => leaves(sub(sub(now.free!, takes), moreShown), v.after!.free!);

  // Resting limit / ladder order: only margin leaves free now; fee is paid once filled.
  const rests = sameDec(taken, v.margin) && (v.fee == null || cmp(v.fee, '0') > 0);
  if (rests && (v.after.equity == null || v.before.equity == null || sameDec(v.after.equity, v.before.equity))) {
    const freeAfter = left(rawMargin);
    const marginUsedAfter =
      nowUsed != null && v.after.marginUsed != null && sameDec(v.after.marginUsed, add(add(v.before.marginUsed!, v.margin), more))
        ? add(nowUsed, sub(now.free!, freeAfter))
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
      const usedShown = v.after.marginUsed != null ? round(v.after.marginUsed, 2, 'half-up') : null;
      const equityBalanced = usedShown != null && isWhole(v.before) && isWhole(v.after);
      const equityAfter = notAbove(v.before, now, v.after, equityBalanced ? add(freeAfter, usedShown!) : then.equity);
      const marginUsedAfter = equityBalanced ? sub(equityAfter!, freeAfter) : usedShown;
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

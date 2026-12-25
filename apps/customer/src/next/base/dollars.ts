/**
 * How dollars are written and rounded where something is only expected: on the desk, on the Mac and on the phone alike, so that a row under a sentence
 * says the same amount as the sentence. What has already happened is rounded the ordinary way.
 */
import { abs, add, cmp, round, sub } from './dec.ts';
import type { Dec, Preview } from '../plug.ts';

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
  readonly freeAfter: Dec | null;
  readonly equityAfter: Dec | null;
  readonly marginUsedAfter: Dec | null;
  /** True when the order rests and pays its fee only once it fills (`after.free = before.free - margin`). */
  readonly feeOnFill: boolean;
}

/**
 * Whole-cent reconciled preview figures for an opening order so every line shown on Desk, Glass, and Phone
 * adds up to the exact cent (`Now - Margin - Fee = Available after`, `Free + Set aside = All of it`).
 * Costs (`margin`, `fee`) round up conservatively (`noLess`); non-opening or shifted previews pass through unchanged.
 */
export function shownOpenSums(v: Pick<Preview, 'before' | 'after' | 'margin' | 'fee'> | null | undefined): ShownOpenSums {
  if (!v) return { margin: null, fee: null, freeAfter: null, equityAfter: null, marginUsedAfter: null, feeOnFill: false };
  const margin = v.margin != null ? noLess(v.margin) : null;
  const fee = v.fee != null ? noLess(v.fee) : null;
  if (v.before.free == null || v.after.free == null || v.margin == null || margin == null) {
    return {
      margin,
      fee,
      freeAfter: v.after.free,
      equityAfter: v.after.equity,
      marginUsedAfter: v.after.marginUsed,
      feeOnFill: false,
    };
  }
  const nowFree = round(v.before.free, 2, 'half-up');
  const nowEquity = v.before.equity != null ? round(v.before.equity, 2, 'half-up') : null;
  const nowUsed = v.before.marginUsed != null ? round(v.before.marginUsed, 2, 'half-up') : null;
  const filled = v.fee != null && fee != null && sameDec(v.after.free, sub(v.before.free, add(v.margin, v.fee)));
  if (filled) {
    const freeAfter = sub(sub(nowFree, margin), fee!);
    const equityAfter =
      nowEquity != null && v.after.equity != null && sameDec(v.after.equity, sub(v.before.equity!, v.fee!))
        ? sub(nowEquity, fee!)
        : v.after.equity;
    const marginUsedAfter =
      nowUsed != null && v.after.marginUsed != null && sameDec(v.after.marginUsed, add(v.before.marginUsed!, v.margin))
        ? add(nowUsed, margin)
        : v.after.marginUsed;
    return { margin, fee, freeAfter, equityAfter, marginUsedAfter, feeOnFill: false };
  }
  const rests = sameDec(v.after.free, sub(v.before.free, v.margin));
  if (rests) {
    const freeAfter = sub(nowFree, margin);
    const marginUsedAfter =
      nowUsed != null && v.after.marginUsed != null && sameDec(v.after.marginUsed, add(v.before.marginUsed!, v.margin))
        ? add(nowUsed, margin)
        : v.after.marginUsed;
    return { margin, fee, freeAfter, equityAfter: v.after.equity, marginUsedAfter, feeOnFill: v.fee != null };
  }
  return {
    margin,
    fee,
    freeAfter: v.after.free,
    equityAfter: v.after.equity,
    marginUsedAfter: v.after.marginUsed,
    feeOnFill: false,
  };
}

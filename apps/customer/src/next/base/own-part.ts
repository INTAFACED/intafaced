import { abs, cmp, div, mul, round, sign, sub } from './dec.ts';
import type { Dec, Draft, Preview } from '../plug.ts';

/** With leverage a trade is worth more than what of somebody's own money goes into it, so both stand there before they say yes. */
export interface OwnPart {
  readonly name: string;
  readonly amount: Dec;
}
/** Null: it is a coin that is paid in full, or an order that takes nothing, or nobody can say yet. */
export function ownPart(draft: Draft, v: Pick<Preview, 'margin' | 'effect' | 'value'> | null | undefined): OwnPart | null {
  if (draft.do !== 'open' || !v?.margin || sign(v.margin) <= 0 || v.effect === 'shrinks' || v.effect === 'closes') return null;
  // A trade that is there with another leverage keeps its own: the sum is never said at one it wasn't worked out with.
  const named = draft.leverage && fits(draft.leverage, v.value, v.margin) ? draft.leverage : null;
  const lever = named ?? leverOf(v.value, v.margin);
  return { name: lever ? `Your money in it, at ${lever}×` : 'Your money in it', amount: v.margin };
}
/** Within two in a hundred, for fees and rounding. Nobody knows what it is worth: the leverage that was named is all there is. */
function fits(lever: Dec, value: Dec | null | undefined, margin: Dec): boolean {
  return !value || cmp(abs(sub(mul(margin, lever, 'half-up'), value)), mul('0.02', abs(value), 'ceil')) <= 0;
}
/** Nobody named a leverage, and the trade that is there, or the setting of this market, brings its own: that is said too. Null: there is none to speak of. */
function leverOf(value: Dec | null | undefined, margin: Dec): Dec | null {
  if (!value) return null;
  const lever = round(div(value, margin, 'half-up'), 0, 'half-up');
  // The money put in is rounded to a cent at most, so the two meet within a cent for each time.
  return cmp(lever, '1') > 0 && cmp(abs(sub(mul(margin, lever, 'half-up'), value)), mul('0.01', lever, 'half-up')) <= 0 ? lever : null;
}

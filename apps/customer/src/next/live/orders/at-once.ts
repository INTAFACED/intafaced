/** One press without a review (`Underway.atOnce`): the engine's own look at what is about to leave, whatever the screen thought of it. */
import { AT_ONCE_MOST, REVIEW_FIRST, small } from '../../base/at-once.ts';
import { noBetter } from '../../base/cents.ts';
import { div, min } from '../../base/dec.ts';
import type { AtOnce } from '../../plug';
import type { Facts } from './facts';
import type { Step } from './plan';
import type { Refusal } from './words';

/**
 * What our service is told to hold it to: their own largest order, and never more than anybody's. The largest order is dollars, and the service counts what
 * the market's list counts in. `rate`: only where that is another dollar coin. Null: it isn't known, so nothing goes without its review.
 */
export const mostOf = ({ most }: AtOnce, rate: string | null | undefined): string =>
  rate === null ? '0' : min(rate === undefined ? most : noBetter(div(most, rate, 'floor')), AT_ONCE_MOST);
/** Null: it is one order of a kind they said yes to, small enough, with nothing before or after it. Beside it only its own stop and target, signed together with it. */
export function needsReview(
  steps: readonly Step[],
  { best, market, rate }: Pick<Facts, 'best' | 'market' | 'rate'>,
  yes: AtOnce,
): Refusal | null {
  const [step] = steps;
  if (steps.length !== 1 || step?.do !== 'order' || market.kind !== 'perpetual') return REVIEW_FIRST;
  const { intent, together } = step;
  if (step.replaces || step.onceFlat || step.onceSet || step.rung || step.moves) return REVIEW_FIRST;
  if ((intent.type !== 'limit' && !(intent.type === 'market' && yes.market)) || !intent.price || intent.trigger) return REVIEW_FIRST;
  const kinds = together?.exits.map((one) => one.kind) ?? [];
  if (new Set(kinds).size !== kinds.length || together?.intent.orders.some((one) => one.trigger?.trail)) return REVIEW_FIRST;
  return small(intent.side, intent.amount, intent.price, best?.bid ?? null, mostOf(yes, rate)) ? null : REVIEW_FIRST;
}

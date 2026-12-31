/** One press without a review (`Underway.atOnce`): the engine's own look at what is about to leave, whatever the screen thought of it. */
import { REVIEW_FIRST, small } from '../../base/at-once.ts';
import type { Facts } from './facts';
import type { Step } from './plan';
import type { Refusal } from './words';

export { AT_ONCE_MOST } from '../../base/at-once.ts';
/** Null: it is one limit order, small enough, with nothing before or after it. Beside it only its own stop and target, signed together with it. */
export function needsReview(steps: readonly Step[], { best, market }: Pick<Facts, 'best' | 'market'>): Refusal | null {
  const [step] = steps;
  if (steps.length !== 1 || step?.do !== 'order' || market.kind !== 'perpetual') return REVIEW_FIRST;
  const { intent, together } = step;
  if (step.replaces || step.onceFlat || step.onceSet || step.rung || step.moves) return REVIEW_FIRST;
  if (intent.type !== 'limit' || !intent.price || intent.trigger) return REVIEW_FIRST;
  const kinds = together?.exits.map((one) => one.kind) ?? [];
  if (new Set(kinds).size !== kinds.length || together?.intent.orders.some((one) => one.trigger?.trail)) return REVIEW_FIRST;
  return small(intent.side, intent.amount, intent.price, best?.bid ?? null) ? null : REVIEW_FIRST;
}

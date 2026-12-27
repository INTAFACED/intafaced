/** One press without a review (`Underway.atOnce`): the engine's own look at what is about to leave, whatever the screen thought of it. */
import { REVIEW_FIRST, small } from '../../base/at-once.ts';
import type { Facts } from './facts';
import type { Step } from './plan';
import type { Refusal } from './words';

/** Null: it is one plain limit order, small enough, with nothing before, beside or after it. */
export function needsReview(steps: readonly Step[], { best, market }: Pick<Facts, 'best' | 'market'>): Refusal | null {
  const [step] = steps;
  if (steps.length !== 1 || step?.do !== 'order' || market.kind !== 'perpetual') return REVIEW_FIRST;
  const { intent } = step;
  if (step.together || step.replaces || step.onceFlat || step.onceSet || step.rung || step.moves) return REVIEW_FIRST;
  if (intent.type !== 'limit' || !intent.price || intent.trigger) return REVIEW_FIRST;
  return small(intent.side, intent.amount, intent.price, best?.bid ?? null) ? null : REVIEW_FIRST;
}

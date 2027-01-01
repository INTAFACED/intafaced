/** A new order against what the exchange itself says about it. */
import { stopPastLiquidation } from '../../../features/trade/plain';
import type { VenuePreview } from '../../../features/trade/venue-api';
import type { Plan, Step } from './plan';
import { PAST_END, pastEnd } from './rules';
import type { Refusal } from './words';

type OrderStep = Extract<Step, { do: 'order' }>;

/** Null: the exchange would not close the position by force before the stop that goes with this order, or says nothing about it. */
export function endsFirst({ intent, together }: Pick<OrderStep, 'intent' | 'together'>, its: VenuePreview): Refusal | null {
  const end = its.perpetual?.liquidationPrice;
  const stop = together?.exits.find((one) => one.kind === 'stop_loss')?.trigger;
  if (!end?.known || !stop || intent.reduceOnly) return null;
  return stopPastLiquidation({ side: intent.side, stop, liquidation: end.value, reduceOnly: false })
    ? { refused: PAST_END, words: pastEnd(end.value) }
    : null;
}

/**
 * The review of an order with the exchange's own answer to where it would close the position by force: that counts before our own sum.
 * It answers for the account as it is, so not for an order that goes after a close or after another leverage. A step that only keeps the
 * exits of a part that filled comes after the order and changes nothing about its answer.
 */
export function asExchange(plan: Plan, step: OrderStep, its: VenuePreview): Plan | Refusal {
  if (plan.priced) {
    const said = plan.priced(its);
    return 'refused' in said ? said : { ...plan, ...said, coinQuote: its };
  }
  // An order that waits for a breakout gets in at another price than the one the exchange answers for now.
  if (step.intent.trigger) return plan;
  const end = its.perpetual?.liquidationPrice;
  const first = plan.steps.every((one) => one === step || one.do === 'keep' || (one.do === 'act' && one.gone.length > 0));
  if (!end || step.intent.reduceOnly || step.onceFlat || !first || (!end.known && !end.none)) return plan;
  return endsFirst(step, its) ?? { ...plan, ...plan.ending?.(end.known ? end.value : null) };
}

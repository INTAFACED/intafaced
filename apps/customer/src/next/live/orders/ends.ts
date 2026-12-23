/** A new order against what the exchange itself says about it. */
import { stopPastLiquidation } from '../../../features/trade/plain';
import type { VenuePreview } from '../../../features/trade/venue-api';
import type { Plan, Step } from './plan';
import { PAST_END, pastEnd } from './rules';
import type { Refusal } from './words';

/**
 * The review of an order with the exchange's own answer to where it would close the position by force: that counts before our own sum.
 * It answers for the account as it is, so not for an order that goes after a close or after another leverage.
 */
export function asExchange(plan: Plan, step: Extract<Step, { do: 'order' }>, its: VenuePreview): Plan | Refusal {
  const end = its.perpetual?.liquidationPrice;
  const { intent, together, onceFlat } = step;
  const first = plan.steps.every((one) => one === step || (one.do === 'act' && one.gone.length > 0));
  if (!end || intent.reduceOnly || onceFlat || !first || (!end.known && !end.none)) return plan;
  const after = end.known ? end.value : null;
  const stop = together?.exits.find((one) => one.kind === 'stop_loss')?.trigger;
  if (after !== null && stop && stopPastLiquidation({ side: intent.side, stop, liquidation: after, reduceOnly: false }))
    return { refused: PAST_END, words: pastEnd(after) };
  return { ...plan, ...plan.ending?.(after) };
}

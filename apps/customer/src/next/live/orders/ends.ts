/** A new order against what the exchange itself says about it. */
import { stopPastLiquidation } from '../../../features/trade/plain';
import type { VenuePreview } from '../../../features/trade/venue-api';
import type { Preview } from '../../plug';
import { positionIn, type Facts } from './facts';
import type { Plan, Step } from './plan';
import { behind, PAST_END, pastEnd, tooLate } from './rules';
import type { Refusal } from './words';

/**
 * The review of an order with the exchange's own answer to where it would close the position by force: that counts before our own sum.
 * It answers for the account as it is, so not for an order that goes after a close or after another leverage.
 */
export function asExchange({ preview, steps }: Plan, step: Extract<Step, { do: 'order' }>, its: VenuePreview, f: Facts): Preview | Refusal {
  const end = its.perpetual?.liquidationPrice;
  const { intent, together, onceFlat } = step;
  const first = steps.every((one) => one === step || (one.do === 'act' && one.gone.length > 0));
  if (!end || intent.reduceOnly || onceFlat || !first || (!end.known && !end.none)) return preview;
  const after = end.known ? end.value : null;
  const stop = together?.exits.find((one) => one.kind === 'stop_loss')?.trigger;
  if (after !== null && stop && stopPastLiquidation({ side: intent.side, stop, liquidation: after, reduceOnly: false }))
    return { refused: PAST_END, words: pastEnd(after) };
  const held = positionIn(f);
  const late = held && after !== null ? tooLate(held, f.orders, after) : [];
  const others = preview.problems.filter((one) => !('code' in one) || one.code !== behind.code);
  return {
    ...preview,
    liquidation: { ...preview.liquidation, after },
    noLiquidationAfter: after === null,
    problems: late.length > 0 ? [...others, behind.found(late, after!)] : others,
    ...(late.length > 0 ? { ifStop: null, restIfStop: null } : {}),
  };
}

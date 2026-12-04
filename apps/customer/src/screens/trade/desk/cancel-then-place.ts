import type { OrderIntent, VenueOrder } from '../../../features/trade/venue-api';
import type { ActionResult, RunAction } from '../../../features/trade/venue/VenueKit';
import { parseAmount } from '../../../shared/money';

/**
 * A resting order changed on a venue whose one-action cancel-and-replace carries no builder fee (status
 * `replacesCarryBuilderFee: false`, #12904): the order is cancelled under its own key, and the reviewed replacement is
 * placed only once the venue says definitely that the order is cancelled and none of it filled since the review. So a
 * fill during the edit never leaves two orders, and nothing new is placed on a doubtful answer.
 */
export type CancelThenPlace =
  /** The cancel was not a definite yes (the wallet, a refusal, a doubtful answer): nothing new was placed. */
  | { kind: 'not_cancelled'; answer: ActionResult; detail: string | null }
  /** The venue no longer holds the order resting (filled or cancelled before): nothing new was placed. */
  | { kind: 'gone' }
  /** Some of it filled before the cancel took: nothing new was placed. */
  | { kind: 'filled'; filled: string }
  /** The cancel's answer was lost and the order does not read back as cancelled: nothing new was placed. */
  | { kind: 'unsure' }
  /** Cancelled, then the replacement sent: the venue's answer to it. */
  | { kind: 'placed'; answer: ActionResult };

export type ReadOrderBack = (venueClientOrderId: string) => Promise<VenueOrder | null | undefined>;

export async function cancelThenPlace(args: {
  ask: RunAction;
  /** The order as reviewed; its `filled` is what had filled by then. */
  order: VenueOrder;
  /** The reviewed replacement, placed under its own client order key. */
  replacement: OrderIntent;
  /** The reviewed change's key: the cancel is stored under `<key>:cancel`, so a second press asks about the same cancel. */
  key: string;
  readBack: ReadOrderBack;
}): Promise<CancelThenPlace> {
  const { ask, order, replacement, key, readBack } = args;
  const cloid = order.venueClientOrderId ?? '';
  const cancel = await ask(
    { kind: 'cancel_orders', orders: [{ symbol: order.symbol, venueClientOrderId: cloid }] },
    { actionKey: `${key}:cancel` },
  );
  if (cancel.kind === 'outcome') {
    if (!cancel.outcome.accepted) return { kind: 'not_cancelled', answer: cancel, detail: null };
    const leg = cancel.outcome.legs?.[0];
    if (!leg) return { kind: 'not_cancelled', answer: cancel, detail: null };
    if (!leg.accepted)
      return leg.refusal.code === 'unknown_order'
        ? { kind: 'gone' }
        : { kind: 'not_cancelled', answer: cancel, detail: leg.refusal.detail };
  } else if (cancel.kind !== 'unknown') {
    return { kind: 'not_cancelled', answer: cancel, detail: null };
  }
  // Definitely cancelled, or no answer: the venue's own record decides. Only a cancelled order with nothing more filled
  // than at the review lets the replacement go.
  let back: VenueOrder | null | undefined;
  try {
    back = await readBack(cloid);
  } catch {
    back = undefined;
  }
  if (back && parseAmount(back.filled) > parseAmount(order.filled)) return { kind: 'filled', filled: back.filled };
  if (back?.status === 'filled') return { kind: 'gone' };
  if (back?.status !== 'canceled') return { kind: 'unsure' };
  return { kind: 'placed', answer: await ask(replacement) };
}

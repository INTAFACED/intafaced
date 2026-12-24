import type { OrderIntent, VenueOrder } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { parseAmount } from '../../../../shared/money';

export type CancelThenPlace =
  | { kind: 'not_cancelled'; answer: ActionResult; detail: string | null }
  | { kind: 'gone' }
  | { kind: 'filled'; filled: string }
  | { kind: 'unsure' }
  | { kind: 'placed'; answer: ActionResult };

export type ReadOrderBack = (venueClientOrderId: string) => Promise<VenueOrder | null | undefined>;

// External: Hyperliquid's order status can run seconds behind its own accepted cancel (seen 2.5 s behind, intafaced#17118).
const LOOK_AGAIN_MS = [300, 700, 1_000, 2_000, 2_000, 2_000] as const;

export async function cancelThenPlace(args: {
  ask: RunAction;
  order: VenueOrder;
  replacement: OrderIntent;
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
  const look = () => readBack(cloid).catch(() => undefined);
  let back = await look();
  for (const ms of cancel.kind === 'outcome' ? LOOK_AGAIN_MS : []) {
    if (back?.status === 'canceled' || back?.status === 'filled') break;
    await new Promise((resolve) => setTimeout(resolve, ms));
    back = await look();
  }
  if (back && parseAmount(back.filled) > parseAmount(order.filled)) return { kind: 'filled', filled: back.filled };
  if (back?.status === 'filled') return { kind: 'gone' };
  if (back?.status !== 'canceled') return { kind: 'unsure' };
  return { kind: 'placed', answer: await ask(replacement) };
}

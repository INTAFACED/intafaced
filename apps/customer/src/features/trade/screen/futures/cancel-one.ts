import { useMemo, useState, type ReactNode } from 'react';
import { keys, type VenueMarket, type VenueOrder, type VenueUp } from '../../venue-api';
import { heldKeys, type ActionResult, type RunAction } from '../../venue/VenueKit';
import { useOrderDrop } from './order-drop';

const ofOneLeg = (answer: ActionResult): ActionResult => {
  const leg = answer.kind === 'outcome' && answer.outcome.accepted ? answer.outcome.legs?.[0] : undefined;
  return answer.kind === 'outcome' && leg ? { ...answer, outcome: leg } : answer;
};

export interface CancelOne {
  readonly cancel: (order: VenueOrder) => void;
  readonly review: ReactNode;
  readonly last: { readonly order: VenueOrder; readonly answer: ActionResult } | null;
  readonly going: VenueOrder | null;
  readonly again: () => void;
  readonly forget: () => void;
}

export function useCancelOne({
  owner,
  markets,
  status,
  run,
  onDone,
}: {
  owner: string;
  markets: readonly VenueMarket[];
  status: VenueUp;
  run: RunAction;
  onDone: () => void;
}): CancelOne {
  const keysHeld = useMemo(() => heldKeys(owner), [owner]);
  const [last, setLast] = useState<{ order: VenueOrder; answer: ActionResult } | null>(null);
  const [going, setGoing] = useState<VenueOrder | null>(null);
  const drop = useOrderDrop({
    owner,
    markets,
    send: async (order, terms) => {
      const id = order.venueClientOrderId;
      if (!id) return;
      const key = keysHeld.get(id);
      if (!key && (status.cancelsPerAction ?? 0) < 1) return;
      setGoing(order);
      const answer = await (
        key
          ? run({ kind: 'cancel_order', symbol: order.symbol, clientOrderKey: key }, terms)
          : run(
              { kind: 'cancel_orders', orders: [{ symbol: order.symbol, venueClientOrderId: id }] },
              { actionKey: keys.cancelBatch(owner, `one-${id.slice(2)}`), ...terms },
            )
      ).catch((): ActionResult => ({ kind: 'unknown', clientOrderId: id, nonce: null, cancel: true }));
      setGoing(null);
      setLast({ order, answer: ofOneLeg(answer) });
      onDone();
    },
  });
  return {
    cancel: drop.cancel,
    review: drop.review,
    last,
    going,
    again: () => last && drop.cancel(last.order),
    forget: () => setLast(null),
  };
}

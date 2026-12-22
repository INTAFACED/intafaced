import { useMemo, useState, type ReactNode } from 'react';
import { keys, type VenueMarket, type VenueOrder, type VenueUp } from '../../venue-api';
import { heldKeys, type ActionResult, type RunAction } from '../../venue/VenueKit';
import { useOrderDrop } from './order-drop';
import type { CancelTerms } from './stop-cover';

const ofOneLeg = (answer: ActionResult): ActionResult => {
  const leg = answer.kind === 'outcome' && answer.outcome.accepted ? answer.outcome.legs?.[0] : undefined;
  return answer.kind === 'outcome' && leg ? { ...answer, outcome: leg } : answer;
};

export async function sendOneCancel({
  run,
  owner,
  order,
  key,
  cancelsPerAction,
  terms,
}: {
  run: RunAction;
  owner: string;
  order: Pick<VenueOrder, 'symbol' | 'venueClientOrderId'>;
  key: string | undefined;
  cancelsPerAction: number;
  terms: CancelTerms;
}): Promise<ActionResult | null> {
  const { symbol, venueClientOrderId: id } = order;
  if (!id || (!key && cancelsPerAction < 1)) return null;
  const sent = key
    ? run({ kind: 'cancel_order', symbol, clientOrderKey: key }, terms)
    : run(
        { kind: 'cancel_orders', orders: [{ symbol, venueClientOrderId: id }] },
        { actionKey: keys.cancelBatch(owner, `one-${id.slice(2)}`), ...terms },
      );
  return ofOneLeg(await sent.catch((): ActionResult => ({ kind: 'unknown', clientOrderId: id, nonce: null, cancel: true })));
}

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
      const key = keysHeld.get(order.venueClientOrderId ?? '');
      setGoing(order);
      const answer = await sendOneCancel({ run, owner, order, key, cancelsPerAction: status.cancelsPerAction ?? 0, terms });
      setGoing(null);
      if (!answer) return;
      setLast({ order, answer });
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

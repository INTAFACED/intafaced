import { keys, type VenueOrder } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import type { CancelTerms } from './stop-cover';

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
  return sent.catch((): ActionResult => ({ kind: 'unknown', clientOrderId: id, nonce: null, cancel: true }));
}

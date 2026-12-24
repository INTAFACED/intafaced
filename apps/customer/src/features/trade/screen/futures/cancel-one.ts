import { keys, type VenueOrder } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import type { CancelTerms } from './stop-cover';

/**
 * A yes given here is signed here. An earlier try that got no answer had asked for this same signature, before a reload or elsewhere on
 * the page, and the first call then answers that another window has it open. The key is the same, so it is still taken off once.
 */
export async function signedHere<T extends ActionResult | null>(send: () => Promise<T>): Promise<T> {
  const first = await send();
  return first?.kind === 'waiting' ? send() : first;
}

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
  /** `resendLostWithSameSignature`: one that had no answer goes out again as what it was. */
  terms: CancelTerms & { readonly resendLostWithSameSignature?: true };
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

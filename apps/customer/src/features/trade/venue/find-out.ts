import { VENUE_ACTION_SETTLE } from '@intafaced/contracts/trade-venue-action-procedures';
import type { ApiClient } from '../../../shared/api';
import { parseAmount } from '../../../shared/money';
import type { VenueApi, VenueOrder } from '../venue-api';
import type { Held, Proof } from './unanswered';

/**
 * `never`: it can't arrive any more, because our service has withdrawn it or the exchange's own deadline is over. `elsewhere`: it went
 * to an exchange we no longer trade on, so nobody here will learn what became of it. Nothing of it can be at the one of today.
 */
export type Found =
  /** `gone`: only seen by its order no longer waiting. That order can have filled just as well, so it is no proof that a cancel arrived. */
  /** `some`: the exchange took a cancel of several orders, and at that look not all of them were gone. It can turn down one of them and take the others. */
  | { readonly is: 'reached'; readonly order: VenueOrder | null; readonly gone?: true; readonly some?: true }
  | { readonly is: 'refused'; readonly why: string | null }
  | { readonly is: 'never' }
  | { readonly is: 'elsewhere' }
  | { readonly is: 'waiting' };

/** Nobody here can ask there, which is not the same as "it never arrived". */
export const FORMER_EXCHANGE =
  'went to an exchange we no longer trade on, so we can’t find out what became of it. Nothing of it is on the exchange you trade on now.';

type Read = Pick<VenueApi, 'orderByClientId' | 'ordersByClientIdOn' | 'openOrders'>;
export interface Asking {
  readonly venue: Read;
  readonly api: Pick<ApiClient, 'call'>;
  readonly owner: string;
}

/** What the exchange itself shows. Null: it doesn't show it, which alone proves nothing. */
async function shownBy(venue: Read, owner: string, proof: Proof): Promise<Found | null | 'unread'> {
  if (proof.by === 'answer') return null;
  if (proof.by === 'order') {
    const back = await (proof.venue ? venue.ordersByClientIdOn(proof.venue, owner, proof.id) : venue.orderByClientId(owner, proof.id));
    if (!back.ok) return 'unread';
    const order = back.data.value;
    if (!order) return null;
    return order.status === 'rejected' ? { is: 'refused', why: null } : { is: 'reached', order };
  }
  const open = await venue.openOrders(owner);
  if (!open.ok) return 'unread';
  const same = (id: string) => (o: VenueOrder) =>
    [o.venueClientOrderId, o.venueOrderId].some((one) => one?.toLowerCase() === id.toLowerCase());
  if (proof.by === 'gone')
    return proof.ids.some((id) => open.data.value.some(same(id))) ? null : { is: 'reached', order: null, gone: true };
  const order = open.data.value.find(same(proof.id));
  return order?.trigger?.price === proof.price ? { is: 'reached', order } : null;
}

/** No signature is good for longer than the exchange's two days. Only for one that this sign-in's service doesn't know. */
const SURELY_OVER_MS = 3 * 24 * 60 * 60_000;

/**
 * Asks the exchange first. When it doesn't show it, our service says whether it ever sent it, and withdraws it when it
 * didn't. Only the service judges the deadline: this browser's clock may be wrong.
 */
async function findOut({ venue, api, owner }: Asking, proof: Proof, since: number): Promise<Found> {
  const shown = await shownBy(venue, owner, proof);
  if (shown && shown !== 'unread') return shown;
  const settled = await api.call(VENUE_ACTION_SETTLE, { actionKey: proof.key });
  if (!settled.ok) {
    const unknown = settled.code === 'trade.venue_action_unknown' && shown !== 'unread';
    return { is: unknown && Date.now() - since > SURELY_OVER_MS ? 'never' : 'waiting' };
  }
  const { state, detail } = settled.data;
  const some = proof.by === 'gone' && proof.ids.length > 1 && shown !== 'unread';
  if (state === 'accepted') return { is: 'reached', order: null, ...(some ? { some } : {}) };
  if (state === 'refused') return { is: 'refused', why: detail };
  if (state === 'elsewhere') return { is: 'elsewhere' };
  return { is: state === 'waiting' ? 'waiting' : 'never' };
}

/** An order that rested nowhere and filled nothing changed nothing. */
export const didNothing = (order: VenueOrder | null): boolean =>
  order !== null && order.status !== 'open' && !order.trigger && parseAmount(order.filled) === 0n;

/** What became of one hold. It is waiting until everything that may have gone out is answered for. */
export async function findOutAll(asking: Asking, held: Pick<Held, 'sent' | 'since'>): Promise<Found> {
  const finds: Found[] = [];
  for (const proof of held.sent) finds.push(await findOut(asking, proof, held.since));
  const reached = (own: boolean) => finds.findLast((one) => one.is === 'reached' && !(own && one.gone));
  // A stop that moves is a new one and then a cancel of the old: the one that is there says more than the one that is gone.
  return finds.find((one) => one.is === 'waiting') ?? reached(true) ?? reached(false) ?? finds.at(-1) ?? { is: 'never' };
}

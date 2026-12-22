import { VENUE_ACTION_SETTLE } from '@intafaced/contracts/trade-venue-action-procedures';
import { z } from 'zod';
import type { VenueApi } from '../../../features/trade/plain';
import type { ApiClient } from '../../../shared/api';
import type { Hold } from '../../plug';

/**
 * One thing that may have gone out, and what the exchange shows when it did: an order under this id, these orders gone, a
 * stop at this price. `key` is the name our service knows it by.
 */
const proofSchema = z.union([
  z.object({ by: z.literal('order'), id: z.string(), key: z.string() }),
  z.object({ by: z.literal('gone'), ids: z.array(z.string()), key: z.string() }),
  z.object({ by: z.literal('trigger'), id: z.string(), price: z.string(), key: z.string() }),
  z.object({ by: z.literal('answer'), key: z.string() }),
]);
export type Proof = z.infer<typeof proofSchema>;
/** A stop or a target that was asked for and not answered: it isn't protection yet. */
const askedSchema = z.object({ kind: z.enum(['stop', 'target']), trigger: z.string(), covers: z.string(), id: z.string() });
export type Asked = z.infer<typeof askedSchema>;
const heldSchema = z.object({
  review: z.string(),
  market: z.string(),
  since: z.number(),
  words: z.string(),
  sent: z.array(proofSchema),
  asked: z.array(askedSchema),
});
export type Held = z.infer<typeof heldSchema>;
const toldSchema = z.object({ market: z.string(), at: z.number(), words: z.string(), reached: z.boolean() });
/** What became of something that had no answer. */
export type Told = z.infer<typeof toldSchema>;

type Box = Pick<Storage, 'getItem' | 'setItem'>;

/** The list was there and can't be read: nobody knows what is out, so nothing may be sent. */
export class HoldsUnread extends Error {}

/**
 * What was sent and not yet answered, kept in the browser and not in the page: it outlives a reload, and every tab reads
 * the same. Writing it down comes before sending. If the browser can't keep it, nothing is sent.
 */
export function holdBook(owner: string, box: Box = localStorage) {
  const listKey = `if.next.holds.${owner.toLowerCase()}`;
  const toldKey = `if.next.told.${owner.toLowerCase()}`;
  const turnKey = (market: string) => `if.next.turn.${owner.toLowerCase()}.${market}`;
  const read = <T>(key: string, shape: z.ZodType<T[]>): T[] | null => {
    const kept = box.getItem(key);
    if (kept === null) return [];
    try {
      const parsed = shape.safeParse(JSON.parse(kept));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  };
  const list = (): Held[] => {
    const kept = read(listKey, z.array(heldSchema));
    if (kept === null) throw new HoldsUnread('the list of unanswered orders cannot be read');
    return kept;
  };
  const write = (next: Held[]) => box.setItem(listKey, JSON.stringify(next));
  const told = (): Told[] => read(toldKey, z.array(toldSchema)) ?? [];
  return {
    keys: [listKey, toldKey] as readonly string[],
    list,
    of: (market: string): Held | null => list().find((one) => one.market === market) ?? null,
    put: (held: Held) => write([...list().filter((one) => one.market !== held.market), held]),
    drop: (review: string) => write(list().filter((one) => one.review !== review)),
    told,
    /** Kept before the hold is dropped, so that a reload in between can't lose the answer. */
    tell: (one: Told) => box.setItem(toldKey, JSON.stringify([one, ...told()].slice(0, 20))),
    /** Counts what was sent in a market. A review made before the count moved is out of date in every tab. */
    turn: (market: string): number => Number(box.getItem(turnKey(market)) ?? 0),
    next: (market: string) => box.setItem(turnKey(market), String(Number(box.getItem(turnKey(market)) ?? 0) + 1)),
  };
}
export type HoldBook = ReturnType<typeof holdBook>;

export const asHold = (held: Held): Hold => {
  const first = held.sent[0];
  return { market: held.market, since: held.since, words: held.words, ...(first?.by === 'order' ? { orderId: first.id } : {}) };
};

/** `never`: it can't arrive any more, because our service has withdrawn it or the exchange's own deadline is over. */
export type Found = { readonly is: 'reached' } | { readonly is: 'refused'; readonly why: string | null } | { readonly is: 'never' } | { readonly is: 'waiting' };

type Read = Pick<VenueApi, 'orderByClientId' | 'openOrders'>;

/** What the exchange itself shows. Null: it doesn't show it, which alone proves nothing. */
async function shownBy(venue: Read, owner: string, proof: Proof): Promise<{ read: boolean; found: Found | null }> {
  if (proof.by === 'answer') return { read: true, found: null };
  if (proof.by === 'order') {
    const order = await venue.orderByClientId(owner, proof.id);
    if (!order.ok) return { read: false, found: null };
    const value = order.data.value;
    if (!value) return { read: true, found: null };
    return { read: true, found: value.status === 'rejected' ? { is: 'refused', why: null } : { is: 'reached' } };
  }
  const open = await venue.openOrders(owner);
  if (!open.ok) return { read: false, found: null };
  const same = (id: string) => (o: { venueClientOrderId: string | null }) => id.toLowerCase() === o.venueClientOrderId?.toLowerCase();
  if (proof.by === 'gone')
    return { read: true, found: proof.ids.some((id) => open.data.value.some(same(id))) ? null : { is: 'reached' } };
  const at = open.data.value.find(same(proof.id))?.trigger?.price;
  return { read: true, found: at === proof.price ? { is: 'reached' } : null };
}

/**
 * Asks the exchange first. When it doesn't show it, our service says whether it ever sent it, and withdraws it when it
 * didn't. Time alone never answers: only the exchange's own deadline for a signature does.
 */
export async function findOut(
  { venue, api, owner }: { venue: Read; api: Pick<ApiClient, 'call'>; owner: string },
  proof: Proof,
  now: () => number = Date.now,
): Promise<Found> {
  const { read, found } = await shownBy(venue, owner, proof);
  if (found) return found;
  const settled = await api.call(VENUE_ACTION_SETTLE, { actionKey: proof.key });
  if (!settled.ok) return { is: 'waiting' };
  const { state, detail, landsBefore } = settled.data;
  if (state === 'accepted') return { is: 'reached' };
  if (state === 'refused') return { is: 'refused', why: detail };
  if (state === 'never_sent') return { is: 'never' };
  return read && landsBefore !== null && now() > Date.parse(landsBefore) ? { is: 'never' } : { is: 'waiting' };
}

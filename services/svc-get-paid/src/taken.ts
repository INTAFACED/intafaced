import type { Db } from './db.js';
import { isOnlyOnce, type OfferRow } from './rows.js';

/**
 * Of what is paid once: whether somebody has paid it, or is paying it. An address that no money has come to keeps nobody from it. `declined`: nobody is paying
 * it, and until the time of that payment is over nobody else can either, because its number could still be used.
 *
 * `busy` lasts until what may be out there can never arrive any more, and that is later than the end of its time: the network can take its newest blocks back
 * and put an older payment into the ones instead. Only a block that is there for good ends it, and `watch.ts` writes that down as its outcome.
 */
export type Taken = 'paid' | 'busy' | 'declined' | null;
export const takenBy = async (db: Db, offer: OfferRow): Promise<Taken> => (await takenNow(db, offer)).taken;
interface Now {
  readonly taken: Taken;
  /** With `declined`: when that payment's time is over. */
  readonly refusedUntil: bigint | null;
  /** With `busy`: when the time of that payment is over. `theirs`: the wallet that signed it sends it, and the network has seen nothing of it. */
  readonly busy: { readonly until: bigint; readonly theirs: boolean } | null;
}
/** The same, and when the time of the payment that holds it is over. */
export async function takenNow(db: Db, offer: OfferRow): Promise<Now> {
  // What came without anybody's yes here is no sale: it is the seller's to give back, and whoever stands at the till can still pay.
  const [taken] = !isOnlyOnce(offer)
    ? []
    : await db<{ came: boolean; declined: boolean; valid_before: bigint; theirs: boolean }[]>`
        SELECT outcome IS NOT DISTINCT FROM 'paid' OR seen IS NOT DISTINCT FROM 'paid' AS came, declined_at IS NOT NULL AS declined,
          valid_before, own_send AND signature IS NOT NULL AND seen IS NULL AS theirs FROM payments
        WHERE offer_id = ${offer.id} AND kind = 'pay' AND NOT waits AND (signature IS NOT NULL OR how = 'card' OR agreed)
          AND (outcome = 'paid' OR (outcome IS NULL AND (seen = 'paid' OR dead_at IS NULL OR ((was_sent OR wallet_card) AND declined_at IS NULL)))) ORDER BY came DESC, declined, valid_before DESC LIMIT 1`;
  if (taken === undefined) return { taken: null, refusedUntil: null, busy: null };
  if (taken.came) return { taken: 'paid', refusedUntil: null, busy: null };
  const { valid_before: until, theirs } = taken;
  return taken.declined
    ? { taken: 'declined', refusedUntil: until, busy: null }
    : { taken: 'busy', refusedUntil: null, busy: { until, theirs } };
}

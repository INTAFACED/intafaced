import { z } from 'zod';
import { venueClientOrderId } from '@intafaced/venue-contracts';
import type { Box, HoldBook } from '../../../features/trade/plain';
import type { ConvertPairs } from '../../../features/trade/venue-convert-api';

/** What today's Buy and Sell page keeps in this browser of one that had no answer. */
const keptSchema = z.object({
  actionKey: z.string(),
  venueClientOrderId: z.string(),
  sent: z.object({ at: z.string(), from: z.string(), to: z.string() }).optional(),
});
const KEY = 'venue-convert-unconfirmed:';

/**
 * Today's page keeps an unanswered purchase or sale in a place of its own. It is taken into the memory that everything else asks, so
 * that the same isn't bought twice from here, and so that it is asked about until the exchange answers. It throws when it can't be read.
 */
export function leftBehind(owner: string, book: HoldBook, { pairs, venueId }: ConvertPairs, box: Box): void {
  for (let i = 0; i < box.length; i += 1) {
    const name = box.key(i);
    if (!name || name.toLowerCase() !== `${KEY}${owner.toLowerCase()}`) continue;
    const kept: unknown = JSON.parse(box.getItem(name) ?? 'null');
    if (kept === null) continue;
    const { actionKey, sent } = keptSchema.parse(kept);
    if (
      [...book.list(), ...book.told()].some(
        (one) => one.review === actionKey || ('sent' in one && one.sent.some((proof) => proof.key === actionKey)),
      )
    )
      continue;
    const pair = pairs.find(({ base, quote }) => (base === sent?.to && quote === sent.from) || (base === sent?.from && quote === sent.to));
    // Without its market nobody can say which coin it was: then it stands in the way of each of them.
    if (!pair) throw new Error('an unanswered purchase cannot be placed');
    const since = Date.parse(sent!.at) || Date.now();
    const proof = { by: 'order' as const, id: venueClientOrderId(venueId, actionKey), key: actionKey };
    book.put({ review: actionKey, market: pair.symbol, does: 'open', since, words: '', sent: [proof], asked: [], lost: true });
  }
}

/** What a press made, from the exchange's own record of its orders: the same on the Mac, on the phone and after a reload. */
import { cmp } from '../../base/dec.ts';
import type { Dec, MarketId, OrderRecord, Outcome, Time } from '../../plug.ts';
import { useKnown, usePlug } from './kit.tsx';

export interface Made {
  /** What it brought, its fees paid: of the whole trade when it ended one, else of this part. Null: it isn't known yet, or it closed nothing. */
  amount: Dec | null;
  /** `amount` says what the whole trade made. */
  whole: boolean;
  /** What this order alone made, where the whole trade made something else. */
  alone: Dec | null;
  /** When the last of it filled. */
  at: Time | null;
  fee: OrderRecord['fee'] | null;
  arrives: { amount: Dec; asset: string } | null;
}
const NONE: Made = { amount: null, whole: false, alone: null, at: null, fee: null, arrives: null };

export function madeBy(records: readonly OrderRecord[] | null, out: Outcome): Made {
  if (!records || out.result !== 'accepted') return NONE;
  const ids = new Set(out.orders.map((id) => id.toLowerCase())),
    mine = records.filter((x) => ids.has(x.id.toLowerCase())),
    one = mine[0];
  // The list of the exchange can run a moment behind its answer, and a part of an order says nothing about the whole of it. Where
  // several orders of one press filled, none of them says what the press did.
  if (!one || mine.length > 1 || cmp(one.size, out.filled) < 0) return NONE;
  const ended = one.did === 'closed' || one.did === 'turned',
    // Until the whole trade is read its last part alone would look like all of it.
    reads = ended && one.whole === undefined,
    whole = one.whole ?? null;
  return {
    amount: reads ? null : (whole ?? one.brings),
    whole: whole !== null,
    alone: whole !== null && one.brings !== null && cmp(one.brings, whole) !== 0 ? one.brings : null,
    at: one.at,
    fee: one.fee,
    arrives: one.arrives ?? null,
  };
}
/** Watched only where a press in one market left something to tell: one for several markets has a sum of its own. */
export function useMade(out: Outcome, market: MarketId | null): Made {
  const plug = usePlug(),
    all = useKnown(market && out.result === 'accepted' && cmp(out.filled, '0') > 0 ? plug.records : undefined);
  return market ? madeBy(all, out) : NONE;
}
/** What the figure of a close counts, in the few words that stand under it. */
export const countsWords = (made: Made): string => (made.whole ? 'the whole trade, after fees' : 'this part, after its fee');

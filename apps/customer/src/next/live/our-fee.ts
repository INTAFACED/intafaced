/** Our fee in one place: what each kind of order pays, and the most of it, which somebody agrees to once. */
import type { VenueUp } from '../../features/trade/plain';
import type { Dec } from '../plug';

type Rates = Pick<VenueUp, 'builder'> | null | undefined;
/** A trade in a future; an order that the exchange turns down rather than fill at once (post only); a coin that is sold. A coin that is bought has none. */
export type OurWay = 'trade' | 'waits' | 'sale';

/** In hundredths of a percent, as our service says it. Null: we take none, or it isn't set. */
export function oursOn(up: Rates, way: OurWay): Dec | null {
  const fee = up?.builder;
  if (!fee) return null;
  if (way === 'sale') return fee.saleFeeBps === undefined ? fee.feeBps : fee.saleFeeBps;
  return way === 'waits' ? (fee.waitingFeeBps ?? fee.feeBps) : fee.feeBps;
}
export const mostOfOurs = (up: Rates): Dec | null => up?.builder?.mostFeeBps ?? up?.builder?.feeBps ?? null;
/** What a draft in futures pays: less only when it can do nothing but wait. */
export const wayOf = ({ lasts }: { readonly lasts?: unknown }): OurWay => (lasts === 'maker only' ? 'waits' : 'trade');

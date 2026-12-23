import { ZERO, dec, str, type Scaled } from '../../../data/decimal';
import { priceStepOf } from '../screen/perps/price-step';
import { slippageLimit } from '../screen/desk/venue-desk';
import type { VenueApi, VenueMarket } from '../venue-api';

export type BestRead = Extract<Awaited<ReturnType<VenueApi['bestPrices']>>, { ok: true }>['data'];

const QUARTER = 4n;

export type Offer =
  | { readonly is: 'too_late' }
  | { readonly is: 'no_price' }
  /** Still their trade: `limit` is the worst price at which it is. */
  | { readonly is: 'open'; readonly limit: string };

/** On a price the exchange takes, never further from the entry than `price` is. */
function towardEntry(price: Scaled, long: boolean, market: VenueMarket): Scaled | null {
  const step = dec(priceStepOf(market, str(price)));
  if (step === null || step <= ZERO) return null;
  return long ? (price / step) * step : ((price + step - 1n) / step) * step;
}

/**
 * Somebody else's trade may be taken while the price stands within a quarter of the way from their entry to their stop, or to
 * their target when that is nearer. It counts both ways: closer to the stop it is another trade too.
 */
export function offerOf({
  side,
  entry,
  stop,
  target,
  best,
  market,
}: {
  side: 'long' | 'short';
  entry: string;
  stop: string;
  target: string | null;
  best: BestRead | null;
  market: VenueMarket;
}): Offer {
  const long = side === 'long';
  const from = dec(entry);
  const stopAt = dec(stop);
  const targetAt = dec(target);
  const now = dec(long ? best?.value.ask : best?.value.bid);
  if (from === null || stopAt === null || (target !== null && targetAt === null)) return { is: 'no_price' };
  const toStop = long ? from - stopAt : stopAt - from;
  const toTarget = targetAt === null ? null : long ? targetAt - from : from - targetAt;
  const way = toTarget !== null && toTarget < toStop ? toTarget : toStop;
  if (way <= ZERO) return { is: 'too_late' };
  if (best === null || now === null || now <= ZERO) return { is: 'no_price' };
  const moved = now > from ? now - from : from - now;
  if (moved * QUARTER > way) return { is: 'too_late' };
  const quarter = way / QUARTER;
  const cap = best.slippageCapBps.known
    ? dec(slippageLimit(long ? 'buy' : 'sell', best.value, best.slippageCapBps.value, market.tickSize))
    : null;
  const edge = long ? from + quarter : from - quarter;
  const nearer = cap !== null && (long ? cap < edge : cap > edge) ? cap : edge;
  const limit = towardEntry(nearer, long, market);
  if (limit === null) return { is: 'no_price' };
  return (long ? limit < now : limit > now) ? { is: 'too_late' } : { is: 'open', limit: str(limit) };
}

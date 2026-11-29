import type { VenueMarket, VenuePublicFees } from '../../../features/trade/venue-api';

/** The maker and taker rates a spot ticket states before review, in bps; `starting`: the rate a new account pays. */
export interface TicketRates {
  source: 'market' | 'starting';
  makerFeeBps: string;
  takerFeeBps: string;
}

/**
 * The market's own rates when the venue states them; else, for a venue that charges by tier and so gives a market no
 * rate of its own, the rate a new account pays there, as its public fee page lists it; else none (said in words, never 0).
 */
export function ticketRates(
  market: Pick<VenueMarket, 'symbol' | 'makerFeeBps' | 'takerFeeBps'>,
  published: VenuePublicFees['value']['markets'] | null,
): TicketRates | null {
  if (market.makerFeeBps.known && market.takerFeeBps.known)
    return { source: 'market', makerFeeBps: market.makerFeeBps.value, takerFeeBps: market.takerFeeBps.value };
  const listed = published?.find((m) => m.symbol === market.symbol);
  if (listed?.makerFeeBps.known && listed.takerFeeBps.known)
    return { source: 'starting', makerFeeBps: listed.makerFeeBps.value, takerFeeBps: listed.takerFeeBps.value };
  return null;
}

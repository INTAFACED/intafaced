import type { VenueMarket, VenuePublicFees } from '../../venue-api';

export interface TicketRates {
  source: 'market' | 'starting';
  makerFeeBps: string;
  takerFeeBps: string;
}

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

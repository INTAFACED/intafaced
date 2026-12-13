import { useVenueRead } from '../../venue/shared-read';
import { useVenueApi } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { ticketRates, type TicketRates } from './ticket-fees';

const PUBLIC_FEES_POLL_MS = 60_000;

export function useTicketRates(market: VenueMarket, status: VenueUp): { rates: TicketRates | null; feeLine: string } {
  const { t: v } = venueCopy.useCopy();
  const venue = useVenueApi();
  const venueId = status.venue.id;
  const published = useVenueRead((signal) => venue.publicFees(signal, venueId), `desk-public-fees:${venueId}`, PUBLIC_FEES_POLL_MS);
  const rates = ticketRates(market, published.data?.value.markets ?? null);
  const feeLine = v('Fee line spot', {
    symbol: market.symbol,
    maker: rates ? v('Fee bps', { bps: rates.makerFeeBps }) : v('Not known'),
    taker: rates ? v('Fee bps', { bps: rates.takerFeeBps }) : v('Not known'),
    builder: status.builder ? v('Fee bps', { bps: status.builder.feeBps }) : v('Builder fee blank spot'),
  });
  return { rates, feeLine };
}

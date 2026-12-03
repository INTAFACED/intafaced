import { useVenueRead } from '../../../features/trade/venue/shared-read';
import { useVenueApi } from '../../../features/trade/venue/VenueKit';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { ticketRates, type TicketRates } from './ticket-fees';

/** The venue's fee page changes with its schedule, not by the second. */
const PUBLIC_FEES_POLL_MS = 60_000;

/**
 * The rates a spot ticket states before review (`ticketRates`), and the desk header's fee line with the same rates: a
 * venue that charges by tier gives a market no rate of its own, so its public fee page, read with no account, names a
 * new account's rate there.
 */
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

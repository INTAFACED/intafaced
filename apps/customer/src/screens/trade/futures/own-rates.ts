import type { VenueFeeRates, VenueMarket } from '../../../features/trade/venue-api';

// J-derivatives-34 #1, J-derivatives-32 #1: a venue that charges by the account's tier (Hyperliquid) lists its markets
// with no rate, as no account is named on the listing. The desk then fills each perpetual's rate from the person's own
// (the venue's `/fee-tier` answer for their address: the rate the review and the fill then charge), so Size from my
// risk, the ticket's fee line, the risk row and the chart's stop and target lines work from a known rate. A rate the
// listing already gives stays; a rate the account's answer leaves unknown stays unknown, never a guess.

/** Each perpetual with the account's own rate where the listing gives none. */
export function withOwnRates(perps: readonly VenueMarket[], own: VenueFeeRates | null): VenueMarket[] {
  if (!own) return [...perps];
  return perps.map((m) =>
    m.kind !== 'perpetual' || (m.makerFeeBps.known && m.takerFeeBps.known)
      ? m
      : {
          ...m,
          makerFeeBps: m.makerFeeBps.known ? m.makerFeeBps : own.makerFeeBps,
          takerFeeBps: m.takerFeeBps.known ? m.takerFeeBps : own.takerFeeBps,
        },
  );
}

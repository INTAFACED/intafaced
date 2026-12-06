import type { VenueFeeRates, VenueMarket } from '../../../features/trade/venue-api';

export interface FeeWait {
  readonly detail: string | null;
}

/**
 * Each perpetual with the account's own rate where the listing gives none (J-derivatives-34 #1, J-derivatives-32 #1).
 * A venue that charges by the account's tier (Hyperliquid) lists its markets with no rate, as the listing names no
 * account; `own` is the venue's `/fee-tier` answer for the person's address, the rate the review and the fill charge.
 * A rate the listing gives stays; one the account's answer leaves unknown stays unknown, never a guess.
 */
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

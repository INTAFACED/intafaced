import type { VenueFeeRates, VenueMarket } from '../../venue-api';

export interface FeeWait {
  readonly detail: string | null;
}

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

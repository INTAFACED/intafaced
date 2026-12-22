import { useMemo } from 'react';
import { useVenueRead } from '../../venue/shared-read';
import { useVenueApi } from '../../venue/VenueKit';
import type { VenueMarket } from '../../venue-api';
import { withOwnRates, type FeeWait } from './own-rates';

const FEE_TIER_POLL_MS = 60_000;
const FEE_TIER_RETRY_MS = 10_000;

export function useOwnRates(
  perps: VenueMarket[],
  owner: string | null,
  venueId: string,
): { perps: VenueMarket[]; feeWait: FeeWait | null } {
  const venue = useVenueApi();
  const needed = owner !== null && perps.some((m) => !m.makerFeeBps.known || !m.takerFeeBps.known);
  const tier = useVenueRead(
    (signal) => (needed && owner ? venue.feeTier(owner, signal, venueId) : Promise.resolve(null)),
    needed ? `acct-tier:${venueId}:${owner}` : 'acct-tier:off',
    FEE_TIER_POLL_MS,
    undefined,
    FEE_TIER_RETRY_MS,
  );
  const own = needed ? (tier.data?.value.account?.perpetual ?? null) : null;
  const priced = useMemo(() => withOwnRates(perps, own), [perps, own]);
  return { perps: priced, feeWait: needed && tier.data === null ? { detail: tier.failure?.message || null } : null };
}

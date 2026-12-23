import type { venueApi, VenueHistoryRange } from '../venue-api';
import { VENUE_POLL_MS, VENUE_STATIC_POLL_MS } from './poll';
import { useVenueRead } from './shared-read';

export function useAccountHistoryOf(venue: ReturnType<typeof venueApi>, owner: string | null, range: VenueHistoryRange) {
  return useVenueRead(
    (signal) => (owner ? venue.accountHistory(owner, range, signal) : Promise.resolve(null)),
    `perps-account-history:${owner ?? ''}:${range}`,
    VENUE_STATIC_POLL_MS,
    undefined,
    VENUE_POLL_MS,
  );
}

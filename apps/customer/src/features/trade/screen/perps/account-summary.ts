import { useVenueRead } from '../../venue/shared-read';
import { VENUE_POLL_MS, useVenueApi } from '../../venue/VenueKit';

export function useAccountSummary(owner: string | null) {
  const venue = useVenueApi();
  return useVenueRead(
    (signal) => (owner ? venue.accountSummary(owner, signal) : Promise.resolve(null)),
    `perps-account-summary:${owner ?? ''}`,
    VENUE_POLL_MS,
  );
}

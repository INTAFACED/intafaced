import { useAccountPollMs, useVenueRead } from '../../venue/shared-read';
import { VENUE_POLL_MS, useVenueApi } from '../../venue/VenueKit';

export function useAccountSummary(owner: string | null) {
  const venue = useVenueApi();
  const pollMs = useAccountPollMs(owner);
  return useVenueRead(
    (signal) => (owner ? venue.accountSummary(owner, signal) : Promise.resolve(null)),
    `perps-account-summary:${owner ?? ''}`,
    pollMs,
    undefined,
    VENUE_POLL_MS,
  );
}

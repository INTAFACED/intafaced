import { VenueUnavailableError, type VenueCredentials } from '@intafaced/venue-contracts';

export function assertCredentialVenue(expectedVenueId: string, credentials: VenueCredentials): void {
  if (credentials.venueId.trim().toLowerCase() !== expectedVenueId) {
    throw new VenueUnavailableError(
      expectedVenueId,
      'malformed',
      `credential venue ${credentials.venueId || '(empty)'} does not match ${expectedVenueId}`,
    );
  }
}

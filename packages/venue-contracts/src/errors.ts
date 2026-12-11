export type VenueUnavailableReason =
  | 'unreachable'
  | 'malformed'
  | 'not_ready'
  | 'stale'
  | 'clock_skew'
  | 'rate_limited'
  | 'desynced'
  | 'no_depth'
  | 'diverged';

export class VenueUnavailableError extends Error {
  constructor(
    readonly venueId: string,
    readonly reason: VenueUnavailableReason,
    message: string,
    readonly sent?: boolean,
  ) {
    super(message);
    this.name = 'VenueUnavailableError';
  }
}

export class VenueCredentialsMissingError extends Error {
  constructor(
    readonly venueId: string,
    readonly operation: string,
    message: string,
  ) {
    super(message);
    this.name = 'VenueCredentialsMissingError';
  }
}

export class VenueCredentialScopeError extends Error {
  constructor(
    readonly venueId: string,
    readonly refusedScopes: readonly string[],
    message: string,
  ) {
    super(message);
    this.name = 'VenueCredentialScopeError';
  }
}

export class VenueCapabilityError extends Error {
  constructor(
    readonly venueId: string,
    readonly capability: string,
    message: string,
  ) {
    super(message);
    this.name = 'VenueCapabilityError';
  }
}

import { VenueRefusalError } from '@intafaced/venue-contracts';

const RATE_LIMIT_RE = /\bHTTP 429\b|\bstatus 429\b|rate limit holds reads/i;

export function isNotOfferedError(err: unknown): boolean {
  return err instanceof VenueRefusalError && err.refusal.code === 'not_offered';
}

/** Nobody can say right now: the venue is away, or its live prices are missing. Every other refusal is about what was asked. */
export function isVenueAwayError(err: unknown): boolean {
  return err instanceof VenueRefusalError && (err.refusal.code === 'venue_down' || err.refusal.code === 'feed_stale');
}

export function isRateLimitError(err: unknown): boolean {
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur !== null && cur !== undefined; i += 1) {
    if (cur instanceof VenueRefusalError) {
      if (String(cur.refusal.code) === 'rate_limited') return true;
      if (RATE_LIMIT_RE.test(cur.refusal.detail)) return true;
    }
    if (typeof cur === 'object') {
      if ('status' in cur && cur.status === 429) return true;
      if ('code' in cur && cur.code === 'rate_limited') return true;
      if ('message' in cur && typeof cur.message === 'string' && RATE_LIMIT_RE.test(cur.message)) return true;
      cur = 'cause' in cur ? cur.cause : undefined;
      continue;
    }
    if (typeof cur === 'string' && RATE_LIMIT_RE.test(cur)) return true;
    break;
  }
  return false;
}

export class UnsupportedVenueCapabilities {
  private readonly absent = new Set<string>();

  private key(venueId: string, capability: string): string {
    return `${venueId}:${capability}`;
  }

  isAbsent(venueId: string, capability: string): boolean {
    return this.absent.has(this.key(venueId, capability));
  }

  markAbsent(venueId: string, capability: string): boolean {
    const k = this.key(venueId, capability);
    if (this.absent.has(k)) return false;
    this.absent.add(k);
    return true;
  }
}

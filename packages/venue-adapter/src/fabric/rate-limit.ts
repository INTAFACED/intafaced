export interface RateLimitPolicy {
  readonly venueId: string;
  readonly capacity: number;
  readonly windowMs: number;
  readonly reservedHeadroomBps?: number;
  readonly burstBps?: number;
}

export type AcquireDecision =
  | { readonly admitted: true; readonly venueId: string; readonly remaining: number }
  | {
      readonly admitted: false;
      readonly venueId: string;
      readonly reason: 'rate_limited' | 'venue_backoff';
      readonly retryAfterMs: number;
      readonly detail: string;
    };

const DEFAULT_HEADROOM_BPS = 2_000;
const DEFAULT_BURST_BPS = 10_000;

export class RateLimitGovernor {
  readonly venueId: string;
  readonly #capacity: number;
  readonly #refillPerMs: number;
  readonly #burstCapacity: number;

  #tokens: number;
  #lastRefillAt: number;
  #backoffUntil: number | null = null;
  #backoffReason = '';
  #refusals = 0;
  #admitted = 0;

  constructor(policy: RateLimitPolicy, now: number = Date.now()) {
    if (policy.capacity <= 0 || policy.windowMs <= 0) {
      throw new Error(`${policy.venueId}: rate-limit policy needs a positive capacity and window`);
    }
    this.venueId = policy.venueId;

    const headroomBps = policy.reservedHeadroomBps ?? DEFAULT_HEADROOM_BPS;
    if (headroomBps < 0 || headroomBps >= 10_000) {
      throw new Error(`${policy.venueId}: reservedHeadroomBps must be in [0, 10000)`);
    }
    this.#capacity = Math.max(1, Math.floor((policy.capacity * (10_000 - headroomBps)) / 10_000));
    this.#refillPerMs = this.#capacity / policy.windowMs;
    this.#burstCapacity = Math.max(1, Math.floor((this.#capacity * (policy.burstBps ?? DEFAULT_BURST_BPS)) / 10_000));
    this.#tokens = this.#burstCapacity;
    this.#lastRefillAt = now;
  }

  get usableCapacity(): number {
    return this.#capacity;
  }

  get refusalCount(): number {
    return this.#refusals;
  }

  get admittedCount(): number {
    return this.#admitted;
  }

  backoffUntil(now: number = Date.now()): number | null {
    return this.#backoffUntil !== null && this.#backoffUntil > now ? this.#backoffUntil : null;
  }

  tryAcquire(weight = 1, now: number = Date.now()): AcquireDecision {
    if (weight <= 0) throw new Error(`${this.venueId}: request weight must be positive`);

    const bannedUntil = this.backoffUntil(now);
    if (bannedUntil !== null) {
      this.#refusals += 1;
      return {
        admitted: false,
        venueId: this.venueId,
        reason: 'venue_backoff',
        retryAfterMs: bannedUntil - now,
        detail: `${this.venueId} told us to back off (${this.#backoffReason}); holding until it lifts`,
      };
    }

    this.#refill(now);

    if (weight > this.#burstCapacity) {
      this.#refusals += 1;
      return {
        admitted: false,
        venueId: this.venueId,
        reason: 'rate_limited',
        retryAfterMs: Number.POSITIVE_INFINITY,
        detail:
          `weight ${weight} exceeds ${this.venueId}'s usable burst capacity of ${this.#burstCapacity} — ` +
          'this request can never be admitted under the current policy',
      };
    }

    if (this.#tokens >= weight) {
      this.#tokens -= weight;
      this.#admitted += 1;
      return { admitted: true, venueId: this.venueId, remaining: Math.floor(this.#tokens) };
    }

    this.#refusals += 1;
    const shortfall = weight - this.#tokens;
    return {
      admitted: false,
      venueId: this.venueId,
      reason: 'rate_limited',
      retryAfterMs: Math.ceil(shortfall / this.#refillPerMs),
      detail: `${this.venueId} governor holding back — ${this.#tokens.toFixed(1)}/${weight} weight available`,
    };
  }

  observeVenueBackoff(retryAfterMs: number, reason: string, now: number = Date.now()): void {
    const until = now + Math.max(0, retryAfterMs);
    this.#backoffUntil = Math.max(this.#backoffUntil ?? 0, until);
    this.#backoffReason = reason;
    this.#tokens = 0;
    this.#lastRefillAt = this.#backoffUntil;
  }

  #refill(now: number): void {
    if (now <= this.#lastRefillAt) return;
    this.#tokens = Math.min(this.#burstCapacity, this.#tokens + (now - this.#lastRefillAt) * this.#refillPerMs);
    this.#lastRefillAt = now;
  }
}

export class RateLimitRegistry {
  readonly #governors = new Map<string, RateLimitGovernor>();

  register(policy: RateLimitPolicy, now: number = Date.now()): RateLimitGovernor {
    const governor = new RateLimitGovernor(policy, now);
    this.#governors.set(policy.venueId, governor);
    return governor;
  }

  get(venueId: string): RateLimitGovernor | null {
    return this.#governors.get(venueId) ?? null;
  }

  requireGovernor(venueId: string): RateLimitGovernor {
    const governor = this.get(venueId);
    if (!governor) {
      throw new Error(
        `${venueId} has no rate-limit policy registered. Every venue the fabric talks to needs one — ` +
          'an ungoverned venue is the one that bans us mid-execution (§27).',
      );
    }
    return governor;
  }

  venueIds(): string[] {
    return [...this.#governors.keys()];
  }
}

import type { VenueHealth } from '../source.js';
import {
  isGraded,
  type LatencyGrade,
  type LatencyMeasurement,
  type LatencyObservation,
  type VenueLatencyGrade,
} from '@intafaced/venue-contracts';
import type { StreamPort } from './transport.js';

export { isGraded, isRestGrade, isWsGrade } from '@intafaced/venue-contracts';
export type {
  GradedVenueLatency,
  LatencyGrade,
  LatencyMeasurement,
  LatencyObservation,
  ObservationOutcome,
  RestLatencyGrade,
  VenueLatencyGrade,
  WsLatencyGrade,
} from '@intafaced/venue-contracts';

export const REST_MEASUREMENT: LatencyMeasurement = 'rest-round-trip';
export const WS_MEASUREMENT: LatencyMeasurement = 'ws-round-trip';

export interface LatencyThresholds {
  readonly p95Ms: readonly [a: number, b: number, c: number, d: number];
  readonly rejectBps: readonly [a: number, b: number, c: number, d: number];
  readonly maxStalenessMs: number;
  readonly minSamples: number;
}

export const DEFAULT_THRESHOLDS: LatencyThresholds = {
  p95Ms: [150, 400, 1_000, 3_000],
  rejectBps: [50, 200, 1_000, 3_000],
  maxStalenessMs: 5_000,
  minSamples: 10,
};

export class VenueLatencyGrader {
  readonly venueId: string;
  readonly measurement: LatencyMeasurement;
  readonly #thresholds: LatencyThresholds;
  readonly #maxSamples: number;
  readonly #maxAgeMs: number;
  #window: LatencyObservation[] = [];
  #lastObservedAt: Date | null = null;

  constructor(
    venueId: string,
    options: {
      thresholds?: LatencyThresholds;
      maxSamples?: number;
      maxAgeMs?: number;
      measurement?: LatencyMeasurement;
    } = {},
  ) {
    this.venueId = venueId;
    this.measurement = options.measurement ?? REST_MEASUREMENT;
    this.#thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
    this.#maxSamples = options.maxSamples ?? 200;
    this.#maxAgeMs = options.maxAgeMs ?? 60_000;
  }

  observe(observation: LatencyObservation): void {
    this.#window.push(observation);
    this.#lastObservedAt = observation.at;
    this.#evict(observation.at);
  }

  async time<T>(call: () => Promise<T>, clock: () => number = Date.now): Promise<T> {
    const started = clock();
    try {
      const result = await call();
      this.observe({ roundTripMs: clock() - started, outcome: 'ok', at: new Date(clock()) });
      return result;
    } catch (error) {
      this.observe({ roundTripMs: clock() - started, outcome: 'error', at: new Date(clock()) });
      throw error;
    }
  }

  grade(now: Date = new Date()): VenueLatencyGrade {
    this.#evict(now);

    const samples = this.#window.length;
    const staleMs = this.#lastObservedAt ? now.getTime() - this.#lastObservedAt.getTime() : null;
    const successes = this.#window
      .filter((o) => o.outcome === 'ok')
      .map((o) => o.roundTripMs)
      .sort((a, b) => a - b);
    const rejects = this.#window.filter((o) => o.outcome === 'reject').length;
    const errors = this.#window.filter((o) => o.outcome === 'error').length;

    if (samples === 0) {
      return {
        venueId: this.venueId,
        measurement: this.measurement,
        grade: null,
        samples: 0,
        p50Ms: null,
        p95Ms: null,
        rejectRateBps: null,
        errorRateBps: null,
        staleMs,
        provisional: false,
        reasons: ['ungraded — no observations in the window; not measured, so not scored'],
      };
    }

    const rejectRateBps = Math.round((rejects / samples) * 10_000);
    const errorRateBps = Math.round((errors / samples) * 10_000);
    const p50Ms = percentile(successes, 50);
    const p95Ms = percentile(successes, 95);

    const reasons: string[] = [];
    let grade: LatencyGrade = 'A';

    if (staleMs !== null && staleMs > this.#thresholds.maxStalenessMs) {
      reasons.push(`last observation ${staleMs}ms ago, ceiling ${this.#thresholds.maxStalenessMs}ms`);
      grade = 'F';
    }

    if (p95Ms === null) {
      reasons.push('no successful observation in the window');
      grade = 'F';
    } else {
      const latencyGrade = gradeFor(p95Ms, this.#thresholds.p95Ms);
      if (latencyGrade !== 'A') reasons.push(`p95 round-trip ${p95Ms}ms`);
      grade = worse(grade, latencyGrade);
    }

    const rejectGrade = gradeFor(rejectRateBps, this.#thresholds.rejectBps);
    if (rejectGrade !== 'A') reasons.push(`reject rate ${bpsToPercent(rejectRateBps)}`);
    grade = worse(grade, rejectGrade);

    const errorGrade = gradeFor(errorRateBps, this.#thresholds.rejectBps);
    if (errorGrade !== 'A') reasons.push(`error rate ${bpsToPercent(errorRateBps)}`);
    grade = worse(grade, errorGrade);

    return {
      venueId: this.venueId,
      measurement: this.measurement,
      grade,
      samples,
      p50Ms,
      p95Ms,
      rejectRateBps,
      errorRateBps,
      staleMs,
      provisional: samples < this.#thresholds.minSamples,
      reasons,
    };
  }

  #evict(now: Date): void {
    const cutoff = now.getTime() - this.#maxAgeMs;
    this.#window = this.#window.filter((o) => o.at.getTime() >= cutoff);
    if (this.#window.length > this.#maxSamples) {
      this.#window = this.#window.slice(this.#window.length - this.#maxSamples);
    }
  }
}

/**
 * Turn a grade into the `VenueHealth` the router already consumes.
 *
 * This is the entire "feeding routing weights live" wiring, and it is one
 * function on purpose. An `F` becomes `healthy: false`, which the router turns
 * into a `RejectedVenue` with a reason — §27's "excluded and reported", using
 * machinery that already exists rather than a parallel path that could disagree
 * with it.
 *
 * `latencyMs` carries p95, not p50 or the mean. The router uses it to break ties
 * at equal price, and the venue you want at equal price is the one whose SLOW
 * requests are least slow.
 *
 * A `provisional` grade is never allowed to mark a venue unhealthy on its own:
 * excluding a venue on two samples would take real liquidity off the router for
 * no evidence. It can still be F for staleness, which needs no sample count.
 *
 * ── UNGRADED IS NOT PERMISSION TO ROUTE
 *
 * The asymmetry in `venue-contracts/latency.ts` is enforced here. An ungraded
 * venue is not given a bad grade, but it is NOT routable either — D-S-18's
 * second clause is "an unscored adapter must not receive routing weight". So
 * `grade: null` produces `healthy: false`, and the two statements coexist
 * without contradiction: we do not claim the venue is slow, we decline to route
 * to a venue we have not measured.
 *
 * ── `UNMEASURED_LATENCY_MS` IS A SENTINEL, AND IT ONLY SORTS ONE WAY
 *
 * `VenueHealth.latencyMs` is a required `number` (`source.ts`), shared with
 * every other rail in the repo, so "no measurement" has no `null` to use here
 * and something must be written. That is the one place this file cannot follow
 * the refuse-rather-than-fabricate rule to the letter, so the mitigation is
 * directional rather than representational:
 *
 * The sentinel is the MAXIMUM safe integer, and `router.ts` sorts `latencyMs`
 * ASCENDING at its tie-break. An unmeasured venue therefore always loses a tie
 * it participates in — it can never be preferred on a latency it does not have.
 * Being wrong in the conservative direction is the whole of the guarantee.
 *
 * It is emitted in two cases, and only one of them is also `healthy: false`:
 *
 *   · ungraded — no observations at all. Excluded, so it never reaches ranking.
 *   · graded, but with no SUCCESSFUL observation (every call errored). If that
 *     grade is `provisional`, the venue stays healthy on too-few-samples and
 *     does carry the sentinel into ranking — where, per the above, it loses.
 *
 * Both are pinned by tests. If a future change ever flips that sort to
 * descending, or gives the sentinel a small value, an unmeasured venue starts
 * winning tie-breaks on money — so those pins are load-bearing, not decorative.
 */
export const UNMEASURED_LATENCY_MS = Number.MAX_SAFE_INTEGER;

export function routingWeightFromGrade(grade: VenueLatencyGrade): 0 | 1 {
  if (!isGraded(grade)) return 0;
  if (grade.samples === 0) return 0;
  if (grade.p95Ms === null) return 0;
  return 1;
}

export function measuredLatencyMs(grade: VenueLatencyGrade): number | null {
  if (routingWeightFromGrade(grade) === 0) return null;
  return grade.p95Ms;
}

export function healthFromGrade(grade: VenueLatencyGrade, lastUpdate: Date): VenueHealth {
  const liveMs = measuredLatencyMs(grade);
  if (routingWeightFromGrade(grade) === 0 || liveMs === null || !isGraded(grade)) {
    const why = isGraded(grade) ? 'no live latency score' : 'ungraded';
    return {
      healthy: false,
      latencyMs: UNMEASURED_LATENCY_MS,
      lastUpdate,
      reason: `${why}: ${grade.reasons.join('; ')}`,
    };
  }

  const failing = grade.grade === 'F';
  const trusted = !grade.provisional;
  const stale = grade.staleMs !== null && grade.staleMs > DEFAULT_THRESHOLDS.maxStalenessMs;

  return {
    healthy: !(failing && (trusted || stale)),
    latencyMs: liveMs,
    lastUpdate,
    reason: grade.reasons.length > 0 ? `grade ${grade.grade}: ${grade.reasons.join('; ')}` : undefined,
  };
}

export class LatencyGradeRegistry {
  readonly #graders = new Map<string, VenueLatencyGrader>();
  readonly #options: { thresholds?: LatencyThresholds; maxSamples?: number; maxAgeMs?: number };

  constructor(options: { thresholds?: LatencyThresholds; maxSamples?: number; maxAgeMs?: number } = {}) {
    this.#options = options;
  }

  for(venueId: string, measurement: LatencyMeasurement = REST_MEASUREMENT): VenueLatencyGrader {
    const key = `${venueId}\0${measurement}`;
    let grader = this.#graders.get(key);
    if (!grader) {
      grader = new VenueLatencyGrader(venueId, { ...this.#options, measurement });
      this.#graders.set(key, grader);
    }
    return grader;
  }

  gradeAll(now: Date = new Date()): VenueLatencyGrade[] {
    return [...this.#graders.values()].map((grader) => grader.grade(now));
  }
}

export function observeStreamRoundTrip(port: StreamPort, grader: VenueLatencyGrader, clock: () => number = Date.now): StreamPort {
  if (grader.measurement !== WS_MEASUREMENT) {
    throw new Error(`observeStreamRoundTrip records ${WS_MEASUREMENT}; this grader measures ${grader.measurement}`);
  }
  return {
    async open(url) {
      const started = clock();
      try {
        const handle = await port.open(url);
        grader.observe({ roundTripMs: clock() - started, outcome: 'ok', at: new Date(clock()) });
        return handle;
      } catch (error) {
        grader.observe({ roundTripMs: clock() - started, outcome: 'error', at: new Date(clock()) });
        throw error;
      }
    },
  };
}

function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? null;
}

function gradeFor(value: number, thresholds: readonly [number, number, number, number]): LatencyGrade {
  if (value <= thresholds[0]) return 'A';
  if (value <= thresholds[1]) return 'B';
  if (value <= thresholds[2]) return 'C';
  if (value <= thresholds[3]) return 'D';
  return 'F';
}

const ORDER: readonly LatencyGrade[] = ['A', 'B', 'C', 'D', 'F'];

function worse(a: LatencyGrade, b: LatencyGrade): LatencyGrade {
  return ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b;
}

function bpsToPercent(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

import { describe, expect, it } from 'vitest';
import { healthFromGrade, VenueLatencyGrader } from './latency.js';
import { isRoutable } from '../source.js';

const T0 = new Date('2026-07-30T12:00:00Z');
const at = (offsetMs: number) => new Date(T0.getTime() + offsetMs);

function feed(
  grader: VenueLatencyGrader,
  count: number,
  roundTripMs: number,
  outcome: 'ok' | 'reject' | 'error' = 'ok',
  startAt = 0,
): void {
  for (let i = 0; i < count; i += 1) grader.observe({ roundTripMs, outcome, at: at(startAt + i) });
}

describe('healthFromGrade — the whole wiring into routing', () => {
  it('a provisional F from silence is not routable — staleness needs no sample count', () => {
    const grader = new VenueLatencyGrader('v');
    // Two fast reads are a provisional A if graded now. Silence past the 5s
    // ceiling, still inside the 60s window, is an F with that same p95.
    feed(grader, 2, 10);
    const when = at(30_000);
    const grade = grader.grade(when);

    expect(grade.grade).toBe('F');
    expect(grade.provisional).toBe(true);
    expect(grade.samples).toBe(2);
    expect(grade.p95Ms).toBe(10);
    expect(grade.staleMs).toBe(29_999);

    const health = healthFromGrade(grade, when);
    expect(health.healthy).toBe(false);
    // The measured p95 stays the measurement. It does not keep the venue healthy.
    expect(health.latencyMs).toBe(10);

    const source = {
      id: 'v',
      kind: 'external-cex' as const,
      capabilities: ['quote'] as const,
      health: () => health,
      markets: async () => [],
      quote: async () => null,
      orderBook: async () => ({}) as never,
      submit: async () => ({}) as never,
    };
    expect(isRoutable(source, when)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// REACHABILITY
//
// The grade being correct is not the bar. Seven guards in this repo were correct
// in isolation and unreachable in place, each with a comment asserting the
// property the code lacked. These tests hold the adapters through the
// `MarketDataAdapter` INTERFACE — the type every consumer actually has, since
// `createVenueMarketDataAdapter` returns `MarketDataAdapter | null` — and read
// the grade through it. If `latencyGrade` were declared only on the concrete
// classes, none of this would compile.
//
// No live network: fake HTTP transports only. `venue.aggregation` residual (4)
// records that there is no live-network CI, and adding one is a separate call.
// ════════════════════════════════════════════════════════════════════════════

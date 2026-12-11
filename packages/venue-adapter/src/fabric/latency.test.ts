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






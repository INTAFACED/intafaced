import { expect, it, vi } from 'vitest';
import { venueRead } from './venue-reads';

it('goes on for who still watches when somebody else leaves', async () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-23T00:00:00.000Z') });
  try {
    let asked = 0;
    const one = venueRead('shared-read-test', () => Promise.resolve({ ok: true as const, data: { asOf: 'x', value: ++asked } }), 1_000);
    const stopFirst = one.subscribe(() => undefined);
    const stopSecond = one.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(10);
    stopFirst();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(asked).toBeGreaterThan(2);
    expect(one.getSnapshot().data?.value).toBe(asked);
    stopSecond();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(one.getSnapshot().data).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

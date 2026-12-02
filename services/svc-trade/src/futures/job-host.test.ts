import { describe, expect, it, vi } from 'vitest';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { createJobHost } from './job-host.js';

describe('createJobHost', () => {
  it('schedules and stops a job', async () => {
    const timers: Array<{ id: number; fn: () => void; ms: number }> = [];
    let nextId = 1;
    const host = createJobHost({
      setIntervalFn: ((fn: () => void, ms: number) => {
        const id = nextId++;
        timers.push({ id, fn: fn as () => void, ms });
        return id as unknown as ReturnType<typeof setInterval>;
      }) as typeof setInterval,
      clearIntervalFn: ((id: number) => {
        const i = timers.findIndex((t) => t.id === id);
        if (i >= 0) timers.splice(i, 1);
      }) as typeof clearInterval,
    });

    const tick = vi.fn();
    const handle = host.every('funding', 1000, tick);
    expect(host.list()).toEqual(['funding']);
    expect(timers).toHaveLength(1);
    expect(timers[0]!.ms).toBe(1000);

    await timers[0]!.fn();
    expect(tick).toHaveBeenCalledTimes(1);

    handle.stop();
    expect(host.list()).toEqual([]);
    expect(timers).toHaveLength(0);
  });

  it('refuses zero/negative interval and duplicate names', () => {
    const host = createJobHost({
      setIntervalFn: vi.fn(() => 1) as unknown as typeof setInterval,
      clearIntervalFn: vi.fn() as typeof clearInterval,
    });
    expect(() => host.every('x', 0, () => {})).toThrow(/intervalMs/);
    host.every('x', 100, () => {});
    expect(() => host.every('x', 100, () => {})).toThrow(/already scheduled/);
  });

  it('does not invent ticks — no auto-start jobs', () => {
    const host = createJobHost({
      setIntervalFn: vi.fn(() => 1) as unknown as typeof setInterval,
      clearIntervalFn: vi.fn() as typeof clearInterval,
    });
    expect(host.list()).toEqual([]);
  });

  it('stopAll clears every job', () => {
    const cleared: number[] = [];
    let id = 0;
    const host = createJobHost({
      setIntervalFn: (() => ++id) as unknown as typeof setInterval,
      clearIntervalFn: ((x: number) => {
        cleared.push(x);
      }) as typeof clearInterval,
    });
    host.every('a', 10, () => {});
    host.every('b', 20, () => {});
    host.stopAll();
    expect(host.list()).toEqual([]);
    expect(cleared).toHaveLength(2);
  });

  it('backs off exponentially after HTTP 429 errors and resets on a successful tick (#12448)', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      const errors: unknown[] = [];
      const host = createJobHost({
        onError: (_name, err) => errors.push(err),
      });

      let calls = 0;
      let outcome: '429' | 'ok' | 'other' = '429';
      host.every('venue.own_funds_sweep', 1000, async () => {
        calls += 1;
        if (outcome === '429') {
          throw new VenueRefusalError({
            venueId: 'hyperliquid-testnet',
            code: 'venue_down',
            detail: 'info clearinghouseState answered HTTP 429',
          });
        }
        if (outcome === 'other') throw new Error('transient 502');
      });

      // First tick at t+1000 fails with 429 -> backs off 2000 ms (next eligible at t+3000).
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(1); // skipped during backoff

      // At t+3000: second 429 -> backs off 4000 ms (next eligible at t+7000).
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(2);
      await vi.advanceTimersByTimeAsync(3000);
      expect(calls).toBe(2); // still backed off

      // At t+7000: succeeds -> backoff resets, next tick at t+8000 runs immediately.
      outcome = 'ok';
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(3);
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(4);

      // Non-429 errors do not trigger rate-limit backoff.
      outcome = 'other';
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(5);
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(6);
      expect(errors).toHaveLength(4);
      host.stopAll();
    } finally {
      vi.useRealTimers();
    }
  });
});

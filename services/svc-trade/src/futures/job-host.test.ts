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
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let now = 1_000_000;
      vi.setSystemTime(now);
      const timers: Array<{ fn: () => Promise<void> }> = [];
      const errors: unknown[] = [];
      const host = createJobHost({
        setIntervalFn: ((fn: () => Promise<void>) => {
          timers.push({ fn });
          return 1 as unknown as ReturnType<typeof setInterval>;
        }) as typeof setInterval,
        clearIntervalFn: (() => {}) as typeof clearInterval,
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

      const fireAt = async (t: number) => {
        now = t;
        vi.setSystemTime(now);
        await timers[0]!.fn();
      };

      // First 429 at t=1_000_000 backs off by 2 * interval (2000 ms -> until 1_002_000).
      await fireAt(1_000_000);
      expect(calls).toBe(1);
      await fireAt(1_001_000);
      expect(calls).toBe(1); // skipped during backoff

      // Second 429 at t=1_002_000 backs off by 4 * interval (4000 ms -> until 1_006_000).
      await fireAt(1_002_000);
      expect(calls).toBe(2);
      await fireAt(1_003_000);
      await fireAt(1_005_000);
      expect(calls).toBe(2); // still backed off

      // Succeeds at t=1_006_000 -> backoff resets, next normal tick runs immediately.
      outcome = 'ok';
      await fireAt(1_006_000);
      expect(calls).toBe(3);
      await fireAt(1_007_000);
      expect(calls).toBe(4);

      // Non-429 errors do not trigger rate-limit backoff.
      outcome = 'other';
      await fireAt(1_008_000);
      expect(calls).toBe(5);
      await fireAt(1_009_000);
      expect(calls).toBe(6);
      expect(errors).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });
});

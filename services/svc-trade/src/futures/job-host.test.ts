import { describe, expect, it, vi } from 'vitest';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { createJobHost, noteJobIdle, wakeJob } from './job-host.js';

describe('createJobHost', () => {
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

      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(1);

      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(2);
      await vi.advanceTimersByTimeAsync(3000);
      expect(calls).toBe(2);

      outcome = 'ok';
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(3);
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(4);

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

  it('backs off exponentially when idle via noteJobIdle and wakes immediately via wakeJob', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(2_000_000);
      const host = createJobHost();
      let calls = 0;
      let idle = true;
      host.every('trade.own_agent_plan_tick', 1000, async () => {
        calls += 1;
        if (idle) noteJobIdle(8000);
      });

      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(2);
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(2);
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(3);
      await vi.advanceTimersByTimeAsync(3999);
      expect(calls).toBe(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toBe(4);

      idle = false;
      wakeJob('trade.own_agent_plan_tick');
      await vi.advanceTimersByTimeAsync(0);
      expect(calls).toBe(5);
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(6);
      host.stopAll();
    } finally {
      vi.useRealTimers();
    }
  });
});

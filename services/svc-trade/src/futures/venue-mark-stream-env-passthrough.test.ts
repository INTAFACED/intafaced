/**
 * Unit card — live host passes TRADE_VENUE_MARK_STREAM into /health
 * 1. Promise: venueLatency.streamEnabled follows env; default stays OFF
 * 2. Break: presentVenueLatencyHealth(adapter) with no flags hides a live stream
 * 3. Done bar: index.ts passes streamEnabled from env
 * 4. Class N
 * 5. Paths: svc-trade/src/index.ts
 * 6. RED: /health venueLatency call has no streamEnabled: env.TRADE_VENUE_MARK_STREAM
 * 7. Collision: #1866 public-rest listing — this PR only health + venue-latency-health
 */

import { describe, expect, it } from 'vitest';
import { tradeEnvWith } from './testing/doors.js';
import { presentVenueLatencyHealth } from './venue-latency-health.js';
import { bootTrade } from '../__tests__/entry.js';

describe('venue mark stream env passthrough into /health', () => {
  it('live host passes TRADE_VENUE_MARK_STREAM into presentVenueLatencyHealth', () => {
    // Unset is off; set on is on; the health line reports exactly what the env says.
    const unset = tradeEnvWith({}, ['TRADE_VENUE_MARK_STREAM']).TRADE_VENUE_MARK_STREAM;
    const on = tradeEnvWith({ TRADE_VENUE_MARK_STREAM: 'true' }).TRADE_VENUE_MARK_STREAM;
    expect(unset).toBe(false);
    expect(on).toBe(true);
    expect(presentVenueLatencyHealth(null, new Date(), { streamEnabled: unset }).streamEnabled).toBe(false);
    expect(presentVenueLatencyHealth(null, new Date(), { streamEnabled: on }).streamEnabled).toBe(true);
  });
});

describe('the booted service passes TRADE_VENUE_MARK_STREAM into /health', () => {
  it('unset, false and true each reach presentVenueLatencyHealth and the /health line as the env says', async () => {
    for (const [value, expected] of [
      [undefined, false],
      ['false', false],
      ['true', true],
    ] as const) {
      const booted = await bootTrade(
        { TRADE_VENUE_MARK_STREAM: value },
        { spy: { 'futures/venue-latency-health.js': ['presentVenueLatencyHealth'] } },
      );
      try {
        const health = (await (await booted.request('/health')).json()) as { venueLatency: { streamEnabled: unknown } };
        expect(health.venueLatency.streamEnabled, String(value)).toBe(expected);
        const calls = booted.calls.presentVenueLatencyHealth ?? [];
        expect(calls.length, String(value)).toBeGreaterThan(0);
        // Every call the entry makes hands the env's flag, on the line /health serves.
        for (const args of calls) expect((args[2] as { streamEnabled?: boolean } | undefined)?.streamEnabled, String(value)).toBe(expected);
        expect(booted.results.presentVenueLatencyHealth!.at(-1)).toEqual(health.venueLatency);
      } finally {
        await booted.close();
      }
    }
  }, 120_000);
});

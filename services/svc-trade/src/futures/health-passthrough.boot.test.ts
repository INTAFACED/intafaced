/**
 * What the live svc-trade /health says about the venue mark stream and the insurance listing, asked of the running
 * entry (`__tests__/entry.ts` boots `index.ts` over a pool that answers no rows and an in-memory bus).
 *
 * Two boots, TRADE_VENUE_MARK_STREAM on in one and unset in the other (no venue named, so nothing connects out), so
 * the stream line is seen to follow the env and not a literal. Each request's presenter call is read off the spy.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTrade, tradeEnvOf, type BootedTrade } from '../__tests__/entry.js';
import { presentInsuranceListingPolicy } from './insurance-listing-gate.js';

const BOOT_MS = 180_000;
const BASE = { APP_ENV: 'test', TRADE_VENUE_MARK_VENUE: undefined, TRADE_VENUE_MARK_SYMBOLS: undefined };

const SPY = {
  './futures/venue-latency-health.js': ['presentVenueLatencyHealth'],
  './futures/insurance-listing-gate.js': ['presentInsuranceListingPolicy'],
} as const;

let on: BootedTrade;
let off: BootedTrade;

beforeAll(async () => {
  on = await bootTrade({ ...BASE, TRADE_VENUE_MARK_STREAM: 'true' }, { spy: SPY });
  off = await bootTrade({ ...BASE, TRADE_VENUE_MARK_STREAM: undefined }, { spy: SPY });
}, BOOT_MS);

afterAll(async () => {
  await on?.close();
  await off?.close();
});

/** GET /health once, with the calls `name` received while answering it. */
async function healthWith(boot: BootedTrade, name: string) {
  const before = boot.calls[name]?.length ?? 0;
  const res = await boot.request('/health');
  expect(res.status).toBe(200);
  const body = (await res.json()) as Record<string, unknown>;
  return { body, calls: (boot.calls[name] ?? []).slice(before) };
}

describe('/health venueLatency follows TRADE_VENUE_MARK_STREAM', () => {
  it('passes the env’s stream flag into presentVenueLatencyHealth and reports it; unset stays off', async () => {
    expect(tradeEnvOf().TRADE_VENUE_MARK_STREAM).toBe(false);
    for (const [boot, streamEnabled] of [
      [on, true],
      [off, false],
    ] as const) {
      const { body, calls } = await healthWith(boot, 'presentVenueLatencyHealth');
      expect(calls).toHaveLength(1);
      expect(calls[0]![2]).toEqual({ streamEnabled });
      expect((body.venueLatency as { streamEnabled: boolean }).streamEnabled).toBe(streamEnabled);
    }
  });
});

describe('/health insuranceListing', () => {
  it('is presentInsuranceListingPolicy(): an empty pot blocks a live list, and the target size stays the owner’s', async () => {
    for (const boot of [on, off]) {
      const { body, calls } = await healthWith(boot, 'presentInsuranceListingPolicy');
      expect(calls).toEqual([[]]);
      expect(body.insuranceListing).toEqual(presentInsuranceListingPolicy());
      expect(body.insuranceListing).toEqual({ emptyPotBlocksLiveList: true, targetSize: 'owner_unset' });
    }
  });
});

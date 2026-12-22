import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProtectionRequest, VenueApi } from '../../venue-api';
import { earlierExit, exitUnanswered } from './unanswered-exits';

const SENT = Date.parse('2026-12-22T03:00:00.000Z');
const EXPIRES = SENT + 2 * 24 * 60 * 60_000;
const stop = {
  owner: '0x00000000000000000000000000000000000000a1',
  symbol: 'BTC-PERP',
  kind: 'stop_market',
  triggerPrice: '45115',
  clientOrderId: 'stop-1',
} as ProtectionRequest;
const venueAt = (at: number): VenueApi =>
  ({
    orderByClientId: () => Promise.resolve({ ok: true, data: { venueId: 'test', asOf: new Date(at).toISOString(), value: null } }),
  }) as Partial<VenueApi> as VenueApi;

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: SENT }));
afterEach(() => void vi.useRealTimers());

// Catches: a second stop sent under a new id while the venue can still take the first one, so two rest; types see only a number of milliseconds.
it('an exit without an answer waits until the venue can no longer take the signed action, however long that is', async () => {
  exitUnanswered(stop, { venueClientOrderId: '0xaa', expiresAtMs: EXPIRES });
  expect(await earlierExit(venueAt(SENT + 61_000), stop)).toMatchObject({ state: 'waiting', input: stop });
  expect(await earlierExit(venueAt(EXPIRES), stop)).toMatchObject({ state: 'waiting' });
  expect(await earlierExit(venueAt(EXPIRES + 11 * 60_000), stop)).toBeNull();
  exitUnanswered(stop, { venueClientOrderId: '0xaa' });
  expect(await earlierExit(venueAt(EXPIRES + 11 * 60_000), stop), 'no expiry stated').toMatchObject({ state: 'waiting' });
});

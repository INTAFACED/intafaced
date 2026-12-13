import type http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client/money';
import {
  loadOrderRecording,
  RECORDED_ORDER_NOW_MS,
  replayRecording,
  runRecordedOrder,
  startHyperliquidVenueServer,
} from '@intafaced/venue-hyperliquid';
import { HttpUserVenue, type HttpUserVenueOptions } from './http-user-venue.js';

let server: http.Server | null = null;
afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

async function connect(opts: Partial<HttpUserVenueOptions> = {}) {
  const started = await startHyperliquidVenueServer({
    host: '127.0.0.1',
    port: 0,
    appEnv: 'test',
    fetch: replayRecording(loadOrderRecording()),
    clock: () => new Date(RECORDED_ORDER_NOW_MS),
  });
  server = started.server;
  return HttpUserVenue.connect({ baseUrl: started.url, timeoutMs: 5_000, ...opts });
}

describe('the Hyperliquid test network behind the HTTP venue protocol (hl-recorded)', () => {
  it('connects as a TEST partner-sandbox venue on the wallet chain the venue signs user actions on', async () => {
    const venue = await connect();
    expect(venue.venue).toMatchObject({ id: 'hyperliquid-testnet', proofLevel: 'partner-sandbox' });
    expect(venue.venue.displayName).toMatch(/^TEST /);
    expect(venue.chainId).toBe(421_614);
    expect(venue.depositRoute).toMatchObject({
      chainId: 421_614,
      address: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89',
      token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
      tokenDecimals: 6,
      minimum: '5',
    });
  });

  it('a TEST order reaches the venue, is accepted, reads back filled, and its fill is listed', async () => {
    const venue = await connect();
    const run = await runRecordedOrder(venue);
    expect(run.markets.value.some((m) => m.symbol === 'BTC-PERP')).toBe(true);
    expect(run.outcome.definite && run.outcome.accepted).toBe(true);
    expect(run.order.value?.status).toBe('filled');
    expect(run.fills.value.map((f) => [f.symbol, f.side, formatAmount(f.amount), f.venueClientOrderId])).toEqual([
      ['BTC-PERP', 'buy', '0.001', run.prepared.venueClientOrderId],
    ]);
  });

  // Catches: a signed order given up on after the short wait meant for reads while the connector is still hearing the venue, so
  // an accepted stop loss comes back as unknown; both waits are plain numbers to the types, and every other test's
  // venue answers at once.
  it('a signed order waits its own, longer time for the answer', async () => {
    const [readWait, submitWait] = [100, 5_000];
    const answersAfterReadWait: typeof fetch = async (input, init) =>
      fetch(input, String(input).endsWith('/submit') ? init : { ...init, signal: null });
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) =>
      ms > readWait ? new AbortController().signal : AbortSignal.abort(new DOMException('TEST: the read wait ran out', 'TimeoutError')),
    );
    const run = await runRecordedOrder(await connect({ timeoutMs: readWait, submitTimeoutMs: submitWait, fetch: answersAfterReadWait }));
    expect(run.outcome.definite && run.outcome.accepted).toBe(true);
  });

  it('a read the venue cannot answer is venue_down, never a figure', async () => {
    const started = await startHyperliquidVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      fetch: replayRecording({ label: 'TEST', note: '', calls: [] }),
    });
    server = started.server;
    const venue = await HttpUserVenue.connect({ baseUrl: started.url, timeoutMs: 5_000 });
    await expect(venue.markets(null)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
  });
});

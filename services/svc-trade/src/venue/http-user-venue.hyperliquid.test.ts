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
    expect(venue.venue.displayName).toBe('Hyperliquid');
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

  // Catches: a list of markets read out once and then shown with an old price or an old time; no other test reads it twice over HTTP.
  it('a list of markets that has not moved is read out once and carries its own time, and a moved mark shows at once', async () => {
    const replay = replayRecording(loadOrderRecording());
    let now = RECORDED_ORDER_NOW_MS;
    let moved = false;
    const started = await startHyperliquidVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      clock: () => new Date(now),
      fetch: async (url, init) => {
        const answer = await replay(url, init);
        if (!moved || !init.body.includes('"metaAndAssetCtxs"')) return answer;
        const text = (await answer.text()).replace(/"markPx":"\d/g, '"markPx":"9');
        return { ...answer, text: async () => text };
      },
    });
    server = started.server;
    const venue = await HttpUserVenue.connect({ baseUrl: started.url, timeoutMs: 5_000 });
    const btcMark = async () => {
      const mark = (await venue.markets(null)).value.find((m) => m.symbol === 'BTC-PERP')?.mark;
      return mark?.known ? formatAmount(mark.value) : null;
    };
    const before = await btcMark();
    const first = await venue.markets(null);
    now += 1_000;
    const second = await venue.markets(null);
    expect(second.value).toBe(first.value);
    expect(second.asOf).toEqual(new Date(now));
    moved = true;
    expect(before).toMatch(/^[1-8]/);
    expect(await btcMark()).toBe(before?.replace(/^\d/, '9'));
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

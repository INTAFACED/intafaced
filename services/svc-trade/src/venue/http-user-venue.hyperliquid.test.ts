import type http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client/money';
import { loadOrderRecording, RECORDED_ORDER_NOW_MS, replayRecording, startHyperliquidVenueServer } from '@intafaced/venue-hyperliquid';
import { HttpUserVenue } from './http-user-venue.js';

let server: http.Server | null = null;
afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

describe('the Hyperliquid test network behind the HTTP venue protocol (hl-recorded)', () => {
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
});

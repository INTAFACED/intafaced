import type http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client/money';
import { loadOrderRecording, RECORDED_ORDER_NOW_MS, replayRecording, startHyperliquidVenueServer } from '@intafaced/venue-hyperliquid';
import { encodeVenueWire, venueWireText } from '@intafaced/venue-contracts';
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

describe('the long lists of accounts', () => {
  const fillsOf = (owner: string) =>
    Array.from({ length: 600 }, (_, i) => ({
      fillId: `${owner}-${i}`,
      venueClientOrderId: null,
      symbol: 'BTC-PERP',
      side: 'buy',
      price: '60000.5',
      amount: '0.1',
      realisedPnl: '4.9',
      ...(i === 7 ? { settledPnl: '5' } : {}),
      filledAt: new Date(i * 1_000).toISOString(),
    }));

  // Catches: one person's trades shown to another who asks right after, a list kept with an old time, and a booked result lost on the way.
  it('are read out once for each account, and nobody gets the list of another', async () => {
    let now = 0;
    const said = vi.fn(async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === '/venue')
        return Response.json({ venue: { id: 'practice', displayName: 'TEST', proofLevel: 'simulator' }, chainId: 1, deposit: null });
      const { account } = JSON.parse(String(init?.body)) as { account: { owner: string } };
      const at = new Date((now += 1_000)).toISOString();
      return Response.json({ venueId: 'practice', value: fillsOf(account.owner), asOf: at, reportedAt: at });
    });
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 1_000, fetch: said });
    const read = (owner: string) => venue.fills({ venueId: 'practice', owner, subAccount: null }, new Date(0), true);
    const [mine, theirs, again] = [await read('0x01'), await read('0x02'), await read('0x01')];
    expect(new Set(mine.value.map((f) => f.fillId.split('-')[0]))).toEqual(new Set(['0x01']));
    expect(new Set(theirs.value.map((f) => f.fillId.split('-')[0]))).toEqual(new Set(['0x02']));
    expect(again.value).toBe(mine.value);
    expect(again.value.slice(6, 8).map((f) => f.realisedPnl && formatAmount(f.realisedPnl))).toEqual(['4.9', '5']);
    expect(again.asOf).toEqual(new Date(3_000));
    expect(venueWireText(theirs)).toBe(JSON.stringify(encodeVenueWire(theirs)));
  });
});

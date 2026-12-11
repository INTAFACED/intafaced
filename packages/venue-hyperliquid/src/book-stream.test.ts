import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { formatAmount } from '@intafaced/ledger-client/money';
import type { AsOf, VenueBook, VenueRefusal } from '@intafaced/venue-contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { FetchLike, Json } from './core.js';
import { HL_TESTNET_WALLET_CHAIN_ID, userVenueHandler } from './http-server.js';
import { PING_MS, SILENT_MS, type MarketStreamSocket } from './market-stream.js';
import { HL_TESTNET_VENUE_ID, HyperliquidTestnetUserVenue } from './venue.js';

class FakeSocket implements MarketStreamSocket {
  sent: Array<Record<string, unknown>> = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close() {
    this.closed = true;
  }
  push(channel: string, data: unknown) {
    this.onmessage?.({ data: JSON.stringify({ channel, data }) });
  }
  confirmAll() {
    for (const m of this.sent) if (m.method === 'subscribe') this.push('subscriptionResponse', m);
  }
}

const META = { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] };
const SPOT_META = { tokens: [], universe: [] };

const hlBook = (time: number | undefined, bid = '60500.0', ask = '60510.0') => ({
  coin: 'BTC',
  ...(time !== undefined ? { time } : {}),
  levels: [
    [
      { px: bid, sz: '1.5', n: 1 },
      { px: '60490.0', sz: '2.0', n: 1 },
    ],
    [
      { px: ask, sz: '0.8', n: 1 },
      { px: '60520.0', sz: '1.2', n: 1 },
    ],
  ],
});

function setup(restBook: () => Json = () => hlBook(1_762_000_000_000)) {
  let now = 1_762_000_000_000;
  const sockets: FakeSocket[] = [];
  const ticks: Array<() => void> = [];
  const timers: Array<() => void> = [];
  const fetch: FetchLike = async (_url, init) => {
    const body = JSON.parse(init.body) as { type?: string };
    const answer = body.type === 'meta' ? META : body.type === 'spotMeta' ? SPOT_META : body.type === 'l2Book' ? restBook() : [];
    return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
  };
  const venue = new HyperliquidTestnetUserVenue({
    appEnv: 'test',
    fetch,
    clock: () => new Date(now),
    shareReads: true,
    warn: () => {},
    marketStream: {
      connect: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      every: (_ms, tick) => {
        ticks.push(tick);
        return () => {
          const i = ticks.indexOf(tick);
          if (i >= 0) ticks.splice(i, 1);
        };
      },
      // Optional on older bases; drives reconnect without wall-clock sleeps.
      ...({
        after: (_ms: number, run: () => void) => {
          timers.push(run);
          return () => {
            const i = timers.indexOf(run);
            if (i >= 0) timers.splice(i, 1);
          };
        },
      } as Record<string, unknown>),
    },
  });
  return {
    venue,
    sockets,
    socket: () => sockets[sockets.length - 1]!,
    tick: (ms: number) => {
      now += ms;
    },
    runTicks: () => [...ticks].forEach((t) => t()),
    runReconnect: () => {
      const pending = timers.splice(0);
      for (const fn of pending) fn();
    },
  };
}

const servers: http.Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

describe('Hyperliquid book sequence and push stream (#12365)', () => {
  it('book() returns a monotonic integer sequence from l2Book time and refuses a regressed time', async () => {
    let bookPayload: Json = hlBook(1_762_000_001_000, '60500.0');
    const s = setup(() => bookPayload);
    const first = await s.venue.book('BTC-PERP', 2);
    expect(Number.isSafeInteger(first.value.sequence)).toBe(true);
    expect(first.value.sequence).toBe(1_762_000_001_000);

    // Advance past the shared-read light freshness window (2 s): newer time raises sequence.
    s.tick(3_000);
    bookPayload = hlBook(1_762_000_004_000, '60505.0');
    const second = await s.venue.book('BTC-PERP', 2);
    expect(second.value.sequence).toBeGreaterThan(first.value.sequence!);

    // A regressed time is refused venue_down rather than serving a stale book.
    s.tick(3_000);
    bookPayload = hlBook(1_762_000_002_000, '60400.0');
    await expect(s.venue.book('BTC-PERP', 2)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
  });

  it('watchBook pushes monotonic sequenced books, refuses on socket drop/silence/time-gap, and resumes on reconnect', async () => {
    const s = setup();
    expect(typeof s.venue.watchBook).toBe('function');
    const books: AsOf<VenueBook>[] = [];
    const refusals: VenueRefusal[] = [];
    const stop = s.venue.watchBook!('BTC-PERP', 1, {
      onBook: (b) => books.push(b),
      onRefusal: (r) => refusals.push(r),
    });
    await expect.poll(() => s.sockets.length).toBe(1);
    s.socket().onopen?.();
    s.socket().confirmAll();

    // First push and a second change at the exact same millisecond: sequence rises strictly and depth is sliced to 1.
    s.socket().push('l2Book', hlBook(1_762_000_010_000, '60500.0'));
    s.socket().push('l2Book', hlBook(1_762_000_010_000, '60501.0'));
    s.socket().push('l2Book', hlBook(1_762_000_010_500, '60502.0'));
    expect(books).toHaveLength(3);
    expect(books[0]!.value.bids).toHaveLength(1);
    expect(formatAmount(books[0]!.value.bids[0]!.price)).toBe('60500');
    const seqs = books.map((b) => b.value.sequence!);
    expect(seqs[0]).toBe(1_762_000_010_000);
    expect(seqs[1]).toBe(1_762_000_010_001);
    expect(seqs[2]).toBe(1_762_000_010_500);

    // Out-of-order regressed time refuses rather than serving a stale book.
    s.socket().push('l2Book', hlBook(1_762_000_010_200, '60100.0'));
    expect(books).toHaveLength(3);
    expect(refusals.at(-1)).toMatchObject({ venueId: HL_TESTNET_VENUE_ID, code: 'venue_down' });

    // Missing integer time refuses rather than serving an unsequenced book.
    s.socket().push('l2Book', hlBook(undefined, '60200.0'));
    expect(books).toHaveLength(3);
    expect(refusals).toHaveLength(2);

    // Dropped socket refuses immediately and reconnects with strictly higher sequence.
    s.socket().onclose?.();
    expect(refusals).toHaveLength(3);
    expect(refusals.at(-1)).toMatchObject({ venueId: HL_TESTNET_VENUE_ID, code: 'venue_down' });

    s.tick(5_000);
    s.runReconnect();
    expect(s.sockets).toHaveLength(2);
    s.socket().onopen?.();
    s.socket().confirmAll();
    // Even if the book time did not move while disconnected, recovery advances the sequence monotonically.
    s.socket().push('l2Book', hlBook(1_762_000_010_500, '60502.0'));
    expect(books).toHaveLength(4);
    expect(books[3]!.value.sequence!).toBeGreaterThan(seqs[2]!);

    // A socket silent past SILENT_MS refuses rather than keeping a stale book.
    s.tick(PING_MS + SILENT_MS);
    s.runTicks();
    expect(refusals).toHaveLength(4);
    expect(refusals.at(-1)).toMatchObject({ code: 'venue_down' });

    stop();
    s.venue.closeMarketStream();
  });

  it('serves GET /book-stream over HTTP SSE with monotonic sequence and refusal events on socket drop', async () => {
    const s = setup();
    const server = http.createServer(userVenueHandler(s.venue, { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null }));
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // Bad params refuse 400.
    expect((await fetch(`${url}/book-stream?depth=5`)).status).toBe(400);
    expect((await fetch(`${url}/book-stream?symbol=BTC-PERP&depth=51`)).status).toBe(400);

    const abort = new AbortController();
    const res = await fetch(`${url}/book-stream?symbol=BTC-PERP&depth=2`, { signal: abort.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream');

    const events: Array<{ event: string; data: string }> = [];
    const waiters: Array<() => void> = [];
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    void (async () => {
      for (;;) {
        const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let end = buffer.indexOf('\n\n');
        while (end !== -1) {
          const lines = buffer.slice(0, end).split('\n');
          buffer = buffer.slice(end + 2);
          const name = lines.find((l) => l.startsWith('event: '))?.slice(7) ?? 'message';
          const data = lines.filter((l) => l.startsWith('data: ')).map((l) => l.slice(6));
          if (data.length > 0) events.push({ event: name, data: data.join('\n') });
          end = buffer.indexOf('\n\n');
        }
        for (const w of waiters.splice(0)) w();
      }
    })();
    const waitFor = (n: number) =>
      new Promise<void>((resolve) => {
        const check = () => (events.length >= n ? resolve() : waiters.push(check));
        check();
      });

    await expect.poll(() => s.sockets.length).toBe(1);
    s.socket().onopen?.();
    s.socket().confirmAll();
    s.socket().push('l2Book', hlBook(1_762_000_020_000, '60600.0'));
    await waitFor(1);
    const first = JSON.parse(events[0]!.data) as { value: { symbol: string; sequence: number; bids: Array<{ price: string }> } };
    expect(first.value.symbol).toBe('BTC-PERP');
    expect(first.value.sequence).toBe(1_762_000_020_000);
    expect(first.value.bids[0]!.price).toBe('60600');

    // Socket drop sends event: refusal rather than serving a stale book.
    s.socket().onclose?.();
    await waitFor(2);
    expect(events[1]!.event).toBe('refusal');
    expect(JSON.parse(events[1]!.data)).toMatchObject({ code: 'venue_down' });

    abort.abort();
    s.venue.closeMarketStream();
  });
});

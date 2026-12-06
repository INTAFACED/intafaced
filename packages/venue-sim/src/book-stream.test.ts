import type http from 'node:http';
import { formatAmount } from '@intafaced/ledger-client/money';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedTestVenue, startTestVenueServer } from './http-server.js';
import type { TestVenueSimulator } from './simulator.js';

/**
 * The TEST venue pushes a market's book as it moves (`GET /book-stream`), so nothing reads its book on a timer: the
 * first event is the book now, and each later one the book `/book` answers just after it changed. A ladder move is one
 * change to the venue's book, sent once; a pull of one side, made of signed cancels, is sent cancel by cancel. A venue that goes down while watched says so as an `event: refusal` and keeps
 * the stream. Every figure is TEST.
 */

let server: http.Server;
let url: string;
let sim: TestVenueSimulator;

beforeAll(async () => {
  ({ server, url, sim } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
  await seedTestVenue(sim);
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

interface Event {
  readonly event: string;
  readonly data: string;
}

/** Opens the stream; `events` fills as they land, split on blank lines, keepalive comments left out. */
async function open(path: string) {
  const abort = new AbortController();
  const res = await fetch(`${url}${path}`, { signal: abort.signal });
  const events: Event[] = [];
  const waiters: Array<() => void> = [];
  if (res.ok && res.body) {
    const reader = res.body.getReader();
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
  }
  const next = (count: number) =>
    new Promise<void>((resolve) => {
      const check = () => (events.length >= count ? resolve() : waiters.push(check));
      check();
    });
  return { res, events, next, close: () => abort.abort() };
}

const post = async (path: string, body: unknown) => {
  const res = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(res.status, await res.clone().text()).toBe(200);
};

type Book = { value: { symbol: string; sequence: number; bids: Array<{ price: string }>; asks: Array<{ price: string }> } };

describe('the TEST venue pushes its book as it moves', () => {
  it('sends the book now, then a ladder move as one event: the book /book answers after it', async () => {
    const s = await open('/book-stream?symbol=BTC-PERP&depth=5');
    expect(s.res.status).toBe(200);
    expect(s.res.headers.get('content-type')).toBe('text/event-stream');
    await s.next(1);
    const first = JSON.parse(s.events[0]!.data) as Book;
    expect(first.value.symbol).toBe('BTC-PERP');

    const mid = Number(formatAmount((await sim.book('BTC-PERP', 1)).value.bids[0]!.price));
    const had = s.events.length;
    await post('/test/ladder-mid', { symbol: 'BTC-PERP', price: String(mid + 500) });
    const now = JSON.stringify(
      (
        (await (
          await fetch(`${url}/book`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ symbol: 'BTC-PERP', depth: 5 }),
          })
        ).json()) as Book
      ).value,
    );
    await s.next(had + 1);
    expect(s.events.slice(had).map((e) => JSON.stringify((JSON.parse(e.data) as Book).value))).toEqual([now]);

    // A pull of the bid side is five signed cancels, each its own change: the bids leave one by one, sequence rising.
    const before = s.events.length;
    await post('/test/pull-ladder', { symbol: 'BTC-PERP', side: 'bid' });
    await s.next(before + 5);
    const pulled = s.events.slice(before).map((e) => JSON.parse(e.data) as Book);
    expect(pulled.map((b) => b.value.bids.length)).toEqual([4, 3, 2, 1, 0]);
    const sequences = pulled.map((b) => b.value.sequence);
    expect([...sequences].sort((a, b) => a - b)).toEqual(sequences);
    s.close();
  });

  it('names the venue down as an event and keeps the stream, then sends the book when it is back', async () => {
    const s = await open('/book-stream?symbol=BTC-USDC&depth=5');
    expect(s.res.status).toBe(200);
    await s.next(1);
    await post('/test/switches', { venueDown: true });
    await s.next(2);
    expect(s.events[1]!.event).toBe('refusal');
    expect(JSON.parse(s.events[1]!.data)).toMatchObject({ code: 'venue_down' });
    await post('/test/switches', { venueDown: false });
    await s.next(3);
    expect(s.events[2]!.event).toBe('message');
    s.close();
  });

  it('refuses a stream with no market or a depth past 50', async () => {
    expect((await fetch(`${url}/book-stream?depth=5`)).status).toBe(400);
    expect((await fetch(`${url}/book-stream?symbol=BTC-PERP&depth=51`)).status).toBe(400);
  });
});

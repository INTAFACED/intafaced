import type http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedTestVenue, startTestVenueServer } from './http-server.js';
import type { TestVenueSimulator } from './simulator.js';

/**
 * The TEST venue pushes a market's prints as they happen (`GET /trades-stream`), so a desk's tape needs no read on
 * a timer: the first event is the prints held now, oldest first; each later one only the prints made since. Every
 * figure is TEST.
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

type Print = { tradeId: string; symbol: string; price: string; tradedAt: string };
const prints = (e: Event) => JSON.parse(e.data) as Print[];

describe('the TEST venue pushes its prints as they happen', () => {
  it('sends the prints held now, then only each new print, oldest first, as /trades answers them', async () => {
    const s = await open('/trades-stream?symbol=BTC-PERP');
    expect(s.res.status).toBe(200);
    expect(s.res.headers.get('content-type')).toBe('text/event-stream');
    await s.next(1);
    const held = prints(s.events[0]!);
    const rest = (await sim.trades('BTC-PERP', 30)).value.map((p) => p.tradeId);
    expect(held.map((p) => p.tradeId)).toEqual([...rest].reverse());

    const at = new Date().toISOString();
    await post('/test/seed-prints', { symbol: 'BTC-PERP', entries: [{ tradedAt: at, price: '60001', amount: '0.1', takerSide: 'buy' }] });
    await s.next(2);
    const first = prints(s.events[1]!);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ symbol: 'BTC-PERP', price: '60001', takerSide: 'buy' });
    expect(first[0]!.tradeId).toBe((await sim.trades('BTC-PERP', 1)).value[0]!.tradeId);

    await post('/test/seed-prints', {
      symbol: 'BTC-PERP',
      entries: [
        { tradedAt: new Date().toISOString(), price: '60002', amount: '0.1', takerSide: 'sell' },
        { tradedAt: new Date().toISOString(), price: '60003', amount: '0.1', takerSide: 'buy' },
      ],
    });
    await s.next(3);
    expect(prints(s.events[2]!).map((p) => p.price)).toEqual(['60002', '60003']);
    s.close();
  });

  it('names the venue down as an event and keeps the stream, then sends prints again when it is back', async () => {
    const s = await open('/trades-stream?symbol=BTC-USDC');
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

  it('refuses a stream with no market', async () => {
    expect((await fetch(`${url}/trades-stream`)).status).toBe(400);
  });
});

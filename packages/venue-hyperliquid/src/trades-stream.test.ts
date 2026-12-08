import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { formatAmount } from '@intafaced/ledger-client/money';
import type { VenuePrint, VenueRefusal } from '@intafaced/venue-contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { FetchLike } from './core.js';
import { HL_TESTNET_WALLET_CHAIN_ID, userVenueHandler } from './http-server.js';
import { IDLE_MS, PING_MS, type MarketStreamSocket } from './market-stream.js';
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
const T0 = 1_762_000_000_000;
const trade = (tid: number, px: string, side: 'B' | 'A', time: number) => ({
  coin: 'BTC',
  side,
  px,
  sz: '0.5',
  time,
  hash: `0x${tid}`,
  tid,
});

function setup() {
  let now = T0;
  const sockets: FakeSocket[] = [];
  const ticks: Array<() => void> = [];
  const timers: Array<() => void> = [];
  const fetch: FetchLike = async (_url, init) => {
    const body = JSON.parse(init.body) as { type?: string };
    const answer = body.type === 'meta' ? META : body.type === 'spotMeta' ? SPOT_META : [];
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
      after: (_ms, run) => {
        timers.push(run);
        return () => {
          const i = timers.indexOf(run);
          if (i >= 0) timers.splice(i, 1);
        };
      },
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
      for (const fn of timers.splice(0)) fn();
    },
  };
}

const ids = (prints: readonly VenuePrint[]) => prints.map((p) => p.tradeId);

const servers: http.Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

describe('Hyperliquid trades push (#12930)', () => {
  it('watchTrades tells live on confirmation, then each new trade once, oldest first, mapped as the REST read maps it', async () => {
    const s = setup();
    const heard: (readonly VenuePrint[])[] = [];
    const refusals: VenueRefusal[] = [];
    const stop = s.venue.watchTrades!('BTC-PERP', { onTrades: (p) => heard.push(p), onRefusal: (r) => refusals.push(r) });
    await expect.poll(() => s.sockets.length).toBe(1);
    s.socket().onopen?.();
    expect(s.socket().sent).toContainEqual({ method: 'subscribe', subscription: { type: 'trades', coin: 'BTC' } });
    s.socket().confirmAll();
    // A market with no trade yet: the confirmation alone says the push is live.
    expect(heard).toEqual([[]]);

    // The burst the venue sends on subscribing, oldest first, then one repeated and one new.
    s.socket().push('trades', [trade(101, '60500.0', 'B', T0 + 1), trade(102, '60501.0', 'A', T0 + 2)]);
    s.socket().push('trades', [trade(102, '60501.0', 'A', T0 + 2), trade(103, '60502.5', 'B', T0 + 3)]);
    expect(heard.slice(1).map(ids)).toEqual([['101', '102'], ['103']]);
    const p = heard[2]![0]!;
    expect({ ...p, price: formatAmount(p.price), amount: formatAmount(p.amount) }).toEqual({
      tradeId: '103',
      symbol: 'BTC-PERP',
      price: '60502.5',
      amount: '0.5',
      takerSide: 'buy',
      tradedAt: new Date(T0 + 3),
    });

    // A second watcher on the same market hears what is held, oldest first, at once; the venue is asked once.
    const second: (readonly VenuePrint[])[] = [];
    const stopSecond = s.venue.watchTrades!('BTC-PERP', { onTrades: (x) => second.push(x), onRefusal: () => {} });
    await expect.poll(() => second.length).toBe(1);
    expect(ids(second[0]!)).toEqual(['101', '102', '103']);
    expect(s.socket().sent.filter((m) => m.method === 'subscribe')).toHaveLength(1);

    // A watched subscription is never idle.
    s.tick(IDLE_MS + PING_MS);
    s.socket().push('trades', [trade(104, '60503.0', 'A', T0 + 4)]);
    s.runTicks();
    expect(s.socket().sent.filter((m) => m.method === 'unsubscribe')).toHaveLength(0);
    expect(ids(heard.at(-1)!)).toEqual(['104']);

    // A dropped socket refuses venue_down, and the watch subscribes again on reconnect.
    s.socket().onclose?.();
    expect(refusals.at(-1)).toMatchObject({ venueId: HL_TESTNET_VENUE_ID, code: 'venue_down' });
    s.tick(5_000);
    s.runReconnect();
    expect(s.sockets).toHaveLength(2);
    s.socket().onopen?.();
    expect(s.socket().sent).toContainEqual({ method: 'subscribe', subscription: { type: 'trades', coin: 'BTC' } });
    s.socket().confirmAll();
    s.socket().push('trades', [trade(105, '60504.0', 'B', T0 + 5)]);
    expect(ids(heard.at(-1)!)).toEqual(['105']);

    stopSecond();
    stop();
    expect(s.socket().sent).toContainEqual({ method: 'unsubscribe', subscription: { type: 'trades', coin: 'BTC' } });
    s.venue.closeMarketStream();
  });

  it('a market it does not list refuses unknown_market', async () => {
    const s = setup();
    const refusals: VenueRefusal[] = [];
    s.venue.watchTrades!('NOPE-PERP', { onTrades: () => {}, onRefusal: (r) => refusals.push(r) });
    await expect.poll(() => refusals.length).toBe(1);
    expect(refusals[0]).toMatchObject({ code: 'unknown_market' });
    s.venue.closeMarketStream();
  });

  it('serves GET /trades-stream over SSE: each event new prints, oldest first; a drop is an event: refusal', async () => {
    const s = setup();
    const server = http.createServer(userVenueHandler(s.venue, { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null }));
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect((await fetch(`${url}/trades-stream`)).status).toBe(400);

    const abort = new AbortController();
    const res = await fetch(`${url}/trades-stream?symbol=BTC-PERP`, { signal: abort.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const events: Array<{ event: string; data: string }> = [];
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
      }
    })();

    await expect.poll(() => s.sockets.length).toBe(1);
    s.socket().onopen?.();
    s.socket().confirmAll();
    s.socket().push('trades', [trade(7, '60500.0', 'A', T0 + 7), trade(8, '60500.5', 'B', T0 + 8)]);
    await expect.poll(() => events.length).toBe(2);
    expect(events[0]).toEqual({ event: 'message', data: '[]' });
    const prints = JSON.parse(events[1]!.data) as Array<Record<string, unknown>>;
    expect(prints.map((x) => x.tradeId)).toEqual(['7', '8']);
    expect(prints[0]).toMatchObject({ symbol: 'BTC-PERP', takerSide: 'sell' });

    s.socket().onclose?.();
    await expect.poll(() => events.length).toBe(3);
    expect(events[2]!.event).toBe('refusal');
    expect(JSON.parse(events[2]!.data)).toMatchObject({ code: 'venue_down' });
    abort.abort();
    s.venue.closeMarketStream();
  });
});

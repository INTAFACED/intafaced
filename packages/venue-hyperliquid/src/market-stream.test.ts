import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { FetchLike, Json, VenueWeightMinute } from './core.js';
import {
  BOOK_FRESH_MS,
  BOOK_QUIET_MS,
  CTXS_FRESH_MS,
  IDLE_MS,
  KEPT_IDLE_MS,
  LISTING_FRESH_MS,
  LIVE_WAIT_MS,
  PING_MS,
  REST_TRADES,
  SILENT_MS,
  type MarketStreamSocket,
} from './market-stream.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

class Probe extends HyperliquidTestnetUserVenue {
  read(body: Record<string, Json>) {
    return this.info(body);
  }
  get stream() {
    if (this.marketStream === null) throw new Error('this venue has no market stream');
    return this.marketStream;
  }
}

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

const BOOK = (time: number, px = '60534.0') => ({
  coin: 'BTC',
  time,
  levels: [[{ px, sz: '0.001', n: 1 }], [{ px: '60600.0', sz: '0.002', n: 1 }]],
});
const STREAMED = (time: number, px?: string) => {
  const { levels, ...rest } = BOOK(time, px);
  return { ...rest, levels: levels.map((side) => side.map(({ px, sz }) => ({ px, sz }))) };
};
const TRADE = (tid: number, time: number) => ({
  coin: 'BTC',
  side: 'A',
  px: '60515.0',
  sz: '0.00025',
  time,
  hash: `0x${tid}`,
  tid,
  users: ['0xa', '0xb'],
});
const CANDLE = (t: number, n: number, c = '60534.0') => ({
  t,
  T: t + 59_999,
  s: 'BTC',
  i: '1m',
  o: '60524.0',
  c,
  h: '60547.0',
  l: '60524.0',
  v: '0.004',
  n,
});

function setup({ confirms = false } = {}) {
  let now = Date.parse('2026-11-28T03:30:10.000Z');
  const calls: Array<Record<string, Json>> = [];
  const restAnswers: Record<string, Json> = {};
  const fetch: FetchLike = async (_url, init) => {
    const body = JSON.parse(init.body) as Record<string, Json>;
    calls.push(body);
    return { ok: true, status: 200, text: async () => JSON.stringify(restAnswers[String(body.type)] ?? []) };
  };
  const sockets: FakeSocket[] = [];
  const urls: string[] = [];
  const ticks: Array<() => void> = [];
  const minutes: VenueWeightMinute[] = [];
  const venue = new Probe({
    appEnv: 'test',
    fetch,
    clock: () => new Date(now),
    shareReads: true,
    onWeightMinute: (m) => minutes.push(m),
    warn: () => {},
    marketStream: {
      connect: (url) => {
        urls.push(url);
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      every: (_ms, tick) => {
        ticks.push(tick);
        return () => ticks.splice(ticks.indexOf(tick), 1);
      },
      after: (ms, run) => {
        expect(ms).toBe(LIVE_WAIT_MS);
        if (!confirms) queueMicrotask(run);
        return () => {};
      },
    },
  });
  return {
    venue,
    calls,
    restAnswers,
    sockets,
    urls,
    minutes,
    stream: () => venue.stream,
    socket: () => sockets[sockets.length - 1]!,
    tick: (ms: number) => {
      now += ms;
    },
    runTicks: () => [...ticks].forEach((t) => t()),
    now: () => now,
  };
}

const READ_BOOK = { type: 'l2Book', coin: 'BTC' };
const L2 = { type: 'l2', c: 'BTC' };

async function live(s: ReturnType<typeof setup>, body: Record<string, Json>) {
  await s.venue.read(body);
  s.socket().onopen?.();
  s.socket().confirmAll();
}

describe('the public market stream', () => {
  it('opens one socket to the test network and subscribes to what is read; until it is live, reads go to REST', async () => {
    const s = setup();
    s.restAnswers.l2Book = BOOK(1);
    expect(await s.venue.read({ type: 'l2Book', coin: 'BTC' })).toEqual(BOOK(1));
    expect(s.urls).toEqual(['wss://api.hyperliquid-testnet.xyz/ws']);
    s.socket().onopen?.();
    expect(s.socket().sent).toEqual([{ method: 'subscribe', subscription: { type: 'l2', c: 'BTC' } }]);
    expect(s.calls.map((c) => c.type)).toEqual(['l2Book']);
  });

  it("answers a book from the subscription's snapshot, with no REST read, while the newest is fresh", async () => {
    const s = setup();
    await live(s, { type: 'l2Book', coin: 'BTC' });
    s.socket().push('l2', { s: BOOK(2, '60700.0') });
    s.tick(BOOK_FRESH_MS - 1);
    expect(await s.venue.read(READ_BOOK)).toEqual(STREAMED(2, '60700.0'));
    expect(s.calls).toHaveLength(1);
    s.tick(1);
    s.restAnswers.l2Book = BOOK(3);
    expect(await s.venue.read(READ_BOOK)).toEqual(BOOK(3));
    expect(s.calls).toHaveLength(2);
  });

  // Catches: an order priced from a book older than 2 s (#16506), or a still market's reads spending the box's weight on HTTP books.
  it('a book older than 2 s is asked for again on the stream before it answers, and costs no REST read', async () => {
    const s = setup({ confirms: true });
    await live(s, READ_BOOK);
    s.socket().push('l2', { s: BOOK(2) });
    s.tick(BOOK_FRESH_MS);
    const read = s.venue.read(READ_BOOK);
    expect(s.socket().sent.slice(-2)).toEqual([
      { method: 'unsubscribe', subscription: L2 },
      { method: 'subscribe', subscription: L2 },
    ]);
    s.socket().push('l2', { s: BOOK(2_000, '60700.0') });
    expect(await read).toEqual(STREAMED(2_000, '60700.0'));
    expect(s.calls).toHaveLength(1);
  });

  // Catches: a change applied in the wrong order or to the wrong level, so the desk shows a price nobody offers.
  it('applies each change to the book before it: removals by place, then levels by price, plain or compressed', async () => {
    const s = setup();
    await live(s, READ_BOOK);
    const level = (px: string, sz: string) => ({ px, sz, n: 1 });
    s.socket().push('l2', {
      s: {
        coin: 'BTC',
        time: 10,
        levels: [
          [level('100', '1'), level('99', '2'), level('98', '3')],
          [level('101', '1'), level('102', '2')],
        ],
      },
    });
    s.socket().push('l2', {
      u: {
        c: 'BTC',
        t: 20,
        r: [[0, 2], []],
        l: [
          [
            { p: '99.5', s: '7' },
            { p: '99', s: '5' },
          ],
          [{ p: '100.5', s: '4' }],
        ],
      },
    });
    const second = { c: 'BTC', t: 30, r: [[], [2]], l: [[{ p: '100', s: '6' }], []] };
    s.socket().push('l2', { c: deflateRawSync(JSON.stringify(second)).toString('base64') });
    expect(await s.venue.read(READ_BOOK)).toEqual({
      coin: 'BTC',
      time: 30,
      levels: [
        [
          { px: '100', sz: '6' },
          { px: '99.5', sz: '7' },
          { px: '99', sz: '5' },
        ],
        [
          { px: '100.5', sz: '4' },
          { px: '101', sz: '1' },
        ],
      ],
    });
    expect(s.calls).toHaveLength(1);
  });

  // Catches: a change the whole book already holds applied a second time, so a book asked for again is silently wrong (#16506).
  it('a change under the same time as the whole book just sent is already in it, and changes nothing', async () => {
    const s = setup();
    await live(s, READ_BOOK);
    s.socket().push('l2', { s: BOOK(10) });
    s.socket().push('l2', {
      u: {
        c: 'BTC',
        t: 10,
        r: [[0], []],
        l: [
          [
            { p: '60534.0', s: '0.001' },
            { p: '60530.0', s: '9' },
          ],
          [],
        ],
      },
    });
    expect(await s.venue.read(READ_BOOK)).toEqual(STREAMED(10));
    s.socket().push('l2', { u: { c: 'BTC', t: 11, r: [[0], []], l: [[{ p: '60535', s: '1' }], []] } });
    expect(await s.venue.read(READ_BOOK)).toMatchObject({ time: 11, levels: [[{ px: '60535', sz: '1' }], [{ px: '60600.0' }]] });
    expect(s.calls).toHaveLength(1);
  });

  // Catches: a missed change left in place, so the desk shows a mix of two books.
  it.each([
    ['removes a level the book does not hold', { c: 'BTC', t: 30, r: [[4], []], l: [[], []] }],
    ['is older than the book', { c: 'BTC', t: 5, r: [[], []], l: [[{ p: '60535', s: '1' }], []] }],
    ['crosses the book', { c: 'BTC', t: 30, r: [[], []], l: [[{ p: '60601', s: '1' }], []] }],
    [
      'leaves more levels than the venue sends',
      { c: 'BTC', t: 30, r: [[], []], l: [Array.from({ length: 20 }, (_, i) => ({ p: String(i + 1), s: '1' })), []] },
    ],
    ['cannot be read', { c: 'BTC', t: 30, r: [[], []], l: [[{ p: '60535', s: '0' }], []] }],
  ])('a change that %s refuses the book and starts it again from a whole one', async (_why, change) => {
    const s = setup();
    const books: number[] = [];
    const refusals: string[] = [];
    s.stream().watchBook('BTC', { onBook: (b) => books.push(b.timeMs), onRefusal: (r) => refusals.push(r) });
    s.socket().onopen?.();
    s.socket().confirmAll();
    s.socket().push('l2', { s: BOOK(10) });
    s.tick(BOOK_FRESH_MS);
    s.socket().push('l2', { u: change });
    expect(books).toEqual([10]);
    expect(refusals).toHaveLength(1);
    expect(s.socket().sent.slice(-2)).toEqual([
      { method: 'unsubscribe', subscription: L2 },
      { method: 'subscribe', subscription: L2 },
    ]);
    s.restAnswers.l2Book = BOOK(35);
    expect(await s.venue.read(READ_BOOK)).toEqual(BOOK(35));
    s.socket().push('l2', { u: { c: 'BTC', t: 40, r: [[], []], l: [[{ p: '60535', s: '1' }], []] } });
    expect(books).toEqual([10]);
    s.socket().push('l2', { s: BOOK(50) });
    s.socket().push('l2', { u: { c: 'BTC', t: 60, r: [[], []], l: [[{ p: '60535', s: '1' }], []] } });
    expect(books).toEqual([10, 50, 60]);
    expect(refusals).toHaveLength(1);
  });

  // Catches: a book subscription that dies on a live socket, so the desk shows an old book as current; types and the socket's own silence check miss it.
  it('a watched book that stands still is asked for again whole, so a subscription that died cannot pass for a quiet market', async () => {
    const s = setup();
    s.stream().watchBook('BTC', { onBook: () => {}, onRefusal: () => {} });
    s.socket().onopen?.();
    s.socket().confirmAll();
    s.socket().push('l2', { s: BOOK(10) });
    const again = { method: 'unsubscribe', subscription: L2 };
    s.tick(BOOK_QUIET_MS - 1);
    s.runTicks();
    expect(s.socket().sent).not.toContainEqual(again);
    s.tick(1);
    s.runTicks();
    expect(s.socket().sent).toContainEqual(again);
  });

  // Catches: a book read over HTTP while the stream moved on, which answers an older book than the desk already shows.
  it('a REST book that arrives behind the stream gives way to it, and a stream behind a REST book waits until it catches up', async () => {
    const s = setup();
    s.restAnswers.l2Book = BOOK(5);
    const read = s.venue.read(READ_BOOK);
    s.socket().onopen?.();
    s.socket().confirmAll();
    s.socket().push('l2', { s: BOOK(7) });
    expect(await read).toEqual(STREAMED(7));
    s.tick(BOOK_FRESH_MS);
    s.restAnswers.l2Book = BOOK(9, '60533.0');
    expect(await s.venue.read(READ_BOOK)).toEqual(BOOK(9, '60533.0'));
    s.socket().push('l2', { u: { c: 'BTC', t: 8, r: [[], []], l: [[], []] } });
    expect(await s.venue.read(READ_BOOK)).toEqual(BOOK(9, '60533.0'));
    s.socket().push('l2', { u: { c: 'BTC', t: 9, r: [[], []], l: [[], []] } });
    expect(await s.venue.read(READ_BOOK)).toEqual(STREAMED(9));
  });

  it('answers recent trades newest first, at most as many as the REST read, from the snapshot and each push', async () => {
    const s = setup();
    await live(s, { type: 'recentTrades', coin: 'BTC' });
    s.socket().push(
      'trades',
      Array.from({ length: 30 }, (_, i) => TRADE(100 + i, 1_000 + i)),
    );
    s.socket().push('trades', [TRADE(200, 5_000)]);
    s.socket().push('trades', [TRADE(200, 5_000)]);
    const rows = (await s.venue.read({ type: 'recentTrades', coin: 'BTC' })) as Array<{ tid: number }>;
    expect(rows.map((r) => r.tid)).toEqual([200, 129, 128, 127, 126, 125, 124, 123, 122, 121]);
    expect(rows).toHaveLength(REST_TRADES);
    expect(s.calls).toHaveLength(1);
  });

  it('seeds candles from one REST answer read after the subscription is live, then keeps them whole from pushes', async () => {
    const s = setup();
    const t0 = Date.parse('2026-11-28T03:28:00.000Z');
    const req = (startTime: number) => ({
      type: 'candleSnapshot',
      req: { coin: 'BTC', interval: '1m', startTime, endTime: t0 + 3 * 60_000 - 1 },
    });
    s.restAnswers.candleSnapshot = [CANDLE(t0, 5), CANDLE(t0 + 60_000, 3)];
    await live(s, req(t0));
    s.socket().push('candle', CANDLE(t0 + 60_000, 4, '60999.0'));
    s.tick(15_001);
    expect(await s.venue.read(req(t0))).toEqual([CANDLE(t0, 5), CANDLE(t0 + 60_000, 3)]);
    expect(s.calls).toHaveLength(2);
    s.socket().push('candle', CANDLE(t0 + 120_000, 1, '61000.0'));
    s.tick(15_001);
    expect(await s.venue.read(req(t0))).toEqual([CANDLE(t0, 5), CANDLE(t0 + 60_000, 4, '60999.0'), CANDLE(t0 + 120_000, 1, '61000.0')]);
    expect(await s.venue.read(req(t0 + 60_000))).toEqual([CANDLE(t0 + 60_000, 4, '60999.0'), CANDLE(t0 + 120_000, 1, '61000.0')]);
    expect(s.calls).toHaveLength(2);
    s.restAnswers.candleSnapshot = [CANDLE(t0 - 60_000, 2), CANDLE(t0, 5)];
    await s.venue.read(req(t0 - 60_000));
    expect(s.calls).toHaveLength(3);
  });

  const DAY = 86_400_000;
  const year = (coin: string, now: number) => {
    const endTime = (Math.floor(now / DAY) + 1) * DAY - 1;
    return { type: 'candleSnapshot', req: { coin, interval: '1d', startTime: endTime + 1 - 365 * DAY, endTime } };
  };
  const DAILY = (t: number, coin = 'BTC') => ({ ...CANDLE(t, 9), T: t + DAY - 1, s: coin, i: '1d' });

  it("a market's first candle read waits for its subscription, so one REST read serves every desk, hours later too (#12839)", async () => {
    const s = setup({ confirms: true });
    const today = Math.floor(s.now() / DAY) * DAY;
    s.restAnswers.candleSnapshot = [DAILY(today - DAY), DAILY(today)];
    const first = s.venue.read(year('BTC', s.now()));
    const second = s.venue.read(year('BTC', s.now()));
    s.socket().onopen?.();
    expect(s.calls).toHaveLength(0);
    s.socket().confirmAll();
    expect(await first).toEqual([DAILY(today - DAY), DAILY(today)]);
    expect(await second).toEqual(await first);
    for (const later of [20_000, IDLE_MS, 6 * 3_600_000]) {
      s.tick(later);
      s.socket().push('pong', null);
      s.runTicks();
      expect(await s.venue.read(year('BTC', s.now()))).toEqual(await first);
    }
    expect(s.calls).toHaveLength(1);
    s.tick(KEPT_IDLE_MS);
    s.socket().push('pong', null);
    const open = s.socket();
    s.runTicks();
    expect(open.sent).toContainEqual({ method: 'unsubscribe', subscription: { type: 'candle', coin: 'BTC', interval: '1d' } });
  });

  it("a market's first trades read waits for the trades its subscription sends, and reads no REST (#12839)", async () => {
    const s = setup({ confirms: true });
    const read = s.venue.read({ type: 'recentTrades', coin: 'BTC' });
    s.socket().onopen?.();
    s.socket().confirmAll();
    s.socket().push('trades', [TRADE(1, 1_000), TRADE(2, 2_000)]);
    expect(await read).toEqual([TRADE(2, 2_000), TRADE(1, 1_000)]);
    expect(s.calls).toHaveLength(0);
  });

  it("serves every desk a DEX's market figures from its stream, reading its listing by REST once in 5 minutes (#12839)", async () => {
    const s = setup();
    const listing = (n: number) => ({ universe: Array.from({ length: n }, (_, i) => ({ name: `xyz:C${i}` })), marginTables: [] });
    const body = { type: 'metaAndAssetCtxs', dex: 'xyz' };
    const ctxs = (px: string, n = 2) => ({ dex: 'xyz', ctxs: Array.from({ length: n }, () => ({ markPx: px })) });
    s.restAnswers.metaAndAssetCtxs = [listing(2), [{ markPx: '1' }, { markPx: '1' }]] as Json;
    await live(s, body);
    expect(s.socket().sent).toContainEqual({ method: 'subscribe', subscription: { type: 'assetCtxs', dex: 'xyz' } });
    s.socket().push('assetCtxs', ctxs('2'));
    expect(await s.venue.read(body)).toEqual([listing(2), ctxs('2').ctxs]);
    s.socket().push('assetCtxs', { dex: '', ctxs: [{ markPx: '9' }] });
    expect(await s.venue.read(body)).toEqual([listing(2), ctxs('2').ctxs]);
    expect(s.calls).toHaveLength(1);
    s.tick(15_001);
    s.restAnswers.metaAndAssetCtxs = [listing(3), ctxs('3', 3).ctxs] as Json;
    s.socket().push('assetCtxs', ctxs('4', 3));
    expect(await s.venue.read(body)).toEqual([listing(3), ctxs('3', 3).ctxs]);
    expect(await s.venue.read(body)).toEqual([listing(3), ctxs('4', 3).ctxs]);
    expect(s.calls).toHaveLength(2);
    s.tick(CTXS_FRESH_MS);
    await s.venue.read(body);
    expect(s.calls).toHaveLength(3);
    s.tick(LISTING_FRESH_MS);
    s.socket().push('assetCtxs', ctxs('5', 3));
    await s.venue.read(body);
    expect(s.calls).toHaveLength(4);
  });

  it('a socket that closes while a candle read waits sends that read to REST', async () => {
    const s = setup({ confirms: true });
    const read = s.venue.read(year('BTC', s.now()));
    s.socket().onclose?.();
    expect(await read).toEqual([]);
    expect(s.calls).toHaveLength(1);
  });

  it('a subscription the venue never confirms delays only the first read', async () => {
    const s = setup();
    await s.venue.read(year('BTC', s.now()));
    s.tick(15_001);
    await s.venue.read(year('BTC', s.now()));
    expect(s.calls).toHaveLength(2);
  });

  it('kept candle series never shut out a market on screen: at the cap, the one idle longest makes room', async () => {
    const s = setup({ confirms: true });
    for (let i = 0; i < 200; i += 1) {
      const read = s.venue.read(year(`C${i}`, s.now()));
      if (i === 0) s.socket().onopen?.();
      const sent = s.socket().sent.at(-1);
      s.socket().push('subscriptionResponse', sent);
      await read;
      s.tick(1);
    }
    await s.venue.read({ type: 'l2Book', coin: 'BTC' });
    const book = { method: 'subscribe', subscription: { type: 'l2', c: 'BTC' } };
    expect(s.socket().sent).not.toContainEqual(book);
    s.tick(IDLE_MS);
    s.socket().push('pong', null);
    await s.venue.read({ type: 'l2Book', coin: 'BTC' });
    expect(s.socket().sent.slice(-2)).toEqual([
      { method: 'unsubscribe', subscription: { type: 'candle', coin: 'C0', interval: '1d' } },
      book,
    ]);
  });

  it('counts what it answered in the minute line, weighing nothing, with its live subscriptions', async () => {
    const s = setup();
    await live(s, { type: 'l2Book', coin: 'BTC' });
    s.socket().push('l2', { s: BOOK(2) });
    await s.venue.read({ type: 'l2Book', coin: 'BTC' });
    await s.venue.read({ type: 'l2Book', coin: 'BTC' });
    s.tick(60_000);
    s.restAnswers.meta = { universe: [] };
    await s.venue.read({ type: 'meta' });
    expect(s.minutes).toEqual([
      {
        minute: '2026-11-28T03:30:00.000Z',
        weight: 2,
        byType: { l2Book: { requests: 1, weight: 2 } },
        streamed: { l2Book: 2 },
        subscriptions: 1,
      },
    ]);
  });

  it('a socket that closes drops everything: reads go to REST, and a new socket opens no sooner than 5 s after the last one did', async () => {
    const s = setup();
    await live(s, { type: 'l2Book', coin: 'BTC' });
    s.socket().push('l2', { s: BOOK(2) });
    s.socket().onclose?.();
    s.tick(2_001);
    s.restAnswers.l2Book = BOOK(9);
    expect(await s.venue.read({ type: 'l2Book', coin: 'BTC' })).toEqual(BOOK(9));
    expect(s.sockets).toHaveLength(1);
    s.tick(5_000 - 2_001);
    await s.venue.read({ type: 'l2Book', coin: 'BTC' });
    expect(s.sockets).toHaveLength(2);
  });

  // Catches: the desk without a book for 5 s each time the venue ends a connection, which it does about every 10 minutes (#16506).
  it('a socket the venue ends after more than 5 s is opened again at once', async () => {
    const s = setup();
    await live(s, READ_BOOK);
    s.tick(5_000);
    s.socket().onclose?.();
    await s.venue.read(READ_BOOK);
    expect(s.sockets).toHaveLength(2);
  });

  it('a socket silent for 40 s is treated as gone; pings every tick; a subscription nobody asks for in 2 minutes is dropped', async () => {
    const s = setup();
    await live(s, { type: 'l2Book', coin: 'BTC' });
    await s.venue.read({ type: 'recentTrades', coin: 'BTC' });
    s.socket().confirmAll();
    s.tick(PING_MS);
    s.socket().push('pong', null);
    s.runTicks();
    expect(s.socket().sent.at(-1)).toEqual({ method: 'ping' });
    s.tick(IDLE_MS - PING_MS);
    await s.venue.read({ type: 'l2Book', coin: 'BTC' });
    s.tick(PING_MS);
    s.socket().push('pong', null);
    s.runTicks();
    expect(s.socket().sent).toContainEqual({ method: 'unsubscribe', subscription: { type: 'trades', coin: 'BTC' } });
    expect(
      s
        .socket()
        .sent.filter((m) => JSON.stringify(m.subscription) === JSON.stringify(L2))
        .at(-1)?.method,
    ).toBe('subscribe');
    s.tick(SILENT_MS);
    s.runTicks();
    expect(s.socket().closed).toBe(true);
    s.restAnswers.l2Book = BOOK(7);
    expect(await s.venue.read({ type: 'l2Book', coin: 'BTC' })).toEqual(BOOK(7));
  });

  it('serves no account read and no read with options it does not subscribe to', async () => {
    const s = setup();
    await live(s, { type: 'l2Book', coin: 'BTC' });
    s.socket().push('l2', { s: BOOK(2) });
    await s.venue.read({ type: 'l2Book', coin: 'BTC', nSigFigs: 3 });
    await s.venue.read({ type: 'clearinghouseState', user: '0xa' });
    expect(s.calls.map((c) => c.type)).toEqual(['l2Book', 'l2Book', 'clearinghouseState']);
  });

  it('is off unless asked for, and never without shared reads', async () => {
    let opened = 0;
    const fetch: FetchLike = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(BOOK(1)) });
    const connect = () => {
      opened += 1;
      return new FakeSocket();
    };
    await new Probe({ appEnv: 'test', fetch, shareReads: true }).read({ type: 'l2Book', coin: 'BTC' });
    await new Probe({ appEnv: 'test', fetch, marketStream: { connect } }).read({ type: 'l2Book', coin: 'BTC' });
    expect(opened).toBe(0);
  });
});

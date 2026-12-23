import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { FetchLike, Json, VenueWeightMinute } from './core.js';
import { BOOK_FRESH_MS, LIVE_WAIT_MS, type MarketStreamSocket } from './market-stream.js';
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

  // Catches: the desk without a book for 5 s each time the venue ends a connection, which it does about every 10 minutes (#16506).
});

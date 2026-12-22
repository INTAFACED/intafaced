import { describe, expect, it } from 'vitest';
import type { FetchLike } from './core.js';
import type { MarketStreamSocket } from './market-stream.js';
import { recordingFetch, type HlRecordedCall } from './recorded.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

class FakeSocket implements MarketStreamSocket {
  sent: Array<Record<string, unknown>> = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close() {}
  push(channel: string, data: unknown) {
    this.onmessage?.({ data: JSON.stringify({ channel, data }) });
  }
}

const META = { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] };
const book = (time: number, bid = '60500.0') => ({
  coin: 'BTC',
  time,
  levels: [[{ px: bid, sz: '1.5', n: 1 }], [{ px: '60510.0', sz: '0.8', n: 1 }]],
});

const streamedBook = (time: number, bid?: string) => {
  const { levels, ...rest } = book(time, bid);
  return { ...rest, levels: levels.map((side) => side.map(({ px, sz }) => ({ px, sz }))) };
};

describe('a live recording keeps the market stream and records what it answers', () => {
  // Catches: a live recording turning the market stream off, so books, trades and candles go over HTTP and spend the box's weight until the desk is refused, or a streamed answer left out of the recording, so its replay misses it; types miss both.
  it('a book the stream answers is one recorded read per freshness, or per move of the book, and no HTTP read', async () => {
    let now = 1_762_000_000_000;
    const http: string[] = [];
    const fetch: FetchLike = async (_url, init) => {
      const type = String((JSON.parse(init.body) as { type: string }).type);
      http.push(type);
      const answer = type === 'meta' ? META : type === 'spotMeta' ? { tokens: [], universe: [] } : type === 'l2Book' ? book(now) : [];
      return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
    };
    const calls: HlRecordedCall[] = [];
    const recording = recordingFetch(fetch, calls);
    const sockets: FakeSocket[] = [];
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: recording,
      clock: () => new Date(now),
      shareReads: true,
      warn: () => {},
      onStreamed: recording.streamed,
      marketStream: {
        connect: () => {
          const s = new FakeSocket();
          sockets.push(s);
          return s;
        },
        every: () => () => {},
        after: () => () => {},
      },
    });
    await venue.book('BTC-PERP', 1);
    const socket = sockets.at(-1);
    if (!socket) throw new Error('the market stream opened no socket');
    socket.onopen?.();
    for (const m of socket.sent) if (m.method === 'subscribe') socket.push('subscriptionResponse', m);
    socket.push('l2', { s: book(now) });
    const httpBooks = http.filter((t) => t === 'l2Book').length;
    const recordedBooks = () => calls.filter((c) => (c.request as { type?: string }).type === 'l2Book').length;
    const before = recordedBooks();

    await venue.book('BTC-PERP', 1);
    await venue.book('BTC-PERP', 1);
    expect(recordedBooks()).toBe(before + 1);
    now += 2_000;
    socket.push('l2', { s: book(now) });
    await venue.book('BTC-PERP', 1);
    expect(recordedBooks()).toBe(before + 2);
    expect(http.filter((t) => t === 'l2Book').length).toBe(httpBooks);
    expect(calls.at(-1)).toMatchObject({ path: '/info', request: { type: 'l2Book', coin: 'BTC' }, status: 200, answer: streamedBook(now) });

    // Catches: a book that moved within the freshness left out, so the replay refuses the order priced from it.
    now += 500;
    socket.push('l2', { s: book(now, '60490.0') });
    await venue.book('BTC-PERP', 1);
    await venue.book('BTC-PERP', 1);
    expect(recordedBooks()).toBe(before + 3);
    expect(calls.at(-1)).toMatchObject({ request: { type: 'l2Book', coin: 'BTC' }, answer: streamedBook(now, '60490.0') });
  });
});

import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { readServerEvents } from '@intafaced/contracts/push-stream';
import { createStepUpCheck } from '@intafaced/contracts/step-up-check';
import {
  VenueWireError,
  encodeVenueWire,
  isLastingWire,
  readVenueAnswer,
  venueWireText,
  type AsOf,
  type VenueBook,
  type VenueRefusal,
} from '@intafaced/venue-contracts';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { UserVenueRouter } from './venue-router.js';

const VENUE_ID = 'hyperliquid-testnet';
const NOW = new Date('2026-12-25T00:00:00.000Z');

const BOOK_WITH_REPORTED: AsOf<VenueBook> = {
  venueId: VENUE_ID,
  value: {
    symbol: 'BTC-PERP',
    bids: [
      { price: parseAmount('63521.5'), amount: parseAmount('1.25') },
      { price: parseAmount('63520'), amount: parseAmount('0.005') },
    ],
    asks: [
      { price: parseAmount('63522'), amount: parseAmount('0.5') },
      { price: parseAmount('63523.75'), amount: parseAmount('2') },
    ],
    sequence: 42,
  },
  asOf: NOW,
  reportedAt: NOW,
};

const BOOK_WITHOUT_REPORTED: AsOf<VenueBook> = {
  venueId: VENUE_ID,
  value: {
    symbol: 'BTC-PERP',
    bids: [{ price: parseAmount('63521.75'), amount: parseAmount('3.5') }],
    asks: [{ price: parseAmount('63522.25'), amount: parseAmount('1') }],
    sequence: 43,
  },
  asOf: new Date('2026-12-25T00:00:01.000Z'),
  reportedAt: null,
};

function sseStream(frames: readonly string[], signal?: AbortSignal | null): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      if (signal?.aborted) {
        close();
        return;
      }
      signal?.addEventListener('abort', close, { once: true });
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
    },
  });
}

function makeVenueFetch(opts: {
  readonly proofLevel: 'simulator' | 'live';
  readonly bookFrames: readonly string[];
  readonly onBookStreamOpen?: () => void;
}): typeof fetch {
  return async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const pathname = new URL(rawUrl).pathname;
    if (pathname === '/venue') {
      return Response.json({
        venue: { id: VENUE_ID, displayName: 'TEST', proofLevel: opts.proofLevel },
        chainId: 421_614,
        deposit: null,
      });
    }
    if (pathname === '/markets') {
      return Response.json({
        venueId: VENUE_ID,
        value: [{ symbol: 'BTC-PERP', kind: 'perpetual', baseAsset: 'BTC', quoteAsset: 'USDC', marginBalance: 'USDC' }],
        asOf: NOW.toISOString(),
        reportedAt: NOW.toISOString(),
      });
    }
    if (pathname === '/book-stream') {
      opts.onBookStreamOpen?.();
      return new Response(sseStream(opts.bookFrames, init?.signal), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    return new Response('not found', { status: 404 });
  };
}

async function openSseClient(
  url: string,
  wantFrames: number,
): Promise<{ readonly frames: readonly string[]; readonly close: () => Promise<void> }> {
  const abort = new AbortController();
  const res = await fetch(url, { headers: { accept: 'text/event-stream' }, signal: abort.signal });
  expect(res.status).toBe(200);
  const body = res.body;
  expect(body).not.toBeNull();
  if (!body) throw new Error('expected SSE response body');
  const frames: string[] = [];
  let done = false;
  let resolveEnough: (() => void) | null = null;
  let rejectEnough: ((err: unknown) => void) | null = null;
  const enough = new Promise<void>((resolve, reject) => {
    resolveEnough = resolve;
    rejectEnough = reject;
  });
  const reading = readServerEvents(body, (event) => {
    if (event.event !== 'message' || frames.length >= wantFrames) return;
    frames.push(event.data);
    if (frames.length >= wantFrames && !done) {
      done = true;
      resolveEnough?.();
    }
  }).then(
    () => {
      if (!done) {
        done = true;
        rejectEnough?.(new Error(`SSE stream ended after ${frames.length} of ${wantFrames} frames`));
      }
    },
    (err: unknown) => {
      if (!done && !abort.signal.aborted) {
        done = true;
        rejectEnough?.(err);
      }
    },
  );
  await enough;
  return {
    frames,
    close: async () => {
      abort.abort();
      await reading;
    },
  };
}

const apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) {
    app.server.closeAllConnections();
    await app.close();
  }
});

describe('public book SSE wire-text reuse', () => {
  // Catches: watchBook dropping lasting wire text so streamPublicBook re-encodes BigInt book levels per tick/subscriber, or drifting from encodeVenueWire.
  it('watchBook preserves validated wire text via readVenueAnswer, and venueWireText matches JSON.stringify(encodeVenueWire) with and without test', async () => {
    const frames = [
      `data: ${JSON.stringify(encodeVenueWire(BOOK_WITH_REPORTED))}\n\n`,
      `data: ${JSON.stringify(encodeVenueWire(BOOK_WITHOUT_REPORTED))}\n\n`,
    ];
    const venue = await HttpUserVenue.connect({
      baseUrl: 'http://venue.invalid',
      timeoutMs: 2_000,
      fetch: makeVenueFetch({ proofLevel: 'simulator', bookFrames: frames }),
    });
    const received: AsOf<VenueBook>[] = [];
    let stop = () => {};
    await new Promise<void>((resolve, reject) => {
      stop = venue.watchBook('BTC-PERP', 20, {
        onBook: (book) => {
          received.push(book);
          if (received.length === 2) {
            stop();
            resolve();
          }
        },
        onRefusal: (refusal) => {
          stop();
          reject(new Error(`unexpected refusal: ${refusal.code}: ${refusal.detail}`));
        },
      });
    });

    expect(received).toEqual([BOOK_WITH_REPORTED, BOOK_WITHOUT_REPORTED]);
    for (const book of received) {
      expect(isLastingWire(book.value)).toBe(true);
      expect(Object.isFrozen(book.value)).toBe(true);
      expect(venueWireText(book)).toBe(JSON.stringify(encodeVenueWire(book)));
      expect(venueWireText({ ...book, test: true })).toBe(JSON.stringify(encodeVenueWire({ ...book, test: true })));
      expect(venueWireText({ ...book, test: false })).toBe(JSON.stringify(encodeVenueWire({ ...book, test: false })));
    }
  });

  // Catches: SSE book frames emitted by streamPublicBook drifting from JSON.stringify(encodeVenueWire(...)) for test or live venues or across subscribers.
  it('streamPublicBook emits byte-for-byte identical JSON to JSON.stringify(encodeVenueWire) for both test and live venues and across subscribers', async () => {
    const bookFrames = [
      `data: ${JSON.stringify(encodeVenueWire(BOOK_WITH_REPORTED))}\n\n`,
      `data: ${JSON.stringify(encodeVenueWire(BOOK_WITHOUT_REPORTED))}\n\n`,
    ];
    const cases: readonly { readonly proofLevel: 'simulator' | 'live'; readonly test: boolean }[] = [
      { proofLevel: 'simulator', test: true },
      { proofLevel: 'live', test: false },
    ];
    for (const { proofLevel, test } of cases) {
      let bookStreamOpens = 0;
      let lastingBooksSeen = 0;
      const venueFetch = makeVenueFetch({
        proofLevel,
        bookFrames,
        onBookStreamOpen: () => {
          bookStreamOpens += 1;
        },
      });
      const door = new UserVenueDoor({
        connect: async () => {
          const venue = await HttpUserVenue.connect({ baseUrl: 'http://venue.invalid', timeoutMs: 2_000, fetch: venueFetch });
          const originalWatchBook = venue.watchBook.bind(venue);
          venue.watchBook = (symbol, depth, listener) =>
            originalWatchBook(symbol, depth, {
              onBook: (book) => {
                if (isLastingWire(book.value)) lastingBooksSeen += 1;
                listener.onBook(book);
              },
              onRefusal: listener.onRefusal,
            });
          return venue;
        },
        appEnv: test ? 'test' : 'prod',
        store: new InMemoryPreparedActionStore(),
        stepUp: createStepUpCheck({ service: 'svc-trade', approvals: null, skip: true }),
        builder: null,
        slippageCapBps: null,
        spreadLimitBps: 100,
        closeSlippageBps: 1000,
        now: () => NOW,
        listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP'], VENUE_ID)),
      });
      const app = Fastify();
      apps.push(app);
      const router = new UserVenueRouter({ doors: [door], store: new InMemoryPreparedActionStore(), now: () => NOW });
      attachUserVenueRoutes(app, router, {
        requirePrincipal: () => null,
        requireTradeJurisdiction: () => true,
      });
      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const streamUrl = `${baseUrl}/api/v1/venue/public-book/stream?symbol=BTC-PERP&depth=20`;

      const first = await openSseClient(streamUrl, 2);
      try {
        const second = await openSseClient(streamUrl, 1);
        try {
          expect(bookStreamOpens).toBe(1);
          expect(lastingBooksSeen).toBe(2);
          expect(first.frames).toEqual([
            JSON.stringify(encodeVenueWire({ ...BOOK_WITH_REPORTED, test })),
            JSON.stringify(encodeVenueWire({ ...BOOK_WITHOUT_REPORTED, test })),
          ]);
          expect(second.frames).toEqual([JSON.stringify(encodeVenueWire({ ...BOOK_WITHOUT_REPORTED, test }))]);
        } finally {
          await second.close();
        }
      } finally {
        await first.close();
      }
    }
  });

  // Catches: a visitor who is asked to verify who they are for the market's own prints, which the stream beside this list already sends to anybody.
  it('gives the prints of a listed market to somebody without an account, and of no other market', async () => {
    const asked: string[] = [];
    const rest = makeVenueFetch({ proofLevel: 'simulator', bookFrames: [] });
    const print = {
      symbol: 'BTC-PERP',
      tradeId: 't-2',
      price: parseAmount('63522'),
      amount: parseAmount('0.25'),
      takerSide: 'buy',
      tradedAt: NOW,
    };
    const venueFetch: typeof fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname !== '/trades') return rest(input, init);
      asked.push(String(init?.body));
      return Response.json(encodeVenueWire({ venueId: VENUE_ID, value: [print], asOf: NOW, reportedAt: null }));
    };
    const door = new UserVenueDoor({
      connect: async () => {
        return HttpUserVenue.connect({ baseUrl: 'http://venue.invalid', timeoutMs: 2_000, fetch: venueFetch });
      },
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: createStepUpCheck({ service: 'svc-trade', approvals: null, skip: true }),
      builder: null,
      slippageCapBps: null,
      spreadLimitBps: 100,
      closeSlippageBps: 1000,
      now: () => NOW,
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP'], VENUE_ID)),
    });
    const app = Fastify();
    apps.push(app);
    // Nobody is signed in, and nobody's country is known.
    attachUserVenueRoutes(app, new UserVenueRouter({ doors: [door], store: new InMemoryPreparedActionStore(), now: () => NOW }), {
      requirePrincipal: () => null,
      requireTradeJurisdiction: () => false,
    });
    const ask = (query: string) => app.inject({ method: 'GET', url: `/api/v1/venue/public-trades?${query}` });
    const answer = await ask('symbol=BTC-PERP&limit=60');
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toMatchObject({ test: true, value: [{ tradeId: 't-2', price: '63522', amount: '0.25', takerSide: 'buy' }] });
    expect((await ask('symbol=ETH-PERP')).statusCode).toBeGreaterThanOrEqual(400);
    expect((await ask('symbol=BTC-PERP&limit=5000')).statusCode).toBeGreaterThanOrEqual(400);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('BTC-PERP');
    expect(asked[0]).toContain('60');
  });

  // Catches: wire-text reuse bypassing decimal or date validation on /book-stream payloads.
  it('rejects malformed decimal and date book payloads in readVenueAnswer and watchBook', async () => {
    const validText = JSON.stringify(encodeVenueWire(BOOK_WITH_REPORTED));
    const malformed = [
      { name: 'JSON number price', text: validText.replace('"63521.5"', '63521.5') },
      { name: 'non-decimal amount', text: validText.replace('"1.25"', '"not-a-decimal"') },
      { name: 'invalid asOf date', text: validText.replace('"asOf":"2026-12-25T00:00:00.000Z"', '"asOf":"not-a-date"') },
      { name: 'invalid reportedAt date', text: validText.replace('"reportedAt":"2026-12-25T00:00:00.000Z"', '"reportedAt":"not-a-date"') },
    ];

    for (const { name, text } of malformed) {
      expect(() => readVenueAnswer<AsOf<VenueBook>>(text), name).toThrow(VenueWireError);

      const venue = await HttpUserVenue.connect({
        baseUrl: 'http://venue.invalid',
        timeoutMs: 2_000,
        fetch: makeVenueFetch({ proofLevel: 'simulator', bookFrames: [`data: ${text}\n\n`] }),
      });
      const books: AsOf<VenueBook>[] = [];
      let stop = () => {};
      const refusal = await new Promise<VenueRefusal>((resolve) => {
        stop = venue.watchBook('BTC-PERP', 20, {
          onBook: (book) => books.push(book),
          onRefusal: (r) => {
            stop();
            resolve(r);
          },
        });
      });
      expect(books, name).toHaveLength(0);
      expect(refusal, name).toMatchObject({ venueId: VENUE_ID, code: 'venue_down' });
    }
  });
});

// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { marketHalvesAnswer } from '../../features/trade/venue/market-halves.testkit';
import type { Session } from '../../features/session/plain';
import { pageSession } from '../../features/session/page-session';
import { ownListing } from './account';
import { quotes } from './market';
import { listing } from './services';

const reply = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// Catches: an open account view asking for private markets every five seconds even after sign-out.
it('keeps public quotes live while private markets wait for sign-in and resume on return', async () => {
  vi.useFakeTimers();
  const session = { userId: '11111111-1111-4111-8111-111111111111', accessToken: 'TEST', expiresAt: '2099-01-01T00:00:00.000Z' } as Session;
  let markets = 0;
  let mark = '100';
  const answer = async (url: string): Promise<Response> => {
    const list = marketHalvesAnswer(url, { venueId: 'TEST', asOf: new Date().toISOString(), value: [] } as { value: [] });
    if (list) {
      markets++;
      return reply(200, list);
    }
    // several reads in one question, each answered as if it had come alone
    if (url.startsWith('/api/v1/together?')) {
      const parts = await Promise.all(new URL(url, 'https://test').searchParams.getAll('ask').map(answer));
      return reply(200, { answers: await Promise.all(parts.map(async (one) => ({ status: one.status, body: await one.json() }))) });
    }
    const read = (value: unknown) => reply(200, { venueId: 'TEST', asOf: new Date().toISOString(), test: true, value });
    if (url.includes('/venue/tickers')) {
      const row = {
        symbol: 'AAA',
        mark,
        last: null,
        high: null,
        low: null,
        baseVolume: null,
        quoteVolume: null,
        bid: null,
        ask: null,
        spread: null,
      };
      return read({ AAA: row });
    }
    return reply(503, { code: 'edge.authority_unavailable', message: 'Unavailable.' });
  };
  vi.stubGlobal('fetch', (url: unknown) => answer(String(url)));
  const stop = ownListing.watch(() => undefined);
  const publicPrices = quotes.watch(() => undefined);
  try {
    await vi.advanceTimersByTimeAsync(12_000);
    expect(markets).toBe(0);
    expect(quotes.read()).toMatchObject({ value: { AAA: { mark } } });

    pageSession.commit(session);
    await vi.advanceTimersByTimeAsync(100);
    expect(markets).toBe(1);
    expect(ownListing.read()).toMatchObject({ value: [] });

    pageSession.clear();
    expect(listing.read().data).toBeNull();
    expect(ownListing.read()).not.toHaveProperty('value');
    mark = '101';
    await vi.advanceTimersByTimeAsync(31_000);
    expect(markets).toBe(1);
    expect(quotes.read()).toMatchObject({ value: { AAA: { mark } } });

    pageSession.commit(session);
    await vi.advanceTimersByTimeAsync(100);
    expect(markets).toBe(2);
    expect(ownListing.read()).toMatchObject({ value: [] });
  } finally {
    stop();
    publicPrices();
    pageSession.clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

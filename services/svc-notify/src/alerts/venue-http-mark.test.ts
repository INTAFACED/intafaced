import { describe, expect, it, vi } from 'vitest';
import { createVenueHttpMarkSource, VENUE_TICKERS_CACHE_MS } from './venue-http-mark.js';

const BASE = 'http://trade.test';
const NOW = new Date('2026-10-31T12:00:00Z');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('createVenueHttpMarkSource ticker coalescing and caching', () => {
  it('coalesces 5 concurrent quote() calls for different symbols into a single GET /api/v1/venue/tickers', async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    ) as typeof fetch;

    const source = createVenueHttpMarkSource({ baseUrl: BASE, fetchImpl, clock: () => NOW.getTime() });
    const symbols = ['BTC-USDC', 'ETH-USDC', 'SOL-USDC', 'DOGE-USDC', 'XRP-USDC'] as const;

    const pending = Promise.all(symbols.map((symbol) => source.quote(symbol, NOW)));
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    resolveFetch(
      jsonResponse({
        asOf: NOW.toISOString(),
        value: {
          'BTC-USDC': { mark: '60000' },
          'ETH-USDC': { mark: '3000' },
          'SOL-USDC': { mark: '150' },
          'DOGE-USDC': { mark: '0.25' },
          'XRP-USDC': { mark: '0.60' },
        },
      }),
    );

    const quotes = await pending;
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(quotes).toEqual([
      { kind: 'ok', price: '60000', at: NOW },
      { kind: 'ok', price: '3000', at: NOW },
      { kind: 'ok', price: '150', at: NOW },
      { kind: 'ok', price: '0.25', at: NOW },
      { kind: 'ok', price: '0.60', at: NOW },
    ]);
  });

  it('reuses cached tickers within tickersCacheMs (900 ms) and re-fetches once the window elapses', async () => {
    let nowMs = NOW.getTime();
    let batch = 0;
    const fetchImpl = vi.fn(async () => {
      batch += 1;
      const asOf = new Date(nowMs).toISOString();
      return jsonResponse({
        asOf,
        value: {
          'BTC-USDC': { mark: batch === 1 ? '60000' : '61000', bid: batch === 1 ? '59990' : '60990', ask: batch === 1 ? '60010' : '61010' },
          'ETH-USDC': { mark: batch === 1 ? '3000' : '3100' },
        },
      });
    }) as typeof fetch;

    const source = createVenueHttpMarkSource({ baseUrl: BASE, fetchImpl, clock: () => nowMs });

    expect(await source.quote('BTC-USDC', new Date(nowMs))).toEqual({ kind: 'ok', price: '60000', at: new Date(nowMs) });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    nowMs += 400;
    expect(await source.quote('ETH-USDC', new Date(nowMs))).toEqual({ kind: 'ok', price: '3000', at: NOW });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    nowMs += VENUE_TICKERS_CACHE_MS - 401;
    const book = await source.quoteBook('BTC-USDC', ['bid', 'ask'], new Date(nowMs));
    expect(book.sides.get('bid')).toEqual({ kind: 'ok', price: '59990', at: NOW });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    nowMs += 1;
    const refreshedAt = new Date(nowMs);
    expect(await source.quote('BTC-USDC', refreshedAt)).toEqual({ kind: 'ok', price: '61000', at: refreshedAt });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('never caches failed HTTP, network, or malformed /api/v1/venue/tickers responses', async () => {
    let nowMs = NOW.getTime();
    const responses: Array<() => Promise<Response>> = [
      async () => jsonResponse({ error: 'upstream down' }, 502),
      async () => {
        throw new Error('network reset');
      },
      async () => jsonResponse({ value: null }, 200),
      async () => jsonResponse({ asOf: new Date(nowMs).toISOString(), value: { 'BTC-USDC': { mark: '60000' } } }),
      async () => jsonResponse({ error: 'refresh failed' }, 503),
      async () => jsonResponse({ asOf: new Date(nowMs).toISOString(), value: { 'BTC-USDC': { mark: '62000' } } }),
    ];
    const fetchImpl = vi.fn(() => responses.shift()!()) as typeof fetch;

    const source = createVenueHttpMarkSource({ baseUrl: BASE, fetchImpl, clock: () => nowMs });

    expect(await source.quote('BTC-USDC', new Date(nowMs))).toMatchObject({ kind: 'unavailable', reason: 'refused' });
    expect(await source.quote('BTC-USDC', new Date(nowMs))).toMatchObject({ kind: 'unavailable', reason: 'refused' });
    expect(await source.quote('BTC-USDC', new Date(nowMs))).toMatchObject({ kind: 'unavailable', reason: 'refused' });
    expect(await source.quote('BTC-USDC', new Date(nowMs))).toEqual({ kind: 'ok', price: '60000', at: new Date(nowMs) });
    expect(fetchImpl).toHaveBeenCalledTimes(4);

    nowMs += VENUE_TICKERS_CACHE_MS;
    expect(await source.quote('BTC-USDC', new Date(nowMs))).toMatchObject({ kind: 'unavailable', reason: 'refused' });
    expect(await source.quote('BTC-USDC', new Date(nowMs))).toEqual({ kind: 'ok', price: '62000', at: new Date(nowMs) });
    expect(fetchImpl).toHaveBeenCalledTimes(6);
  });

  it('allows disabling sequential caching with tickersCacheMs: 0', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ asOf: NOW.toISOString(), value: { 'BTC-USDC': { mark: '60000' } } }),
    ) as typeof fetch;

    const source = createVenueHttpMarkSource({ baseUrl: BASE, fetchImpl, tickersCacheMs: 0, clock: () => NOW.getTime() });
    await source.quote('BTC-USDC', NOW);
    await source.quote('BTC-USDC', NOW);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

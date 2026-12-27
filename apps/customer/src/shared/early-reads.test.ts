import { afterEach, expect, it, vi } from 'vitest';
import { TRADE_DAY_LINES } from '@intafaced/contracts/trade-day-lines-procedures';
import { TRADE_MARKET_DAYS } from '@intafaced/contracts/trade-market-days-procedures';
import { z } from 'zod';
import { createApiClient } from './api';
import { PASTS, PRICES, readEarly } from './early-reads';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const URLS = [...PRICES, ...PASTS];
/** The head script asks on the page's own line, the app on `line`. */
function page(answer: (url: string) => Promise<Response>, token?: string) {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('fetch', vi.fn(answer));
  new Function('reads', readEarly)(URLS);
  const line = vi.fn(async (_url: string) => new Response('{"from":"app"}'));
  const api = createApiClient({ fetch: line as unknown as typeof fetch, ...(token ? { token: () => token } : {}) });
  const tickers = async () => {
    const read = await api.rest('/venue/tickers', z.object({ from: z.string() }));
    return read.ok ? read.data.from : read.reason;
  };
  return { api, line, tickers };
}
const early = () => Promise.resolve(new Response('{"from":"page"}'));

// Catches: an address here that the app no longer asks for. Then every start would load these answers twice and draw its charts as late as before.
it('asks for exactly what the app asks for', async () => {
  const { api, line } = page(early);
  await Promise.all([
    api.rest('/venue/tickers', z.unknown()),
    api.rest('/venue/market-states', z.unknown()),
    api.call(TRADE_MARKET_DAYS, { compact: true }),
    api.call(TRADE_DAY_LINES, { every: '30m', compact: true }),
  ]);
  expect(line).not.toHaveBeenCalled();
});

it.each([undefined, 'TEST-token'])(
  'gives the early prices to everybody who waits for them, and asks anew after that (%s)',
  async (token) => {
    const { line, tickers } = page(early, token);
    expect(await Promise.all([tickers(), tickers()])).toEqual(['page', 'page']);
    expect(line).not.toHaveBeenCalled();
    expect(await tickers()).toBe('app');
  },
);

// Catches: Home without prices because one early question failed, and prices from long ago drawn as those of now.
it('asks by itself when the early answer failed or is old', async () => {
  expect(await page(() => Promise.reject(new Error('TEST: no line'))).tickers()).toBe('app');
  expect(await page(() => Promise.resolve(new Response('{}', { status: 503 }))).tickers()).toBe('app');
  const { tickers } = page(early);
  const now = performance.now();
  vi.spyOn(performance, 'now').mockReturnValue(now + 10_500);
  expect(await tickers()).toBe('app');
  vi.restoreAllMocks();
});

import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { NotifyService } from '../notify-service.js';
import { MemoryNotifyStore } from '../store.js';
import { AlertService } from './service.js';
import { MemoryAlertStore } from './store.js';
import { testExchange, type TestExchange } from './test-exchange.js';
import { TEST_ALERT_LIMITS } from './test-limits.js';
import { midDecimalString, priceFromTicker } from './trade-http-mark.js';
import { createVenueHttpMarkSource, VENUE_TICKERS_CACHE_MS } from './venue-http-mark.js';
import { NOTIFY_PRICE_SOURCE_UNAVAILABLE, type MarkQuote, type PriceAlert } from './types.js';
import { compareDecimalStrings, isValidPositivePrice } from './decimal.js';
import { evaluatePriceAlert } from './evaluate.js';

const MARKET_ID = '11111111-1111-1111-1111-111111111111';
const NO_PRICE_ID = '22222222-2222-2222-2222-222222222222';
const OWN = { [MARKET_ID]: 'BTC/USDC', [NO_PRICE_ID]: 'BTC/USDT' };
const USER = 'u1';

function rig(world: TestExchange) {
  const { marks, venue, asked } = testExchange(world);
  const inbox = new MemoryNotifyStore();
  const store = new MemoryAlertStore();
  const alerts = new AlertService(store, marks, new NotifyService(inbox, { fanoutEnabled: true }), undefined, TEST_ALERT_LIMITS);
  alerts.attachVenueMarks(venue);
  return { alerts, store, inbox, asked };
}

describe('createTradeHttpMarkSource', () => {
  it("refuses an exchange read older than the bank marking window, and an alert doesn't fire on it", async () => {
    const now = new Date('2026-08-14T00:10:00Z');
    const world: TestExchange = {
      own: OWN,
      venue: { 'BTC-USDC': { bid: '200', ask: '200', last: '200' } },
      asOf: new Date(now.getTime() - 301_000),
    };
    expect(await testExchange(world).marks.quote(MARKET_ID, now)).toMatchObject({ kind: 'unavailable', reason: 'stale' });

    const { alerts, inbox } = rig(world);
    await alerts.create({ userId: USER, marketId: MARKET_ID, direction: 'above', targetPrice: '150' });
    expect(await alerts.evaluateDueAlerts(now)).toMatchObject({ fired: 0, refused: 1, refusals: { 'alert.price_unavailable': 1 } });
    expect(await inbox.unreadCount(USER)).toBe(0);
  });

  it('evaluateDueAlerts calls expireDue once per sweep across multiple active markets, while direct evaluateMarket still expires', async () => {
    const now = new Date('2026-08-14T00:10:00Z');
    const world: TestExchange = {
      own: OWN,
      venue: {
        'BTC-USDC': { bid: '100', ask: '100', last: '100' },
        'ETH-USDC': { bid: '50', ask: '50', last: '50' },
        'SOL-USDC': { bid: '20', ask: '20', last: '20' },
      },
      asOf: now,
    };
    const { alerts, store, asked } = rig(world);
    await alerts.create({ userId: USER, marketId: MARKET_ID, direction: 'above', targetPrice: '200' }, now);
    await alerts.create({ userId: USER, marketId: 'ETH-USDC', marketKind: 'venue', direction: 'above', targetPrice: '200' }, now);
    await alerts.create({ userId: USER, marketId: 'SOL-USDC', marketKind: 'venue', direction: 'above', targetPrice: '200' }, now);

    const expireSpy = vi.spyOn(store, 'expireDue');
    const report = await alerts.evaluateDueAlerts(now);
    expect(report.markets).toBe(3);
    expect(report.held).toBe(3);
    expect(expireSpy).toHaveBeenCalledTimes(1);
    expect(asked.filter((path) => path === '/api/v1/venue/tickers')).toHaveLength(1);

    await alerts.evaluateMarket('ETH-USDC', now, 'venue');
    expect(expireSpy).toHaveBeenCalledTimes(2);
  });
});

describe('trade ticker mark: the exact mid of bid and ask (#10281)', () => {
  const price = fc
    .tuple(fc.bigInt({ min: 0n, max: 10n ** 12n }), fc.integer({ min: 0, max: 8 }), fc.bigInt({ min: 0n, max: 10n ** 8n - 1n }))
    .map(([int, places, digits]) =>
      places === 0 ? `${int}` : `${int}.${(digits % 10n ** BigInt(places)).toString().padStart(places, '0')}`,
    )
    .filter((s) => /[1-9]/.test(s));

  function units(s: string, scale: number): bigint {
    const [int, frac = ''] = s.split('.');
    return BigInt(`${int}${frac.padEnd(scale, '0')}`);
  }

  const places = (s: string) => (s.split('.')[1] ?? '').length;

  // Catches: a mid that drops the half tick of an odd bid + ask sum (dividing at the inputs' own scale, so 100 / 101 marks the
  // bid), or writes the mid with stray zeros. The fixed example cases only hold a few hand-picked prices; this checks any
  // scale and size against bigint arithmetic, so a rounding that happens to pass those examples still fails here.
  it('twice the mark is bid + ask, written without leading or trailing zeros, for any two positive prices', () => {
    fc.assert(
      fc.property(price, price, price, (bid, ask, last) => {
        const mid = midDecimalString(bid, ask);
        expect(mid).toMatch(/^(0|[1-9]\d*)(\.\d*[1-9])?$/);
        const scale = Math.max(places(bid), places(ask)) + 1;
        expect(places(mid!)).toBeLessThanOrEqual(scale);
        expect(2n * units(mid!, scale)).toBe(units(bid, scale) + units(ask, scale));
        expect(priceFromTicker({ bid, ask, last })).toEqual({ price: mid, quality: 'mid' });
      }),
      { includeErrorInReport: true },
    );
  });
});

describe('createVenueHttpMarkSource ticker coalescing and caching', () => {
  const BASE = 'http://trade.test';
  const NOW = new Date('2026-10-31T12:00:00Z');

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }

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

describe('exchange ticker MarkSource by side', () => {
  const MARKET_ID = '11111111-1111-1111-1111-111111111111';
  const NOW = new Date('2026-10-31T12:00:00Z');
  const REFUSED: MarkQuote = { kind: 'unavailable', reason: 'refused', detail: NOTIFY_PRICE_SOURCE_UNAVAILABLE };

  function tradeSource(ticker: Record<string, unknown>, opts?: { clock?: () => number; tickersCacheMs?: number }) {
    const { marks, asked } = testExchange({ own: { [MARKET_ID]: 'BTC/USDC' }, venue: { 'BTC-USDC': ticker }, asOf: NOW }, opts);
    return { marks, tickerReads: () => asked.filter((path) => path === '/api/v1/venue/tickers') };
  }

  it.each([
    ['bid', { ask: '101', last: '100' }],
    ['ask', { bid: '99', last: '100' }],
    ['last', { bid: '99', ask: '101' }],
  ] as const)('a ticker without %s refuses by code and does not fall back', async (side, ticker) => {
    const { marks } = tradeSource(ticker);
    expect((await marks.quoteBook!(MARKET_ID, [side], NOW)).sides.get(side)).toEqual(REFUSED);
    expect((await marks.quote(MARKET_ID, NOW)).kind).toBe('ok');
  });

  it('quoteBook reads the mark and the sides from one ticker body: the mark is the exact mid of that bid and ask', async () => {
    let nowMs = NOW.getTime();
    const { marks, tickerReads } = tradeSource({ bid: '99', ask: '101.5', last: '100.25' }, { clock: () => nowMs });
    const book = await marks.quoteBook!(MARKET_ID, ['bid', 'ask', 'last'], NOW);
    expect(tickerReads()).toHaveLength(1);
    expect(book.mark).toEqual({ kind: 'ok', price: '100.25', at: NOW });
    expect([book.sides.get('bid'), book.sides.get('ask'), book.sides.get('last')]).toEqual([
      { kind: 'ok', price: '99', at: NOW },
      { kind: 'ok', price: '101.5', at: NOW },
      { kind: 'ok', price: '100.25', at: NOW },
    ]);
    await marks.quote(MARKET_ID, NOW);
    await marks.quoteBook!(MARKET_ID, ['bid'], NOW);
    expect(tickerReads()).toHaveLength(1);

    nowMs += VENUE_TICKERS_CACHE_MS;
    await marks.quote(MARKET_ID, new Date(nowMs));
    expect(tickerReads()).toHaveLength(2);

    nowMs += VENUE_TICKERS_CACHE_MS;
    await marks.quoteBook!(MARKET_ID, ['bid'], new Date(nowMs));
    expect(tickerReads()).toHaveLength(3);
  });
});

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');

const base: PriceAlert = {
  id: '00000000-0000-4000-8000-000000000001',
  userId: 'user-1',
  marketId: 'BTC-USD',
  kind: 'price',
  direction: 'above',
  targetPrice: '100.5',
  status: 'active',
  firedAt: null,
  createdAt: new Date('2026-08-09T00:00:00Z'),
  condition: 'greater_than',
  name: null,
  message: null,
  expiresAt: null,
  lastSide: null,
  extras: [],
  updatedAt: new Date('2026-10-17T08:00:00Z'),
  frequency: 'once',
  fireCount: 0,
  stopReason: null,
  burstStartedAt: null,
  burstCount: 0,
  lastFiredAt: null,
  source: 'mark',
  channels: null,
  webhookUrl: null,
};

describe('decimal string compare — no JS number', () => {
  it('orders magnitudes without floating point', () => {
    expect(compareDecimalStrings('99.9', '100')).toBe(-1);
    expect(compareDecimalStrings('100.0', '100')).toBe(0);
    expect(compareDecimalStrings('100.01', '100')).toBe(1);
    expect(compareDecimalStrings('1000', '999')).toBe(1);
    expect(compareDecimalStrings('0.001', '0.01')).toBe(-1);
  });

  it('rejects non-prices as targets', () => {
    expect(isValidPositivePrice('0')).toBe(false);
    expect(isValidPositivePrice('-1')).toBe(false);
    expect(isValidPositivePrice('1e3')).toBe(false);
    expect(isValidPositivePrice('100.5')).toBe(true);
  });
});

describe('evaluatePriceAlert — dark refuse + cross fire', () => {
  it('refuses a dark mark and never fires', () => {
    const out = evaluatePriceAlert(base, { kind: 'unavailable', reason: 'dark' });
    expect(out).toEqual({
      kind: 'refuse',
      code: 'alert.price_unavailable',
      detail: 'dark',
    });
  });

  it('fires below-target when mark drops to or under', () => {
    const below: PriceAlert = { ...base, direction: 'below', targetPrice: '50' };
    expect(evaluatePriceAlert(below, { kind: 'ok', price: '50', at: new Date(TEST_NOW_MS) }).kind).toBe('fire');
    expect(evaluatePriceAlert(below, { kind: 'ok', price: '49.9', at: new Date(TEST_NOW_MS) }).kind).toBe('fire');
    expect(evaluatePriceAlert(below, { kind: 'ok', price: '50.1', at: new Date(TEST_NOW_MS) }).kind).toBe('hold');
  });

  it('refuses inactive / already-fired / cancelled rather than re-firing', () => {
    for (const status of ['fired', 'cancelled'] as const) {
      const out = evaluatePriceAlert({ ...base, status }, { kind: 'ok', price: '999', at: new Date(TEST_NOW_MS) });
      expect(out).toMatchObject({ kind: 'refuse', code: 'alert.not_active' });
    }
  });

  it('refuses a garbage mark string instead of inventing a fire', () => {
    const out = evaluatePriceAlert(base, { kind: 'ok', price: 'n/a', at: new Date(TEST_NOW_MS) });
    expect(out.kind).toBe('refuse');
    if (out.kind === 'refuse') expect(out.code).toBe('alert.price_unavailable');
  });
});

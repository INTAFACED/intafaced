import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { marketSchema } from '@intafaced/exchange-contract';
import { parseAmount } from '@intafaced/ledger-client';
import { fakeMarket, fakePrint, presentCcxtMarket, registerPublicRest, type PublicRestDeps } from './public-rest.js';
import type { TickerStats24h } from './spot/ticker-stats.js';

describe('presenters', () => {
  it("publishes an option's own terms, and none on another kind (#12722)", () => {
    const option = { type: 'call' as const, strike: parseAmount('55000'), expiryAt: new Date('2027-01-02T08:00:00.000Z') };
    const listed = presentCcxtMarket({ ...fakeMarket({ kind: 'options', paper: true }), option, contractSize: parseAmount('1') });
    expect(marketSchema.parse(listed)).toMatchObject({
      type: 'option',
      optionType: 'call',
      strike: '55000',
      expiryDatetime: '2027-01-02T08:00:00.000Z',
      contractSize: '1',
    });
    expect(presentCcxtMarket(fakeMarket({}))).toMatchObject({ optionType: null, strike: null, expiryDatetime: null, contractSize: null });
  });
});

describe('public REST routes', () => {
  const market = fakeMarket({ id: 'm-btc', symbol: 'BTC/USDT' });
  const print = fakePrint({ id: 'tape-1', price: parseAmount('100.5'), qty: parseAmount('1'), quoteAmount: parseAmount('100.5') });

  function deps(overrides: Partial<PublicRestDeps> = {}): PublicRestDeps {
    return {
      markets: async () => [market],
      marketBySymbol: async (symbol) => (symbol === 'BTC/USDT' ? market : null),
      depth: async () => ({
        bids: [['100', '2']],
        asks: [['101', '1.5']],
        sequence: 7,
      }),
      publicTape: async () => [print],
      candles: async () => [],
      now: () => 1_700_000_000_000,
      ...overrides,
    };
  }

  async function build(d: PublicRestDeps = deps()) {
    const app = Fastify();
    registerPublicRest(app, d);
    await app.ready();
    return app;
  }

  it('GET /api/v1/markets shows the published schedule rates fills charge, not the listing row (#4679)', async () => {
    const asked: string[][] = [];
    const app = await build(
      deps({
        markets: async () => [fakeMarket({ symbol: 'BTC/USDT', makerBps: 10, takerBps: 20 })],
        publishedFeeRates: async (markets) => {
          asked.push(markets.map((m) => m.symbol));
          return new Map([['BTC/USDT', { makerBps: 8, takerBps: 10 }]]);
        },
      }),
    );
    const row = (await app.inject({ method: 'GET', url: '/api/v1/markets?limit=50' })).json()[0] as { maker: string; taker: string };
    expect(asked).toEqual([['BTC/USDT']]);
    expect(row.maker).toBe('0.0008');
    expect(row.taker).toBe('0.001');
    await app.close();
  });

  it('GET /api/v1/markets says null rates when no schedule is published, a row refuses or the read fails, never the listing row', async () => {
    const listed = [fakeMarket({ symbol: 'BTC/USDT', makerBps: 10, takerBps: 20 })];
    for (const publishedFeeRates of [
      async () => null,
      async () => new Map<string, { makerBps: number; takerBps: number }>(),
      async () => {
        throw new Error('schedule store down');
      },
      undefined,
    ]) {
      const app = await build(deps({ markets: async () => listed, ...(publishedFeeRates ? { publishedFeeRates } : {}) }));
      const res = await app.inject({ method: 'GET', url: '/api/v1/markets?limit=50' });
      expect(res.statusCode).toBe(200);
      const row = res.json()[0] as { maker: string | null; taker: string | null };
      expect(marketSchema.safeParse(row).success).toBe(true);
      expect(row.maker).toBeNull();
      expect(row.taker).toBeNull();
      await app.close();
    }
  });

  describe('24 h stats + sparkline', () => {
    const stats = (over: Partial<TickerStats24h> = {}): TickerStats24h => ({
      open: parseAmount('100'),
      high: parseAmount('110'),
      low: parseAmount('95'),
      vwap: parseAmount('102.5'),
      baseVolume: parseAmount('4'),
      quoteVolume: parseAmount('410'),
      windowStart: 1_699_913_600_000,
      sparkline: [parseAmount('100'), parseAmount('110'), parseAmount('100.5')],
      ...over,
    });

    it('/tickers and /ticker read the stats after the last print and name its time, so the rollups include it (J-cex-spot-14 #8)', async () => {
      const seen: Array<ReadonlyMap<string, number> | undefined> = [];
      const app = await build(
        deps({
          tickerStats: async (_ids, _now, newestPrintMs) => {
            seen.push(newestPrintMs);
            return new Map([['m-btc', stats()]]);
          },
        }),
      );
      expect((await app.inject({ method: 'GET', url: '/api/v1/tickers?limit=500' })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/api/v1/ticker/BTC%2FUSDT' })).statusCode).toBe(200);
      expect(seen.map((m) => (m ? Object.fromEntries(m) : m))).toEqual([{ 'm-btc': print.ts.getTime() }, { 'm-btc': print.ts.getTime() }]);
      await app.close();
    });
  });

  const candle = {
    openTimeMs: 1_700_000_000_000,
    open: parseAmount('100'),
    high: parseAmount('105.5'),
    low: parseAmount('99'),
    close: parseAmount('101.25'),
    volume: parseAmount('12.5'),
  };

  it('GET /api/v1/ohlcv/:symbol refuses by name while the chart feed is disabled or on an unconnected fallback (J-charts-desk-19)', async () => {
    for (const code of ['trade.chart_feed.disabled', 'trade.chart_feed.source_not_connected'] as const) {
      let read = false;
      const app = await build(
        deps({
          candles: async () => {
            read = true;
            return [candle];
          },
          chartFeedGate: async () => ({ kind: 'refuse', code, message: `TEST ${code}` }),
        }),
      );
      const res = await app.inject({ method: 'GET', url: '/api/v1/ohlcv/BTC%2FUSDT?timeframe=1m&limit=500' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ intafacedCode: code });
      expect(read).toBe(false);
      await app.close();
    }
  });

  it('GET /api/v1/ohlcv/:symbol serves a chart delisted with history only up to its delisting (J-charts-desk-19)', async () => {
    const later = { ...candle, openTimeMs: candle.openTimeMs + 60_000 };
    const app = await build(
      deps({
        candles: async () => [candle, later],
        chartFeedGate: async () => ({ kind: 'serve', until: new Date(later.openTimeMs) }),
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/ohlcv/BTC%2FUSDT?timeframe=1m&limit=500' });
    expect(res.statusCode).toBe(200);
    expect((res.json() as unknown[][]).map((c) => c[0])).toEqual([candle.openTimeMs]);
    await app.close();
  });
});

import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { exchangeErrorSchema, marketSchema, ohlcvSchema, tradeSchema } from '@intafaced/exchange-contract';
import { parseAmount } from '@intafaced/ledger-client';
import {
  bpsToRate,
  decimalPlaces,
  fakeMarket,
  fakePrint,
  presentCcxtMarket,
  presentPublicTrade,
  registerPublicRest,
  type PublicRestDeps,
} from './public-rest.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('bpsToRate / decimalPlaces', () => {
  it('converts integer bps to a decimal rate string', () => {
    expect(bpsToRate(10)).toBe('0.001');
    expect(bpsToRate(20)).toBe('0.002');
    expect(bpsToRate(100)).toBe('0.01');
    expect(bpsToRate(0)).toBe('0');
    expect(bpsToRate(1)).toBe('0.0001');
  });

  it('counts significant fractional places', () => {
    expect(decimalPlaces('0.01')).toBe(2);
    expect(decimalPlaces('0.0001')).toBe(4);
    expect(decimalPlaces('1')).toBe(0);
    expect(decimalPlaces('0.0100')).toBe(2);
  });
});

describe('presenters', () => {
  it('presents a market that validates against the CCXT market schema', () => {
    const wire = presentCcxtMarket(
      fakeMarket({
        symbol: 'BTC/USDT',
        tickSize: parseAmount('0.01'),
        lotSize: parseAmount('0.0001'),
        makerBps: 10,
        takerBps: 20,
      }),
      TEST_NOW_MS,
      { feeRates: { makerBps: 8, takerBps: 10 } },
    );
    expect(marketSchema.safeParse(wire).success).toBe(true);
    expect(wire.maker).toBe('0.0008');
    expect(wire.taker).toBe('0.001');
    expect(wire.precisionMode).toBe('TICK_SIZE');
    expect(wire.precision.price).toBe('0.01');
    expect(wire.precision.amount).toBe('0.0001');
    expect(wire.limits.amount.min).toBe('0.0001');
    expect(typeof wire.maker).toBe('string');
    expect(typeof wire.limits.cost.min).toBe('string');
  });

  it('says out loud when a market is simulated', () => {
    const real = presentCcxtMarket(fakeMarket({ symbol: 'BTC/USDT' }));
    expect(real.paper).toBe(false);
    expect(real.limits.leverage.max).toBeNull();
    expect(marketSchema.safeParse(real).success).toBe(true);

    const sim = presentCcxtMarket(fakeMarket({ symbol: 'BTC/USDT', paper: true }));
    expect(sim.paper).toBe(true);
    expect(marketSchema.safeParse(sim).success).toBe(true);
    expect(sim.active).toBe(true);
    expect(sim.orderable).toBe(true);
  });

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

  it('listed futures and options stay active and are not orderable', () => {
    const perp = presentCcxtMarket(fakeMarket({ symbol: 'BTC/USDT-PERP', kind: 'futures' }));
    expect(perp.active).toBe(true);
    expect(perp.swap).toBe(true);
    expect(perp.orderable).toBe(false);
    expect(perp.settle).toBeNull();
    expect(perp.linear).toBeNull();
    expect(perp.inverse).toBeNull();
    expect(perp.limits.leverage.max).toBeNull();
    expect(perp.limits.leverage.min).toBeNull();
    expect(marketSchema.safeParse(perp).success).toBe(true);

    const halted = presentCcxtMarket(fakeMarket({ symbol: 'BTC/USDT-PERP', kind: 'futures', status: 'halted' }), TEST_NOW_MS);
    expect(halted.active).toBe(false);
    expect(halted.orderable).toBe(false);

    const opt = presentCcxtMarket(fakeMarket({ symbol: 'BTC/USDT-OPT', kind: 'options' }), TEST_NOW_MS);
    expect(opt.orderable).toBe(false);
  });

  it('publishes schedule hours and sessionOpen from the same table as the order path', () => {
    const btc = presentCcxtMarket(fakeMarket({ symbol: 'BTC/USDT' }), Date.parse('2026-01-10T12:00:00Z'));
    expect(btc.schedule).toBe('crypto-24x7');
    expect(btc.sessionOpen).toBe(true);
    expect(btc.nextSessionChange).toBeNull();
    expect(btc.hours).toEqual({ kind: 'continuous' });
    expect(marketSchema.safeParse(btc).success).toBe(true);

    const eurusdSat = presentCcxtMarket(
      fakeMarket({
        symbol: 'EUR/USD',
        baseAsset: 'EUR',
        quoteAsset: 'USD',
        schedule: 'fx-global',
        assetClass: 'forex',
      }),
      Date.parse('2026-01-10T12:00:00Z'),
    );
    expect(eurusdSat.active).toBe(true);
    expect(eurusdSat.sessionOpen).toBe(false);
    expect(eurusdSat.orderable).toBe(false);
    expect(eurusdSat.schedule).toBe('fx-global');
    expect(eurusdSat.hours.kind).toBe('sessions');
    if (eurusdSat.hours.kind === 'sessions') {
      expect(eurusdSat.hours.timezone).toBe('America/New_York');
      expect(eurusdSat.hours.windows.length).toBeGreaterThan(0);
      expect(eurusdSat.hours.holidays).toEqual([]);
    }
    expect(eurusdSat.nextSessionChange).not.toBeNull();
    expect(eurusdSat.nextSessionChange?.open).toBe(true);
    expect(marketSchema.safeParse(eurusdSat).success).toBe(true);

    const eurusdWed = presentCcxtMarket(
      fakeMarket({
        symbol: 'EUR/USD',
        baseAsset: 'EUR',
        quoteAsset: 'USD',
        schedule: 'fx-global',
        assetClass: 'forex',
      }),
      Date.parse('2026-01-14T12:00:00Z'),
    );
    expect(eurusdWed.sessionOpen).toBe(true);
    expect(eurusdWed.orderable).toBe(false);
    expect(eurusdWed.product).toBe('fx');
    const degrade = eurusdWed.degrade;
    expect(degrade).toBeDefined();
    if (!degrade) throw new Error('fx degrade missing');
    expect(degrade.convert).toBe('refused');
    expect(degrade.holidayCalendar.published).toBe(false);
    expect(degrade.rail.socket).toBe('socket.forex-settlement');
    expect(marketSchema.safeParse(eurusdWed).success).toBe(true);
  });

  it('reports a lot size larger than one exactly, not as zero decimal places', () => {
    const eurusd = presentCcxtMarket(
      fakeMarket({
        symbol: 'EUR/USD',
        baseAsset: 'EUR',
        quoteAsset: 'USD',
        tickSize: parseAmount('0.00001'),
        lotSize: parseAmount('1000'),
        minQty: parseAmount('1000'),
        assetClass: 'forex',
        schedule: 'fx-global',
      }),
    );
    expect(marketSchema.safeParse(eurusd).success).toBe(true);
    expect(eurusd.precision.amount).toBe('1000');
    expect(eurusd.precision.price).toBe('0.00001');
    expect(eurusd.precision.amount).not.toBe(0);

    const natgas = presentCcxtMarket(
      fakeMarket({ symbol: 'NATGAS/USD', tickSize: parseAmount('0.001'), lotSize: parseAmount('10'), minQty: parseAmount('10') }),
    );
    expect(natgas.precision.amount).toBe('10');

    for (const wire of [eurusd, natgas]) {
      const lot = parseAmount(wire.precision.amount);
      expect(parseAmount(wire.limits.amount.min!) % lot).toBe(0n);
    }
  });

  it('presents a public trade without user/order/fee leakage', () => {
    const wire = presentPublicTrade(
      'BTC/USDT',
      fakePrint({
        id: 'fill-taker-1',
        side: 'sell',
        price: parseAmount('99.5'),
        qty: parseAmount('0.25'),
        quoteAmount: parseAmount('24.875'),
      }),
    );
    expect(tradeSchema.safeParse(wire).success).toBe(true);
    expect(wire.id).toBe('fill-taker-1');
    expect(wire.order).toBeNull();
    expect(wire.fee).toBeNull();
    expect(wire.takerOrMaker).toBeNull();
    expect(wire.side).toBe('sell');
    expect(wire.price).toBe('99.5');
    expect(wire.amount).toBe('0.25');
    expect(wire.cost).toBe('24.875');
    expect(typeof wire.price).toBe('string');
    expect('userId' in wire).toBe(false);
    expect('user_id' in wire).toBe(false);
  });
});

describe('public REST routes', () => {
  const market = fakeMarket({ id: 'm-btc', symbol: 'BTC/USDT' });
  const print = fakePrint({ id: 'tape-1', price: parseAmount('100.5'), qty: parseAmount('1'), quoteAmount: parseAmount('100.5') });

  function deps(overrides: Partial<PublicRestDeps> = {}): PublicRestDeps {
    return {
      markets: async () => [market],
      marketBySymbol: async (symbol) => (symbol === 'BTC/USDT' ? market : null),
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

  it('GET /api/v1/markets lists futures as active but not orderable', async () => {
    const perp = fakeMarket({ id: 'm-perp', symbol: 'BTC/USDT-PERP', kind: 'futures' });
    const app = await build(
      deps({
        markets: async () => [perp],
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/markets?limit=50' });
    const row = res.json()[0] as { symbol: string; active: boolean; orderable: boolean };
    expect(row.symbol).toBe('BTC/USDT-PERP');
    expect(row.active).toBe(true);
    expect(row.orderable).toBe(false);
    await app.close();
  });

  it('GET /api/v1/orderbook/:symbol 404s for an unknown market', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/v1/orderbook/NOPE%2FUSDT' });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('BadSymbol');
    await app.close();
  });

  it('refuses over-max depth limit (never clamp to 500)', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/v1/orderbook/BTC%2FUSDT?limit=99999' });
    expect(res.statusCode).toBe(400);
    expect(res.json().intafacedCode).toBe('trade.orderbook_limit_unset');
    await app.close();
  });

  it('GET /api/v1/ticker/:symbol 404s for an unknown market', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/v1/ticker/NOPE%2FUSDT' });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('BadSymbol');
    await app.close();
  });

  it('GET /api/v1/trades/:symbol returns public tape without user ids', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/v1/trades/BTC%2FUSDT?limit=10' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as unknown[];
    expect(body).toHaveLength(1);
    expect(tradeSchema.safeParse(body[0]).success).toBe(true);
    const trade = body[0] as { order: null; fee: null; price: string };
    expect(trade.order).toBeNull();
    expect(trade.fee).toBeNull();
    expect(trade.price).toBe('100.5');
    expect(JSON.stringify(body)).not.toMatch(/user/i);
    await app.close();
  });

  it('GET /api/v1/trades/:symbol 404s for an unknown market', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/v1/trades/NOPE%2FUSDT' });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('BadSymbol');
    await app.close();
  });

  it('refuses over-max trades limit (never clamp to 500)', async () => {
    let seen = 0;
    const app = await build(
      deps({
        publicTape: async (_id, limit) => {
          seen = limit;
          return [];
        },
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/trades/BTC%2FUSDT?limit=99999' });
    expect(res.statusCode).toBe(400);
    expect(res.json().intafacedCode).toBe('trade.trades_limit_unset');
    expect(seen).toBe(0);
    await app.close();
  });

  it('GET /api/v1/trades/:symbol?since=: passes sinceMs into publicTape', async () => {
    let seenLimit = 0;
    let seenSince: number | undefined = -1;
    const app = await build(
      deps({
        publicTape: async (_id, limit, sinceMs) => {
          seenLimit = limit;
          seenSince = sinceMs;
          return [];
        },
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/trades/BTC%2FUSDT?since=1700000000000&limit=50',
    });
    expect(res.statusCode).toBe(200);
    expect(seenLimit).toBe(50);
    expect(seenSince).toBe(1_700_000_000_000);
    await app.close();
  });

  it('GET /api/v1/trades/:symbol?since=: invalid (NaN / negative) → 400 without publicTape', async () => {
    let called = false;
    const app = await build(
      deps({
        publicTape: async () => {
          called = true;
          return [];
        },
      }),
    );
    for (const since of ['nope', '-1']) {
      called = false;
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/trades/BTC%2FUSDT?since=${encodeURIComponent(since)}&limit=100`,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('BadRequest');
      expect(called).toBe(false);
    }
    await app.close();
  });

  const candle = {
    openTimeMs: 1_700_000_000_000,
    open: parseAmount('100'),
    high: parseAmount('105.5'),
    low: parseAmount('99'),
    close: parseAmount('101.25'),
    volume: parseAmount('12.5'),
  };

  it('GET /api/v1/ohlcv/:symbol serves real candles as CCXT tuples with no auth', async () => {
    const app = await build(deps({ candles: async () => [candle] }));
    const res = await app.inject({ method: 'GET', url: '/api/v1/ohlcv/BTC%2FUSDT?timeframe=1m&limit=500' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as unknown[];
    expect(body).toHaveLength(1);
    expect(ohlcvSchema.safeParse(body[0]).success).toBe(true);
    expect(body[0]).toEqual([1_700_000_000_000, '100', '105.5', '99', '101.25', '12.5']);
    for (const field of (body[0] as unknown[]).slice(1)) expect(typeof field).toBe('string');
    await app.close();
  });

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

  it('GET /api/v1/ohlcv/:symbol passes timeframe, since and limit through to the aggregator', async () => {
    let seen: { tf: string; limit: number; since?: number } | null = null;
    const app = await build(
      deps({
        candles: async (_id, timeframe, limit, sinceMs) => {
          seen = { tf: timeframe, limit, since: sinceMs };
          return [];
        },
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/ohlcv/BTC%2FUSDT?timeframe=1h&since=1700000000000&limit=100',
    });
    expect(res.statusCode).toBe(200);
    expect(seen).toEqual({ tf: '1h', limit: 100, since: 1_700_000_000_000 });
    await app.close();
  });

  it('refuses over-max ohlcv limit (never clamp to 1000)', async () => {
    let called = false;
    const app = await build(
      deps({
        candles: async () => {
          called = true;
          return [];
        },
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/ohlcv/BTC%2FUSDT?timeframe=1m&limit=99999' });
    expect(res.statusCode).toBe(400);
    expect(res.json().intafacedCode).toBe('trade.ohlcv_limit_unset');
    expect(called).toBe(false);
    await app.close();
  });

  it('GET /api/v1/ohlcv/:symbol returns empty for a market that has never traded', async () => {
    const app = await build(deps({ candles: async () => [] }));
    const res = await app.inject({ method: 'GET', url: '/api/v1/ohlcv/BTC%2FUSDT?timeframe=1m&limit=500' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
    await app.close();
  });

  it('GET /api/v1/ohlcv/:symbol 404s BadSymbol for an unknown market', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/v1/ohlcv/NOPE%2FUSDT' });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('BadSymbol');
    await app.close();
  });

  it('GET /api/v1/ohlcv/:symbol 400s for an invalid since, without aggregating', async () => {
    let called = false;
    const app = await build(
      deps({
        candles: async () => {
          called = true;
          return [];
        },
      }),
    );
    for (const since of ['nope', '-1']) {
      called = false;
      const res = await app.inject({ method: 'GET', url: `/api/v1/ohlcv/BTC%2FUSDT?timeframe=1m&since=${since}&limit=500` });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('BadRequest');
      expect(called).toBe(false);
    }
    await app.close();
  });

  it('GET /api/v1/funding-rate/:symbol refuses a spot market with NotSupported, not a made-up rate', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/v1/funding-rate/BTC%2FUSDT' });
    expect(res.statusCode).toBe(501);
    const body = res.json();
    expect(body.code).toBe('NotSupported');
    expect(body.intafacedCode).toBe('trade.funding_rate_spot_market');
    expect(body.fundingRate).toBeUndefined();
    expect(JSON.stringify(body)).not.toMatch(/fundingRate/);
    await app.close();
  });

  it('GET /api/v1/funding-rate/:symbol 404s BadSymbol for an unknown market', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/v1/funding-rate/NOPE%2FUSDT' });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('BadSymbol');
    await app.close();
  });

  it('GET /api/v1/funding-rate/:symbol refuses futures when no rate published (never invents 0)', async () => {
    const perp = fakeMarket({
      id: '11111111-1111-4111-8111-111111111111',
      symbol: 'BTC/USDT-PERP',
      kind: 'futures',
    });
    const app = await build(
      deps({
        marketBySymbol: async (s) => (s === perp.symbol ? perp : null),
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/funding-rate/BTC%2FUSDT-PERP' });
    expect(res.statusCode).toBe(501);
    expect(res.json().code).toBe('NotSupported');
    expect(res.json().intafacedCode).toBe('trade.funding_rate_unavailable');
    expect(res.json().retryAfter).toBeUndefined();
    expect(JSON.stringify(res.json())).not.toMatch(/"fundingRate"/);
    await app.close();
  });

  it('answers every public failure in the CCXT error shape', async () => {
    const app = await build();
    for (const url of [
      '/api/v1/ticker/NOPE%2FUSDT',
      '/api/v1/orderbook/NOPE%2FUSDT',
      '/api/v1/trades/NOPE%2FUSDT',
      '/api/v1/ohlcv/NOPE%2FUSDT',
      '/api/v1/funding-rate/NOPE%2FUSDT',
      '/api/v1/ohlcv/BTC%2FUSDT?timeframe=7m',
      '/api/v1/trades/BTC%2FUSDT?since=nope',
      '/api/v1/orderbook/BTC%2FUSDT',
      '/api/v1/ticker/BTC%2FUSDT',
      '/api/v1/funding-rate/BTC%2FUSDT',
    ]) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBeGreaterThanOrEqual(400);
      const parsed = exchangeErrorSchema.safeParse(res.json());
      expect(parsed.success, `${url} → ${res.body}`).toBe(true);
    }
    await app.close();
  });
});

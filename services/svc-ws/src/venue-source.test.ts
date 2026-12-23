import { describe, expect, it, vi } from 'vitest';
import { DepthSourceError } from './depth/source.js';
import { MuxSourceError, type CandleSource, type MarketDirectory, type RawTicker, type TickerSource } from './mux/sources.js';
import {
  VenueMarketRegistry,
  VenueOrEngineCandleSource,
  VenueDepthSource,
  VenueOrEngineMarketDirectory,
  VenueOrEngineTickerSource,
  VENUE_DIRECTORY_KEEP_MS,
  VENUE_TICKERS_KEEP_MS,
} from './venue-source.js';

const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const doorOffFetch = () =>
  vi.fn(async () => jsonRes(404, { code: 'UserVenueOff', intafacedCode: 'trade.user_venue_off', message: 'door off' }));

const serverErrorFetch = () => vi.fn(async () => jsonRes(500, { code: 'Internal', message: 'boom' }));

describe('svc-ws venue-source (J-cex-spot-14 #8)', () => {
  it('VenueMarketRegistry lists venue symbols when door is on and returns empty when door is off', async () => {
    const fetchOn = vi.fn(async () => jsonRes(200, { value: { markets: [{ symbol: 'BTC-USDC' }, { symbol: 'ETH-USDC' }] } }));
    const regOn = new VenueMarketRegistry({ tradeUrl: 'http://trade', fetch: fetchOn });
    await expect(regOn.markets()).resolves.toEqual(['BTC-USDC', 'ETH-USDC']);

    const regOff = new VenueMarketRegistry({ tradeUrl: 'http://trade', fetch: doorOffFetch() });
    await expect(regOff.markets()).resolves.toEqual([]);
  });

  it('VenueDepthSource reads the venue book with its sequence, refuses a market no venue carries, surfaces 500', async () => {
    const venueFetch = vi.fn(async () =>
      jsonRes(200, {
        value: { symbol: 'BTC-USDC', sequence: 42, bids: [{ price: '50000', amount: '2' }], asks: [{ price: '50010', amount: '1' }] },
      }),
    );
    const srcOn = new VenueDepthSource({ tradeUrl: 'http://trade', fetch: venueFetch });
    await expect(srcOn.snapshot('BTC-USDC', 20)).resolves.toEqual({
      type: 'snapshot',
      marketId: 'BTC-USDC',
      sequence: 42,
      bids: [['50000', '2']],
      asks: [['50010', '1']],
    });

    const srcOff = new VenueDepthSource({ tradeUrl: 'http://trade', fetch: doorOffFetch() });
    await expect(srcOff.snapshot('BTC-USDC', 20)).rejects.toBeInstanceOf(DepthSourceError);

    venueFetch.mockClear();
    await expect(srcOn.snapshot('00000000-0000-4000-8000-000000000001', 20)).rejects.toBeInstanceOf(DepthSourceError);
    expect(venueFetch).not.toHaveBeenCalled();

    const srcErr = new VenueDepthSource({ tradeUrl: 'http://trade', fetch: serverErrorFetch() });
    await expect(srcErr.snapshot('BTC-USDC', 20)).rejects.toBeInstanceOf(DepthSourceError);
  });

  it('VenueDepthSource refuses a book with a number for a price or amount, or without a whole sequence', async () => {
    const good = { symbol: 'BTC-USDC', sequence: 42, bids: [{ price: '50000', amount: '2' }], asks: [] };
    for (const bad of [
      { bids: [{ price: 50000, amount: '2' }] },
      { bids: [{ price: '50000', amount: 2 }] },
      { sequence: undefined },
      { sequence: 1.5 },
    ]) {
      const src = new VenueDepthSource({
        tradeUrl: 'http://trade',
        fetch: vi.fn(async () => jsonRes(200, { value: { ...good, ...bad } })),
      });
      await expect(src.snapshot('BTC-USDC', 20)).rejects.toBeInstanceOf(DepthSourceError);
    }
  });

  it('VenueOrEngineMarketDirectory resolves slash and dash venue symbols alongside own-engine markets, and falls back on door_off', async () => {
    const engine: MarketDirectory = {
      refresh: vi.fn(async () => undefined),
      idForSymbol: vi.fn((s) => (s === 'BTC/USDT' ? 'eng-1' : null)),
      symbolFor: vi.fn((id) => (id === 'eng-1' ? 'BTC/USDT' : null)),
    };
    const fetchOn = vi.fn(async () => jsonRes(200, { value: { markets: [{ symbol: 'T14-USDC', baseAsset: 'T14', quoteAsset: 'USDC' }] } }));
    const dir = new VenueOrEngineMarketDirectory(engine, { tradeUrl: 'http://trade', fetch: fetchOn });
    await dir.refresh();
    expect(dir.idForSymbol('T14-USDC')).toBe('T14-USDC');
    expect(dir.idForSymbol('T14/USDC')).toBe('T14-USDC');
    expect(dir.symbolFor('T14-USDC')).toBe('T14-USDC');
    expect(dir.idForSymbol('BTC/USDT')).toBe('eng-1');
    expect(dir.symbolFor('eng-1')).toBe('BTC/USDT');
    expect(engine.refresh).toHaveBeenCalledTimes(1);

    const dirOff = new VenueOrEngineMarketDirectory(engine, { tradeUrl: 'http://trade', fetch: doorOffFetch() });
    await dirOff.refresh();
    expect(engine.refresh).toHaveBeenCalledTimes(2);
    expect(dirOff.idForSymbol('BTC/USDT')).toBe('eng-1');
  });

  it('VenueOrEngineMarketDirectory logs engine refresh errors via options.log instead of swallowing them', async () => {
    const engine: MarketDirectory = {
      refresh: vi.fn(async () => {
        throw new Error('engine down');
      }),
      idForSymbol: vi.fn(() => null),
      symbolFor: vi.fn(() => null),
    };
    const log = { info: vi.fn(), warn: vi.fn() };
    const fetchOn = vi.fn(async () => jsonRes(200, { value: { markets: [{ symbol: 'T14-USDC', baseAsset: 'T14', quoteAsset: 'USDC' }] } }));
    const dir = new VenueOrEngineMarketDirectory(engine, { tradeUrl: 'http://trade', fetch: fetchOn, log });
    await dir.refresh();
    expect(dir.idForSymbol('T14-USDC')).toBe('T14-USDC');
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith({ err: expect.stringContaining('engine down') }, 'ws: engine market directory refresh failed');

    log.warn.mockClear();
    const dirVenueFail = new VenueOrEngineMarketDirectory(engine, { tradeUrl: 'http://trade', fetch: serverErrorFetch(), log });
    await dirVenueFail.refresh();
    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(log.warn).toHaveBeenNthCalledWith(1, { err: expect.any(String) }, 'ws: venue market directory refresh failed');
    expect(log.warn).toHaveBeenNthCalledWith(
      2,
      { err: expect.stringContaining('engine down') },
      'ws: engine market directory refresh failed',
    );
  });

  it('VenueOrEngineTickerSource and VenueOrEngineCandleSource read venue when on, fall back on door_off, surface 500', async () => {
    const engTickers: readonly RawTicker[] = [
      {
        symbol: 'BTC/USDT',
        last: '100',
        bid: '99',
        ask: '101',
        spread: '2',
        volume: '10',
        quoteVolume: '1000',
        change24h: '0',
        changePct24h: '0',
        high: '101',
        low: '99',
      },
    ];
    const tickerEngine: TickerSource = { fetch: vi.fn(async () => engTickers) };
    const tickerFetch = vi.fn(async () =>
      jsonRes(200, {
        value: {
          'BTC-USDC': {
            symbol: 'BTC-USDC',
            last: '60000',
            bid: '59990',
            ask: '60010',
            spread: '20',
            volume: '5',
            quoteVolume: '300000',
            change24h: '0',
            changePct24h: '0',
            high24h: '60010',
            low24h: '59990',
          },
        },
      }),
    );
    const tsOn = new VenueOrEngineTickerSource(tickerEngine, { tradeUrl: 'http://trade', fetch: tickerFetch });
    const rows = await tsOn.fetch();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ symbol: 'BTC-USDC', bid: '59990', ask: '60010', spread: '20' });
    expect(tickerEngine.fetch).not.toHaveBeenCalled();

    const tsOff = new VenueOrEngineTickerSource(tickerEngine, { tradeUrl: 'http://trade', fetch: doorOffFetch() });
    await expect(tsOff.fetch()).resolves.toEqual(engTickers);

    const tsErr = new VenueOrEngineTickerSource(tickerEngine, { tradeUrl: 'http://trade', fetch: serverErrorFetch() });
    await expect(tsErr.fetch()).rejects.toBeInstanceOf(MuxSourceError);

    const engCandles = [{ t: 60_000, o: '1', h: '2', l: '1', c: '2', v: '5' }];
    const candleEngine: CandleSource = { latest: vi.fn(async () => engCandles) };
    const candleFetch = vi.fn(async () =>
      jsonRes(200, {
        value: [{ openAt: '2026-11-24T10:00:00.000Z', openPrice: '10', highPrice: '12', lowPrice: '9', closePrice: '11', baseVolume: '7' }],
      }),
    );
    const csOn = new VenueOrEngineCandleSource(candleEngine, { tradeUrl: 'http://trade', fetch: candleFetch });
    await expect(csOn.latest('BTC-USDC', '1m', 0, 5)).resolves.toEqual([
      { t: Date.parse('2026-11-24T10:00:00.000Z'), o: '10', h: '12', l: '9', c: '11', v: '7' },
    ]);
    expect(candleEngine.latest).not.toHaveBeenCalled();

    const csOff = new VenueOrEngineCandleSource(candleEngine, { tradeUrl: 'http://trade', fetch: doorOffFetch() });
    await expect(csOff.latest('BTC-USDC', '1m', 0, 5)).resolves.toEqual(engCandles);

    const csErr = new VenueOrEngineCandleSource(candleEngine, { tradeUrl: 'http://trade', fetch: serverErrorFetch() });
    await expect(csErr.latest('BTC-USDC', '1m', 0, 5)).rejects.toBeInstanceOf(MuxSourceError);
  });

  // Catches: svc-ws reading the venue's tickers on every 1 s mux poll again, which spends the venue's per-minute request weight (one venue read per listed spot market each time) until a desk's market read is refused HTTP 429; the other tests here read once, and types and lint can't count reads.
  it('a minute of 1 s ticker polling reads the venue at most once per keep, and never keeps a failure', async () => {
    let now = 0;
    const tickers = { 'BTC-USDC': { symbol: 'BTC-USDC', last: '60000', bid: '59990', ask: '60010', spread: '20', volume: '5' } };
    let failNext = false;
    const fetchVenue = vi.fn(async () =>
      failNext ? jsonRes(500, { code: 'Internal', message: 'boom' }) : jsonRes(200, { value: tickers }),
    );
    const engine: TickerSource = { fetch: vi.fn(async () => []) };
    const source = new VenueOrEngineTickerSource(engine, { tradeUrl: 'http://trade', fetch: fetchVenue, now: () => now });
    for (let second = 0; second < 60; second++) {
      expect(await source.fetch()).toMatchObject([{ symbol: 'BTC-USDC', last: '60000' }]);
      now += 1_000;
    }
    expect(fetchVenue).toHaveBeenCalledTimes(60_000 / VENUE_TICKERS_KEEP_MS);

    now += VENUE_TICKERS_KEEP_MS;
    failNext = true;
    await expect(source.fetch()).rejects.toBeInstanceOf(MuxSourceError);
    failNext = false;
    const before = fetchVenue.mock.calls.length;
    await expect(source.fetch()).resolves.toHaveLength(1);
    expect(fetchVenue).toHaveBeenCalledTimes(before + 1);
    expect(engine.fetch).not.toHaveBeenCalled();
  });

  it('VenueOrEngineMarketDirectory caches venue market-states for VENUE_DIRECTORY_KEEP_MS, honors force, and never caches failures', async () => {
    let now = 0;
    let failNext = false;
    const fetchVenue = vi.fn(async () =>
      failNext
        ? jsonRes(500, { code: 'Internal', message: 'boom' })
        : jsonRes(200, { value: { markets: [{ symbol: 'BTC-PERP', baseAsset: 'BTC', quoteAsset: 'USDC' }] } }),
    );
    const engine: MarketDirectory = {
      refresh: vi.fn(async () => undefined),
      idForSymbol: vi.fn(() => null),
      symbolFor: vi.fn(() => null),
    };
    const dir = new VenueOrEngineMarketDirectory(engine, { tradeUrl: 'http://trade', fetch: fetchVenue, now: () => now });
    for (let s = 0; s < 60; s += 1) {
      await dir.refresh();
      now += 1_000;
    }
    expect(fetchVenue).toHaveBeenCalledTimes(60_000 / VENUE_DIRECTORY_KEEP_MS);
    await dir.refresh(true);
    expect(fetchVenue).toHaveBeenCalledTimes(60_000 / VENUE_DIRECTORY_KEEP_MS + 1);

    now += VENUE_DIRECTORY_KEEP_MS;
    failNext = true;
    await dir.refresh();
    failNext = false;
    const afterFail = fetchVenue.mock.calls.length;
    await dir.refresh();
    expect(fetchVenue).toHaveBeenCalledTimes(afterFail + 1);
  });
});

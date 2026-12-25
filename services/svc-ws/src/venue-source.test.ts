import { describe, expect, it, vi } from 'vitest';
import { DepthSourceError } from './depth/source.js';
import { lookUpMarket, type MarketDirectory } from './mux/sources.js';
import { VenueDepthSource, VenueOrEngineMarketDirectory } from './venue-source.js';

const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('svc-ws venue-source (J-cex-spot-14 #8)', () => {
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

  it('VenueOrEngineMarketDirectory coalesces concurrent refreshes and backs off exponentially on 503s', async () => {
    let now = 1_000;
    let failing = true;
    let fetches = 0;
    const engine: MarketDirectory = {
      async refresh() {},
      idForSymbol: () => null,
      symbolFor: () => null,
    };
    const directory = new VenueOrEngineMarketDirectory(engine, {
      tradeUrl: 'http://trade',
      now: () => now,
      fetch: vi.fn(async () => {
        fetches += 1;
        if (failing) return jsonRes(503, { error: 'unavailable' });
        return jsonRes(200, { value: { markets: [{ symbol: 'BTC-USDC', baseAsset: 'BTC', quoteAsset: 'USDC' }] } });
      }),
    });

    // Concurrent calls share one in-flight probe.
    await Promise.all([directory.refresh(), directory.refresh(), directory.refresh(true)]);
    expect(fetches).toBe(1);

    // 5s backoff skips both normal and forced refreshes.
    now += 4_999;
    await directory.refresh(true);
    expect(fetches).toBe(1);

    // Second failure triggers 15s backoff.
    now += 1;
    await directory.refresh(true);
    expect(fetches).toBe(2);

    now += 14_999;
    await directory.refresh(true);
    expect(fetches).toBe(2);

    // Recovery loads the directory and resets backoff.
    failing = false;
    now += 1;
    await directory.refresh();
    expect(fetches).toBe(3);
    expect(directory.symbolFor('BTC-USDC')).toBe('BTC-USDC');
    expect(directory.idForSymbol('BTC/USDC')).toBe('BTC-USDC');
  });

  // Catches: VenueOrEngineMarketDirectory firing redundant engine refreshes during steady-state venue mode, or breaking door_off fallback and hybrid engine-market lookups; types and lint cannot verify refresh gating across modes.
  it('VenueOrEngineMarketDirectory skips engine.refresh on regular venue refreshes while keeping door_off fallback and hybrid miss lookup intact', async () => {
    let now = 1_000;
    let doorOff = false;
    let engineLoaded = false;
    const engineRefreshes: boolean[] = [];
    const engine: MarketDirectory = {
      async refresh(force = false) {
        engineRefreshes.push(force);
        engineLoaded = true;
      },
      idForSymbol: (symbol) => (engineLoaded && symbol === 'SOL/USDC' ? 'eng-sol' : null),
      symbolFor: (id) => (engineLoaded && id === 'eng-sol' ? 'SOL/USDC' : null),
    };
    const directory = new VenueOrEngineMarketDirectory(engine, {
      tradeUrl: 'http://trade',
      now: () => now,
      fetch: vi.fn(async () => {
        if (doorOff) return jsonRes(404, { intafacedCode: 'trade.user_venue_off' });
        return jsonRes(200, { value: { markets: [{ symbol: 'BTC-USDC', baseAsset: 'BTC', quoteAsset: 'USDC' }] } });
      }),
    });

    // Regular refresh in active venue mode must NOT call engine.refresh.
    await directory.refresh();
    expect(engineRefreshes).toEqual([]);
    expect(directory.idForSymbol('BTC/USDC')).toBe('BTC-USDC');

    // Subsequent regular refresh after TTL expiry still skips engine.refresh.
    now += 31_000;
    await directory.refresh();
    expect(engineRefreshes).toEqual([]);

    // Hybrid mode: missing symbol triggers lookUpMarket's forced refresh, which loads the engine market.
    expect(await lookUpMarket(directory, () => directory.idForSymbol('SOL/USDC'))).toBe('eng-sol');
    expect(engineRefreshes).toEqual([true]);

    // Fallback mode: when venue door turns off, regular refresh calls engine.refresh(false).
    doorOff = true;
    now += 31_000;
    await directory.refresh();
    expect(engineRefreshes).toEqual([true, false]);
    expect(directory.idForSymbol('BTC/USDC')).toBeNull();
    expect(directory.idForSymbol('SOL/USDC')).toBe('eng-sol');
  });
});

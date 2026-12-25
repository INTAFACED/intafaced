import { describe, expect, it, vi } from 'vitest';
import { DepthSourceError } from './depth/source.js';
import type { MarketDirectory } from './mux/sources.js';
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
});

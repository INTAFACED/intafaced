import { describe, expect, it, vi } from 'vitest';
import { type MarketDirectory } from './mux/sources.js';
import { VenueOrEngineMarketDirectory } from './venue-source.js';

const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const doorOffFetch = () =>
  vi.fn(async () => jsonRes(404, { code: 'UserVenueOff', intafacedCode: 'trade.user_venue_off', message: 'door off' }));

const serverErrorFetch = () => vi.fn(async () => jsonRes(500, { code: 'Internal', message: 'boom' }));

describe('svc-ws venue-source (J-cex-spot-14 #8)', () => {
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
    // Own-engine markets stay resolvable while the venue door is on (e.g. BTC/USDT on the spot desk).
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
});

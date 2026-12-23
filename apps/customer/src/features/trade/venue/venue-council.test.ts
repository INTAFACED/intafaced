import { describe, expect, it } from 'vitest';
import * as spotGate from '../screen/desk/VenueSpotGate';

const { pickVenueSpotMarket } = spotGate;
const settledAddress = (market: { symbol: string } | undefined, symbol: string, search: string, bare?: boolean): string | null => {
  const settle = ('settledAddress' in spotGate ? spotGate.settledAddress : undefined) as
    ((m: { symbol: string } | undefined, s: string, q: string, bare?: boolean) => string | null) | undefined;
  expect(settle, 'the desk names the address it settles on').toBeTypeOf('function');
  return settle!(market, symbol, search, bare);
};

describe('the spot page in venue mode', () => {
  it('a menu click never opens a delisted, stopped, close-only or halted spot market while the venue lists an open one, and the address names the pair it opens (#11750)', () => {
    const markets = [
      { kind: 'perpetual', symbol: 'BTC-PERP', baseAsset: 'BTC', status: 'trading' },
      { kind: 'spot', symbol: 'BTC-USDC', baseAsset: 'BTC', status: 'trading', listing: { routing: 'stop', delisted: true } },
      { kind: 'spot', symbol: 'HYPE-USDC', baseAsset: 'HYPE', status: 'halted' },
      { kind: 'spot', symbol: 'ETH-USDC', baseAsset: 'ETH', status: 'trading', listing: { routing: 'close_only' } },
      { kind: 'spot', symbol: 'PURR-USDC', baseAsset: 'PURR', status: 'trading', listing: { routing: 'show' } },
    ] as const;
    const opened = pickVenueSpotMarket(markets, 'BTC-USDT', true);
    expect(opened?.symbol).toBe('PURR-USDC');
    expect(settledAddress(opened, 'BTC-USDT', '?side=sell')).toBe('/trade/spot/PURR-USDC?side=sell');
    const btcOpen = [...markets, { kind: 'spot', symbol: 'BTC-USDT0', baseAsset: 'BTC', status: 'limit_only' }] as const;
    expect(pickVenueSpotMarket(btcOpen, 'BTC-USDT', true)?.symbol).toBe('BTC-USDT0');
    expect(pickVenueSpotMarket([{ kind: 'spot', symbol: 'PURR-USDC', baseAsset: 'PURR', status: null }], 'BTC-USDT', true)?.symbol).toBe(
      'PURR-USDC',
    );
    const direct = pickVenueSpotMarket(markets, 'BTC-USDC', false);
    expect(direct?.symbol).toBe('BTC-USDC');
    expect(settledAddress(direct, 'BTC-USDC', '')).toBeNull();
    expect(settledAddress({ symbol: 'BTC-USDT' }, 'BTC-USDT', '', true)).toBe('/trade/spot/BTC-USDT');
    expect(settledAddress(undefined, 'BTC-USDT', '', true)).toBeNull();
    expect(pickVenueSpotMarket(markets.slice(0, 2), 'BTC-USDT', true)?.symbol).toBe('BTC-USDC');
  });
});

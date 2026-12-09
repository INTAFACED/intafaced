import { describe, expect, it } from 'vitest';
import * as spotGate from '../screen/desk/VenueSpotGate';

const { pickVenueSpotMarket, spotGateChoice } = spotGate;
/** The address the desk settles on, read off the module so this file loads on code that does not have it yet. */
const settledAddress = (market: { symbol: string } | undefined, symbol: string, search: string, bare?: boolean): string | null => {
  const settle = ('settledAddress' in spotGate ? spotGate.settledAddress : undefined) as
    ((m: { symbol: string } | undefined, s: string, q: string, bare?: boolean) => string | null) | undefined;
  expect(settle, 'the desk names the address it settles on').toBeTypeOf('function');
  return settle!(market, symbol, search, bare);
};

// The council's round on the venue desks: an answer that is not definite is read back and never re-sent; a definite
// answer frees the draft id; the spot page never shows today's desk for a venue that is down; honest copy.

describe('the spot page in venue mode', () => {
  it('resolves generic menu clicks (Trade › Spot or Pro Trade on BTC-USDT) to the venue’s BTC spot market or first listed spot market, while direct /trade/spot/BTC-USDT URLs stay exact', () => {
    const markets = [
      { kind: 'perpetual', symbol: 'BTC-PERP', baseAsset: 'BTC' },
      { kind: 'spot', symbol: 'ETH-USDC', baseAsset: 'ETH' },
      { kind: 'spot', symbol: 'BTC-USDC', baseAsset: 'BTC' },
    ] as const;
    // Exact match always wins, whether from a menu click or direct URL.
    expect(pickVenueSpotMarket(markets, 'BTC-USDC', false)?.symbol).toBe('BTC-USDC');
    // Direct /trade/spot/BTC-USDT stays undefined so explicit custodial links keep working.
    expect(pickVenueSpotMarket(markets, 'BTC-USDT', false)).toBeUndefined();
    // Generic Trade › Spot menu click opens the venue's BTC spot market when the venue quotes in USDC.
    expect(pickVenueSpotMarket(markets, 'BTC-USDT', true)?.symbol).toBe('BTC-USDC');
    // When the venue lists no BTC spot pair (e.g. testnet PURR/HYPE), a menu click opens the first listed venue spot pair.
    expect(pickVenueSpotMarket([{ kind: 'spot', symbol: 'PURR-USDC', baseAsset: 'PURR' }], 'BTC-USDT', true)?.symbol).toBe('PURR-USDC');
    // Explicit non-default unlisted pairs stay undefined even with fromMenu set.
    expect(pickVenueSpotMarket(markets, 'DOGE-USDT', true)).toBeUndefined();
  });

  it('a spot address in capitals opens the venue market it names in the venue’s own case, and the address stays put (#13503)', () => {
    // The router writes `/trade/spot/kHYPE-USDC` as KHYPE-USDC; the venue keeps the token's own case.
    const markets = [
      { kind: 'perpetual', symbol: 'kPEPE-PERP', baseAsset: 'kPEPE' },
      { kind: 'spot', symbol: 'HYPE-USDC', baseAsset: 'HYPE' },
      { kind: 'spot', symbol: 'kHYPE-USDC', baseAsset: 'kHYPE' },
    ] as const;
    const opened = pickVenueSpotMarket(markets, 'KHYPE-USDC', false);
    expect(opened?.symbol).toBe('kHYPE-USDC');
    expect(settledAddress(opened, 'KHYPE-USDC', '')).toBeNull();
    // Never a perpetual for a spot address, and never another market when two read the same in capitals.
    expect(pickVenueSpotMarket(markets, 'KPEPE-PERP', false)).toBeUndefined();
    expect(
      pickVenueSpotMarket([...markets, { kind: 'spot', symbol: 'Khype-USDC', baseAsset: 'Khype' }], 'KHYPE-USDC', false),
    ).toBeUndefined();
  });

  it('a menu click never opens a delisted, stopped, close-only or halted spot market while the venue lists an open one, and the address names the pair it opens (#11750)', () => {
    // The beta walk: the venue lists BTC-USDC, delisted on INTAFACED, and PURR-USDC open.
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
    // An open BTC spot market on the venue is still the one a menu click opens; limit-only and unreported states are open.
    const btcOpen = [...markets, { kind: 'spot', symbol: 'BTC-USDT0', baseAsset: 'BTC', status: 'limit_only' }] as const;
    expect(pickVenueSpotMarket(btcOpen, 'BTC-USDT', true)?.symbol).toBe('BTC-USDT0');
    expect(pickVenueSpotMarket([{ kind: 'spot', symbol: 'PURR-USDC', baseAsset: 'PURR', status: null }], 'BTC-USDT', true)?.symbol).toBe(
      'PURR-USDC',
    );
    // An explicit address keeps its own market, open or not, and the address already names it.
    const direct = pickVenueSpotMarket(markets, 'BTC-USDC', false);
    expect(direct?.symbol).toBe('BTC-USDC');
    expect(settledAddress(direct, 'BTC-USDC', '')).toBeNull();
    // The bare /trade/spot names no pair: it always settles on the pair it picked, even the default one.
    expect(settledAddress({ symbol: 'BTC-USDT' }, 'BTC-USDT', '', true)).toBe('/trade/spot/BTC-USDT');
    expect(settledAddress(undefined, 'BTC-USDT', '', true)).toBeNull();
    // No open spot market at all: the menu click still shows what the venue lists rather than nothing.
    expect(pickVenueSpotMarket(markets.slice(0, 2), 'BTC-USDT', true)?.symbol).toBe('BTC-USDC');
  });
});

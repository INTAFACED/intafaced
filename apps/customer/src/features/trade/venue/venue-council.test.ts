import { describe, expect, it } from 'vitest';
import { builderApprovalLine, carriesBuilderFee } from './VenueReview';
import { venueCopy } from './venue-copy';
import * as spotGate from '../screen/desk/VenueSpotGate';

const { pickVenueSpotMarket, spotGateChoice } = spotGate;
const settledAddress = (market: { symbol: string } | undefined, symbol: string, search: string, bare?: boolean): string | null => {
  const settle = ('settledAddress' in spotGate ? spotGate.settledAddress : undefined) as
    ((m: { symbol: string } | undefined, s: string, q: string, bare?: boolean) => string | null) | undefined;
  expect(settle, 'the desk names the address it settles on').toBeTypeOf('function');
  return settle!(market, symbol, search, bare);
};



describe('the spot page in venue mode', () => {
  it('shows a reading state, never today’s desk, while reading; today’s desk only for a pair the venue does not list; a venue that is down gets its notice', () => {
    expect(spotGateChoice(true, { status: 'loading' })).toBe('loading');
    expect(spotGateChoice(true, { status: 'ready', listed: false })).toBe('today');
    expect(spotGateChoice(true, { status: 'ready', listed: true })).toBe('venue');
    expect(spotGateChoice(true, { status: 'failed' })).toBe('down');
    expect(spotGateChoice(true, { status: 'failed', code: 'trade.venue.venue_down' })).toBe('down');
    expect(spotGateChoice(true, { status: 'failed', code: 'denied.kyc_required' })).toBe('verify');
    expect(spotGateChoice(false, { status: 'failed', code: 'denied.kyc_required' })).toBe('down');
    expect(spotGateChoice(false, { status: 'loading' })).toBe('down');
  });

  it('resolves generic menu clicks (Trade › Spot or Pro Trade on BTC-USDT) to the venue’s BTC spot market or first listed spot market, while direct /trade/spot/BTC-USDT URLs stay exact', () => {
    const markets = [
      { kind: 'perpetual', symbol: 'BTC-PERP', baseAsset: 'BTC' },
      { kind: 'spot', symbol: 'ETH-USDC', baseAsset: 'ETH' },
      { kind: 'spot', symbol: 'BTC-USDC', baseAsset: 'BTC' },
    ] as const;
    expect(pickVenueSpotMarket(markets, 'BTC-USDC', false)?.symbol).toBe('BTC-USDC');
    expect(pickVenueSpotMarket(markets, 'BTC-USDT', false)).toBeUndefined();
    expect(pickVenueSpotMarket(markets, 'BTC-USDT', true)?.symbol).toBe('BTC-USDC');
    expect(pickVenueSpotMarket([{ kind: 'spot', symbol: 'PURR-USDC', baseAsset: 'PURR' }], 'BTC-USDT', true)?.symbol).toBe('PURR-USDC');
    expect(pickVenueSpotMarket(markets, 'DOGE-USDT', true)).toBeUndefined();
  });

  it('a spot address in capitals opens the venue market it names in the venue’s own case, and the address stays put (#13503)', () => {
    const markets = [
      { kind: 'perpetual', symbol: 'kPEPE-PERP', baseAsset: 'kPEPE' },
      { kind: 'spot', symbol: 'HYPE-USDC', baseAsset: 'HYPE' },
      { kind: 'spot', symbol: 'kHYPE-USDC', baseAsset: 'kHYPE' },
    ] as const;
    const opened = pickVenueSpotMarket(markets, 'KHYPE-USDC', false);
    expect(opened?.symbol).toBe('kHYPE-USDC');
    expect(settledAddress(opened, 'KHYPE-USDC', '')).toBeNull();
    expect(pickVenueSpotMarket(markets, 'KPEPE-PERP', false)).toBeUndefined();
    expect(
      pickVenueSpotMarket([...markets, { kind: 'spot', symbol: 'Khype-USDC', baseAsset: 'Khype' }], 'KHYPE-USDC', false),
    ).toBeUndefined();
  });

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

describe('honest venue words', () => {
  const { t } = venueCopy.forLocale('en');

  it('names a blank builder fee as the blank owner value, not only "not known"', () => {
    expect(builderApprovalLine(false, null)).toBe('Builder fee owner blank');
    expect(builderApprovalLine(false, null, false)).toBe('Builder approval not needed');
    expect(builderApprovalLine(true, false, false)).toBe('Builder approval not needed');
    expect(carriesBuilderFee({ builderFee: { known: true, value: { asset: 'BTC', amount: '0' } } })).toBe(false);
    expect(carriesBuilderFee({ builderFee: { known: true, value: { asset: 'BTC', amount: '0.000' } } })).toBe(false);
    expect(carriesBuilderFee({ builderFee: { known: true, value: { asset: 'BTC', amount: '0.00001' } } })).toBe(true);
    expect(carriesBuilderFee({ builderFee: { known: false } })).toBe(true);
    expect(t('Builder fee owner blank')).toMatch(/owner value that is blank/);
    expect(builderApprovalLine(true, null)).toBe('Not known');
    expect(builderApprovalLine(true, true)).toBe('Builder approved');
  });
});

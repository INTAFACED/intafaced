// @vitest-environment happy-dom
import { mockState, host, render, openAccount, openMarkets } from '../testing/desk-render.test-util';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../data/venue-market-states', async (original) => ({
  ...(await original<typeof import('../../../../../data/venue-market-states')>()),
  useVenueMarketStates: () => mockState.publicStates ?? { status: 'empty' },
}));

import FuturesScreen from '../../futures';
import type { VenueMarketState, VenueMarketStates } from '../../../../../data';

function publicList(markets = mockState.markets) {
  const row = (symbol: string, kind: 'perpetual' | 'spot', baseAsset: string): VenueMarketState => ({
    symbol,
    kind,
    baseAsset,
    quoteAsset: 'USDC',
    tickSize: '0.1',
    lotSize: '0.01',
    status: 'trading',
    session: { known: false },
    listing: { opensAt: '2026-01-01T00:00:00Z', delistsAt: null, routing: 'show', open: true, delisted: false },
  });
  const data: VenueMarketStates = {
    asOf: '2026-11-24T00:00:00Z',
    venueId: 'hyperliquid',
    value: {
      venue: { id: 'hyperliquid', displayName: 'TEST Venue' },
      test: true,
      markets: [row('BTC-USDC', 'spot', 'BTC'), ...markets.map((m) => row(m.symbol, 'perpetual', m.baseAsset))],
    },
  };
  return { status: 'ready' as const, asOf: 0, data };
}

function signedOut(search = '') {
  mockState.mode = { mode: 'off' };
  mockState.owner = null;
  render(<FuturesScreen path="/trade/futures" search={search} params={{}} />);
}

const panel = (type: string) => host.querySelector(`[data-type="${type}"]`);

describe('/trade/futures signed out, the venue door on', () => {
  it('lists the venue’s perpetuals alone, and opens the contract the link names', () => {
    mockState.publicStates = publicList();
    signedOut('?symbol=ETH-PERP');
    expect(host.querySelector('[data-testid="venue-market"]')?.getAttribute('data-market')).toBe('ETH-PERP');
    openMarkets();
    const list = host.querySelector('[data-testid="perps-drawer-start"] [data-testid="venue-contract-list"]');
    expect(list?.textContent).toContain('ETH-PERP');
    expect(list?.textContent).not.toContain('BTC-USDC');
  });

  it('says on the order panel and in the account drawer that they need an account, each key "Sign in to trade" opening sign-in', () => {
    mockState.publicStates = publicList();
    signedOut();
    openAccount();
    const account = () => host.querySelector('[data-testid="perps-drawer-end"]');
    for (const [type, place] of [
      ['order', panel('order-entry')],
      ['account', account()],
    ] as const) {
      const step = place!.querySelector('[data-step="sign-in"]');
      expect(step, type).not.toBeNull();
      const key = step!.querySelector('a');
      expect(key?.textContent).toBe('Sign in to trade');
      expect(key?.getAttribute('href')).toBe('/login');
    }
    expect(panel('order-entry')!.textContent).toContain('Sign in to open a position on BTC-PERP.');
    expect(account()!.textContent).toContain('Positions, margin and orders belong to your account.');
    expect(host.querySelector('[data-refusal="verify"]')).toBeNull();
    expect(host.querySelector('a[href="/verification"]')).toBeNull();
  });

  it('asks the venue door nothing private: no account, markets or gated-list read', () => {
    mockState.publicStates = publicList();
    signedOut();
    expect(mockState.reads).not.toContain('venue-gated-list');
    expect(mockState.reads).not.toContain('venue-markets');
    expect(mockState.reads.filter((key) => /0x/.test(key))).toEqual([]);
    expect(mockState.venueCalls).toEqual([]);
  });

  it('with no perpetual on the public list, draws every control off and the ticket still signs in', () => {
    mockState.publicStates = publicList([]);
    signedOut();
    expect(host.querySelector('[data-testid="futures-empty-desk"]')).not.toBeNull();
    expect([...host.querySelectorAll('a')].find((a) => a.textContent === 'Sign in to trade')?.getAttribute('href')).toBe('/login');
  });
});

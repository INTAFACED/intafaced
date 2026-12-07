// @vitest-environment happy-dom
// Signed out, on a deployment whose venue door is on, /trade/futures (the first screen `/` opens) is the same
// workspace a signed-in trader gets, drawn from the venue's public market list: its panels and layouts, not an older
// public desk. Each panel that needs an account says so, and its key reads "Sign in to trade", a sign-in link App opens
// as the sheet over the desk (J-cex-spot-01 #1). The desk asks the venue door nothing private.
import { mockState, host, render } from '../testing/desk-render.test-util';
import { describe, expect, it, vi } from 'vitest';

// The futures screen reads the public list from its own module; the harness answers it from `mockState.publicStates`.
vi.mock('../../../../data/venue-market-states', async (original) => ({
  ...(await original<typeof import('../../../../data/venue-market-states')>()),
  useVenueMarketStates: () => mockState.publicStates ?? { status: 'empty' },
}));

import FuturesScreen from '../../futures';
import type { VenueMarketState, VenueMarketStates } from '../../../../data';

/** The venue's public market list (`/venue/market-states`): the desk's perpetuals and one spot market. */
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

/** A window this many pixels wide: every `(min-width: Npx)` query answers as that window would. */
function windowIs(width: number) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    return {
      matches: min ? width >= Number(min[1]) : false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    };
  });
}

const panel = (type: string) => host.querySelector(`[data-type="${type}"]`);

describe('/trade/futures signed out, the venue door on', () => {
  it('is the workspace a signed-in trader gets: its account, markets, chart, positions and order panels', () => {
    mockState.publicStates = publicList();
    signedOut();
    expect(host.querySelector('[data-testid="if-futures"][data-venue="public"]')).not.toBeNull();
    for (const type of ['account', 'watchlist', 'chart', 'positions', 'order-entry']) expect(panel(type), type).not.toBeNull();
    expect(host.querySelector('[data-testid="venue-market"]')?.getAttribute('data-market')).toBe('BTC-PERP');
    expect(host.querySelector('[data-testid="venue-test"]')?.textContent).toBe('TEST');
  });

  it('at a desk’s width, opens the chart with its order book beside it, though the panel is narrower than the book needs', () => {
    windowIs(1440);
    mockState.publicStates = publicList();
    signedOut();
    const book = panel('chart')!.querySelector('[data-testid="venue-book-tape"]');
    expect(book).not.toBeNull();
    expect(book!.hasAttribute('hidden')).toBe(false);
  });

  it('lists the venue’s perpetuals alone, and opens the contract the link names', () => {
    mockState.publicStates = publicList();
    signedOut('?symbol=ETH-PERP');
    expect(host.querySelector('[data-testid="venue-market"]')?.getAttribute('data-market')).toBe('ETH-PERP');
    expect(panel('watchlist')?.textContent).not.toContain('BTC-USDC');
  });

  it('says on the order and account panels that they need an account, each key "Sign in to trade" opening sign-in', () => {
    mockState.publicStates = publicList();
    signedOut();
    for (const type of ['order-entry', 'account']) {
      const step = panel(type)!.querySelector('[data-step="sign-in"]');
      expect(step, type).not.toBeNull();
      const key = step!.querySelector('a');
      expect(key?.textContent).toBe('Sign in to trade');
      expect(key?.getAttribute('href')).toBe('/login');
    }
    expect(panel('order-entry')!.textContent).toContain('Sign in to open a position on BTC-PERP.');
    expect(panel('account')!.textContent).toContain('Positions, margin and orders belong to your account.');
    // Never the unverified desk's ask to verify: a visitor has no account to verify yet.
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

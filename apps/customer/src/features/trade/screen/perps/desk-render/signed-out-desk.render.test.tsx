// @vitest-environment happy-dom
import { mockState, host, render, typeInto } from '../testing/desk-render.test-util';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../data/venue-market-states', async (original) => ({
  ...(await original<typeof import('../../../../../data/venue-market-states')>()),
  useVenueMarketStates: () => mockState.publicStates ?? { status: 'empty' },
}));

import FuturesScreen from '../../futures';
import { AccountViews } from '../../summit/AccountViews';
import { UnverifiedContext } from '../../../venue/public-reads';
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
      expect(key?.getAttribute('href')).toMatch(/^\/login\?redirect=/);
    }
    expect(panel('order-entry')!.textContent).toContain('Nothing is sent until you review it.');
    expect(panel('account')!.textContent).toContain('Positions, margin and orders belong to your account.');
    expect(host.querySelector('[data-refusal="verify"]')).toBeNull();
    expect(host.querySelector('a[href="/verification"]')).toBeNull();
  });

  // Catches: a visitor sent to sign in from the market they chose and landing on the home page instead of the desk.
  it('comes back from sign-in to the desk on the market the visitor was looking at', () => {
    mockState.publicStates = publicList();
    history.replaceState(null, '', '/trade/futures?symbol=ETH-PERP');
    signedOut('?symbol=ETH-PERP');
    const href = panel('order-entry')!.querySelector('[data-step="sign-in"] a')!.getAttribute('href')!;
    const back = new URL(new URL(href, 'http://x').searchParams.get('redirect')!, 'http://x');
    expect(back.pathname).toBe('/trade/futures');
    expect(back.searchParams.get('symbol')).toBe('ETH-PERP');
  });

  // Catches: a dead order panel for visitors: nothing to type, so nobody can see what an order costs before an account.
  it('takes an order in full before any account, and keeps it for after sign-in', () => {
    mockState.publicStates = publicList();
    signedOut();
    const size = panel('order-entry')!.querySelector<HTMLInputElement>('input[aria-label="Size (BTC)"]')!;
    typeInto(size, '0.05');
    expect(size.value).toBe('0.05');
    expect(sessionStorage.getItem('if.venue.ticket.before-wallet')).toContain('0.05');
    expect(mockState.venueCalls).toEqual([]);
  });

  // Catches: a visitor told their account data is "unavailable", as if the desk were broken, where they only have to sign in.
  it('says on the exposure and exit panels that signing in shows them, never that data is unavailable', () => {
    for (const [stops, words] of [
      [false, 'Sign in to see your exposure.'],
      [true, 'Sign in to see your pending exits.'],
    ] as const) {
      render(
        <UnverifiedContext.Provider value="sign-in">
          <AccountViews owner={null} stops={stops} />
        </UnverifiedContext.Provider>,
      );
      expect(host.textContent).toContain(words);
      expect(host.querySelector('a')?.getAttribute('href')).toMatch(/^\/login\?redirect=/);
      expect(host.textContent).not.toContain('unavailable');
    }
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
    expect([...host.querySelectorAll('a')].find((a) => a.textContent === 'Sign in to trade')?.getAttribute('href')).toMatch(
      /^\/login\?redirect=/,
    );
  });
});

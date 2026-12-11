// @vitest-environment happy-dom
// Issue 14329: /trade/analytics/:pair opens the desk with its Who's trading tab. A perpetual already went to the futures
// desk; a spot pair kept a room of its own. With the user-venue door on it now goes to its own spot desk's Who's trading;
// with the door off (our own engine, the custodial layer kept and switched off) the room stays as it was.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { venue, navigate } = vi.hoisted(() => ({
  venue: { mode: 'on' as 'on' | 'off' | 'checking' },
  navigate: vi.fn(),
}));
vi.mock('../use-venue-mode', () => ({ useVenueMode: () => venue }));
vi.mock('../../../app/location', async (original) => ({
  ...(await original<typeof import('../../../app/location')>()),
  navigate,
}));
// The figures' read, still being read: what the room draws is not under test, only where the address goes.
vi.mock('./market-analytics-read', async (original) => ({
  ...(await original<typeof import('./market-analytics-read')>()),
  useMarketAnalytics: () => ({ resource: { status: 'loading' }, reload: () => undefined }),
}));

import { MarketAnalyticsRoom } from './MarketAnalyticsRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  navigate.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const open = (pair: string) => act(() => root.render(<MarketAnalyticsRoom pair={pair} />));

describe('/trade/analytics/:pair opens the desk on Who’s trading (#14329)', () => {
  it('a spot pair, with the venue door on, goes to its spot desk’s Who’s trading, in place of the address', () => {
    venue.mode = 'on';
    open('BTC-USDC');
    expect(navigate).toHaveBeenCalledWith('/trade/spot/BTC-USDC?open=whos-trading', true);
    expect(host.textContent).toBe('');
  });

  it('a spot pair written with a slash goes to the same desk', () => {
    venue.mode = 'on';
    open('btc/usdc');
    expect(navigate).toHaveBeenCalledWith('/trade/spot/BTC-USDC?open=whos-trading', true);
  });

  it('a perpetual goes to the futures desk’s Who’s trading, as before', () => {
    venue.mode = 'off';
    open('BTC-PERP');
    expect(navigate).toHaveBeenCalledWith('/trade/futures?symbol=BTC-PERP&open=whos-trading', true);
  });

  it('a spot pair with the venue door off keeps the room, and goes nowhere', () => {
    venue.mode = 'off';
    open('BTC-USDC');
    expect(navigate).not.toHaveBeenCalled();
    expect(host.querySelector('h1')?.textContent).toContain('BTC/USDC');
  });

  it('while the door is still being asked, a spot pair goes nowhere yet', () => {
    venue.mode = 'checking';
    open('BTC-USDC');
    expect(navigate).not.toHaveBeenCalled();
  });
});

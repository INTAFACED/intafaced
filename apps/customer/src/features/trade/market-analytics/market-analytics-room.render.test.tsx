// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestResourceProvider, type Resource } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import { MarketAnalyticsRoom } from './MarketAnalyticsRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const venue = { mode: 'on' as 'on' | 'off' | 'checking' };
const LOADING = { status: 'loading' as const };
const reload = () => undefined;
const api = {
  rest: (path: string) => {
    if (path === '/venue/status') {
      if (venue.mode === 'checking') return new Promise(() => undefined);
      return Promise.resolve({
        ok: true,
        data: venue.mode === 'on' ? { enabled: true, available: true, chainId: 84532 } : { enabled: false },
      });
    }
    return new Promise(() => undefined);
  },
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  history.replaceState(null, '', '/trade/analytics/start');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const here = () => location.pathname + location.search;
const open = async (pair: string) => {
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-14329', api }}>
        <TestResourceProvider value={<T,>() => ({ resource: LOADING as Resource<T>, reload })}>
          <MarketAnalyticsRoom pair={pair} />
        </TestResourceProvider>
      </TestSessionProvider>,
    ),
  );
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
};

describe('/trade/analytics/:pair opens the desk on Who’s trading (#14329)', () => {
  it('a spot pair, with the venue door on, goes to its spot desk’s Who’s trading, in place of the address', async () => {
    venue.mode = 'on';
    await open('BTC-USDC');
    expect(here()).toBe('/trade/spot/BTC-USDC?open=whos-trading');
    expect(host.textContent).toBe('');
  });

  it('a spot pair written with a slash goes to the same desk', async () => {
    venue.mode = 'on';
    await open('btc/usdc');
    expect(here()).toBe('/trade/spot/BTC-USDC?open=whos-trading');
  });

  it('a perpetual goes to the futures desk’s Who’s trading, as before', async () => {
    venue.mode = 'off';
    await open('BTC-PERP');
    expect(here()).toBe('/trade/futures?symbol=BTC-PERP&open=whos-trading');
  });

  it('a spot pair with the venue door off keeps the room, and goes nowhere', async () => {
    venue.mode = 'off';
    await open('BTC-USDC');
    expect(here()).toBe('/trade/analytics/start');
    expect(host.querySelector('h1')?.textContent).toContain('BTC/USDC');
  });

  it('while the door is still being asked, a spot pair goes nowhere yet', async () => {
    venue.mode = 'checking';
    await open('BTC-USDC');
    expect(here()).toBe('/trade/analytics/start');
  });
});

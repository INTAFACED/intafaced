// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDefaultPoller, type Poller } from '../../../data/poll';
import { savePreferences } from '../../../shared/preferences';
import { TestSessionProvider } from '../../session';
import { TestVenueProvider } from '../venue/venue.testkit';
import { TradeRoutes } from '../TradeRoutes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DESK_MARKETS = { status: 'ready' as const, data: [], asOf: 0 };
const LOADING = { status: 'loading' as const };
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => (key === 'desk-markets' ? DESK_MARKETS : LOADING),
  })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const venueStatus = { enabled: true, available: false, refusal: { code: 'venue_down', detail: 'TEST venue is down' } };
const api = {
  call: vi.fn(),
  rest: async (path: string): Promise<unknown> =>
    path === '/venue/status' ? { ok: true, data: venueStatus } : { ok: false, reason: 'not_mounted', message: 'unexpected' },
};

beforeEach(() => setDefaultPoller(testPoller));
afterEach(() => setDefaultPoller(null));

const waiting = {
  ...api,
  rest: (path: string): Promise<unknown> => (path === '/venue/status' ? new Promise(() => undefined) : api.rest(path)),
};

async function renderPath(path: string, userId: string | null, using: typeof api = api) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId, api: using }}>
        <TestVenueProvider owner={null}>
          <TradeRoutes path={path} />
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
  const html = host.innerHTML;
  act(() => root.unmount());
  host.remove();
  return html;
}

describe('Trade > Orders', () => {
  // Catches: the desktop orders room drawing nothing to say it is still loading, or showing the spot history instead of the trading records.
  it('with venue trading on, opens the trading records room on the desktop (its skeleton while it loads), never the spot order history', async () => {
    const html = await renderPath('/trade/orders', 'u-1', waiting);
    expect(html).toContain('data-testid="records-room"');
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain('You have no past orders');
    const down = await renderPath('/trade/orders', 'u-1');
    expect(down).toContain('data-testid="records-room"');
    expect(down).toContain('The trading venue isn’t answering');
    expect(down).not.toContain('You have no past orders');
  });

  it('signed out with venue trading on, asks them to sign in, never opens the desk', async () => {
    for (const path of ['/trade/orders', '/trade/orders?product=venue', `/trade/orders/0x${'ab'.repeat(16)}`]) {
      const html = await renderPath(path, null);
      expect(html).toContain('Sign in to see your orders');
      expect(html).not.toContain('data-ghost="chart"');
    }
  });
});

// Catches: the futures fills list repeats Trade history under its own name without leading to it.
it('the futures Trades and executions list says it holds only futures-book fills and links to Trade history', async () => {
  const html = await renderPath('/trade/orders?product=futures&view=executions', 'u-1');
  expect(html).toContain('data-testid="futures-trade-history"');
  expect(html).toContain('href="/money/activity?view=trades"');
  expect(html).toContain('Open Trade history');
  const open = await renderPath('/trade/orders?product=futures&view=open', 'u-1');
  expect(open).not.toContain('futures-trade-history');
});

// Catches: a venue order opens a desk behind the sheet. Hiding only the spot detail would still expose the other order routes.
it('protects every signed-in order route, including the venue sheet and its underlying desk', async () => {
  savePreferences({ hideBalances: true });
  try {
    for (const path of [
      '/trade/orders',
      '/trade/orders?product=venue&view=open',
      '/trade/orders?product=spot',
      '/trade/orders?product=futures',
      '/trade/orders/0x' + 'ab'.repeat(16),
      '/trade/orders/o1',
      '/trade/orders/o1?product=futures',
    ]) {
      const html = await renderPath(path, 'u-1');
      expect(html, path).toContain('Show balances');
      expect(html, path).not.toMatch(/data-ghost="chart"|perps-frame|orders-list|venue-orders-panel/);
    }
  } finally {
    savePreferences({ hideBalances: false });
  }
});

// Catches: an empty execution page contradicts a positive filled quantity only at render time. Both are valid API results.
it.each([
  ['0.00', '0.01', false, 'Nothing has filled.'],
  ['0.01', '0', false, 'Fill details are unavailable.'],
  ['0.004', '0.006', false, 'Fill details are unavailable.'],
  ['0.01', '0', true, 'The fills couldn’t be read.'],
] as const)(
  'distinguishes recorded quantity %s with %s remaining from execution refusal %s',
  async (filled, remaining, refused, expected) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-15T00:00:00Z'));
    const original = api.rest;
    api.rest = async (path) => {
      if (path === '/orders/o1')
        return {
          ok: true,
          data: {
            id: 'o1',
            datetime: '2026-11-14T00:00:00Z',
            timestamp: 1794614400000,
            symbol: 'BTC/USDC',
            side: 'buy',
            price: '42100',
            type: 'limit',
            amount: '0.01',
            filled,
            remaining,
            status: remaining === '0' ? 'closed' : 'open',
            cost: filled === '0.00' ? '0' : filled === '0.004' ? '168.4' : '421',
            average: null,
            trades: [],
          },
        };
      if (path === '/orders/o1/trades' && !refused) return { ok: true, data: [] };
      return original(path);
    };
    try {
      const html = await renderPath('/trade/orders/o1', 'u-1');
      expect(html).toContain(expected);
      if (filled !== '0.00') expect(html).not.toContain('Nothing has filled.');
      if (remaining !== '0') expect(html).toContain('Cancel');
      if (refused) expect(html).toContain('role="alert"');
    } finally {
      api.rest = original;
      vi.useRealTimers();
    }
  },
);

// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDefaultPoller, type Poller } from '../../../data/poll';
import { savePreferences } from '../../../shared/preferences';
import { TestSessionProvider } from '../../session';
import { TestVenueProvider } from '../venue/venue.testkit';
import { TradeRoutes } from '../TradeRoutes';
import { VenueOrdersPanel } from './VenueOrders';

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

// Catches: the order's page says "Waiting" for a stop that has fired, when the venue gave no time or it sold nothing (#16546); every value on the wire is valid, and the simulator always gives a time.
it.each([
  [{ state: 'triggered', triggeredAt: null }, 'open', '0', 'Triggered, time not known', 'Nothing sold, 0.5 ETH still open'],
  [
    { state: 'triggered', triggeredAt: '2026-11-14T00:00:00Z' },
    'canceled',
    '0.2',
    'The mark price reached 1,800 USDC at',
    'Sold 0.2 ETH, 0 ETH still open',
  ],
  [{ state: 'waiting', triggeredAt: null }, 'canceled', '0', 'It never triggered: the order ended before', null],
  [{ state: 'waiting', triggeredAt: null }, 'open', '0', 'Waiting for the mark price to reach 1,800 USDC', null],
] as const)('a venue stop %o that is %s with %s sold says why, and what is still open', async (trigger, status, filled, why, since) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-15T00:00:00Z'));
  const id = `0x${'ab'.repeat(16)}`;
  const asOf = '2026-11-15T00:00:00Z';
  const read = (value: unknown) => async () => ({ ok: true, data: { venueId: 'hyperliquid', asOf, value } });
  const order = {
    venueOrderId: '21',
    venueClientOrderId: id,
    symbol: 'ETH-PERP',
    side: 'sell',
    type: 'market',
    timeInForce: 'GTC',
    price: '1620',
    amount: '0.5',
    filled,
    remaining: status === 'open' ? '0.5' : '0',
    averagePrice: null,
    status,
    locked: '0',
    lockedAsset: 'USDC',
    reduceOnly: true,
    origin: 'stop',
    trigger: { price: '1800', source: 'mark', role: 'stop_loss', failure: null, ...trigger },
  };
  const fill = { fillId: 'f1', venueClientOrderId: id, price: '1790', amount: '0.2', role: 'taker', venueFee: '0', builderFee: '0' };
  const venue = {
    orderByClientId: read(order),
    orderRecord: async () => ({
      ok: true,
      data: { venueName: 'TEST venue', placedAt: asOf, origin: 'stop', amendments: [], builderFee: null },
    }),
    fills: read(filled === '0' ? [] : [{ ...fill, feeAsset: 'USDC', realisedPnl: null, filledAt: asOf }]),
    markets: read([{ symbol: 'ETH-PERP', quoteAsset: 'USDC' }]),
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-1', api }}>
        <TestVenueProvider owner="0x1111111111111111111111111111111111111111" api={venue}>
          <VenueOrdersPanel
            path="/trade/orders?product=venue"
            owner="0x1111111111111111111111111111111111111111"
            status={{ test: true, venue: { displayName: 'TEST venue' } } as never}
            order={id}
          />
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
  const fact = (label: string) =>
    [...host.querySelectorAll('[data-testid="venue-order-row"]')]
      .find((r) => r.querySelector('dt')?.textContent === label)
      ?.querySelector('dd')?.textContent ?? null;
  await vi.waitFor(() => expect(fact('Why it triggered')).toContain(why));
  expect(fact('Since it triggered')).toBe(since);
  // What it sold for comes from its own fills, as this venue gives no average; a stop that sold is never said to have sold nothing.
  expect(fact('Execution price')).toBe(filled === '0' ? 'not known' : '1,790 USDC');
  expect(fact('Slippage')).toContain(filled === '0' ? 'nothing has filled' : 'worse than the trigger price');
  act(() => root.unmount());
  vi.useRealTimers();
});

// Catches: the order detail printing the refusal of a read the exchange's request limit holds, internal call and all, and never
// asking again (#16789); the text is a valid string from another service, so no type, schema or lint sees it.
it.each(['by itself', 'on Refresh'])('an order the request limit holds says so in plain words, and loads %s', async (how) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const id = `0x${'cd'.repeat(16)}`;
  const asOf = '2026-11-15T00:00:00Z';
  const read = (value: unknown) => async () => ({ ok: true, data: { venueId: 'hyperliquid', asOf, value } });
  const heldFor = (call: string) => ({
    ok: false,
    reason: 'unreachable',
    status: 503,
    code: 'trade.venue.venue_down',
    message: `info ${call} not sent: the venue's rate limit holds reads for 10 s more`,
    retryAfterSeconds: 10,
  });
  const order = {
    venueOrderId: '22',
    venueClientOrderId: id,
    symbol: 'ETH-PERP',
    side: 'sell',
    type: 'limit',
    timeInForce: 'GTC',
    price: '1620',
    amount: '0.5',
    filled: '0',
    remaining: '0.5',
    averagePrice: null,
    status: 'open',
    locked: '0',
    lockedAsset: 'USDC',
    reduceOnly: false,
  };
  const ours = { venueName: 'TEST venue', placedAt: asOf, origin: 'user', amendments: [], builderFee: null };
  const orderRecord = vi.fn(async (): Promise<unknown> => ({ ok: true, data: ours }));
  orderRecord.mockResolvedValueOnce(heldFor('historicalOrders'));
  const fills = vi.fn(async (): Promise<unknown> => read([])());
  fills.mockResolvedValueOnce(heldFor('userFillsByTime'));
  const venue = { orderByClientId: read(order), orderRecord, fills, markets: read([]) };
  const host = document.createElement('div');
  const root = createRoot(host);
  const passFakeTime = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const onwards = async () => {
    if (how === 'by itself') return passFakeTime(10_000);
    const refresh = [...host.querySelectorAll('[data-testid="venue-orders-held"] button')].find((b) => b.textContent === 'Refresh');
    act(() => (refresh as HTMLButtonElement).click());
    await passFakeTime(0);
  };
  try {
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ userId: 'u-1', api }}>
          <TestVenueProvider owner="0x1111111111111111111111111111111111111111" api={venue}>
            <VenueOrdersPanel
              path="/trade/orders?product=venue"
              owner="0x1111111111111111111111111111111111111111"
              status={{ test: true, venue: { displayName: 'TEST venue' } } as never}
              order={id}
            />
          </TestVenueProvider>
        </TestSessionProvider>,
      ),
    );
    await passFakeTime(0);
    expect(host.textContent).toContain('The exchange is limiting requests');
    expect(host.textContent).toContain('after a wait of 10 seconds');
    expect(host.textContent).not.toMatch(/not sent|historicalOrders/);
    expect(host.querySelector('[data-testid="venue-order"]')).toBeNull();

    // The order is there once its record is; its fills are still held, and say the same, never that there are none.
    await onwards();
    expect(host.querySelector('[data-testid="venue-order-facts"]')?.textContent).toContain('1,620');
    expect(host.querySelector('[data-testid="venue-order"] [data-testid="venue-orders-held"]')).not.toBeNull();
    expect(host.textContent).not.toMatch(/not sent|userFillsByTime/);

    await onwards();
    expect(host.querySelector('[data-testid="venue-orders-held"]')).toBeNull();
    expect(host.querySelector('[data-testid="venue-order"]')).not.toBeNull();
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});

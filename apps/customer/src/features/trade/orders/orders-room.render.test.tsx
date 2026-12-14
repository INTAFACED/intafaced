// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDefaultPoller, type Poller } from '../../../data/poll';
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
  rest: async (path: string) =>
    path === '/venue/status' ? { ok: true, data: venueStatus } : { ok: false, reason: 'not_mounted', message: 'unexpected' },
};

beforeEach(() => setDefaultPoller(testPoller));
afterEach(() => setDefaultPoller(null));

async function renderPath(path: string, userId: string | null) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId, api }}>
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
  it('with venue trading on, opens the desk (its skeleton while it loads), never the spot order history', async () => {
    const html = await renderPath('/trade/orders', 'u-1');
    expect(html).toContain('data-ghost="chart"');
    expect(html).not.toContain('You have no past orders');
  });

  it('signed out with venue trading on, asks them to sign in, never opens the desk', async () => {
    for (const path of ['/trade/orders', '/trade/orders?product=venue', `/trade/orders/0x${'ab'.repeat(16)}`]) {
      const html = await renderPath(path, null);
      expect(html).toContain('Sign in to see your orders');
      expect(html).not.toContain('data-ghost="chart"');
    }
  });
});

// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { authoredRefusal, type ApiResult } from '../../../../shared/api';
import type { Loadable } from '../../../../data/types';
import type { VenueStatus } from '../../venue-api';

const venueStatus = vi.hoisted(() => vi.fn<(signal?: AbortSignal) => Promise<unknown>>());
const session = vi.hoisted(() => ({
  userId: 'u1' as string | null,
  api: {
    rest: (path: string, _schema: unknown, options: { signal?: AbortSignal } = {}) => {
      if (path === '/venue/status') return venueStatus(options.signal);
      throw new Error(`unexpected ${path}`);
    },
  },
}));
vi.mock('../perps', () => ({ default: () => <div data-testid="perp-desk" /> }));
const LOADING = { status: 'loading' as const };
const testPoller: Poller = {
  source: (() => ({ subscribe: () => () => undefined, getSnapshot: () => LOADING })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};

import FuturesScreen from './index';
import { TestSessionProvider } from '../../../session';

const VENUE_UP: VenueStatus = {
  enabled: true,
  available: true,
  venue: { id: 'test-venue', displayName: 'TEST venue', proofLevel: 'simulator' },
  test: true,
  label: 'TEST',
  chainId: 84532,
  builder: null,
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const flush = () => act(async () => void (await Promise.resolve()));

beforeEach(() => {
  setDefaultPoller(testPoller);
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  venueStatus.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setDefaultPoller(null);
  vi.useRealTimers();
});

describe('/trade/futures while the venue status read keeps failing (#13000)', () => {
  it('shows no house desk past the whole schedule, says it is reconnecting, then opens the new desk with no reload', async () => {
    const transient: ApiResult<VenueStatus> = authoredRefusal('unreachable', { key: 'gatewayUnreachable' }, 503);
    venueStatus.mockResolvedValue(transient);

    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <FuturesScreen path="/trade/futures" search="" params={{}} />
        </TestSessionProvider>,
      ),
    );
    await flush();

    for (let elapsed = 0; elapsed < 150_000; elapsed += 1_000) {
      await act(async () => void vi.advanceTimersByTime(1_000));
      await flush();
      expect(host.querySelector('[data-screen="futures"]')).toBeNull();
    }
    expect(venueStatus.mock.calls.length).toBeGreaterThan(6);
    expect(host.querySelector('[data-testid="perp-desk"]')).toBeNull();
    expect(host.querySelector('[data-venue-reconnecting]')?.textContent).toContain(
      'Reconnecting to the trading service. This opens when it answers.',
    );

    venueStatus.mockResolvedValue({ ok: true, data: VENUE_UP });
    await act(async () => void vi.advanceTimersByTime(15_000));
    await flush();

    expect(host.querySelector('[data-testid="perp-desk"]')).not.toBeNull();
    expect(host.querySelector('[data-screen="futures"]')).toBeNull();
    expect(host.textContent).not.toContain('Reconnecting');
  });
});

describe('/trade/futures for a visitor who is not signed in', () => {
  // Catches: a visitor's whole desk, layout and chart, swapped for another screen by one lost read of the market list, and left on that screen for minutes; each screen is right on its own.
  it('keeps the desk it has while the market list is unread, and before the first list says it is reconnecting and asks again', async () => {
    const asked = vi.fn();
    const listeners = new Set<() => void>();
    let shown: Loadable<never> = { status: 'error', retry: asked };
    const tell = (next: Loadable<never>) => {
      shown = next;
      for (const listener of listeners) listener();
    };
    setDefaultPoller({
      ...testPoller,
      source: () => ({
        subscribe: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
        getSnapshot: () => shown,
      }),
    });
    session.userId = null;
    await act(async () =>
      root.render(
        <TestSessionProvider value={session}>
          <FuturesScreen path="/trade/futures" search="" params={{}} />
        </TestSessionProvider>,
      ),
    );
    expect(host.querySelector('[data-venue-reconnecting]')).not.toBeNull();
    await act(async () => void vi.advanceTimersByTime(10_000));
    expect(asked).toHaveBeenCalledTimes(1);

    await act(async () => tell({ status: 'ready', data: { value: { markets: [] } } as never, asOf: 1 }));
    const desk = host.querySelector('[data-testid="perp-desk"]');
    expect(desk).not.toBeNull();
    await act(async () => tell({ status: 'error', retry: asked }));
    expect(host.querySelector('[data-testid="perp-desk"]')).toBe(desk);
    session.userId = 'u1';
  });
});

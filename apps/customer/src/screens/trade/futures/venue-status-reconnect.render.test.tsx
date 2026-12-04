// @vitest-environment happy-dom
// A signed-in tester whose venue status read fails for longer than the whole retry schedule never sees the house
// futures desk; the screen says it is reconnecting, keeps reading, and opens the new desk when the read answers, with no reload.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import type { VenueStatus } from '../../../features/trade/venue-api';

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
vi.mock('../../../features/session', () => ({ useSession: () => session }));
vi.mock('../../../features/session/session', () => ({ useSession: () => session }));
vi.mock('../perps', () => ({ default: () => <div data-testid="perp-desk" /> }));
vi.mock('./data', async (original) => {
  const real = await original<typeof import('./data')>();
  const loading = () => ({ status: 'loading' });
  const mocked: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(real)) mocked[name] = typeof value === 'function' && name.startsWith('use') ? loading : value;
  return { ...mocked, useFuturesRefresh: () => () => undefined, useRefreshRiskStops: () => () => undefined };
});
vi.mock('../desk/data', () => ({ useBalances: () => ({ status: 'loading' }) }));
vi.mock('../desk/hooks', () => ({ useNow: () => 0 }));

import FuturesScreen from './index';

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
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  venueStatus.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('/trade/futures while the venue status read keeps failing (#13000)', () => {
  it('shows no house desk past the whole schedule, says it is reconnecting, then opens the new desk with no reload', async () => {
    const transient: ApiResult<VenueStatus> = authoredRefusal('unreachable', { key: 'gatewayUnreachable' }, 503);
    venueStatus.mockResolvedValue(transient);

    act(() => root.render(<FuturesScreen path="/trade/futures" search="" params={{}} />));
    await flush();

    // The whole schedule (1 + 2 + 4 + 8 + 15 s = 30 s) and two more minutes of failures.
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

// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

import { NOTIFY_STATUS_FEED } from '@intafaced/contracts/notify-notify-procedures';
import { setDefaultPoller, type Poller } from '../../../data/poll';
import { RiskControl } from './RiskControl';
import { TestSessionProvider } from '../../session';

const world: {
  userId: string | null;
  rest: (path: string, options: { method?: string; query?: Record<string, unknown> }) => Promise<unknown>;
  positions: unknown;
  feed: unknown;
  mode: { mode: string; status?: unknown; retrying?: boolean };
} = {
  userId: 'u1',
  rest: async () => ({ ok: true, data: [] }),
  positions: { status: 'loading' },
  feed: { ok: true },
  mode: { mode: 'off' },
};
const LOADING = { status: 'loading' as const };
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => (key.startsWith('futures-positions') ? world.positions : LOADING),
  })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  setDefaultPoller(testPoller);
  host = document.createElement('div');
  document.body.append(host);
  world.userId = 'u1';
  world.mode = { mode: 'off' };
  world.positions = { status: 'ready', data: [], asOf: Date.parse('2026-10-20T00:00:00Z') };
  world.feed = {
    ok: true,
    data: {
      asOf: '2026-10-20T00:00:00Z',
      components: [],
      incidents: [],
      maintenance: [],
      history: { basis: 'incident_notices_only', days: [] },
    },
  };
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
  setDefaultPoller(null);
});
async function show() {
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <TestSessionProvider
        value={{
          userId: world.userId,
          api: {
            rest: (path: string, _schema: unknown, options: never) => {
              if (path === '/venue/status') {
                if (world.mode.mode === 'checking') return Promise.resolve({ ok: false, reason: 'unreachable', message: 'retrying' });
                if (world.mode.mode === 'on') return Promise.resolve({ ok: true, data: world.mode.status });
                return Promise.resolve({ ok: true, data: { enabled: false } });
              }
              return world.rest(path, options);
            },
            call: (record: { path: string }) => {
              if (record.path === NOTIFY_STATUS_FEED.path) return Promise.resolve(world.feed);
              return Promise.resolve({ ok: false, reason: 'not_mounted', message: 'unexpected' });
            },
          },
        }}
      >
        <RiskControl />
      </TestSessionProvider>,
    ),
  );
}
const flush = () =>
  act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
const button = (text: string) => [...document.body.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(text));

const order = (id: string, symbol: string, status = 'open') => ({ id, symbol, status, recoveryRequired: false });
const open = [order('o1', 'TEST-A/USDT'), order('o2', 'TEST-A/USDT'), order('o3', 'TEST-B/USDT')];
const position = (id: string, symbol: string, side: 'long' | 'short', contracts: string) => ({
  id,
  symbol,
  side,
  contracts,
  status: 'open',
  timestamp: 1,
});

describe('risk control room', () => {
  it('sends a signed-out visitor to sign in and reads nothing', async () => {
    world.userId = null;
    const calls: string[] = [];
    world.rest = async (path) => (calls.push(path), { ok: true, data: [] });
    await show();
    expect(host.textContent).toContain('Sign in to see your exposure');
    expect(host.querySelector('a[href^="/login"]')).not.toBeNull();
    expect(calls).toEqual([]);
  });

  it('shows open orders by market and one cancel-all that sends a single DELETE with no market', async () => {
    const calls: Array<{ path: string; method?: string; query?: Record<string, unknown> }> = [];
    world.rest = async (path, options) => {
      calls.push({ path, method: options?.method, query: options?.query });
      return options?.method === 'DELETE'
        ? { ok: true, data: open.map((entry) => ({ ...entry, status: 'canceled' })) }
        : { ok: true, data: open };
    };
    await show();
    await flush();
    expect(host.textContent).toContain('3 open orders');
    expect(host.textContent).toContain('TEST-A/USDT: 2');
    expect(host.textContent).toContain('TEST-B/USDT: 1');
    await act(async () => button('Cancel all orders')!.click());
    expect(document.body.textContent).toContain('This cancels 3 open orders across all markets');
    await act(async () => button('Cancel all orders')!.click());
    const confirm = [...document.body.querySelectorAll('button')]
      .filter((candidate) => candidate.textContent === 'Cancel all orders')
      .at(-1)!;
    await act(async () => confirm.click());
    await flush();
    const deletes = calls.filter((call) => call.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toMatchObject({ path: '/orders' });
    expect(deletes[0]!.query).toBeUndefined();
    expect(document.body.textContent).toContain('3 orders cancelled.');
  });

  it('keeps cancel-all in reach while an unreachable venue status is retried', async () => {
    world.mode = { mode: 'checking', retrying: true };
    world.rest = async () => ({ ok: true, data: open });
    await show();
    await flush();
    expect(button('Cancel all orders')).toBeDefined();
  });

  it('never sends a second cancel when the answer is lost, and says the result is unknown', async () => {
    const calls: string[] = [];
    world.rest = async (path, options) => {
      calls.push(`${options?.method ?? 'GET'} ${path}`);
      return options?.method === 'DELETE' ? { ok: false, reason: 'uncertain', message: 'lost' } : { ok: true, data: open };
    };
    await show();
    await flush();
    await act(async () => button('Cancel all orders')!.click());
    const confirm = [...document.body.querySelectorAll('button')]
      .filter((candidate) => candidate.textContent === 'Cancel all orders')
      .at(-1)!;
    await act(async () => confirm.click());
    await flush();
    expect(calls.filter((call) => call.startsWith('DELETE'))).toHaveLength(1);
    expect(document.body.textContent).toContain('We could not confirm the result. Nothing was sent again.');
    expect(calls.filter((call) => call.startsWith('GET')).length).toBeGreaterThanOrEqual(2);
  });

  it('lists live positions to select and opens the reduce-only close for the chosen ones only', async () => {
    world.rest = async () => ({ ok: true, data: [] });
    world.positions = {
      status: 'ready',
      asOf: TEST_NOW_MS,
      data: [position('p1', 'TEST-PERP-A', 'long', '2'), position('p2', 'TEST-PERP-B', 'short', '5')],
    };
    await show();
    await flush();
    expect(host.textContent).toContain('2 open positions');
    expect(host.textContent).toContain('TEST-PERP-A · long · 2');
    expect(host.textContent).toContain('Select at least one position to close.');
    expect((button('Close selected positions') as HTMLButtonElement).disabled).toBe(true);
    const [first] = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    await act(async () => first!.click());
    expect(host.textContent).toContain('1 selected');
    await act(async () => button('Close selected positions')!.click());
    expect(document.body.textContent).toContain('1 position will be closed');
    expect(document.body.textContent).toContain('TEST-PERP-A Long');
    expect(button('Close 1 position')).toBeDefined();
  });

  it('says futures are off rather than showing zero positions', async () => {
    world.rest = async () => ({ ok: true, data: [] });
    world.positions = { status: 'refused', code: 'trade.futures_disabled' };
    await show();
    await flush();
    expect(host.textContent).toContain('Futures are switched off');
    expect(host.textContent).not.toContain('You have no open positions.');
  });

  it('shows an unreadable status feed as unknown with its code, never as all clear', async () => {
    world.rest = async () => ({ ok: true, data: [] });
    world.feed = { ok: false, reason: 'unreachable', message: 'offline' };
    await show();
    await flush();
    expect(host.textContent).toContain('This is not an all-clear.');
    expect(host.textContent).toContain('risk.incident_feed_unset');
    expect(host.textContent).not.toContain('The status feed lists no open incident.');
  });
});

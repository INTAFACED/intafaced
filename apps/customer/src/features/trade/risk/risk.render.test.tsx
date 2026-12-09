// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

// Each test chooses who is signed in and what the reads and the one write answer.
const world = vi.hoisted(() => ({
  userId: 'u1' as string | null,
  rest: undefined as unknown as (path: string, options: { method?: string; query?: Record<string, unknown> }) => Promise<unknown>,
  positions: { status: 'loading' } as unknown,
  feed: { ok: true } as unknown,
  mode: { mode: 'off' } as unknown,
}));
vi.mock('../../session/session', () => ({
  useSession: () => ({
    userId: world.userId,
    api: { rest: (path: string, _schema: unknown, options: never) => world.rest(path, options) },
  }),
}));
// The user-venue door is off unless a test says otherwise: the room reads our own book (the venue room is J-home-ia-12's, in the running app).
vi.mock('../use-venue-mode', () => ({ useVenueMode: () => world.mode }));
vi.mock('../../../data/hooks', () => ({ useDataEnv: () => ({ poller: { recordExternalRequest: () => undefined } }) }));
vi.mock('../screen/futures/data', async (original) => {
  const real = await original<typeof import('../screen/futures/data')>();
  return { ...real, useOpenPositions: () => world.positions };
});
vi.mock('../../../shared/notify-reads', async (original) => {
  const real = await original<typeof import('../../../shared/notify-reads')>();
  return { ...real, readStatusFeed: async () => world.feed };
});

import { RiskControl } from './RiskControl';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  world.userId = 'u1';
  world.mode = { mode: 'off' };
  world.positions = { status: 'ready', data: [], asOf: Date.now() };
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
});
async function show() {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<RiskControl />));
}
const wait = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const button = (text: string) => [...document.body.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(text));

// TEST orders in two markets.
const order = (id: string, symbol: string, status = 'open') => ({ id, symbol, status, recoveryRequired: false });
const open = [order('o1', 'TEST-A/USDT'), order('o2', 'TEST-A/USDT'), order('o3', 'TEST-B/USDT')];

describe('risk control room', () => {
  it('keeps cancel-all in reach while an unreachable venue status is retried', async () => {
    world.mode = { mode: 'checking', retrying: true };
    world.rest = async () => ({ ok: true, data: open });
    await show();
    await wait();
    expect(button('Cancel all orders')).toBeDefined();
  });
});

import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const reads = vi.hoisted(() => ({ alerts: { status: 'loading' } as unknown, triggers: { status: 'loading' } as unknown }));
vi.mock('./use-alerts', () => ({
  useAlerts: () => ({ state: reads.alerts, reload: () => undefined }),
  useAlertMarkets: () => ({
    status: 'ready',
    markets: [{ id: 'm1', symbol: 'BTC/USDT', label: 'BTC/USDT', quote: 'USDT', tickSize: '0.01' }],
    tradable: [{ id: 'm1', symbol: 'BTC/USDT', label: 'BTC/USDT', quote: 'USDT', tickSize: '0.01' }],
  }),
}));
vi.mock('./use-triggers', () => ({ useTriggers: () => ({ state: reads.triggers, reload: () => undefined }) }));
vi.mock('../../features/session/session', async (original) => {
  const real = await original<typeof import('../../features/session/session')>();
  return { ...real, useSession: () => ({ ...real.useSession(), mode: 'Personal', userId: 'u1' }) };
});

import { SessionProvider } from '../../features/session/session';
import AlertsPage from './AlertsPage';
import type { PriceAlert } from './notify-api';

const render = () =>
  renderToString(
    <SessionProvider>
      <AlertsPage />
    </SessionProvider>,
  );
const ready = (items: PriceAlert[]) => ({
  status: 'ready',
  items,
  evaluation: { markSource: 'live', canFire: true, code: null },
});

beforeEach(() => {
  reads.alerts = { status: 'loading' };
  reads.triggers = { status: 'loading' };
});

describe('trigger history on the page', () => {
  it('says plainly when the platform has not set how long history is kept, and when nothing has triggered', () => {
    reads.alerts = ready([]);
    reads.triggers = { status: 'off' };
    expect(render()).toContain('Trigger history is not switched on');
    reads.triggers = { status: 'ready', page: { retentionDays: 30, items: [] } };
    expect(render()).toContain('Nothing has triggered');
  });
});

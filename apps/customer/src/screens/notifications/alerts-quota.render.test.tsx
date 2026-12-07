import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const reads = vi.hoisted(() => ({ quota: { status: 'loading' } as unknown }));
vi.mock('./use-alerts', () => ({
  useAlerts: () => ({
    state: { status: 'ready', items: [], evaluation: { markSource: 'live', canFire: true, code: null } },
    reload: () => undefined,
  }),
  useAlertMarkets: () => ({
    status: 'ready',
    markets: [{ id: 'm1', symbol: 'BTC/USDT', label: 'BTC/USDT', quote: 'USDT', tickSize: '0.01' }],
    tradable: [{ id: 'm1', symbol: 'BTC/USDT', label: 'BTC/USDT', quote: 'USDT', tickSize: '0.01' }],
  }),
}));
vi.mock('./use-quota', () => ({ useAlertQuota: () => ({ state: reads.quota, reload: () => undefined }) }));
vi.mock('../../features/session/session', async (original) => {
  const real = await original<typeof import('../../features/session/session')>();
  return { ...real, useSession: () => ({ ...real.useSession(), mode: 'Personal', userId: 'u1' }) };
});

import { SessionProvider } from '../../features/session/session';
import AlertsPage from './AlertsPage';

const render = () =>
  renderToString(
    <SessionProvider>
      <AlertsPage />
    </SessionProvider>,
  );

beforeEach(() => {
  reads.quota = { status: 'loading' };
});

describe('alert quota on the page', () => {
  it('blocks nothing and shows no count when the quota could not be read', () => {
    reads.quota = { status: 'failed' };
    const page = render();
    expect(page).not.toContain('data-testid="alerts-quota"');
    expect(page).not.toContain('Switched off: you are at your limit');
  });
});

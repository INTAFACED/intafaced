import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const reads = vi.hoisted(() => ({
  alerts: { status: 'loading' } as unknown,
  markets: { status: 'loading' } as unknown,
  mode: 'Personal' as 'Personal' | 'Business',
}));
vi.mock('./use-alerts', () => ({
  useAlerts: () => ({ state: reads.alerts, reload: () => undefined }),
  useAlertMarkets: () => reads.markets,
}));
vi.mock('../../session/session', async (original) => {
  const real = await original<typeof import('../../session')>();
  return { ...real, useSession: () => ({ ...real.useSession(), mode: reads.mode, userId: 'u1' }) };
});

import { SessionProvider } from '../../session';
import NotificationsScreen from './index';
import type { PriceAlert } from './notify-api';

const render = () =>
  renderToString(
    <SessionProvider>
      <NotificationsScreen path="/notifications" search="?view=alerts" params={{}} />
    </SessionProvider>,
  );
const ready = (items: PriceAlert[], canFire = false) => ({
  status: 'ready',
  items,
  evaluation: canFire
    ? { markSource: 'live', canFire: true, code: null }
    : { markSource: 'dark', canFire: false, code: 'alert.price_unavailable' },
});
const markets = {
  status: 'ready',
  markets: [{ id: 'm1', symbol: 'BTC/USDT', label: 'BTC/USDT', quote: 'USDT', tickSize: '0.01' }],
  tradable: [{ id: 'm1', symbol: 'BTC/USDT', label: 'BTC/USDT', quote: 'USDT', tickSize: '0.01' }],
};
const buttons = (page: string) => page.match(/<button\b[^>]*>/g) ?? [];
const switchedOff = (tag: string) => /\sdisabled(=|\s|>)/.test(tag);

beforeEach(() => {
  reads.alerts = { status: 'loading' };
  reads.markets = { status: 'loading' };
  reads.mode = 'Personal';
});

describe('price alerts page', () => {



  it('states that nothing can trigger yet instead of promising delivery', () => {
    reads.markets = markets;
    reads.alerts = ready([]);
    const page = render();
    expect(page).toContain('Price checks are not connected on this platform.');
    expect(page).toContain('No alerts yet');
    expect(page).toContain('data-testid="alerts-form"');
    expect(
      buttons(page)
        .filter((tag) => tag.includes('type="submit"'))
        .some(switchedOff),
    ).toBe(false);
  });



  it('says why when no market list is available', () => {
    reads.markets = { status: 'failed' };
    reads.alerts = ready([]);
    expect(render()).toContain('Switched off: the list of markets could not be loaded.');
    reads.markets = { status: 'ready', markets: [], tradable: [] };
    expect(render()).toContain('Switched off: there are no markets to watch.');
  });



});

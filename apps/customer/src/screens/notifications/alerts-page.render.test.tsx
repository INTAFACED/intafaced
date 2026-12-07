import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

// Each test chooses what the two reads answered.
const reads = vi.hoisted(() => ({
  alerts: { status: 'loading' } as unknown,
  markets: { status: 'loading' } as unknown,
  mode: 'Personal' as 'Personal' | 'Business',
}));
vi.mock('./use-alerts', () => ({
  useAlerts: () => ({ state: reads.alerts, reload: () => undefined }),
  useAlertMarkets: () => reads.markets,
}));
vi.mock('../../features/session/session', async (original) => {
  const real = await original<typeof import('../../features/session/session')>();
  return { ...real, useSession: () => ({ ...real.useSession(), mode: reads.mode, userId: 'u1' }) };
});

import { SessionProvider } from '../../features/session/session';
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
// The kit puts "data-disabled:" in every button's class list, so look for the attribute itself.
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
    // With markets and alerts loaded the form is usable.
    expect(
      buttons(page)
        .filter((tag) => tag.includes('type="submit"'))
        .some(switchedOff),
    ).toBe(false);
  });

  it('says price checks are connected when they are', () => {
    reads.markets = markets;
    reads.alerts = ready([], true);
    expect(render()).toContain('Price checks are connected.');
  });

  it('says the list could not be loaded, and does not enable saving', () => {
    reads.markets = markets;
    reads.alerts = { status: 'failed', failure: { ok: false, reason: 'unreachable', message: 'x' } };
    const page = render();
    expect(page).toContain('We could not load your alerts.');
    expect(page).toContain('Switched off: your alerts could not be loaded');
    expect(
      buttons(page)
        .filter((tag) => tag.includes('type="submit"'))
        .every(switchedOff),
    ).toBe(true);
    expect(page).not.toContain('No alerts yet');
  });

  it('leaves a company account with a plain note, not a form', () => {
    reads.mode = 'Business';
    const page = render();
    expect(page).toContain('Price alerts belong to your personal account.');
    expect(page).not.toContain('data-testid="alerts-form"');
  });
});

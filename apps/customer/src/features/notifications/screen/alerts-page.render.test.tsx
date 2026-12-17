import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { TestResourceProvider, type ResourceOverride } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import NotificationsScreen from './index';
import type { PriceAlert } from './notify-api';

const reads = {
  alerts: { status: 'loading' } as unknown,
  markets: { status: 'loading' } as unknown,
  mode: 'Personal' as 'Personal' | 'Business',
};
const sessionApi = { rest: () => new Promise(() => undefined), call: () => new Promise(() => undefined) };
const resourceOverride: ResourceOverride = ((_load: unknown, key: string) => {
  const reload = () => undefined;
  if (key.startsWith('notify-alert-markets:')) {
    const m = reads.markets as { status: string; markets?: Array<{ id: string; symbol: string; quote: string; tickSize: string }> };
    if (m.status === 'failed')
      return { resource: { status: 'failed', failure: { ok: false, reason: 'unreachable', message: 'failed' } }, reload };
    if (m.status === 'ready') {
      const rows = (m.markets ?? []).map((x) => ({
        id: x.id,
        symbol: x.symbol,
        base: x.symbol.split('/')[0]!,
        quote: x.quote,
        spot: true,
        paper: false,
        orderable: true,
        precision: { price: x.tickSize },
      }));
      return { resource: { status: 'ready', data: rows }, reload };
    }
    return { resource: { status: 'loading' }, reload };
  }
  if (key.startsWith('notify-alerts:')) {
    const a = reads.alerts as { status: string; items?: PriceAlert[]; evaluation?: unknown };
    return {
      resource: a.status === 'ready' ? { status: 'ready', data: { items: a.items, evaluation: a.evaluation } } : { status: 'loading' },
      reload,
    };
  }
  return { resource: { status: 'loading' }, reload };
}) as ResourceOverride;

const render = () =>
  renderToString(
    <TestSessionProvider value={{ mode: reads.mode, userId: 'u1', api: sessionApi }}>
      <TestResourceProvider value={resourceOverride}>
        <NotificationsScreen path="/notifications" search="?view=alerts" params={{}} />
      </TestResourceProvider>
    </TestSessionProvider>,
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

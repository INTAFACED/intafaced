import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import type { ApiClient } from '../../shared/api';
import { SessionProvider } from '../session';
import { DevelopersRoutes } from './DevelopersRoutes';
import { readServerClock } from '../../shared/server-clock';
import { docsCopy } from './developers-docs-copy';
import { withinWindow } from './developers-reference';
import { policyView, streamHostsView } from './developers-streams';

const html = (path: string) =>
  renderToString(
    <SessionProvider>
      <DevelopersRoutes path={path} />
    </SessionProvider>,
  );

describe('developer docs pages', () => {
  it('the permission table has a row per key scope, with POST /api/v1/orders under trade:write', () => {
    const page = html('/developers/permissions');
    expect(page).toContain('aria-label="Permissions and endpoints"');
    const write = page.slice(page.indexOf('data-scope="trade:write"'), page.indexOf('data-scope="admin:read"'));
    expect(write).toContain('POST /api/v1/orders');
    expect(write).not.toContain('GET /api/v1/');
    // admin:read is never offered to a key: its row says so and holds the staff routes no key can call.
    const staff = page.slice(page.indexOf('data-scope="admin:read"'), page.indexOf('data-scope="trade:withdraw"'));
    expect(staff).toContain('data-never-on-key=""');
    expect(staff).toContain('Never on a key: only a staff session holds it');
    expect(staff).toContain('GET /api/v1/admin/orders/open');
    const read = page.slice(page.indexOf('data-scope="trade:read"'), page.indexOf('data-scope="trade:write"'));
    expect(read).not.toContain('/api/v1/admin/');
  });
  it('data terms reads the published terms before it draws a product', () => {
    const page = html('/developers/data-terms');
    expect(page).toContain('Market data products and their terms');
    expect(page).not.toContain('data-terms-state=');
  });
});

describe('the clock check', () => {
  const api = (answer: unknown, ok = true) =>
    ({
      rest: vi.fn(async () => (ok ? { ok: true, data: answer } : { ok: false, reason: 'unreachable', message: 'x' })),
    }) as unknown as ApiClient;
  it('takes the offset at the middle of the round trip', async () => {
    const times = [1_000, 1_040];
    const result = await readServerClock(api({ serverTime: 1_520 }), { now: () => times.shift()! });
    expect(result).toEqual({ ok: true, data: { offsetMs: 500, roundTripMs: 40 } });
  });
  it('fails without an offset when the server time cannot be read', async () => {
    expect((await readServerClock(api(null, false))).ok).toBe(false);
  });
  // A TEST window: the live one is the owner's, read from identity's published policy.
  const WINDOW = 90;
  it('is within the window up to the signing window, either way, and outside past it', () => {
    const edge = WINDOW * 1000;
    expect(withinWindow(edge, 0, WINDOW)).toBe(true);
    expect(withinWindow(-edge, 0, WINDOW)).toBe(true);
    expect(withinWindow(edge + 1, 0, WINDOW)).toBe(false);
  });
  it('counts half the round trip against the window: a reading near its edge is not called within', () => {
    const edge = WINDOW * 1000;
    expect(withinWindow(edge - 200, 800, WINDOW)).toBe(false);
    expect(withinWindow(-(edge - 400), 800, WINDOW)).toBe(true);
  });
});

describe('the WebSocket streams page', () => {
  it('writes wss:// before each published host, reads a blank host as unset, and only the unset code as "not set"', () => {
    const view = streamHostsView({
      status: 'ready',
      data: {
        endpoints: [
          { endpoint: 'public', role: 'primary', host: 'stream.example.test' },
          { endpoint: 'public', role: 'failover', host: null },
        ],
      },
    });
    expect(view.kind).toBe('table');
    if (view.kind !== 'table') return;
    expect(view.host('public', 'primary')).toEqual({ state: 'set', url: 'wss://stream.example.test' });
    expect(view.host('public', 'failover')).toEqual({ state: 'unset' });
    expect(view.host('business', 'primary')).toEqual({ state: 'unset' });
    const unset = streamHostsView({ status: 'failed', code: 'trade.developer_stream_hosts_unset' });
    expect(unset.kind === 'table' && unset.unsetCode).toBe('trade.developer_stream_hosts_unset');
    expect(streamHostsView({ status: 'failed', code: 'something_else' }).kind).toBe('failed');
    expect(streamHostsView({ status: 'failed' }).kind).toBe('failed');
  });
  it('shows the per-address cap and ban as published, and says no address is banned while the ban time is blank', async () => {
    expect(policyView({ status: 'ready', data: {} })).toEqual({ kind: 'unpublished' });
    const perIp = { maxConnections: 3, stormsBeforeBan: 2, banSeconds: null, ban: 'unset' as const };
    expect(policyView({ status: 'ready', data: { perIp } })).toEqual({ kind: 'published', perIp });
    const t = docsCopy.forLocale('en').t;
    expect(t('wsBanUnset')).toBe('No ban time is set, so no address is banned.');
    expect(t('wsCap', { n: 3 })).toContain('At most 3 open connections');
  });
});

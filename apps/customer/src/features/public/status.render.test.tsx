import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Loadable } from '../../data/types';
import type { MaintenanceWindow, MarketMode, PublishedPostmortem, StatusPage as StatusPageRead } from './status';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

let load: Loadable<MarketMode[]> = { status: 'loading' };
let maintenanceLoad: Loadable<MaintenanceWindow[]> = { status: 'loading' };
let pageLoad: Loadable<StatusPageRead> = { status: 'loading' };
let postmortemLoad: Loadable<PublishedPostmortem[]> = { status: 'loading' };
vi.mock('../../data/hooks', () => ({
  useDataEnv: () => ({ poller: { source: (key: string) => ({ key }) }, api: {}, userId: null }),
  useSource: (source: { key: string }) =>
    source.key === 'venue-market-states'
      ? { status: 'refused', code: 'trade.user_venue_off' }
      : source.key === 'public-status-maintenance'
        ? maintenanceLoad
        : source.key === 'public-status-page'
          ? pageLoad
          : source.key === 'public-status-postmortems'
            ? postmortemLoad
            : load,
}));

import { StatusRoom as StatusPage } from './status-room/StatusRoom';

describe('/status', () => {
  it('says each reported mode and what it does to orders', () => {
    load = {
      status: 'ready',
      asOf: 1,
      data: [
        { symbol: 'BTC/USDT', state: 'CANCEL_ONLY', reasonCode: null, observedAt: '2026-11-06T07:30:12.000Z' },
        { symbol: 'ETH/USDT', state: null, reasonCode: null, observedAt: null },
      ],
    };
    const html = renderToString(<StatusPage />);
    expect(html).toContain('As of 2026-11-06 07:30 UTC');
    expect(html).toContain('Cancel-only');
    expect(html).toContain('New orders are refused');
    expect(html).toContain('Not reported');
    expect(html).not.toContain('>Open<');
  });
  it('labels each mode cell with its column, so on a phone each market stacks as labelled rows, never a squeezed three-column table (#11454)', () => {
    load = {
      status: 'ready',
      asOf: 1,
      data: [{ symbol: 'BTC/USDT', state: null, reasonCode: null, observedAt: null }],
    };
    const html = renderToString(<StatusPage />);
    const row = html.slice(html.indexOf('data-testid="status-mode-BTC/USDT"'));
    const cells = [...row.slice(0, row.indexOf('</tr>')).matchAll(/<td([^>]*)>/g)].map((hit) => hit[1]);
    expect(cells).toEqual([' data-label="Market"', ' data-label="Mode"', ' data-label="What it means"']);
  });
  it("names a market's maintenance window on its row, with a blank end as End time not set (J-cex-spot-14 #5)", () => {
    load = {
      status: 'ready',
      asOf: 1,
      data: [
        {
          symbol: 'BTC/USDC',
          state: 'OPEN',
          reasonCode: null,
          observedAt: '2026-11-06T09:00:00.000Z',
          maintenance: { status: 'scheduled', startsAt: Date.parse('2026-11-06T10:00:00.000Z'), endsAt: null },
        },
        { symbol: 'ETH/USDC', state: 'OPEN', reasonCode: null, observedAt: '2026-11-06T09:00:00.000Z', maintenance: null },
      ],
    };
    const html = renderToString(<StatusPage />);
    expect(html).toContain('Maintenance<!-- --> <!-- -->2026-11-06 10:00 UTC<!-- --> <!-- -->to<!-- --> <!-- -->End time not set');
    expect(html).toContain('data-testid="status-maintenance-BTC/USDC"');
    expect(html).not.toContain('data-testid="status-maintenance-ETH/USDC"');
  });
});


const row = (over: Partial<StatusPageRead['components'][number]>): StatusPageRead['components'][number] => ({
  id: 'trading',
  name: 'Trading',
  group: null,
  source: null,
  state: 'no_data',
  basis: 'no_reading',
  reading: null,
  incidentId: null,
  uptime: [
    { date: '2026-10-21', state: null },
    { date: '2026-10-22', state: null },
    { date: '2026-10-23', state: null },
  ],
  ...over,
});


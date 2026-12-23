import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setDefaultPoller, type Poller } from '../../data/poll';
import type { Loadable } from '../../data/types';
import { TestSessionProvider } from '../session';
import type { MaintenanceWindow, MarketMode, PublishedPostmortem, StatusPage as StatusPageRead } from './status';
import { StatusRoom } from './status-room/StatusRoom';

let load: Loadable<MarketMode[]> = { status: 'loading' };
let maintenanceLoad: Loadable<MaintenanceWindow[]> = { status: 'loading' };
let pageLoad: Loadable<StatusPageRead> = { status: 'loading' };
let postmortemLoad: Loadable<PublishedPostmortem[]> = { status: 'loading' };
const noticesLoad: Loadable<unknown[]> = { status: 'loading' };

const snapshotFor = (key: string): Loadable<unknown> =>
  key === 'venue-market-states'
    ? { status: 'refused', code: 'trade.user_venue_off' }
    : key === 'public-status-maintenance'
      ? maintenanceLoad
      : key === 'public-status-page'
        ? pageLoad
        : key === 'public-status-postmortems'
          ? postmortemLoad
          : key === 'public-status-notices'
            ? noticesLoad
            : load;

const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => snapshotFor(key),
  })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};

beforeEach(() => setDefaultPoller(testPoller));
afterEach(() => setDefaultPoller(null));

function StatusPage() {
  return (
    <TestSessionProvider value={{ userId: null, api: {} }}>
      <StatusRoom />
    </TestSessionProvider>
  );
}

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
  it('draws each market as one row with its mode and what it means, so on a phone it stacks, never a squeezed three-column table (#11454)', () => {
    load = {
      status: 'ready',
      asOf: 1,
      data: [{ symbol: 'BTC/USDT', state: null, reasonCode: null, observedAt: null }],
    };
    const html = renderToString(<StatusPage />);
    expect(html).not.toContain('<table');
    const row = html.slice(html.indexOf('data-testid="status-mode-BTC/USDT"'));
    const one = row.slice(0, row.indexOf('</li>'));
    expect(one).toContain('class="app-row__name">BTC/USDT<');
    expect(one).toContain('The service gave no mode for this market, so none is shown.');
    expect(one).toContain('Not reported');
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
  it('a failed read says so and never reads as all open', () => {
    load = { status: 'error', retry: () => undefined };
    const html = renderToString(<StatusPage />);
    expect(html).toContain('Couldn’t load market modes');
    expect(html).not.toContain('Cancel-only');
  });
  it('lists published maintenance windows and keeps an unset time unset', () => {
    maintenanceLoad = {
      status: 'ready',
      asOf: 1,
      data: [{ id: 'm1', title: 'Matching upgrade', components: ['api'], startsAt: '2026-11-01T02:00:00Z', endsAt: null }],
    };
    const html = renderToString(<StatusPage />);
    expect(html).toContain('Matching upgrade');
    expect(html).toContain('2026-11-01 02:00 UTC');
    expect(html).toContain('to<!-- --> <!-- -->End time not set');
  });
  it('says no window is published when the feed lists none, and a failed read says so', () => {
    maintenanceLoad = { status: 'ready', asOf: 1, data: [] };
    expect(renderToString(<StatusPage />)).toContain('No maintenance window has been published');
    maintenanceLoad = { status: 'error', retry: () => undefined };
    const html = renderToString(<StatusPage />);
    expect(html).toContain('Couldn’t load the maintenance schedule');
    expect(html).not.toContain('No maintenance window has been published');
  });
});

const page = (over: Partial<StatusPageRead>): StatusPageRead => ({
  asOf: '2026-10-23T12:00:00.000Z',
  revision: 1,
  settings: { componentCap: 5, stalenessSeconds: 600, uptimeDays: 3, challengeBits: null, subscribeRatePerHour: null },
  overall: 'none_defined',
  components: [],
  incidents: [],
  ...over,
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

describe('/status components', () => {
  // Catches: Status telling a customer about settings that aren't made, or offering a badge of nothing (#16622); only the page read decides it, so types and lint miss it.
  it('with no component defined leaves the measured parts out and shows no overall banner', () => {
    pageLoad = {
      status: 'ready',
      asOf: 1,
      data: page({
        settings: { componentCap: null, stalenessSeconds: null, uptimeDays: null, challengeBits: null, subscribeRatePerHour: null },
      }),
    };
    const html = renderToString(<StatusPage />);
    expect(html).toContain('Trading modes');
    expect(html).not.toContain('Components');
    expect(html).not.toContain('Badge');
    expect(html).not.toMatch(/\bnot set\b|\bare set\b|measured/i);
    expect(html).not.toContain('data-testid="status-overall"');
    expect(html).not.toContain('operational');
  });
  it('shows No data for a component with no reading and never an operational top level', async () => {
    pageLoad = {
      status: 'ready',
      asOf: 1,
      data: page({
        overall: 'no_data',
        components: [
          row({
            id: 'a',
            name: 'Alpha',
            state: 'operational',
            basis: 'reading',
            reading: { state: 'operational', observedAt: '2026-10-23T11:59:00.000Z', source: 'TEST probe' },
            uptime: [
              { date: '2026-10-21', state: 'operational' },
              { date: '2026-10-22', state: 'degraded' },
              { date: '2026-10-23', state: 'operational' },
            ],
          }),
          row({ id: 'b', name: 'Beta' }),
        ],
      }),
    };
    const html = renderToString(<StatusPage />);
    expect(html).toContain('Not every component has a current reading');
    expect(html).toContain('No data');
    expect(html).not.toContain('Everything is working');
    expect(html).not.toMatch(/\d+(\.\d+)?\s?%/);
    expect(html.match(/data-state="empty"/g)).toHaveLength(3);
    const said = html.replace(/<!-- -->/g, '');
    expect(said).toContain('2 of 3 days up');
    expect(said).toContain('<dt>Up, 3 days</dt><dd class="app-num">2 of 3 days</dd>');
    const { ComponentDetail } = await import('./status-room/StatusComponents');
    const alpha = renderToString(
      <ComponentDetail
        row={row({ basis: 'reading', reading: { state: 'operational', observedAt: '2026-10-23T11:59:00.000Z', source: 'TEST probe' } })}
        uptimeDays={3}
      />,
    );
    expect(alpha.replace(/<!-- -->/g, '')).toContain('Reading from TEST probe at 2026-10-23 11:59 UTC');
  });
  it('without an uptime window draws no strip and no uptime figure', () => {
    pageLoad = {
      status: 'ready',
      asOf: 1,
      data: page({
        overall: 'no_data',
        settings: { componentCap: 5, stalenessSeconds: 600, uptimeDays: null, challengeBits: null, subscribeRatePerHour: null },
        components: [row({ uptime: [] })],
      }),
    };
    const html = renderToString(<StatusPage />);
    expect(html).toContain('status-component-trading');
    expect(html).not.toMatch(/not set|days up/i);
    expect(html).not.toContain('status-uptime-trading');
  });
  it('shows an incident with its timeline, newest first, and the affected component by name', async () => {
    pageLoad = {
      status: 'ready',
      asOf: 1,
      data: page({
        overall: 'partial_outage',
        components: [row({ state: 'partial_outage', basis: 'incident', incidentId: 'i1' })],
        incidents: [
          {
            id: 'i1',
            title: 'Slow fills',
            impact: 'major',
            components: ['trading'],
            openedAt: '2026-10-23T11:00:00.000Z',
            resolvedAt: null,
            updates: [
              { id: 'u1', body: 'Investigating', impact: 'major', publishedAt: '2026-10-23T11:00:00.000Z', resolves: false },
              { id: 'u2', body: 'Fix deployed', impact: null, publishedAt: '2026-10-23T11:30:00.000Z', resolves: false },
            ],
          },
        ],
      }),
    };
    const html = renderToString(<StatusPage />);
    expect(html).toContain('Partial outage');
    expect(html.replace(/<!-- -->/g, '')).toContain('Affects: Trading');
    const { ComponentDetail } = await import('./status-room/StatusComponents');
    expect(
      renderToString(<ComponentDetail row={row({ state: 'partial_outage', basis: 'incident', incidentId: 'i1' })} uptimeDays={3} />),
    ).toContain('From a published incident');
    expect(html.indexOf('Fix deployed')).toBeLessThan(html.indexOf('Investigating'));
  });
  it('shows a published postmortem under its resolved incident, and says so when postmortems cannot be read', () => {
    const resolved = {
      id: 'i2',
      title: 'Deposits delayed',
      impact: 'minor' as const,
      components: ['trading'],
      openedAt: '2026-10-23T09:00:00.000Z',
      resolvedAt: '2026-10-23T10:00:00.000Z',
      updates: [{ id: 'u3', body: 'Resolved', impact: null, publishedAt: '2026-10-23T10:00:00.000Z', resolves: true }],
    };
    pageLoad = {
      status: 'ready',
      asOf: 1,
      data: page({ overall: 'operational', components: [row({ state: 'operational' })], incidents: [resolved] }),
    };
    postmortemLoad = {
      status: 'ready',
      asOf: 1,
      data: [
        { incidentId: 'i2', body: 'TEST a queue backed up; we added an alert.', version: 1, publishedAt: '2026-10-23T11:00:00.000Z' },
        { incidentId: 'other', body: 'TEST not this one', version: 1, publishedAt: '2026-10-23T11:00:00.000Z' },
      ],
    };
    let html = renderToString(<StatusPage />).replace(/<!-- -->/g, '');
    expect(html).toContain('data-testid="status-postmortem-i2"');
    expect(html).toContain('TEST a queue backed up; we added an alert.');
    expect(html).toContain('Published 2026-10-23 11:00 UTC');
    expect(html).not.toContain('TEST not this one');
    postmortemLoad = { status: 'error', retry: () => undefined };
    html = renderToString(<StatusPage />);
    expect(html).toContain('Couldn’t load postmortems');
    expect(html).not.toContain('status-postmortem-i2');
    expect(html).toContain('Deposits delayed');
    pageLoad = {
      status: 'ready',
      asOf: 1,
      data: page({ overall: 'operational', components: [row({ state: 'operational' })], incidents: [{ ...resolved, resolvedAt: null }] }),
    };
    expect(renderToString(<StatusPage />)).not.toContain('Couldn’t load postmortems');
    postmortemLoad = { status: 'loading' };
  });
  it('a failed read says so and never reads as all working', () => {
    pageLoad = { status: 'error', retry: () => undefined };
    const html = renderToString(<StatusPage />);
    expect(html).toContain('Couldn’t load component status');
  });
});

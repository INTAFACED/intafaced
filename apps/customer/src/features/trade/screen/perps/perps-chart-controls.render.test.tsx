// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../venue-api';
import type { ChartLayers } from '../futures/VenueFuturesDesk';
import { DeskViewProvider } from '../futures/desk-view';
import { PerpsChart } from './PerpsChart';
import { DeskSettingsProvider } from './desk-settings';
import type { VenueMarketsRead } from '../../../charts';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import type { Resource } from '../../../../shared/resource';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const AS_OF = '2026-12-01T08:00:00.000Z';
const DAY_START = '2026-12-01T00:00:00.000Z';
const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '0.1',
  lotSize: '0.01',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '60000' },
  funding: { known: false },
};
const level = (price: string) => ({ price, amount: '1.5' });
const candle = (hour: number, open: string, close: string) => ({
  openAt: `2026-12-01T0${hour}:00:00.000Z`,
  openPrice: open,
  highPrice: close,
  lowPrice: open,
  closePrice: close,
  baseVolume: '3',
});

let reads: Record<string, unknown>;
let asked: string[];
let failing: Set<string>;
let chartMarketsRead: VenueMarketsRead;
const LOADING = { status: 'loading' as const };
const VENUE_OFF = { status: 'ready' as const, data: { kind: 'off' as const }, asOf: 0 };
const EMPTY_TICKERS = { status: 'ready' as const, asOf: 0, data: { value: {} } };
const snapCache = new Map<string, { sig: string; value: unknown }>();
function stableSnap(slot: string, value: unknown) {
  const sig = JSON.stringify(value);
  const prev = snapCache.get(slot);
  if (prev && prev.sig === sig) return prev.value;
  snapCache.set(slot, { sig, value });
  return value;
}
function marketsSnap() {
  if (chartMarketsRead.status === 'loading') return LOADING;
  if (chartMarketsRead.status === 'off') return VENUE_OFF;
  if (chartMarketsRead.status === 'error') return chartMarketsRead;
  const d = chartMarketsRead.data;
  return stableSnap('markets', {
    status: 'ready',
    data: {
      kind: 'venue',
      read: {
        venueId: d.venueId,
        venueName: d.venueName,
        test: d.test,
        intervals: d.intervals,
        asOf: new Date(d.asOf).toISOString(),
        value: d.markets,
      },
    },
    asOf: d.asOf,
  });
}
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => {
      if (key === 'venue-tickers') return EMPTY_TICKERS;
      if (key === 'venue-chart-markets') return marketsSnap();
      return LOADING;
    },
  })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const noopReload = vi.fn();
const loadingResource = <T,>() => ({ resource: LOADING as Resource<T>, reload: noopReload });
const sent = vi.fn();

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setDefaultPoller(testPoller);
  snapCache.clear();
  localStorage.clear();
  asked = [];
  failing = new Set();
  chartMarketsRead = { status: 'off' };
  sent.mockReset();
  reads = {
    'venue-candles:BTC-PERP': [candle(1, '58000', '58500'), candle(2, '58500', '59000'), candle(3, '59000', '60030')],
    'venue-tape:BTC-PERP': [{ tradeId: 't1', symbol: 'BTC-PERP', price: '60030', amount: '0.2', takerSide: 'buy', tradedAt: AS_OF }],
    'venue-book:BTC-PERP': {
      asks: ['60031', '60032', '60033', '60034', '60035', '60036', '60037', '60038', '60039', '60040'].map(level),
      bids: ['60029', '60028', '60027', '60026', '60025', '60024', '60023', '60022', '60021', '60020'].map(level),
    },
    [`perps-account-history:${OWNER}:day`]: {
      range: 'day',
      asset: 'USDC',
      accountValue: { known: false },
      pnl: {
        known: true,
        value: [
          { at: DAY_START, value: '0' },
          { at: AS_OF, value: '-12.5' },
        ],
      },
    },
  };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setDefaultPoller(null);
});

const layers = (patch: Partial<ChartLayers> = {}): ChartLayers => ({
  orders: undefined,
  lines: [],
  orderLines: [],
  owner: OWNER,
  position: null,
  positionUnread: false,
  openOrders: 2,
  toTicket: vi.fn(),
  limitTif: 'GTC',
  ...patch,
});

let axisAutoScale = true;
const element = document.createElement('div');
const other = (key: string | symbol) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => 0 : anything);
const anything: unknown = new Proxy(() => anything, { get: (_t, key) => other(key), apply: () => anything });
const stand = (own: Record<string, unknown>) => new Proxy(own, { get: (t, key) => (key in t ? t[key as string] : other(key)) });
const fakeHost = {
  element,
  tickSize: '0.1',
  symbol: 'BTC-PERP',
  lib: anything,
  chart: stand({
    priceScale: () => ({ options: () => ({ autoScale: axisAutoScale }) }),
    applyOptions: (options: { rightPriceScale?: { autoScale?: boolean } }) => {
      if (options.rightPriceScale?.autoScale !== undefined) axisAutoScale = options.rightPriceScale.autoScale;
    },
    panes: () => [stand({ paneIndex: () => 0, getHeight: () => 400, getSeries: () => [] })],
    timeScale: () => stand({ getVisibleLogicalRange: () => ({ from: 0, to: 2 }) }),
  }),
  main: stand({
    attachPrimitive: () => undefined,
    detachPrimitive: () => undefined,
    getPane: () => ({ paneIndex: () => 0 }),
    priceScale: () => ({ width: () => 60 }),
    dataByIndex: () => ({ time: Date.parse('2026-12-01T03:00:00.000Z') / 1000, close: 60030 }),
    priceToCoordinate: () => 120,
    options: () => ({}),
    priceLines: () => [],
  }),
};
const chartProps: Array<{ showVolume?: boolean }> = [];
vi.mock('../chart/PriceChart', () => ({
  PriceChart: (props: { onHost?: (host: unknown) => void; showVolume?: boolean }) => {
    chartProps.push({ showVolume: props.showVolume });
    return (
      <div
        data-testid="pc-host"
        ref={(el) => {
          if (el && !el.contains(element)) {
            el.append(element);
            props.onHost?.(fakeHost);
          }
        }}
      />
    );
  },
}));

const onAlertAt = vi.fn();
const draw = (testId = 'perps-chart') =>
  act(() =>
    root.render(
      <TestVenueProvider
        resource={loadingResource}
        read={(_load: unknown, key: string) => {
          asked.push(key);
          if (failing.has(key))
            return {
              data: null,
              failure: { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' },
              reload: vi.fn(),
            };
          const value = Object.entries(reads).find(([prefix]) => key.startsWith(prefix))?.[1];
          return { data: value === undefined ? null : { asOf: AS_OF, value }, failure: null, reload: vi.fn() };
        }}
        api={
          new Proxy(
            {},
            {
              get:
                (_, name) =>
                (...args: unknown[]) => (sent(name, ...args), new Promise(() => undefined)),
            },
          )
        }
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <div data-palette="lime-a">
            <DeskSettingsProvider value={{ record: { status: 'signed-out' }, change: vi.fn() }}>
              <DeskViewProvider value={{ hideBalances: false }}>
                <PerpsChart
                  market={BTC}
                  test
                  venueName="TEST Venue"
                  layers={layers()}
                  testId={testId}
                  onAlertAt={onAlertAt}
                  head={{ market: BTC, perps: [BTC], choose: vi.fn(), restore: vi.fn(), layer: { current: null } }}
                />
              </DeskViewProvider>
            </DeskSettingsProvider>
          </div>
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const press = (el: Element) => act(() => (el as HTMLElement).click());
const reload = () => {
  act(() => root.unmount());
  root = createRoot(host);
  draw();
};

describe("the perp chart's controls", () => {
  beforeEach(() => {
    axisAutoScale = true;
    chartProps.length = 0;
    onAlertAt.mockReset();
  });

  it('the interval menu names each interval in full and keeps the short form on its button', () => {
    draw();
    expect(byId('perps-chart-interval').textContent).toContain('5m');
    press(byId('perps-chart-interval'));
    expect(byId('perps-chart-interval-1m').textContent).toContain('1 minute');
    expect(byId('perps-chart-interval-1h').textContent).toContain('1 hour');
    expect(byId('perps-chart-interval-1d').textContent).toContain('1 day');
    press(byId('perps-chart-interval-1h'));
    expect(byId('perps-chart-interval').textContent).toContain('1h');
    expect(byId('perps-chart-interval').textContent).not.toContain('1 hour');
  });

  it('the interval menu lists only what the venue serves, 30 minutes and longer included, shortest first', () => {
    chartMarketsRead = {
      status: 'ready',
      data: {
        kind: 'venue',
        venueId: 'test-venue',
        venueName: 'TEST Venue',
        test: true,
        intervals: ['1w', '1m', '30m', '4h'],
        asOf: 0,
        markets: [],
        deskMarkets: [],
      },
    };
    draw();
    press(byId('perps-chart-interval'));
    const listed = [...document.querySelectorAll('[data-testid^="perps-chart-interval-"]')].map((el) => el.textContent?.trim());
    expect(listed).toEqual(['1 minute', '30 minutes', '4 hours', '1 week', 'Your own interval…']);
  });

  it('auto-scale shows it is on, off once the price axis is dragged, and on again from a press', () => {
    draw();
    const key = byId('perps-chart-autoscale');
    expect(key.getAttribute('aria-pressed')).toBe('true');
    axisAutoScale = false;
    act(() => void window.dispatchEvent(new Event('pointerup')));
    expect(key.getAttribute('aria-pressed')).toBe('false');
    press(key);
    expect(axisAutoScale).toBe(true);
    expect(key.getAttribute('aria-pressed')).toBe('true');
  });

  it('a Range menu offers every range, and a pick reads that range', () => {
    draw();
    press(byId('perps-chart-range-menu'));
    expect([...document.querySelectorAll('[data-testid^="perps-chart-range-"]')].map((el) => el.getAttribute('data-testid'))).toEqual(
      expect.arrayContaining(['perps-chart-range-1D', 'perps-chart-range-1W', 'perps-chart-range-All']),
    );
    press(byId('perps-chart-range-1W'));
    expect(asked).toContain('venue-candles:BTC-PERP:1h:168');
    expect(byId('perps-chart-range-menu').textContent).toContain('1W');
  });

  it('Volume folds away, and stays folded after a reload, with the interval kept beside it', () => {
    draw();
    press(byId('perps-chart-interval'));
    press(byId('perps-chart-interval-1h'));
    const fold = byId('perps-chart-volume-fold');
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    expect(chartProps.at(-1)?.showVolume).toBe(true);
    press(fold);
    expect(byId('perps-chart-volume-fold').getAttribute('aria-expanded')).toBe('false');
    expect(chartProps.at(-1)?.showVolume).toBe(false);
    reload();
    expect(byId('perps-chart-volume-fold').getAttribute('aria-expanded')).toBe('false');
    expect(chartProps.at(-1)?.showVolume).toBe(false);
    expect(byId('perps-chart-interval').textContent).toContain('1h');
    press(byId('perps-chart-volume-fold'));
    expect(chartProps.at(-1)?.showVolume).toBe(true);
  });

  it('the bell on the last price opens the alert form at that price, as the venue sent it, and sends nothing', () => {
    draw();
    press(byId('price-bell'));
    expect(onAlertAt).toHaveBeenCalledWith('60030');
    expect(sent).not.toHaveBeenCalled();
  });
});

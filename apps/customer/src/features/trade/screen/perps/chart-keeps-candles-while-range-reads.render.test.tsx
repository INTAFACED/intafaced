// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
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
let spent: number | undefined;
let stillKnown: boolean;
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
const reload = vi.fn();
const loadingResource = <T,>() => ({ resource: LOADING as Resource<T>, reload });
const sent = vi.fn();

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setDefaultPoller(testPoller);
  snapCache.clear();
  localStorage.clear();
  asked = [];
  failing = new Set();
  spent = undefined;
  stillKnown = false;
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
const draw = (testId = 'perps-chart', looksAt: Pick<ComponentProps<typeof PerpsChart>, 'preview' | 'day'> = {}) =>
  act(() =>
    root.render(
      <TestVenueProvider
        resource={loadingResource}
        read={(_load: unknown, key: string) => {
          asked.push(key);
          const value = Object.entries(reads).find(([prefix]) => key.startsWith(prefix))?.[1];
          if (failing.has(key))
            return {
              data: stillKnown ? { asOf: AS_OF, value } : null,
              failure: { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down', retryAfterSeconds: spent },
              reload: vi.fn(),
            };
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
                  {...looksAt}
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

const AGAIN = 'Reading the venue again in a moment…';
const plot = () => document.querySelector('[data-testid="perps-chart"] [data-testid="pc-host"]');

describe('the perp chart while a new range is read', () => {
  it('keeps its last candles drawn while the new range has no answer yet', () => {
    reads = { 'venue-candles:BTC-PERP:1h:168': undefined, ...reads };
    draw();
    expect(plot()).not.toBeNull();
    press(byId('perps-chart-range-menu'));
    press(byId('perps-chart-range-1W'));
    expect(asked).toContain('venue-candles:BTC-PERP:1h:168');
    expect(plot(), 'the plot went empty while the new range was read').not.toBeNull();
  });

  // Catches: the chart printing the venue's raw error as its own text (#16141); any string is valid there to types and lint, and no other test reads this chart with no candles and its venue down.
  it('a refused read keeps nothing: the chart says it has none, in plain words, instead of old candles', () => {
    draw();
    failing.add('venue-candles:BTC-PERP:1h:168');
    press(byId('perps-chart-range-menu'));
    press(byId('perps-chart-range-1W'));
    expect(plot()).toBeNull();
    expect(byId('perps-chart').textContent).toContain('No chart from TEST Venue');
    expect(byId('perps-chart').textContent).toContain('TEST Venue isn’t answering');
    expect(byId('perps-chart').textContent).not.toContain('TEST down');
  });

  // Catches: the drawn chart of a market that is looked at in ⌘K emptied, with "No chart", once the reads that the venue allows are used up; only a real walk down the list on the beta showed it.
  it('a market that is looked at keeps its drawn day while the venue’s reads are used up, and says that it reads again', () => {
    spent = 7;
    failing.add('venue-candles:BTC-PERP:5m');
    draw('perps-chart', { preview: { rest: 'resting' }, day: [candle(1, '58000', '58500'), candle(2, '58500', '59000')] });
    const words = byId('perps-chart-preview').textContent;
    expect(byId('perps-chart-preview').querySelector('[data-testid="pc-host"]')).not.toBeNull();
    expect(words).not.toContain('No chart');
    expect(words?.split(AGAIN)).toHaveLength(2);
  });

  // Catches: candles that no longer move without a word about it, when a held read leaves the last ones on the chart; the case above has none, so it can't show it.
  it('says that it reads again while the last candles are still on the chart', () => {
    spent = 7;
    stillKnown = true;
    failing.add('venue-candles:BTC-PERP:5m');
    draw();
    expect(plot()).not.toBeNull();
    expect(byId('perps-chart').textContent?.split(AGAIN)).toHaveLength(2);
  });
});

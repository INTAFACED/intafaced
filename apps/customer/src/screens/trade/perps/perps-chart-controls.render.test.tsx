// @vitest-environment happy-dom
// The perp chart's own controls from the redesign (#12903): the interval menu by long names with every interval the
// venue serves, the auto-scale switch that shows whether it is on, the Range menu, the Volume fold kept with the panel,
// and the bell on the last price's label that opens the alert form at that price. The chart library is a stand-in
// that hands over a host: the price axis's auto-scale is its own state, turned off as a drag on the axis turns it off.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenuePosition, VenueUp } from '../../../features/trade/venue-api';
import type { ChartLayers } from '../futures/VenueFuturesDesk';
import { DeskViewProvider } from '../futures/desk-view';
import { PerpsChart } from './PerpsChart';
import { DeskSettingsProvider } from './desk-settings';
import type { VenueMarketsRead } from '../../charts/venue-charts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const AS_OF = '2026-12-01T08:00:00.000Z';
/** 00:00 UTC of AS_OF's day: where the account's day P&L starts. */
const DAY_START = '2026-12-01T00:00:00.000Z';
const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'test-venue', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
};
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
const LONG: VenuePosition = {
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.5',
  entryPrice: '59000',
  markPrice: '60000',
  unrealisedPnl: '500.25',
  marginMode: 'isolated',
  margin: '3000',
  leverageBps: 100000,
  liquidationPrice: { known: false },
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

// The venue's own 24h move, the one the markets list shows: the head shows this, not a move it works out.
let dayTicker: Record<string, unknown> | undefined;
vi.mock('../../../data', async (original) => ({
  ...(await original<typeof import('../../../data')>()),
  useVenueTickers: () => ({ status: 'ready', asOf: 0, data: { value: dayTicker ? { 'BTC-PERP': dayTicker } : {} } }),
}));
let reads: Record<string, unknown>;
let asked: string[];
let failing: Set<string>;
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_load: unknown, key: string) => {
    asked.push(key);
    if (failing.has(key))
      return {
        data: null,
        failure: { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' },
        reload: vi.fn(),
      };
    const value = Object.entries(reads).find(([prefix]) => key.startsWith(prefix))?.[1];
    return { data: value === undefined ? null : { asOf: AS_OF, value }, failure: null, reload: vi.fn() };
  },
}));
let chartMarketsRead: VenueMarketsRead;
let ownerReads: Array<{ symbol: string | null; enabled: boolean }>;
// The chart workbench's own reads (the venue's chart listing, the owner's chart counts) answer nothing here: the panel's
// menus mount with them unread, as on a slow network.
vi.mock('../../charts/venue-charts', async (original) => ({
  ...(await original<typeof import('../../charts/venue-charts')>()),
  useVenueChartMarkets: () => chartMarketsRead,
}));
vi.mock('../../charts/owner-values', async (original) => ({
  ...(await original<typeof import('../../charts/owner-values')>()),
  useChartOwnerValues: (symbol: string, enabled = true) => {
    ownerReads.push({ symbol, enabled });
    return { status: 'loading' };
  },
  useChartOwnerCounts: (enabled = true) => {
    ownerReads.push({ symbol: null, enabled });
    return { status: 'loading' };
  },
}));
vi.mock('../../../features/session/session', () => ({ useSession: () => ({ api: {}, userId: null }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
// The person's zone is pinned so the change's span reads the same on every machine.
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => ({ ...real.currentPreferences(), timeZone: 'UTC' }) };
});
const sent = vi.fn();
vi.mock('../../../features/trade/venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/VenueKit')>()),
  // Any call to the venue at all is recorded: the panel's own keys must send nothing.
  useVenueApi: () =>
    new Proxy(
      {},
      {
        get:
          (_, name) =>
          (...args: unknown[]) => (sent(name, ...args), new Promise(() => undefined)),
      },
    ),
}));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  asked = [];
  failing = new Set();
  chartMarketsRead = { status: 'off' };
  ownerReads = [];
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
});

const layers = (patch: Partial<ChartLayers> = {}): ChartLayers => ({
  orders: undefined,
  lines: [],
  orderLines: [],
  owner: OWNER,
  position: LONG,
  openOrders: 2,
  toTicket: vi.fn(),
  ...patch,
});

// The chart: a stand-in handing the panel a host whose price axis holds its own auto-scale state.
let axisAutoScale = true;
const element = document.createElement('div');
// Any other call on the stand-in answers another stand-in, which reads as 0 where a number is wanted.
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
      </div>,
    ),
  );
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const press = (el: Element) => act(() => (el as HTMLElement).click());
const reload = () => {
  act(() => root.unmount());
  root = createRoot(host);
  draw();
};

describe("the perp chart's controls (#12903)", () => {
  beforeEach(() => {
    axisAutoScale = true;
    chartProps.length = 0;
    onAlertAt.mockReset();
  });

  it('the interval menu names each interval in full and keeps the short form on its button', () => {
    draw();
    expect(byId('perps-chart-interval').textContent).toContain('15m');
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
    } as unknown as VenueMarketsRead;
    draw();
    press(byId('perps-chart-interval'));
    const listed = [...document.querySelectorAll('[data-testid^="perps-chart-interval-"]')].map((el) => el.textContent?.trim());
    expect(listed).toEqual(['1 minute', '30 minutes', '4 hours', '1 week']);
  });

  it('auto-scale shows it is on, off once the price axis is dragged, and on again from a press', () => {
    draw();
    const key = byId('perps-chart-autoscale');
    expect(key.getAttribute('aria-pressed')).toBe('true');
    // A drag on the price axis: the library turns its auto-scale off, and the switch reads it on the release.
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

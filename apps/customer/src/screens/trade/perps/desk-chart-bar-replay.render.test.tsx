// @vitest-environment happy-dom
// Bar replay on the desk chart (#13043, J-charts-desk-08 #5: "Starts bar replay 100 bars back at 4x → The chart moves
// forward one bar at a time; the real data is untouched"): from the panel menu the chart is cut a number of bars back and
// moves forward one bar at a time; the venue's bars are drawn again, unchanged, on exit; a start deeper than the bars held
// is refused in words; and the chart's order entry is off while past bars are shown. The harness is
// chart-keeps-candles-while-range-reads.render.test.tsx's (the chart library is a stand-in that draws `pc-host`), copied
// whole so this file loads on its own with only the chart's public props.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../../features/trade/venue-api';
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

// The venue publishes no 24h move here: the head shows none.
vi.mock('../../../data', async (original) => ({
  ...(await original<typeof import('../../../data')>()),
  useVenueTickers: () => ({ status: 'ready', asOf: 0, data: { value: {} } }),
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
  position: null,
  positionUnread: false,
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
/** The candles the chart was last handed, by their close. */
let drawnCloses: string[] = [];
vi.mock('../chart/PriceChart', () => ({
  PriceChart: (props: { onHost?: (host: unknown) => void; candles: ReadonlyArray<{ c: string }> }) => {
    drawnCloses = props.candles.map((bar) => bar.c);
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
/** The chart's order entry, handed the chart's host, or null while it may not place from the chart. */
const chartOrders = vi.fn((_host: unknown) => null);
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
              layers={layers({ orders: chartOrders })}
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

const plot = () => document.querySelector('[data-testid="perps-chart"] [data-testid="pc-host"]');

const pickFromMenu = (item: string) => {
  press(document.querySelector('[data-testid="perps-chart"] button[aria-label="Panel menu"]')!);
  const found = byId(item);
  expect(found, `the panel menu has no ${item}`).not.toBeNull();
  press(found);
};
const startReplay = (back: number) => {
  const form = document.querySelector<HTMLFormElement>('form[aria-label="Bar replay"]')!;
  const field = form.querySelector<HTMLInputElement>('input[name="back"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, String(back));
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => form.requestSubmit());
};
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[data-testid="perps-chart-replay"] button')].find((b) => b.textContent === name)!;

describe('bar replay on the perp chart', () => {
  it("cuts the chart bars back, moves it forward one bar at a time, and draws the venue's bars again on exit", () => {
    draw();
    const venue = [...drawnCloses];
    const total = venue.length;
    expect(venue[0]).toBe('58500');
    pickFromMenu('perps-chart-bar-replay');
    startReplay(total - 1);
    expect(byId('perps-chart-replay-position').textContent).toBe(`Replay: bar 1 of ${total}`);
    expect(drawnCloses).toEqual(venue.slice(0, 1));
    // Order entry from the chart is off while past bars are shown.
    expect(chartOrders).toHaveBeenLastCalledWith(null);
    press(button('Step'));
    expect(drawnCloses).toEqual(venue.slice(0, 2));
    press(button('Step'));
    expect(drawnCloses).toEqual(venue.slice(0, 3));
    expect(byId('perps-chart-replay-position').textContent).toBe(`Replay: bar 3 of ${total}`);
    press(button('Exit replay'));
    expect(drawnCloses).toEqual(venue);
    expect(chartOrders.mock.lastCall?.[0]).not.toBeNull();
  });

  it('refuses a start deeper than the bars held, and cuts nothing', () => {
    draw();
    const venue = [...drawnCloses];
    const total = venue.length;
    pickFromMenu('perps-chart-bar-replay');
    startReplay(total);
    expect(byId('perps-chart-replay-note').textContent).toBe(
      `Only ${total} bars are loaded, so replay can start at most ${total - 1} bars back. Drag the chart back to load more.`,
    );
    expect(drawnCloses).toEqual(venue);
  });
});

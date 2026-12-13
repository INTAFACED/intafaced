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

vi.mock('../../../../data', async (original) => ({
  ...(await original<typeof import('../../../../data')>()),
  useVenueTickers: () => ({ status: 'ready', asOf: 0, data: { value: {} } }),
}));
let reads: Record<string, unknown>;
let asked: string[];
let failing: Set<string>;
let chartMarketsRead: VenueMarketsRead;
let ownerReads: Array<{ symbol: string | null; enabled: boolean }>;
vi.mock('../../../charts/screen/venue-charts', async (original) => ({
  ...(await original<typeof import('../../../charts')>()),
  useVenueChartMarkets: () => chartMarketsRead,
}));
vi.mock('../../../charts/screen/owner-values', async (original) => ({
  ...(await original<typeof import('../../../charts')>()),
  useChartOwnerValues: (symbol: string, enabled = true) => {
    ownerReads.push({ symbol, enabled });
    return { status: 'loading' };
  },
  useChartOwnerCounts: (enabled = true) => {
    ownerReads.push({ symbol: null, enabled });
    return { status: 'loading' };
  },
}));
vi.mock('../../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => ({ ...real.currentPreferences(), timeZone: 'UTC' }) };
});
const sent = vi.fn();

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
const chartOrders = vi.fn((_host: unknown) => null);
const draw = (testId = 'perps-chart') =>
  act(() =>
    root.render(
      <TestVenueProvider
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
                  layers={layers({ orders: chartOrders })}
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

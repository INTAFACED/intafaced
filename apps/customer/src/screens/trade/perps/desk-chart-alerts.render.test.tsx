// @vitest-environment happy-dom
// The perp desk's price alerts on its chart: the person's open alerts on this market, a level and a handle each, while
// Show alerts is on; off, the chart draws none and the alerts stay as they are. And the trading session's band.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../../features/trade/venue-api';
import type { ChartHost } from '../../charts/chart-host';
import { ChartSession, sessionBars } from './ChartSession';
import { DeskChartAlerts } from './DeskChartAlerts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A fake holds only the members the parts read; each field it writes is checked against the real type.
const fake = <T,>(part: Partial<T>): T => part as T;
type Chart = ChartHost['chart'];
type Pane = ReturnType<Chart['panes']>[number];

const alert = (id: string, symbol: string, targetPrice: string, status = 'active') => ({
  id,
  userId: 'u-1',
  kind: 'price',
  marketId: symbol,
  market: { kind: 'venue', symbol },
  condition: 'greater_than',
  targetPrice,
  status,
});
const ITEMS = [alert('a', 'BTC-PERP', '61000'), alert('b', 'ETH-PERP', '3100'), alert('c', 'BTC-PERP', '62000', 'fired')];
const call = vi.fn();
vi.mock('../../../features/session/session', () => ({ useSession: () => ({ api: { call }, userId: 'u-1' }) }));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: () => ({ data: { items: ITEMS }, failure: null, reload: vi.fn() }),
}));

const MARKET = { symbol: 'BTC-PERP', quoteAsset: 'USDC', tickSize: '0.1' } as VenueMarket;
let box: HTMLDivElement;
let root: Root;
let lines: Array<{ price: number; title: unknown }>;
let primitives: unknown[];
let host: ChartHost;
beforeEach(() => {
  box = document.createElement('div');
  const stage = document.createElement('div');
  const element = document.createElement('div');
  stage.append(element);
  const mount = document.createElement('div');
  box.append(stage, mount);
  document.body.append(box);
  lines = [];
  primitives = [];
  host = fake<ChartHost>({
    element,
    chart: fake<Chart>({
      panes: () => [fake<Pane>({ paneIndex: () => 0, getHeight: () => 300 })],
      timeScale: () =>
        fake<ReturnType<Chart['timeScale']>>({
          subscribeVisibleLogicalRangeChange: vi.fn(),
          unsubscribeVisibleLogicalRangeChange: vi.fn(),
        }),
    }),
    main: fake<ChartHost['main']>({
      getPane: () => fake<Pane>({ paneIndex: () => 0 }),
      priceToCoordinate: () => 100,
      coordinateToPrice: () => 100,
      createPriceLine: (options) => {
        const line = { price: Number(options.price), title: options.title };
        lines.push(line);
        return line;
      },
      removePriceLine: (line) => void lines.splice(lines.indexOf(line as (typeof lines)[number]), 1),
      attachPrimitive: (one) => void primitives.push(one),
      detachPrimitive: (one) => void primitives.splice(primitives.indexOf(one), 1),
    }),
  });
  root = createRoot(mount);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

it('draws this market’s open alerts while Show alerts is on; off takes the lines away and changes no alert', () => {
  const draw = (levels: boolean) => act(() => root.render(<DeskChartAlerts host={host} market={MARKET} levels={levels} />));
  const handles = () => [...box.querySelectorAll<HTMLElement>('[data-testid="chart-alert-line"]')].map((el) => el.dataset.price);
  draw(true);
  expect(handles()).toEqual(['61000']);
  expect(lines.map((line) => line.price)).toEqual([61000]);
  // One label: the handle names the alert and its whole price; the line on the chart carries no title of its own.
  expect(lines.map((line) => line.title)).toEqual(['']);
  expect(box.querySelector('[data-testid="chart-alert-line"]')!.textContent).toBe('Alert: At or above 61000 USDC');
  draw(false);
  expect(handles()).toEqual([]);
  expect(lines).toEqual([]);
  expect(call).not.toHaveBeenCalled();
  draw(true);
  expect(handles()).toEqual(['61000']);
});

it('highlights the session the venue publishes: the newest candle, and while shut on to the reopening', () => {
  const at = Date.parse('2026-12-01T08:00:00Z');
  const shut = { state: 'off_hours', reopensAt: '2026-12-01T09:00:00Z' } as const;
  const hour = 3_600_000;
  expect(sessionBars({ state: 'open', reopensAt: null }, at, hour / 4)).toBe(1);
  expect(sessionBars({ state: 'closed', reopensAt: null }, at, hour / 4)).toBe(1);
  expect(sessionBars(shut, at, hour / 4)).toBe(4);
  const session = { ...shut, homeMarket: 'TEST home exchange' } as Parameters<typeof ChartSession>[0]['session'];
  act(() => root.render(<ChartSession host={host} session={session} newestMs={at} stepMs={hour / 4} />));
  expect(primitives).toHaveLength(1);
  expect(box.querySelector('[data-testid="perps-chart-session"]')!.textContent).toContain('TEST home exchange: off hours (reopens');
});

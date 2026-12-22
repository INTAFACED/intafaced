// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../venue-api';
import type { ChartHost } from '../../../charts';
import { ChartSession, sessionBars } from './ChartSession';
import { keepSavedNotice, useAlertFormAsked, type AlertDialogState } from './alerts-open';
import { DeskChartAlerts } from './DeskChartAlerts';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
      subscribeCrosshairMove: vi.fn(),
      unsubscribeCrosshairMove: vi.fn(),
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
  const draw = (levels: boolean) =>
    act(() =>
      root.render(
        <TestVenueProvider read={() => ({ data: { items: ITEMS }, failure: null, reload: vi.fn() })}>
          <TestSessionProvider value={{ api: { call }, userId: 'u-1' }}>
            <DeskChartAlerts host={host} market={MARKET} levels={levels} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
  const handles = () => [...box.querySelectorAll<HTMLElement>('[data-testid="chart-alert-line"]')].map((el) => el.dataset.price);
  draw(true);
  expect(handles()).toEqual(['61000']);
  expect(lines.map((line) => line.price)).toEqual([61000]);
  expect(lines.map((line) => line.title)).toEqual(['']);
  expect(box.querySelector('[data-testid="chart-alert-line"]')!.textContent).toBe('Alert: At or above 61,000 USDC');
  draw(false);
  expect(handles()).toEqual([]);
  expect(lines).toEqual([]);
  expect(call).not.toHaveBeenCalled();
  draw(true);
  expect(handles()).toEqual(['61000']);
});

describe('an alert on the chart is taken hold of', () => {
  type Line = { price: number; applyOptions: (options: { price: number }) => void };
  let drawn: Line[];
  let crosshair: ((param: { point?: { x: number; y: number }; paneIndex?: number }) => void) | null;
  let asked: AlertDialogState[];
  const answer = (targetPrice: string) => ({ ok: true, data: { alert: { ...ITEMS[0], targetPrice } } });
  const priceAt = (y: number) => 61_000 + (100 - y) * 10;
  const handle = () => box.querySelector<HTMLButtonElement>('[data-testid="chart-alert-line"]')!;
  const pointer = (type: string, clientY: number, buttons = 1) =>
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: 50,
      clientY,
      button: 0,
      buttons,
      pointerId: 1,
      pointerType: 'mouse',
    });

  function Asked() {
    useAlertFormAsked((state) => void asked.push(state));
    return null;
  }
  beforeEach(() => {
    drawn = [];
    asked = [];
    crosshair = null;
    call.mockReset();
    host.element.getBoundingClientRect = () => ({ top: 0, left: 0, width: 800, height: 300 }) as DOMRect;
    host.element.setPointerCapture = vi.fn();
    host.chart.subscribeCrosshairMove = (heard) => void (crosshair = heard);
    host.chart.unsubscribeCrosshairMove = vi.fn();
    Object.assign(host.main, {
      priceScale: () => ({ width: () => 60 }),
      priceToCoordinate: (price: number) => 100 - (price - 61_000) / 10,
      coordinateToPrice: priceAt,
      createPriceLine: (options: { price: number }) => {
        const line: Line = { price: Number(options.price), applyOptions: (next) => void (line.price = next.price) };
        drawn.push(line);
        return line;
      },
      removePriceLine: (line: Line) => void drawn.splice(drawn.indexOf(line), 1),
    });
    read(ITEMS);
  });
  const read = (items: typeof ITEMS) =>
    act(() =>
      root.render(
        <TestVenueProvider read={() => ({ data: { items }, failure: null, reload: vi.fn() })}>
          <TestSessionProvider value={{ api: { call }, userId: 'u-1' }}>
            <Asked />
            <DeskChartAlerts host={host} market={MARKET} levels />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );

  // Catches: an alert saved at another price than its line shows, or only movable by its small label.
  it('anywhere along its line: the line and its words follow the pointer, and the price it is let go at is saved', async () => {
    call.mockResolvedValue(answer('61200'));
    act(() => void host.element.dispatchEvent(pointer('pointermove', 102, 0)));
    expect(host.element.hasAttribute('data-alert-line')).toBe(true);
    const down = pointer('pointerdown', 102);
    act(() => void host.element.dispatchEvent(down));
    expect(down.defaultPrevented).toBe(true);
    act(() => void host.element.dispatchEvent(pointer('pointermove', 82)));
    expect(drawn.map((line) => line.price)).toEqual([61_200]);
    expect(handle().textContent).toBe('Alert: At or above 61,200.0 USDC');
    await act(async () => void host.element.dispatchEvent(pointer('pointerup', 82)));
    expect(call.mock.calls.map((one) => one[1])).toEqual([{ id: 'a', targetPrice: '61200.0' }]);
    expect(handle().dataset.price).toBe('61200.0');
  });

  // Catches: "Alert set at 61,000" still on screen while the line is carried to another price; the notice is the app's, not the chart's.
  it('taking hold of it closes the notice that said where it was set', () => {
    const closed = vi.fn();
    keepSavedNotice(closed);
    act(() => void host.element.dispatchEvent(pointer('pointermove', 100, 0)));
    expect(closed).not.toHaveBeenCalled();
    act(() => void host.element.dispatchEvent(pointer('pointerdown', 100)));
    expect(closed).toHaveBeenCalledTimes(1);
  });

  // Catches: a label held clear of the chart's edge that throws the price by that distance as soon as it is touched.
  it('taking hold of its label beside the line moves the price only as far as the pointer moves', async () => {
    call.mockResolvedValue(answer('61100'));
    handle().setPointerCapture = vi.fn();
    act(() => void handle().dispatchEvent(pointer('pointerdown', 109)));
    expect(handle().dataset.price).toBe('61000.0');
    await act(async () => void handle().dispatchEvent(pointer('pointerup', 99)));
    expect(call.mock.calls.map((one) => one[1])).toEqual([{ id: 'a', targetPrice: '61100.0' }]);
  });

  // Catches: a line left at the new price after the service refused the move.
  it('goes back to its price when the move is refused', async () => {
    call.mockResolvedValue({ ok: false, reason: 'refused', message: 'no' });
    act(() => void host.element.dispatchEvent(pointer('pointerdown', 100)));
    await act(async () => void host.element.dispatchEvent(pointer('pointerup', 80)));
    expect(drawn.map((line) => line.price)).toEqual([61_000]);
    expect(handle().dataset.price).toBe('61000');
    expect(box.textContent).toContain('The alert wasn’t moved. Nothing was changed.');
  });

  // Catches: an alert dragged away and later set back in its form, its line still where the drag left it.
  it('stands where the alert is once it is set back to the price it was dragged from', async () => {
    call.mockResolvedValue(answer('61200'));
    act(() => void host.element.dispatchEvent(pointer('pointerdown', 100)));
    await act(async () => void host.element.dispatchEvent(pointer('pointerup', 80)));
    expect(drawn.map((line) => line.price)).toEqual([61_200]);
    read(ITEMS.map((one) => (one.id === 'a' ? { ...one, targetPrice: '61200' } : one)));
    expect(drawn.map((line) => line.price)).toEqual([61_200]);
    read(ITEMS);
    expect(drawn.map((line) => line.price)).toEqual([61_000]);
    expect(handle().dataset.price).toBe('61000');
  });

  // Catches: a chart that can no longer be dragged, because the alerts take every press.
  it('a press away from its line is the chart’s own', () => {
    const down = pointer('pointerdown', 140);
    act(() => void host.element.dispatchEvent(down));
    expect(down.defaultPrevented).toBe(false);
  });

  // Catches: every drag that ends by opening the form, because the browser sends a click after it.
  it('a press on its label opens it to edit, and a drag that ends there does not', async () => {
    call.mockResolvedValue(answer('61200'));
    handle().setPointerCapture = vi.fn();
    act(() => handle().click());
    expect(asked).toEqual([{ mode: 'edit', alert: ITEMS[0] }]);
    act(() => void handle().dispatchEvent(pointer('pointerdown', 100)));
    await act(async () => void handle().dispatchEvent(pointer('pointerup', 80)));
    act(() => handle().click());
    expect(asked).toHaveLength(1);
  });

  // Catches: a form with the last price or another market in it instead of the price under the pointer.
  it('the bell at the pointer opens the form with this market and that price', () => {
    const bell = () => box.querySelector<HTMLButtonElement>('[data-testid="perps-alert-at-pointer"]')!;
    expect(bell().parentElement!.style.display).toBe('none');
    act(() => crosshair!({ point: { x: 10, y: 60 }, paneIndex: 0 }));
    expect(bell().getAttribute('aria-label')).toBe('Set an alert at 61,400.0');
    act(() => bell().click());
    expect(asked).toEqual([{ mode: 'create', symbol: 'BTC-PERP', price: '61400.0' }]);
  });
});

it('highlights the session the venue publishes: the newest candle, and while shut on to the reopening', () => {
  const at = Date.parse('2026-12-01T08:00:00Z');
  const shut = { state: 'off_hours', reopensAt: '2026-12-01T09:00:00Z' } as const;
  const hour = 3_600_000;
  expect(sessionBars({ state: 'open', reopensAt: null }, at, hour / 4)).toBe(1);
  expect(sessionBars({ state: 'closed', reopensAt: null }, at, hour / 4)).toBe(1);
  expect(sessionBars(shut, at, hour / 4)).toBe(4);
  const session = { ...shut, homeMarket: 'TEST home exchange' } as Parameters<typeof ChartSession>[0]['session'];
  act(() =>
    root.render(
      <TestVenueProvider read={() => ({ data: { items: ITEMS }, failure: null, reload: vi.fn() })}>
        <TestSessionProvider value={{ api: { call }, userId: 'u-1' }}>
          <ChartSession host={host} session={session} newestMs={at} stepMs={hour / 4} />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
  expect(primitives).toHaveLength(1);
  expect(box.querySelector('[data-testid="perps-chart-session"]')!.textContent).toContain('TEST home exchange: off hours (reopens');
});

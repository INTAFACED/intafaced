// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle } from '../../../data/types';
import type { ChartHost } from '../chart-host';
import { DrawingToolbar } from './DrawingToolbar';
import { ObjectTree } from './ObjectTree';
import { useDrawings, type DrawingsApi, type DrawingsOptions } from './useDrawings';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

// TEST chart: bar index i is x = 10 i; price p is y = 2 (200 - p). The fake chart records the handlers the hook subscribes.
const T0 = 1_700_000_000;
const BAR_COUNT = 100;
const bars: Candle[] = Array.from({ length: BAR_COUNT }, (_, i) => ({
  t: (T0 + i * 60) * 1000,
  o: '100.00',
  h: '101.00',
  l: '99.00',
  c: '100.50',
  v: '1',
  filled: false,
}));

interface Clicks {
  click: Array<(param: { point?: { x: number; y: number } }) => void>;
  move: Array<(param: { point?: { x: number; y: number } }) => void>;
  element: HTMLElement;
}

function fakeHost(): { host: ChartHost; handlers: Clicks; attach: ReturnType<typeof vi.fn> } {
  const element = document.createElement('div');
  const handlers: Clicks = { click: [], move: [], element };
  const attach = vi.fn();
  const timeScale = {
    coordinateToTime: (x: number) => T0 + Math.round(x / 10) * 60,
    timeToCoordinate: (time: number) => ((time - T0) / 60) * 10,
  };
  const chart = {
    timeScale: () => timeScale,
    subscribeClick: (h: Clicks['click'][number]) => handlers.click.push(h),
    unsubscribeClick: (h: Clicks['click'][number]) => (handlers.click = handlers.click.filter((x) => x !== h)),
    subscribeCrosshairMove: (h: Clicks['move'][number]) => handlers.move.push(h),
    unsubscribeCrosshairMove: (h: Clicks['move'][number]) => (handlers.move = handlers.move.filter((x) => x !== h)),
    applyOptions: vi.fn(),
  };
  const main = {
    coordinateToPrice: (y: number) => 200 - y / 2,
    priceToCoordinate: (price: number) => (200 - price) * 2,
    attachPrimitive: attach,
    detachPrimitive: vi.fn(),
    getPane: () => ({ paneIndex: () => 0 }),
  };
  const host = {
    lib: {},
    chart,
    main,
    element,
    tickSize: '0.01',
    symbol: 'BTC/USDT',
  } as unknown as ChartHost;
  return { host, handlers, attach };
}

class MemoryStorage {
  private map = new Map<string, string>();
  constructor(private failWrites = false) {}
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.failWrites) throw new Error('quota');
    this.map.set(key, value);
  }
}

let host: HTMLDivElement;
let root: Root | null = null;
let api: DrawingsApi | null = null;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness({ chart, options, bars: data }: { chart: ChartHost; options: DrawingsOptions; bars: Candle[] }) {
  const value = useDrawings(chart, data, options);
  api = value;
  return (
    <>
      <DrawingToolbar api={value} />
      <ObjectTree api={value} />
    </>
  );
}

const baseOptions = (storage: MemoryStorage | null = new MemoryStorage()): DrawingsOptions => ({
  userId: 'u1',
  workbench: 'main',
  symbol: 'BTC/USDT',
  tickSize: '0.01',
  limits: { drawingCap: 50, brushPointCap: 2000 },
  storage,
  newId: (() => {
    let n = 0;
    return () => `d${++n}`;
  })(),
});

async function mount(chart: ChartHost, options: DrawingsOptions) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<Harness chart={chart} options={options} bars={bars} />));
}

const button = (label: string) =>
  [...host.querySelectorAll('button')].find((node) => node.textContent?.trim() === label || node.getAttribute('aria-label') === label);
const press = (label: string) => act(async () => button(label)?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
// A click is a press and a release on the chart element, as a person makes it: placement is taken on the release.
const clickChart = (handlers: Clicks, x: number, y: number, pointerType?: 'mouse' | 'touch') =>
  act(async () => {
    const init = { clientX: x, clientY: y, button: 0, bubbles: true };
    const event = (type: string) => Object.assign(new MouseEvent(type, init), pointerType ? { pointerType } : {});
    handlers.element.dispatchEvent(event('pointerdown'));
    window.dispatchEvent(event('pointerup'));
  });
// A press, a move of the pointer and, unless the gesture is left open, a release.
const dragChart = (handlers: Clicks, from: [number, number], to: [number, number], release = true) =>
  act(async () => {
    const event = (type: string, [x, y]: [number, number]) => new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true });
    handlers.element.dispatchEvent(event('pointerdown', from));
    window.dispatchEvent(event('pointermove', to));
    if (release) window.dispatchEvent(event('pointerup', to));
  });
const key = (k: string, extra: KeyboardEventInit = {}) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...extra }));
  });

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  api = null;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
});

describe('drawings on the workbench chart', () => {
  it('shows the tool groups as labelled buttons', async () => {
    const { host: chart } = fakeHost();
    await mount(chart, baseOptions());
    expect(host.querySelector('[role="toolbar"][aria-label="Drawing tools"]')).not.toBeNull();
    expect(button('Trend line')).toBeDefined();
    expect(button('Parallel channel')).toBeDefined();
    expect(button('Pattern XABCD')).toBeDefined();
  });

  it('places a trend line on two clicks, stored as bar times and decimal prices', async () => {
    const fake = fakeHost();
    await mount(fake.host, baseOptions());
    await press('Trend line');
    expect(api?.tool).toBe('trend');
    await clickChart(fake.handlers, 100, 100);
    await clickChart(fake.handlers, 200, 80);
    expect(api?.drawings).toHaveLength(1);
    expect(api?.drawings[0]!.points).toEqual([
      { time: T0 + 600, price: '150.00' },
      { time: T0 + 1200, price: '160.00' },
    ]);
    // The object tree lists the exact stored values for a test to read.
    const points = host.querySelector('[data-testid="drawing-points"]')?.textContent ?? '';
    expect(points).toContain('150.00');
    expect(points).toContain('160.00');
    // The primitive is attached to the main series.
    expect(fake.attach).toHaveBeenCalled();
  });

  it('draws a trend line in one drag, and holds the chart still while it is drawn', async () => {
    const fake = fakeHost();
    await mount(fake.host, baseOptions());
    await press('Trend line');
    await dragChart(fake.handlers, [100, 100], [200, 80], false);
    expect(fake.host.chart.applyOptions).toHaveBeenLastCalledWith({ handleScroll: false, handleScale: false });
    expect(api?.drawings).toHaveLength(0);
    await act(async () => window.dispatchEvent(new MouseEvent('pointerup', { clientX: 200, clientY: 80, button: 0 })));
    expect(api?.drawings.map((d) => d.points)).toEqual([
      [
        { time: T0 + 600, price: '150.00' },
        { time: T0 + 1200, price: '160.00' },
      ],
    ]);
    expect(fake.host.chart.applyOptions).toHaveBeenLastCalledWith({ handleScroll: true, handleScale: true });
    // The tool is put down: the next drag is the chart's own.
    expect(api?.tool).toBe('cursor');
    await dragChart(fake.handlers, [400, 100], [500, 80]);
    expect(api?.drawings).toHaveLength(1);
  });

  it('keeps the tool on with Continuous draw, until Escape', async () => {
    const fake = fakeHost();
    await mount(fake.host, baseOptions());
    await act(async () => api?.setContinuous(true));
    await press('Trend line');
    await dragChart(fake.handlers, [100, 100], [200, 80]);
    await dragChart(fake.handlers, [300, 100], [400, 80]);
    // Two clicks still draw one too.
    await clickChart(fake.handlers, 500, 100);
    await clickChart(fake.handlers, 600, 80);
    expect(api?.drawings.map((d) => d.kind)).toEqual(['trend', 'trend', 'trend']);
    expect(api?.tool).toBe('trend');
    await key('Escape');
    expect(api?.tool).toBe('cursor');
  });

  it('draws a channel with one drag and a click, and drops a drag that Escape or a second finger ends', async () => {
    const fake = fakeHost();
    await mount(fake.host, baseOptions());
    await press('Parallel channel');
    await dragChart(fake.handlers, [100, 100], [200, 80]);
    expect(api?.drawings).toHaveLength(0);
    await clickChart(fake.handlers, 150, 140);
    expect(api?.drawings.map((d) => [d.kind, d.points.length])).toEqual([['channel', 3]]);

    await press('Trend line');
    const release = () => act(async () => window.dispatchEvent(new MouseEvent('pointerup', { clientX: 400, clientY: 80, button: 0 })));
    await dragChart(fake.handlers, [300, 100], [400, 80], false);
    await key('Escape');
    await release();
    await dragChart(fake.handlers, [300, 100], [400, 80], false);
    await act(async () =>
      fake.handlers.element.dispatchEvent(
        Object.assign(new MouseEvent('pointerdown', { clientX: 500, clientY: 90, button: 0, bubbles: true }), { isPrimary: false }),
      ),
    );
    expect(fake.host.chart.applyOptions).toHaveBeenLastCalledWith({ handleScroll: true, handleScale: true });
    await release();
    await release();
    expect(api?.drawings).toHaveLength(1);
    expect(api?.tool).toBe('trend');
  });

  it('places a point where the chart crosshair reads it when the chart starts on a fractional pixel (#12208)', async () => {
    const fake = fakeHost();
    // The chart element starts half a pixel down the page, a quarter across: a layout that lands on a fractional pixel.
    fake.handlers.element.getBoundingClientRect = () =>
      ({
        top: 394.5,
        left: 0.25,
        right: 1000.25,
        bottom: 994.5,
        width: 1000,
        height: 600,
        x: 0.25,
        y: 394.5,
        toJSON: () => ({}),
      }) as DOMRect;
    await mount(fake.host, baseOptions());
    await press('Trend line');
    // A mouse at (105.5, 495.5) on the page: the browser's mouse event, which the chart's crosshair reads, says (105, 495),
    // so the crosshair reads x 104.75 (logical 10.475, bar 10) and y 100.5 (price 200 - 100.5 / 2 = 149.75). Read from the
    // fractional pointer it would be x 105.25 (bar 11) and y 101 (149.50): the next bar, half a pixel lower.
    const crosshair = { x: 105 - 0.25, y: 495 - 394.5 };
    await clickChart(fake.handlers, 105.5, 495.5, 'mouse');
    await clickChart(fake.handlers, 205.5, 455.5, 'mouse');
    expect(api?.drawings[0]!.points[0]).toEqual({
      time: T0 + Math.round(crosshair.x / 10) * 60,
      price: fake.host.main.coordinateToPrice(crosshair.y)?.toFixed(2),
    });
    expect(api?.drawings[0]!.points[0]).toEqual({ time: T0 + 600, price: '149.75' });
    // A touch is read by the chart at its own fractional position, so it is placed there: x 105.25 is bar 11, y 101 149.50.
    await press('Trend line');
    await clickChart(fake.handlers, 105.5, 495.5, 'touch');
    await clickChart(fake.handlers, 205.5, 455.5, 'touch');
    expect(api?.drawings[1]!.points[0]).toEqual({ time: T0 + 660, price: '149.50' });
  });

  it('keeps drawings on this device, per person, workbench and symbol', async () => {
    const storage = new MemoryStorage();
    const fake = fakeHost();
    await mount(fake.host, baseOptions(storage));
    await press('Horizontal line');
    await clickChart(fake.handlers, 100, 100);
    expect(api?.drawings).toHaveLength(1);
    const stored = storage.getItem('charts-drawings:u1:main:BTC/USDT');
    expect(stored).toContain('"horizontal"');
    act(() => root?.unmount());
    root = null;
    host.innerHTML = '';
    const again = fakeHost();
    await mount(again.host, baseOptions(storage));
    expect(api?.drawings).toHaveLength(1);
  });

  it('deletes with the Delete key and brings the line back with Ctrl+Z at its original points', async () => {
    const fake = fakeHost();
    await mount(fake.host, baseOptions());
    await press('Trend line');
    await clickChart(fake.handlers, 100, 100);
    await clickChart(fake.handlers, 200, 80);
    const original = api!.drawings[0]!.points;
    await key('Delete');
    expect(api?.drawings).toHaveLength(0);
    await key('z', { ctrlKey: true });
    expect(api?.drawings).toHaveLength(1);
    expect(api?.drawings[0]!.points).toEqual(original);
  });

  it('shows "not saved" with a retry when the device store cannot be written', async () => {
    const fake = fakeHost();
    await mount(fake.host, baseOptions(new MemoryStorage(true)));
    await press('Horizontal line');
    await clickChart(fake.handlers, 100, 100);
    expect(host.querySelector('[data-testid="drawings-not-saved"]')?.textContent).toContain('Not saved on this device');
    expect(api?.drawings).toHaveLength(1);
  });

  it('refuses every new drawing while the drawing limit is blank, and says so', async () => {
    const fake = fakeHost();
    await mount(fake.host, { ...baseOptions(), limits: { drawingCap: null, brushPointCap: 2000 } });
    await press('Horizontal line');
    await clickChart(fake.handlers, 100, 100);
    expect(api?.drawings).toHaveLength(0);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('No drawing limit is set');
  });

  it('locks a drawing so a drag or a delete refuses', async () => {
    const fake = fakeHost();
    await mount(fake.host, baseOptions());
    await press('Horizontal line');
    await clickChart(fake.handlers, 100, 100);
    await press('Lock');
    expect(api?.selected?.locked).toBe(true);
    await key('Delete');
    expect(api?.drawings).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('locked');
  });

  it('gives a Fibonacci retracement its level prices from the two points, at the tick', async () => {
    const fake = fakeHost();
    await mount(fake.host, baseOptions());
    await press('Fib retracement');
    // First point: bar 50 at 140.00 (y 120). Second point: bar 80 at 110.00 (y 180). Level L is 110 + (140 - 110) * L.
    await clickChart(fake.handlers, 500, 120);
    await clickChart(fake.handlers, 800, 180);
    expect(api?.drawings[0]!.points).toEqual([
      { time: T0 + 3000, price: '140.00' },
      { time: T0 + 4800, price: '110.00' },
    ]);
    const figures = [...host.querySelectorAll('[data-testid="drawing-figures"] li')].map((li) => li.textContent);
    expect(figures).toContain('0.618 at 128.54');
    expect(figures).toContain('0.5 at 125.00');
  });

  it('places a long position box on three clicks, with risk to reward and no order', async () => {
    const fake = fakeHost();
    await mount(fake.host, baseOptions());
    await press('Long position');
    // Entry 100.00 (y 200), stop 95.00 (y 210), target 110.00 (y 180).
    await clickChart(fake.handlers, 100, 200);
    await clickChart(fake.handlers, 200, 210);
    await clickChart(fake.handlers, 300, 180);
    expect(api?.drawings[0]!.kind).toBe('long');
    const figures = [...host.querySelectorAll('[data-testid="drawing-figures"] li')].map((li) => li.textContent ?? '');
    expect(figures.some((line) => line.includes('Reward to risk 2.00'))).toBe(true);
    expect(figures.some((line) => line.includes('Risk 5.00'))).toBe(true);
    expect(figures.some((line) => line.includes('places no order'))).toBe(true);
  });

  it('hides every drawing and clears them only after the dialog is confirmed', async () => {
    const fake = fakeHost();
    await mount(fake.host, baseOptions());
    await press('Horizontal line');
    await clickChart(fake.handlers, 100, 100);
    await press('Hide all');
    expect(api?.hiddenAll).toBe(true);
    await press('Show all');
    await press('Clear all');
    // Nothing is cleared until the in-app dialog is confirmed: the kit's alert sheet, asking before the drawings go.
    expect(api?.drawings).toHaveLength(1);
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.getAttribute('aria-label')).toBe('Clear all drawings?');
    const confirm = [...(dialog?.querySelectorAll('button') ?? [])].find((node) => node.textContent === 'Clear all');
    expect(confirm).toBeDefined();
    await act(async () => {
      confirm?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(api?.drawings).toHaveLength(0);
  });
});

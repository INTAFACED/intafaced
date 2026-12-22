// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle } from '../../../../data/types';
import type { ChartHost } from '../chart-host';
import { DrawingToolbar } from './DrawingToolbar';
import { ObjectTree } from './ObjectTree';
import { useDrawings, type DrawingsApi, type DrawingsOptions } from './useDrawings';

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

async function mount(chart: ChartHost, options: DrawingsOptions, data: Candle[] = bars) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<Harness chart={chart} options={options} bars={data} />));
}

const button = (label: string) =>
  [...host.querySelectorAll('button')].find((node) => node.textContent?.trim() === label || node.getAttribute('aria-label') === label);
const press = (label: string) => act(async () => button(label)?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
const clickChart = (handlers: Clicks, x: number, y: number, pointerType?: 'mouse' | 'touch') =>
  act(async () => {
    const init = { clientX: x, clientY: y, button: 0, bubbles: true };
    const event = (type: string) => Object.assign(new MouseEvent(type, init), pointerType ? { pointerType } : {});
    handlers.element.dispatchEvent(event('pointerdown'));
    window.dispatchEvent(event('pointerup'));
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
  it('places a point where the chart crosshair reads it when the chart starts on a fractional pixel (#12208)', async () => {
    const fake = fakeHost();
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
    const crosshair = { x: 105 - 0.25, y: 495 - 394.5 };
    await clickChart(fake.handlers, 105.5, 495.5, 'mouse');
    await clickChart(fake.handlers, 205.5, 455.5, 'mouse');
    expect(api?.drawings[0]!.points[0]).toEqual({
      time: T0 + Math.round(crosshair.x / 10) * 60,
      price: fake.host.main.coordinateToPrice(crosshair.y)?.toFixed(2),
    });
    expect(api?.drawings[0]!.points[0]).toEqual({ time: T0 + 600, price: '149.75' });
    await press('Trend line');
    await clickChart(fake.handlers, 105.5, 495.5, 'touch');
    await clickChart(fake.handlers, 205.5, 455.5, 'touch');
    expect(api?.drawings[1]!.points[0]).toEqual({ time: T0 + 660, price: '149.50' });
  });

  // Catches: a magnet snap storing the bar's price as the feed writes it ("100.5") instead of at the tick ("100.50"), so the
  // object tree shows another number than every other point; types see one Decimal string either way.
  it('stores a magnet-snapped point at the tick, not as the feed writes the bar price (#15442)', async () => {
    const fake = fakeHost();
    const feed = bars.map((bar) => ({ ...bar, o: '90', h: '110', l: '80', c: '100.5' }));
    await mount(fake.host, { ...baseOptions(), snap: { on: true, keep: () => {} } }, feed);
    await press('Horizontal line');
    const threePixelsAboveTheClose = 196;
    await clickChart(fake.handlers, 105, threePixelsAboveTheClose, 'mouse');
    expect(api?.drawings[0]!.points[0]!.price).toBe('100.50');
  });

  // Catches: a horizontal line drawn with no price on the price axis; a trader marking support cannot read the level to set a
  // limit order, and the canvas stroke alone passes every other check.
  it('shows a placed horizontal line price on the price axis at the line (#16075)', async () => {
    const fake = fakeHost();
    await mount(fake.host, baseOptions());
    await press('Horizontal line');
    await clickChart(fake.handlers, 105, 196, 'mouse');
    const primitive = fake.attach.mock.calls[0]![0] as { priceAxisViews?(): Array<{ text(): string; coordinate(): number }> };
    expect((primitive.priceAxisViews?.() ?? []).map((label) => [label.text(), label.coordinate()])).toEqual([['102.00', 196]]);
  });

  // Catches: every chart asking the page for its colours on each paint with nothing drawn, so sixteen live charts force a style
  // pass each and a key press waits three times as long; the pictures stay right, and no type or check sees the time.
  it('asks the page for no colour while nothing is drawn', async () => {
    const fake = fakeHost();
    await mount(fake.host, baseOptions());
    const primitive = fake.attach.mock.calls[0]![0] as { priceAxisViews?(): unknown[] };
    const asked = vi.spyOn(globalThis, 'getComputedStyle');
    expect(primitive.priceAxisViews?.()).toEqual([]);
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
  });
});

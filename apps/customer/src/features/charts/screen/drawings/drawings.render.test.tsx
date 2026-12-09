// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle } from '../../../../data/types';
import type { ChartHost } from '../chart-host';
import { DrawingToolbar } from './DrawingToolbar';
import { ObjectTree } from './ObjectTree';
import { useDrawings, type DrawingsApi, type DrawingsOptions } from './useDrawings';

vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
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
});

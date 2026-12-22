// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Candle } from '../../../../data/types';
import type { ChartHost } from '../chart-host';
import type { DrawingsPrimitive } from './primitive';
import { useDrawings, type DrawingsApi, type DrawingsOptions } from './useDrawings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const T0 = 1_700_006_400;
const SPACING = 10;
const PRICE_AT = (y: number) => 200 - y / 2;
const candles = (minutes: number, count: number, from = T0): Candle[] =>
  Array.from({ length: count }, (_, i) => ({
    t: (from + i * minutes * 60) * 1000,
    o: '100.00',
    h: '101.00',
    l: '99.00',
    c: '100.50',
    v: '1',
    filled: false,
  }));

const fake = <T,>(part: Partial<T>): T => part as T;

class Chart {
  readonly element = document.createElement('div');
  bars: Candle[];
  primitive: DrawingsPrimitive | null = null;
  readonly host: ChartHost;
  constructor(bars: Candle[], symbol = 'TEST/USDT') {
    this.bars = bars;
    const at = (time: number) => this.bars.findIndex((bar) => bar.t / 1000 === time);
    const timeScale = fake<ReturnType<ChartHost['chart']['timeScale']>>({
      coordinateToTime: (x: number) => {
        const bar = this.bars[Math.round(x / SPACING)];
        return bar ? bar.t / 1000 : null;
      },
      timeToCoordinate: (time: number) => (at(time) < 0 ? null : at(time) * SPACING),
    });
    const chart = fake<ChartHost['chart']>({ timeScale: () => timeScale, applyOptions: () => {} });
    const main = fake<ChartHost['main']>({
      coordinateToPrice: PRICE_AT,
      priceToCoordinate: (price: number) => (200 - price) * 2,
      attachPrimitive: (one) => {
        this.primitive = one as DrawingsPrimitive;
        this.primitive.attached({ chart: { ...chart, chartElement: () => this.element }, series: main, requestUpdate: () => {} });
      },
      detachPrimitive: () => {},
      getPane: () => ({ paneIndex: () => 0, getHeight: () => 400, getSeries: () => [] }),
    });
    this.host = fake<ChartHost>({ chart, main, element: this.element, tickSize: '0.01', symbol });
    document.body.append(this.element);
  }
  paint() {
    const context = new Proxy(fake<CanvasRenderingContext2D>({}), { get: (kept, name) => Reflect.get(kept, name) ?? (() => {}) });
    const view = this.primitive!.paneViews()[0]!.renderer();
    view.draw({ useMediaCoordinateSpace: (scope) => scope({ context, mediaSize: { width: 1000, height: 400 } }) });
    return this.primitive!.current();
  }
  xs() {
    return this.paint().map((plan) => plan.ops.flatMap((op) => (op.op === 'line' ? [op.x1, op.x2] : [])));
  }
  async drag(from: [number, number], to: [number, number]) {
    this.paint();
    const event = (type: string, [clientX, clientY]: [number, number]) =>
      Object.assign(new MouseEvent(type, { clientX, clientY, button: 0, bubbles: true }), { pointerType: 'mouse' });
    await act(async () => void this.element.dispatchEvent(event('pointerdown', from)));
    await act(async () => void window.dispatchEvent(event('pointermove', to)));
    await act(async () => void window.dispatchEvent(event('pointerup', to)));
  }
  click = (x: number, y: number) => this.drag([x, y], [x, y]);
}

const storage = () => {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
};
let ids = 0;
const options = (symbol = 'TEST/USDT'): DrawingsOptions => ({
  userId: 'u1',
  workbench: 'main',
  symbol,
  tickSize: '0.01',
  limits: { drawingCap: 50, brushPointCap: 2000 },
  storage: storage(),
  newId: () => `d${++ids}`,
});

let box: HTMLDivElement;
let root: Root;
const apis: DrawingsApi[] = [];
function One({ chart, kept, at }: { chart: Chart; kept: DrawingsOptions; at: number }) {
  apis[at] = useDrawings(chart.host, chart.bars, kept);
  return null;
}
let shown: Array<{ chart: Chart; kept: DrawingsOptions }> = [];
const show = () =>
  act(async () =>
    root.render(
      <>
        {shown.map((one, at) => (
          <One key={at} at={at} {...one} />
        ))}
      </>,
    ),
  );
const open = async (...charts: Chart[]) => {
  shown = charts.map((chart) => ({ chart, kept: options(chart.host.symbol) }));
  await show();
};
const key = (name: string, more: KeyboardEventInit = {}) =>
  act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more })));
const place = async (at: number, tool: Parameters<DrawingsApi['setTool']>[0], ...points: Array<[number, number]>) => {
  await act(async () => apis[at]!.setTool(tool));
  for (const [x, y] of points) await shown[at]!.chart.click(x, y);
};

beforeEach(() => {
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
  apis.length = 0;
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});

describe('a drawing stays where it was drawn', () => {
  // Catches: a line vanishing on a longer interval because no candle opens at the minute it was drawn; the times are plain numbers, so types pass, and every other drawing test stays on one interval.
  it('is still on the chart, at its time, after a longer interval puts its candle inside a bigger one', async () => {
    const chart = new Chart(candles(1, 60));
    await open(chart);
    await place(0, 'trend', [500, 100], [590, 140]);
    const drawn = apis[0]!.drawings[0]!.points;
    chart.bars = candles(15, 60, T0 - 56 * 15 * 60);
    await show();
    expect(chart.xs()).toEqual([[590, 590]]);
    expect(apis[0]!.drawings[0]!.points).toEqual(drawn);
  });

  // Catches: a line vanishing on a shorter interval that loads only newer candles; it takes the before-the-first-candle branch, which no other test reaches.
  it('is still on the chart when a shorter interval loads only candles that opened after it was drawn', async () => {
    const chart = new Chart(candles(60, 60));
    await open(chart);
    await place(0, 'trend', [0, 100], [590, 140]);
    chart.bars = candles(1, 60, T0 + 59 * 3600);
    await show();
    expect(chart.xs()).toEqual([[-59 * 60 * SPACING, 0]]);
  });

  // Catches: a line drawn into the future refused, or slid along as candles print; nothing else places a point past the last candle.
  it('can end to the right of the newest candle, and keeps that time when the candle prints', async () => {
    const chart = new Chart(candles(1, 60));
    await open(chart);
    await place(0, 'trend', [500, 100], [650, 140]);
    expect(apis[0]!.drawings[0]!.points[1]!.time).toBe(T0 + 65 * 60);
    expect(chart.xs()).toEqual([[500, 650]]);
    chart.bars = candles(1, 70);
    await show();
    expect(chart.xs()).toEqual([[500, 650]]);
  });

  // Catches: moving a line up or down on 15m quietly rounding the time saved for it, which 1m then shows in the wrong place; the saved value stays valid, so the schema passes.
  it('keeps its exact time when only its price is moved on a longer interval', async () => {
    const chart = new Chart(candles(1, 60));
    await open(chart);
    await place(0, 'trend', [100, 100], [230, 140]);
    chart.bars = candles(15, 60);
    await show();
    await act(async () => apis[0]!.select(apis[0]!.drawings[0]!.id));
    await chart.drag([10, 140], [10, 180]);
    expect(apis[0]!.drawings[0]!.points[1]).toEqual({ time: T0 + 23 * 60, price: '110.00' });
  });
});

describe('an average from the candle pressed', () => {
  // Catches: a line that starts on another candle, weighs a candle twice, or stays on its old anchor after a drag or a reload; every one of those is still a valid drawing to types and schema.
  it('starts there, is the volume-weighted price from there on, and follows its dot to another candle', async () => {
    const bars = candles(1, 60).map((bar, i) => ({ ...bar, h: String(110 + i), l: '90', c: '100', v: String(1 + (i % 3)) }));
    const chart = new Chart(bars);
    await open(chart);
    await place(0, 'anchoredVwap', [200, 100]);
    const expected = (from: number) =>
      bars.slice(from).map((_, n, part) => {
        const read = part.slice(0, n + 1);
        const volume = read.reduce((sum, bar) => sum + Number(bar.v), 0);
        const price = read.reduce((sum, bar) => sum + ((Number(bar.h) + 190) / 3) * Number(bar.v), 0) / volume;
        return [(from + n) * SPACING, (200 - price) * 2];
      });
    const line = () => chart.paint().flatMap((plan) => plan.ops.flatMap((op) => (op.op === 'poly' ? op.pts : [])));
    const near = (from: number) => expected(from).map((point) => point.map((value) => expect.closeTo(value, 6)));
    expect(line()).toEqual(near(20));
    const [x, y] = line()[0]!;
    await chart.drag([x, y], [350, 300]);
    expect(line()).toEqual(near(35));
    expect(apis[0]!.figures(apis[0]!.drawings[0]!)).toHaveLength(1);
    apis.length = 0;
    await act(async () => root.render(null));
    await show();
    expect(line()).toEqual(near(35));
    chart.bars = bars.slice(40);
    await show();
    expect(line()).toEqual([]);
    expect(apis[0]!.figures(apis[0]!.drawings[0]!)).toEqual(['It starts before the candles on this chart, so no line is drawn.']);
  });
});

describe('a drawing is easy to take hold of', () => {
  // Catches: a press on a line panning the chart instead of taking hold of it; the other drawing tests only place drawings.
  it('moves by its line in one press, without choosing it first', async () => {
    const chart = new Chart(candles(1, 60));
    await open(chart);
    await place(0, 'trend', [100, 100], [300, 100]);
    await act(async () => apis[0]!.select(null));
    await chart.drag([200, 100], [220, 140]);
    expect(apis[0]!.drawings[0]!.points).toEqual([
      { time: T0 + 12 * 60, price: '130.00' },
      { time: T0 + 32 * 60, price: '130.00' },
    ]);
    expect(apis[0]!.selectedId).toBe(apis[0]!.drawings[0]!.id);
  });

  // Catches: pulling one end of a line that is not chosen moving the whole line; both answers are valid drawings to types and schema.
  it('changes one end by pulling that end, without choosing it first', async () => {
    const chart = new Chart(candles(1, 60));
    await open(chart);
    await place(0, 'trend', [100, 100], [300, 100]);
    await act(async () => apis[0]!.select(null));
    await chart.drag([300, 100], [350, 140]);
    expect(apis[0]!.drawings[0]!.points).toEqual([
      { time: T0 + 10 * 60, price: '150.00' },
      { time: T0 + 35 * 60, price: '130.00' },
    ]);
  });

  // Catches: pulling the end of a chosen brush stroke moving the whole stroke, or its body moving one point; both leave a valid stroke.
  it('a chosen brush stroke changes one end by its dot and moves whole by its body', async () => {
    const chart = new Chart(candles(1, 60));
    await open(chart);
    await act(async () => apis[0]!.setTool('brush'));
    await chart.drag([100, 100], [300, 100]);
    await act(async () => apis[0]!.setTool('cursor'));
    await act(async () => apis[0]!.select(apis[0]!.drawings[0]!.id));
    await chart.drag([300, 100], [350, 140]);
    expect(apis[0]!.drawings[0]!.points).toEqual([
      { time: T0 + 10 * 60, price: '150.00' },
      { time: T0 + 35 * 60, price: '130.00' },
    ]);
    await chart.drag([225, 120], [235, 140]);
    expect(apis[0]!.drawings[0]!.points).toEqual([
      { time: T0 + 11 * 60, price: '140.00' },
      { time: T0 + 36 * 60, price: '120.00' },
    ]);
  });

  // Catches: a click that only chooses a line also moving its price and filling undo; a saved price that is slightly wrong looks valid everywhere else.
  it('stays put under a press that slips two pixels, and leaves nothing to undo', async () => {
    const chart = new Chart(candles(1, 60));
    await open(chart);
    await place(0, 'horizontal', [100, 100]);
    await chart.drag([200, 100], [200, 102]);
    expect(apis[0]!.drawings[0]!.points[0]!.price).toBe('150.00');
    await act(async () => apis[0]!.undo());
    expect(apis[0]!.drawings).toEqual([]);
  });

  // Catches: a locked line dragged by the one-press hold, which starts without choosing the line first; the lock is one flag that no type ties to dragging.
  it('never moves while it is locked', async () => {
    const chart = new Chart(candles(1, 60));
    await open(chart);
    await place(0, 'horizontal', [100, 100]);
    await act(async () => apis[0]!.setLocked(apis[0]!.drawings[0]!.id, true));
    await chart.drag([200, 100], [200, 160]);
    expect(apis[0]!.drawings[0]!.points[0]!.price).toBe('150.00');
  });
});

describe('the drawing keys work on the chart in use, and only there', () => {
  // Catches: Ctrl+Z on one chart taking a drawing off the other, because each chart listens on the same window; other tests mount a single chart.
  it('undoes the last drawing on the chart it was drawn on and leaves the other chart alone', async () => {
    await open(new Chart(candles(1, 60)), new Chart(candles(1, 60), 'OTHER/USDT'));
    await place(0, 'horizontal', [100, 100]);
    await place(1, 'horizontal', [100, 100]);
    await key('z', { ctrlKey: true });
    expect(apis.map((api) => api.drawings.length)).toEqual([1, 0]);
    await shown[0]!.chart.click(500, 390);
    await key('z', { ctrlKey: true });
    expect(apis.map((api) => api.drawings.length)).toEqual([0, 0]);
  });

  // Catches: Delete, pressed in an order review, removing a drawing hidden behind it; only a real key press with a dialog in the page shows it.
  it('deletes with the drawing menu open, and never behind a window that covers the chart', async () => {
    await open(new Chart(candles(1, 60)));
    await place(0, 'horizontal', [100, 100]);
    const cover = document.createElement('div');
    cover.setAttribute('role', 'dialog');
    document.body.append(cover);
    await key('Delete');
    expect(apis[0]!.drawings).toHaveLength(1);
    cover.dataset.drawingKeys = '';
    await key('Delete');
    expect(apis[0]!.drawings).toHaveLength(0);
  });
});

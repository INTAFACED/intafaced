// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { firstHeldValue, percentBase, rebasePoints, type DrawnPoint } from './chart-style';

// The real chart library, not a stand-in: J-charts-desk-17 #2 failed on main because the library's logical index 0 is
// the chart's shared time scale, so a compared line whose bars start after the main market's held no point there.
// TEST bars, not published figures.
interface Series {
  setData(data: unknown[]): void;
  dataByIndex(index: number, mismatchDirection?: number): unknown;
}
interface Lib {
  createChart(
    element: HTMLElement,
    options: Record<string, unknown>,
  ): {
    addSeries(definition: unknown, options?: Record<string, unknown>): Series;
    remove(): void;
  };
  CandlestickSeries: unknown;
  LineSeries: unknown;
}

let lib: Lib;
let element: HTMLDivElement;
let remove: (() => void) | null = null;
beforeAll(async () => {
  // The test DOM has no canvas to draw on; what is read back needs none, so drawing goes nowhere.
  const nowhere: Record<string, unknown> = {
    measureText: () => ({ width: 10, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 5 }),
  };
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy(nowhere, { get: (t, k: string) => (k in t ? t[k] : () => undefined), set: () => true });
  } as never;
  await import('../../features/trade/vendor/lightweight-charts.standalone.production.js');
  lib = (globalThis as { LightweightCharts?: Lib }).LightweightCharts!;
});
afterEach(() => {
  remove?.();
  remove = null;
  element?.remove();
});

// Reads a "#rrggbb" colour, as the test DOM's computed style cannot.
const hex = (colour: string) => {
  const n = parseInt(/^#([0-9a-f]{6})$/i.exec(colour)?.[1] ?? '000000', 16);
  return [n >> 16, (n >> 8) & 255, n & 255, 1];
};

const MINUTE = 60;
const START = 1_700_000_000;
const candles = (from: number, closes: number[]) =>
  closes.map((close, i) => ({ time: START + (from + i) * MINUTE, open: close, high: close, low: close, close }));
const line = (from: number, values: number[]) => values.map((value, i) => ({ time: START + (from + i) * MINUTE, value }));

/** A chart with a main candle series and one compared line, each rebased to its own first bar, as percent mode draws. */
function chartWith(mainFrom: number, lineFrom: number) {
  element = document.createElement('div');
  document.body.append(element);
  const chart = lib.createChart(element, { width: 800, height: 400, layout: { colorParsers: [hex] } });
  remove = () => chart.remove();
  const main = chart.addSeries(lib.CandlestickSeries);
  const compared = chart.addSeries(lib.LineSeries);
  const mainBars = candles(mainFrom, [100, 105, 110, 120]) as DrawnPoint[];
  const lineBars = line(lineFrom, [10, 11, 12]) as DrawnPoint[];
  main.setData(rebasePoints(mainBars, percentBase(mainBars)!));
  compared.setData(rebasePoints(lineBars, percentBase(lineBars)!));
  return { main, compared };
}

describe('the first value the library holds for a series', () => {
  it('reads a compared line from its own first bar when the main market started earlier', () => {
    const { main, compared } = chartWith(0, 2);
    // The shared index 0 is the main market's first bar: the compared line has no point there.
    expect(compared.dataByIndex(0)).toBeNull();
    expect(firstHeldValue(compared)?.toFixed(2)).toBe('0.00');
    expect(firstHeldValue(main)?.toFixed(2)).toBe('0.00');
  });

  it('reads the main series from its own first bar when the compared market started earlier', () => {
    const { main, compared } = chartWith(3, 0);
    expect(main.dataByIndex(0)).toBeNull();
    expect(firstHeldValue(main)?.toFixed(2)).toBe('0.00');
    expect(firstHeldValue(compared)?.toFixed(2)).toBe('0.00');
  });

  it('reads the first point, not a later one, when both start together', () => {
    const { main, compared } = chartWith(0, 0);
    expect(firstHeldValue(main)).toBe(0);
    expect(firstHeldValue(compared)).toBe(0);
  });
});

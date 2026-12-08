// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Candle } from '../../../data/types';
import { barNumber, type ChartApi, type ChartHost, type ChartLib } from '../chart-host';
import { visibleBars } from '../chart-files';
import { useDrawings, type DrawingsApi } from './useDrawings';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

// The real chart library, not a stand-in: its bar numbers count from the earliest bar of any market on the chart,
// so a comparison with a longer history moves the main market's bars along them. TEST bars, not published figures.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const MINUTE = 60;
const START = 1_699_999_980;
const COUNT = 60;
const bars: Candle[] = Array.from({ length: COUNT }, (_, i) => ({
  t: (START + i * MINUTE) * 1000,
  o: '100.00',
  h: '101.00',
  l: '99.00',
  c: '100.50',
  v: '1',
  filled: false,
}));

let lib: ChartLib & { createChart(element: HTMLElement, options: Record<string, unknown>): ChartApi };
beforeAll(async () => {
  // The test DOM has no canvas to draw on; what is read back needs none, so drawing goes nowhere.
  const nowhere: Record<string, unknown> = { measureText: () => ({ width: 10, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 5 }) };
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy(nowhere, { get: (t, k: string) => (k in t ? t[k] : () => undefined), set: () => true });
  } as never;
  await import('../../../features/trade/vendor/lightweight-charts.standalone.production.js');
  lib = (globalThis as { LightweightCharts?: typeof lib }).LightweightCharts!;
});

let root: Root | null = null;
let chart: ChartApi | null = null;
let element: HTMLDivElement;
afterEach(() => {
  act(() => root?.unmount());
  chart?.remove();
  element.remove();
});

const hex = (colour: string) => {
  const n = parseInt(/^#([0-9a-f]{6})$/i.exec(colour)?.[1] ?? '000000', 16);
  return [n >> 16, (n >> 8) & 255, n & 255, 1];
};

/** The main market's 60 bars with `compared` other markets, each starting 100 bars or more before it. */
function hostWith(compared: number): ChartHost {
  element = document.createElement('div');
  document.body.append(element);
  chart = lib.createChart(element, { width: 800, height: 400, layout: { colorParsers: [hex] } });
  const main = chart.addSeries(lib.CandlestickSeries);
  main.setData(bars.map((b) => ({ time: b.t / 1000, open: 100, high: 101, low: 99, close: 100.5 })));
  for (let n = 1; n <= compared; n += 1)
    chart
      .addSeries(lib.LineSeries)
      .setData(Array.from({ length: COUNT + n * 100 }, (_, i) => ({ time: START + (i - n * 100) * MINUTE, value: 100 })));
  return { lib, chart, main, element, tickSize: '0.01', symbol: 'BTC/USDT' };
}

describe.each([1, 3])('with %i longer comparisons on the chart', (compared) => {
  it('saves a trend line at the two candles clicked', async () => {
    const host = hostWith(compared);
    const scale = host.chart.timeScale();
    scale.setVisibleRange({ from: START, to: START + (COUNT - 1) * MINUTE });
    let api: DrawingsApi | null = null;
    function Probe() {
      api = useDrawings(host, bars, {
        userId: 'u1',
        workbench: 'main',
        symbol: 'BTC/USDT',
        tickSize: '0.01',
        limits: { drawingCap: 50, brushPointCap: 2000 },
        storage: null,
      });
      return null;
    }
    root = createRoot(document.createElement('div'));
    await act(async () => root!.render(<Probe />));
    await act(async () => api!.setTool('trend'));
    for (const at of [10, 40])
      await act(async () => {
        const init = { clientX: scale.timeToCoordinate(bars[at]!.t / 1000)!, clientY: 150, button: 0, bubbles: true };
        element.dispatchEvent(new MouseEvent('pointerdown', init));
        window.dispatchEvent(new MouseEvent('pointerup', init));
      });
    expect(api!.doc.drawings.map((d) => d.points.map((p) => p.time))).toEqual([[bars[10]!.t / 1000, bars[40]!.t / 1000]]);
  });

  it('exports every bar in view', async () => {
    const { chart: api } = hostWith(compared);
    api.timeScale().setVisibleRange({ from: bars[5]!.t / 1000, to: bars[50]!.t / 1000 });
    // The library moves the view on its next frame.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const shown = visibleBars(bars, api.timeScale().getVisibleLogicalRange(), (bar) => barNumber(api, bar));
    expect(shown).toEqual(bars.slice(5, 51));
  });
});

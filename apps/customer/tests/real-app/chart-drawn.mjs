/**
 * What the chart library itself holds for a chart on the page, read back from the library's own objects, so a check on
 * it is a check on the drawing and never on the app's props (intafaced#13831). The page's copy of the vendored Lightweight
 * Charts (`features/trade/vendor`) puts itself on `window.LightweightCharts`; `spyOnCharts` wraps that global before the
 * app reads it, so every chart the app makes is kept with the element it draws in. Nothing the app draws is changed.
 * The demo world's desk-fit tests read the same way, with the crosshair too (features/trade/screen/perps/testing/
 * chart-drawn.test-util.mjs).
 */

/** Before the page loads: keep each chart the app makes, with the element it draws in. */
export async function spyOnCharts(page) {
  await page.addInitScript(() => {
    const charts = [];
    Object.defineProperty(window, '__drawnCharts', { value: charts });
    let lib;
    Object.defineProperty(window, 'LightweightCharts', {
      configurable: true,
      get: () => lib,
      set: (real) => {
        lib = {
          ...real,
          createChart(element, options) {
            const chart = real.createChart(element, options);
            const entry = { element, chart };
            charts.push(entry);
            return chart;
          },
        };
      },
    });
  });
}

/**
 * The chart drawn in `host` (a `pc-host` element), as the library holds it now: its own options (grid, time scale, price
 * scale) and every series on every pane, each with its type, options, newest point, bars and price lines. Function
 * options (formatters) are left out.
 */
export function drawnChart(host) {
  return host.evaluate((element) => {
    const entry = window.__drawnCharts.findLast((one) => one.element === element);
    if (!entry) throw new Error('no chart the spy saw draws in this element');
    const { chart } = entry;
    const series = chart.panes().flatMap((pane, paneIndex) =>
      pane.getSeries().map((one) => {
        const data = one.data();
        return {
          pane: paneIndex,
          type: one.seriesType(),
          options: one.options(),
          last: data.at(-1) ?? null,
          bars: data,
          lines: one.priceLines().map((line) => line.options()),
        };
      }),
    );
    return JSON.parse(JSON.stringify({ options: chart.options(), series, range: chart.timeScale().getVisibleLogicalRange() }));
  });
}

/**
 * The chart's main series, the market's bars: its candles or bars, or, drawn as a line or an area with no comparison or
 * indicator on the chart, its one line or area.
 */
export const mainSeries = (drawn) =>
  drawn.series.find((s) => s.pane === 0 && (s.type === 'Candlestick' || s.type === 'Bar')) ??
  drawn.series.find((s) => s.pane === 0 && (s.type === 'Line' || s.type === 'Area'));

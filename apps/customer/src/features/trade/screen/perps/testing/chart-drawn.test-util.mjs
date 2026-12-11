/**
 * What the chart library itself holds for a chart on the page, read back from the library's own objects, so a check on
 * it is a check on the drawing and never on the app's props (intafaced#13831). The page's copy of the vendored Lightweight
 * Charts (`features/trade/vendor`) puts itself on `window.LightweightCharts`; `spyOnCharts` wraps that global before the
 * app reads it, so every chart the app makes is kept with the element it draws in, every crosshair the app sets on one
 * (the desk's crosshair snap, shared/crosshair-snap.ts) is recorded before the library draws it, and the library's own
 * crosshair moves are counted. Nothing the app draws is changed. Used by the browser tests on the demo world and on the
 * running stack alike.
 */

/** Before the page loads: keep each chart the app makes, and each crosshair the app sets on it. */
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
            const entry = { element, chart, crosshairs: [], moves: 0 };
            // The library's own crosshair moves (the pointer over the plot), heard before the app's: by the time a move is
            // counted here, the app has answered it.
            chart.subscribeCrosshairMove(() => {
              entry.moves += 1;
            });
            const set = chart.setCrosshairPosition.bind(chart);
            chart.setCrosshairPosition = (price, time, series) => {
              entry.crosshairs.push({ price, time });
              return set(price, time, series);
            };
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

/** The crosshairs the app has set on the chart in `host` since the page opened, oldest first: `{ price, time }`. */
export function crosshairsSet(host) {
  return host.evaluate((element) => window.__drawnCharts.findLast((one) => one.element === element).crosshairs.slice());
}

/** How many crosshair moves the library has raised on the chart in `host` (the pointer moving over its plot). */
export function crosshairMoves(host) {
  return host.evaluate((element) => window.__drawnCharts.findLast((one) => one.element === element).moves);
}

/**
 * The chart's main series, the market's bars: its candles or bars, or, drawn as a line or an area with no comparison or
 * indicator on the chart, its one line or area.
 */
export const mainSeries = (drawn) =>
  drawn.series.find((s) => s.pane === 0 && (s.type === 'Candlestick' || s.type === 'Bar')) ??
  drawn.series.find((s) => s.pane === 0 && (s.type === 'Line' || s.type === 'Area'));

/**
 * Whether two colours are the same colour as the browser resolves them (`#a6d94e` and `rgb(166, 217, 78)` are).
 */
export function sameColour(page, a, b) {
  return page.evaluate(
    ([x, y]) => {
      // The colour as the browser resolves it on an element; a value it cannot read leaves the element's colour unset.
      const resolve = (colour) => {
        const probe = document.createElement('span');
        probe.style.color = colour;
        if (probe.style.color === '') return null;
        document.body.append(probe);
        const resolved = getComputedStyle(probe).color;
        probe.remove();
        return resolved;
      };
      return resolve(x) !== null && resolve(x) === resolve(y);
    },
    [a, b],
  );
}

/** The colour a role token (`--lit-study-1`) has in the box the chart draws in. */
export const tokenIn = (host, token) => host.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name).trim(), token);

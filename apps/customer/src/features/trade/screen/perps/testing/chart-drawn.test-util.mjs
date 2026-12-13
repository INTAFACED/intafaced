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

export function crosshairsSet(host) {
  return host.evaluate((element) => window.__drawnCharts.findLast((one) => one.element === element).crosshairs.slice());
}

export function crosshairMoves(host) {
  return host.evaluate((element) => window.__drawnCharts.findLast((one) => one.element === element).moves);
}

export const mainSeries = (drawn) =>
  drawn.series.find((s) => s.pane === 0 && (s.type === 'Candlestick' || s.type === 'Bar')) ??
  drawn.series.find((s) => s.pane === 0 && (s.type === 'Line' || s.type === 'Area'));

export function sameColour(page, a, b) {
  return page.evaluate(
    ([x, y]) => {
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

export const tokenIn = (host, token) => host.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name).trim(), token);

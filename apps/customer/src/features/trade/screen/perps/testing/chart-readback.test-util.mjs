export async function watchCharts(page) {
  await page.addInitScript(() => {
    const charts = new Map();
    Object.defineProperty(window, '__desk', { value: { charts } });
    let library;
    Object.defineProperty(window, 'LightweightCharts', {
      configurable: true,
      get: () => library,
      set: (real) => {
        const createChart = (element, options) => {
          const chart = real.createChart(element, options);
          charts.set(element, chart);
          return chart;
        };
        library = { ...real, createChart };
      },
    });
  });
}

export const readChart = (plot) =>
  plot.evaluate(async (el) => {
    const { charts } = window.__desk;
    const chart = charts.get(el);
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    for (let n = 0; n < 3; n += 1) await frame();
    chart.applyOptions({});
    for (let n = 0; n < 2; n += 1) await frame();
    const scale = chart.timeScale();
    const main = chart
      .panes()[0]
      .getSeries()
      .find((one) => one.seriesType() === 'Candlestick');
    const { barSpacing } = scale.options();
    const lines = main.priceLines().map((line) => ({ ...line.options(), y: main.priceToCoordinate(line.options().price) }));
    const plot = el.getBoundingClientRect();
    const boxOf = (one) => {
      const { left, right, top, bottom } = one.getBoundingClientRect();
      return {
        text: one.innerText.replace(/\s+/g, ' ').trim(),
        kind: one.dataset.kind,
        ink: getComputedStyle(one.querySelector('.chart-tag-words') ?? one).color,
        ground: getComputedStyle(one).backgroundColor,
        left: left - plot.left,
        right: right - plot.left,
        top: top - plot.top,
        bottom: bottom - plot.top,
      };
    };
    const seen = (selector) =>
      [...el.closest('.chart-body').querySelectorAll(selector)].filter((one) => one.getClientRects().length > 0).map(boxOf);
    const newest = scale.logicalToCoordinate(scale.timeToIndex(main.data().at(-1).time)) + barSpacing / 2;
    return {
      newest,
      width: scale.width(),
      paneHeight: chart.panes()[0].getHeight(),
      barSpacing,
      until: scale.getVisibleRange().to,
      from: scale.getVisibleRange().from,
      tags: seen('.chart-tag:is([data-at="view"], [data-at="draft"]), .chart-guest'),
      edge: seen('.chart-tag:is([data-at="above"], [data-at="below"], [data-at="more"])'),
      last: seen('.chart-last')[0] ?? null,
      clock: seen('.chart-last-clock')[0] ?? null,
      quote: seen('.chart-quote'),
      bell: seen('.price-bell'),
      bar: seen('.db-bar')[0] ?? null,
      handles: seen('.lt-chart-mark'),
      lines: lines.map(({ title, price, lineStyle, lineVisible, axisLabelVisible, color, y }) => ({
        title,
        price,
        lineStyle,
        lineVisible,
        axisLabelVisible,
        color,
        y,
      })),
      crosshair: [chart.options().crosshair.vertLine.labelVisible, chart.options().crosshair.horzLine.labelVisible],
    };
  });

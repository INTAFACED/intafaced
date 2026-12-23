export async function watchCharts(page) {
  await page.addInitScript(() => {
    const charts = new Map();
    const words = [];
    Object.defineProperty(window, '__desk', { value: { charts, words } });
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
    // The chart can paint a canvas twice in one frame, and people see only the last: what is wiped is forgotten.
    const forget = (canvas) => words.splice(0, words.length, ...words.filter((one) => one.canvas !== canvas));
    const { fillRect, clearRect, fillText } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.fillRect = function (...area) {
      if (this.globalCompositeOperation === 'copy') forget(this.canvas);
      return fillRect.apply(this, area);
    };
    CanvasRenderingContext2D.prototype.clearRect = function (...area) {
      forget(this.canvas);
      return clearRect.apply(this, area);
    };
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...rest) {
      if (words.length > 5000) words.length = 0;
      words.push({
        canvas: this.canvas,
        text,
        end: this.textAlign === 'right' ? x : x + this.measureText(text).width,
        x,
        y,
        ink: this.fillStyle,
      });
      return fillText.call(this, text, x, y, ...rest);
    };
  });
}

const PAD_PX = (5 / 12) * 13;

export const readChart = (plot) =>
  plot.evaluate(async (el, pad) => {
    const { charts, words } = window.__desk;
    const chart = charts.get(el);
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    for (let n = 0; n < 3; n += 1) await frame();
    words.length = 0;
    chart.applyOptions({});
    for (let n = 0; n < 2; n += 1) await frame();
    const scale = chart.timeScale();
    const main = chart
      .panes()[0]
      .getSeries()
      .find((one) => one.seriesType() === 'Candlestick');
    const { barSpacing } = scale.options();
    const lines = main.priceLines().map((line) => ({ ...line.options(), y: main.priceToCoordinate(line.options().price) }));
    const row = el.querySelector('tr');
    const inPlot = (canvas) => canvas.closest('tr') === row && Math.abs(canvas.getBoundingClientRect().width - scale.width()) < 2;
    const named = new Set(lines.map((line) => line.title).filter(Boolean));
    const painted = new Map(
      words.filter((one) => named.has(one.text) && inPlot(one.canvas)).map((one) => [`${one.text}@${Math.round(one.y)}`, one]),
    );
    const tags = [...painted.values()].map((one) => {
      const canvas = document.createElement('canvas').getContext('2d');
      canvas.font = `${chart.options().layout.fontSize}px ${getComputedStyle(el).fontFamily}`;
      return { text: one.text, ink: one.ink, y: one.y, left: one.end - canvas.measureText(one.text).width - pad };
    });
    const plot = el.getBoundingClientRect();
    const boxOf = (one) => {
      const { left, right, top, bottom } = one.getBoundingClientRect();
      return {
        text: one.innerText.replace(/\s+/g, ' ').trim(),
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
      tags,
      edge: seen('.off-range-line'),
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
      crosshair: chart.options().crosshair.vertLine.labelBackgroundColor + chart.options().crosshair.horzLine.labelBackgroundColor,
    };
  }, PAD_PX);

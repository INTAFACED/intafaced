import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

const GRID = 24;
const TICKET_COLUMNS = 6;

function deskOf(count) {
  const across = Math.ceil(Math.sqrt(count));
  const down = Math.ceil(count / across);
  const [w, h] = [(GRID - TICKET_COLUMNS) / across, GRID / down];
  const edge = (n, step) => Math.round(n * step);
  const charts = Array.from({ length: count }, (_, i) => {
    const [col, row] = [i % across, Math.floor(i / across)];
    const [x, y] = [edge(col, w), edge(row, h)];
    return {
      id: i === 0 ? 'chart' : `chart-${i + 1}`,
      type: 'chart',
      settings: { interval: ['5m', '15m', '1h', '4h'][i % 4] },
      grid: { x, y, w: edge(col + 1, w) - x, h: edge(row + 1, h) - y },
    };
  });
  const ticket = {
    id: 'order',
    type: 'order-entry',
    settings: { summitCustom: true, summitGrid: true, summitPlan: count },
    grid: { x: GRID - TICKET_COLUMNS, y: 0, w: TICKET_COLUMNS, h: GRID },
  };
  const perp = (symbol) => ({ symbol, venue: 'venue', kind: 'perpetual' });
  const groups = { green: perp('BTC-PERP'), ...(count > 1 ? { blue: perp('ETH-PERP') } : {}) };
  const members = Object.fromEntries([...charts, ticket].map((panel, i) => [panel.id, i < count && i % 2 === 1 ? 'blue' : 'green']));
  return { v: 2, columns: GRID, panels: [...charts, ticket], links: { members, groups } };
}

export const savedDeskOf = (count) => ({
  layouts: [],
  active: null,
  deleted: [],
  perps: { active: 'many', layouts: [{ id: 'many', name: 'Many', savedAt: '2026-12-01T00:00:00.000Z', desk: deskOf(count) }] },
});

const answerTo = (url) => demoAnswer(url, 'GET', null, { signedIn: true, now: DEMO_NOW }).json;

export async function holdsStopAndTarget(page, { stop, target }) {
  await page.route(/\/api\/v1\/venue\/orders\/open(\?|$)/, (route) => {
    const url = route.request().url();
    const answer = answerTo(url);
    const held = answerTo(url.replace('/orders/open', '/positions')).value.find((one) => one.symbol === 'BTC-PERP');
    const exit = (id, role, type, share) => {
      const price = (Number(held.entryPrice) * share).toFixed(0);
      return {
        ...answer.value.find((order) => order.symbol === 'BTC-PERP' && order.side === 'sell'),
        venueOrderId: id,
        venueClientOrderId: `0x${id.padStart(32, '0')}`,
        type,
        amount: held.size,
        remaining: held.size,
        price,
        reduceOnly: true,
        trigger: { price, role, source: 'mark', state: 'waiting', triggeredAt: null, failure: null },
      };
    };
    const exits = [exit('930001', 'take_profit', 'take_profit_market', target), exit('930002', 'stop_loss', 'stop_market', stop)];
    return route.fulfill({ json: { ...answer, value: [...answer.value, ...exits] } });
  });
}

export async function readChartLibrary(page) {
  await page.addInitScript(() => {
    const charts = [];
    Object.defineProperty(window, '__charts', { value: charts });
    let library;
    Object.defineProperty(window, 'LightweightCharts', {
      configurable: true,
      get: () => library,
      set: (real) => {
        library = {
          ...real,
          createChart(element, options) {
            const chart = real.createChart(element, options);
            const made = { element, series: [] };
            charts.push(made);
            const addSeries = chart.addSeries.bind(chart);
            chart.addSeries = (...args) => {
              const series = addSeries(...args);
              made.series.push(series);
              return series;
            };
            return chart;
          },
        };
      },
    });
  });
}

const PARTS = {
  'link key': '.pd-head-link',
  name: '.chart-symbol',
  'last price': '.chart-price',
  change: '.chart-change',
  status: '.cw-status',
  interval: '.chart-head-interval',
  'tool key': '.chart-tools > .chart-tool',
  'Long or Short key': '.order-bar > button',
  'position mark': '.order-bar > .position-pill',
  readout: '[data-testid="pc-legend"] > span',
  'volume label': '.volume-line .volume-head',
  'volume key': '.volume-fold',
  'edge tag': '.off-range-line',
  'order tag': '.lt-chart-mark',
  'price bell': '.price-bell',
  countdown: '.candle-countdown',
  'library mark': '#tv-attr-logo',
  'older note': '.older-note',
  'range row': '.chart-footer > .chart-timeframes',
  'foot key': '.chart-footer :is(button, a, .interval-now, .interval-label)',
  'price axis': '[data-testid="pc-host"] tr:first-child > td:last-child',
  'time axis': '[data-testid="pc-host"] tr:last-child > td:nth-child(2)',
};
const ALWAYS = ['name', 'last price', 'price axis', 'time axis'];
const ON_THE_PRICE_AXIS = ['countdown'];
const LABEL_PX = 18;

export function readCharts(page) {
  return page.getByTestId('venue-chart').evaluateAll(
    (mains, { PARTS, ALWAYS, ON_THE_PRICE_AXIS, LABEL_PX }) =>
      mains.map((main) => {
        const panel = main.closest('.chart-panel');
        const shownBox = (el) => {
          const whole = el.getBoundingClientRect();
          let { left, right, top, bottom } = whole;
          for (let up = el.parentElement; up && up !== panel.parentElement; up = up.parentElement) {
            const style = getComputedStyle(up);
            const box = up.getBoundingClientRect();
            if (style.overflowX !== 'visible') [left, right] = [Math.max(left, box.left), Math.min(right, box.right)];
            if (style.overflowY !== 'visible') [top, bottom] = [Math.max(top, box.top), Math.min(bottom, box.bottom)];
          }
          return { left, right, top, bottom, cut: whole.width - (right - left) > 1 || whole.height - (bottom - top) > 1 };
        };
        const seen = [];
        for (const [part, selector] of Object.entries(PARTS))
          for (const el of panel.querySelectorAll(selector)) {
            if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
            const box = shownBox(el);
            if (box.right - box.left > 1.5 && box.bottom - box.top > 1.5) seen.push({ part, el, ...box });
          }
        const plot = panel.querySelector('[data-testid="pc-host"]').getBoundingClientRect();
        for (const words of (panel.querySelector('[data-view-words]')?.dataset.viewWords || '').split(',').filter(Boolean)) {
          const [left, top, right, bottom] = words.split(' ').map(Number);
          const at = { left: plot.left + left, right: plot.left + right, top: plot.top + top, bottom: plot.top + bottom };
          seen.push({ part: 'high or low word', el: document.createElement('i'), ...at });
        }
        const box = panel.getBoundingClientRect();
        const said = (one) =>
          `${one.part} [${[one.left - box.left, one.top - box.top, one.right - box.left, one.bottom - box.top].map(Math.round)}]`;
        const faults = [];
        for (const part of ALWAYS) if (!seen.some((one) => one.part === part)) faults.push(`no ${part}`);
        for (const one of seen) {
          if (ALWAYS.includes(one.part) && (one.cut || one.el.scrollWidth > one.el.clientWidth + 1)) faults.push(`${said(one)} is cut`);
          for (const other of seen) {
            if (seen.indexOf(other) <= seen.indexOf(one) || one.el.contains(other.el) || other.el.contains(one.el)) continue;
            if ([one, other].some((x) => ON_THE_PRICE_AXIS.includes(x.part)) && [one, other].some((x) => x.part === 'price axis')) continue;
            const across = Math.min(one.right, other.right) - Math.max(one.left, other.left);
            const down = Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);
            if (across > 2 && down > 2) faults.push(`${said(one)} over ${said(other)}`);
          }
        }
        const market = panel.querySelector('.pdc').dataset.market;
        const name = panel.querySelector('.chart-symbol').value;
        if (name !== market) faults.push(`the chart of ${market} says "${name}"`);
        const made = window.__charts?.findLast((one) => panel.contains(one.element));
        const series = made?.series.findLast((one) => one.seriesType() !== 'Histogram');
        const height = series?.getPane().getHeight() ?? 0;
        const marks = (series?.priceLines() ?? []).map((line) => {
          const { price, title, axisLabelVisible, lineVisible } = line.options();
          return { price, title, labelled: axisLabelVisible, drawn: lineVisible, y: series.priceToCoordinate(price) };
        });
        const small = !seen.some((one) => one.part === 'Long or Short key');
        const last = series?.lastValueData(true);
        const rows = [
          ...(last && !last.noData ? [{ title: 'last price', y: series.priceToCoordinate(last.price) }] : []),
          ...marks.filter((mark) => mark.labelled),
        ].sort((a, b) => a.y - b.y);
        if (small)
          for (const [i, row] of rows.slice(1).entries())
            if (row.y - rows[i].y < LABEL_PX - 0.5)
              faults.push(`axis mark ${rows[i].title} at ${rows[i].y} covers ${row.title} at ${row.y}`);
        for (const mark of small ? marks : [])
          if (mark.drawn && (mark.y < 0 || mark.y > height))
            faults.push(`${mark.title} is drawn beyond the view at ${mark.y} of ${height}`);
        return {
          size: [Math.round(box.width), Math.round(box.height)],
          market,
          parts: [...new Set(seen.map((one) => one.part))],
          candles: Math.round(height),
          marks: marks.map(({ title, labelled, drawn }) => `${title}:${labelled ? 'label' : drawn ? 'line' : 'out'}`),
          faults,
        };
      }),
    { PARTS, ALWAYS, ON_THE_PRICE_AXIS, LABEL_PX },
  );
}

import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { readChart, watchCharts } from '../testing/chart-readback.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const STOP = '57900';
const TARGET = '59700';
const ABOVE_THE_VIEW = '66000';

async function manyOrders(page) {
  await page.route(/\/api\/v1\/venue\/orders\/open/, (route) => {
    const answer = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    const [one] = answer.json.value;
    let id = 920000;
    const add = (side, price, amount, extra = {}) => {
      id += 1;
      const venueClientOrderId = `0x${String(id).padStart(32, '0')}`;
      return { ...one, venueOrderId: String(id), venueClientOrderId, side, price, amount, remaining: amount, ...extra };
    };
    const exit = (price, role, type) =>
      add('sell', price, '0.25', {
        type,
        reduceOnly: true,
        trigger: { price, source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null },
      });
    const value = [
      ...answer.json.value,
      add('buy', '58760', '0.05'),
      add('buy', '58700', '0.05'),
      add('buy', '58640', '0.1'),
      add('sell', '58930', '0.04'),
      add('sell', '59010', '0.05'),
      add('sell', ABOVE_THE_VIEW, '0.02'),
      exit(STOP, 'stop_loss', 'stop_market'),
      exit(TARGET, 'take_profit', 'take_profit_market'),
    ];
    return route.fulfill({ status: 200, json: { ...answer.json, value } });
  });
}

const channel = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const light = (hex) => {
  const [r, g, b] = [1, 3, 5].map((at) => channel(parseInt(hex.slice(at, at + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
const over = (a, b) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;



const seen = (plot, frames) =>
  plot.evaluate(async (el, frames) => {
    const { charts, words } = window.__desk;
    const chart = charts.get(el);
    const row = el.querySelector('tr');
    const out = { frames: 0, bad: 0, longest: 0, first: null, last: null, differ: 0 };
    let streak = 0;
    for (let n = 0; n < frames; n += 1) {
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)));
      out.frames += 1;
      const main = chart.panes()[0].getSeries().find((one) => one.seriesType() === 'Candlestick');
      const named = new Set(main.priceLines().map((line) => line.options().title).filter(Boolean));
      const width = chart.timeScale().width();
      const canvases = [...row.querySelectorAll('canvas')].filter((one) => Math.abs(one.getBoundingClientRect().width - width) < 2);
      const rows = canvases.map((canvas) => words.filter((one) => one.canvas === canvas && named.has(one.text)).map((one) => ({ text: one.text, y: Math.round(one.y * 10) / 10 })));
      const all = [...new Map(rows.flat().map((one) => [`${one.text}@${Math.round(one.y)}`, one])).values()];
      const on = all.flatMap((a, k) => all.slice(k + 1).filter((b) => Math.abs(a.y - b.y) < 15.5).map((b) => `${a.text}@${a.y} on ${b.text}@${b.y}`));
      const flat = rows.map((one) => one.map((r) => `${r.text}@${r.y}`).sort().join());
      if (new Set(flat).size > 1) out.differ += 1;
      if (on.length) {
        out.bad += 1;
        streak += 1;
        out.longest = Math.max(out.longest, streak);
        const note = { n, on: on.slice(0, 6), canvases: canvases.map((one, k) => `z${getComputedStyle(one).zIndex} ${flat[k]}`) };
        out.first ??= note;
        out.last = note;
      } else streak = 0;
    }
    return out;
  }, frames);

test('ORDERSWATCH what a person sees after a switch', async ({ page }) => {
  test.setTimeout(900_000);
  await watchCharts(page);
  await openDesk(page, 1440, 900, async () => {
    await routeDeskSettings(page);
    await routeDeskSettings(page, 'charts.templates');
    await manyOrders(page);
  });
  if (Number(process.env.RATE) > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.RATE) });
  const chart = page.getByTestId('perps-chart').first();
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached({ timeout: 60_000 });
  await expect(chart.getByTestId('exit-line-stop')).toBeVisible();
  const count = {};
  for (let n = 0; n < 50; n += 1)
    for (const id of ['15m', '1h']) {
      await chart.getByTestId('perps-chart-interval').click();
      await page.getByTestId(`perps-chart-interval-${id}`).click();
      const got = await seen(plot, 90);
      count[id] ??= { rounds: 0, withOverlap: 0, longest: 0, frames: 0, differ: 0, stillAtTheEnd: 0 };
      count[id].rounds += 1;
      count[id].frames += got.bad;
      count[id].differ += got.differ;
      count[id].withOverlap += got.bad ? 1 : 0;
      count[id].longest = Math.max(count[id].longest, got.longest);
      count[id].stillAtTheEnd += got.last?.n === 89 ? 1 : 0;
      if (got.bad && n < 12) console.log('SEEN', id, n, JSON.stringify(got));
    }
  console.log('COUNT', JSON.stringify(count));
});

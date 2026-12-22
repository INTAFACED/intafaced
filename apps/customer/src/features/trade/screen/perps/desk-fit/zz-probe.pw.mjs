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


for (const orders of [true, false])
test(`probe ${orders}`, async ({ page }) => {
  test.setTimeout(170_000);
  const said = [];
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && said.push(m.text().slice(0, 300)));
  page.on('pageerror', (e) => said.push('PAGEERROR ' + String(e).slice(0, 600)));
  await watchCharts(page);
  await openDesk(page, 1440, 900, async () => {
    await routeDeskSettings(page);
    await routeDeskSettings(page, 'charts.templates');
    if (orders) await manyOrders(page);
  });
  const chart = page.getByTestId('perps-chart').first();
  await expect(chart.getByTestId('pc-host').locator('canvas').first()).toBeAttached({ timeout: 60_000 });
  for (const id of ['5m', '1m', '15m', '1h', '4h', '5m']) {
    await chart.getByTestId('perps-chart-interval').click();
    await page.getByTestId(`perps-chart-interval-${id}`).click();
    for (const ms of [300, 3000]) {
      await page.waitForTimeout(ms);
      const state = await Promise.race([
        page.evaluate(() => {
          const root = document.querySelector('[data-testid="perps-chart"]');
          const hosts = [...root.querySelectorAll('[data-testid="pc-host"]')];
          return hosts.map((el) => {
            const chart = window.__desk.charts.get(el);
            if (!chart) return 'no chart for host';
            const scale = chart.timeScale();
            const main = chart.panes()[0].getSeries().find((one) => one.seriesType() === 'Candlestick');
            const o = scale.options();
            return { n: main?.data().length, last: main?.data().at(-1)?.time, first: main?.data()[0]?.time, spacing: o.barSpacing, px: o.rightOffsetPixels, at: scale.scrollPosition(), range: scale.getVisibleLogicalRange(), width: scale.width() };
          });
        }),
        new Promise((r) => setTimeout(() => r('PAGE DID NOT ANSWER'), 8000)),
      ]);
      console.log('PROBE', orders, id, ms, JSON.stringify(state), JSON.stringify(said.splice(0)).slice(0, 1500), (await chart.innerText().catch((e) => String(e))).replace(/\s+/g, ' ').slice(0, 260));
    }
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/probe-${orders}-${id}.png` });
  }
});

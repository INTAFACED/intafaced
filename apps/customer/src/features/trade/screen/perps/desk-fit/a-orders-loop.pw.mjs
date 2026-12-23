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


test('ORDERSLOOP 15m and 1h in turn at 1440', async ({ page }) => {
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
  const read = () => readChart(plot);
  const covered = ({ edge, bell, tags, width: across }) => {
    const beside = [...edge, ...bell, ...tags.map((tag) => ({ ...tag, right: across, top: tag.y - 8, bottom: tag.y + 8 }))];
    return beside.flatMap((one, n) => beside.slice(n + 1).filter((two) => over(one, two)).map((two) => `${one.text} on ${two.text}`));
  };
  const short = (r) => ({ covered: covered(r), tags: r.tags.map((t) => `${t.text}@${Math.round(t.y * 10) / 10}`), edge: r.edge.map((t) => `${t.text}@${Math.round(t.top)}-${Math.round(t.bottom)}`), lines: r.lines.map((l) => `${l.title}@${l.y === null ? 'null' : Math.round(l.y * 10) / 10}`), spacing: r.barSpacing, from: r.from, until: r.until, height: r.paneHeight, width: r.width });
  const count = {};
  let normal = {};
  for (let n = 0; n < 50; n += 1)
    for (const id of ['15m', '1h']) {
      await chart.getByTestId('perps-chart-interval').click();
      await page.getByTestId(`perps-chart-interval-${id}`).click();
      await expect(chart.getByTestId('perps-chart-head-interval')).toHaveText(id);
      const first = await read();
      const bad = covered(first).length > 0;
      count[id] ??= [0, 0];
      count[id][bad ? 1 : 0] += 1;
      if (bad) {
        const again = [];
        for (const wait of [0, 50, 200, 1000, 3000]) {
          await page.waitForTimeout(wait);
          again.push(covered(await read()).length);
        }
        console.log('SEEN', id, n, JSON.stringify(short(first)), 'AGAIN', JSON.stringify(again), 'THEN', JSON.stringify(short(await read())));
      } else if (!normal[id]) {
        normal[id] = true;
        console.log('NORMAL', id, JSON.stringify(short(first)));
      }
    }
  console.log('COUNT', JSON.stringify(count));
});

import { expect, test } from '@playwright/test';
import { openDesk, routeChartMarkets, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const SPOT = 'PURR-USDC';
const PERP = 'BTC-PERP';
const VENUE = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.venue.id;
const context = { [SPOT]: { symbol: SPOT, venue: VENUE, kind: 'spot' }, [PERP]: { symbol: PERP, venue: VENUE, kind: 'perpetual' } };

const mixed = (own, other) => ({
  id: 'mixed-1',
  name: 'Both markets',
  savedAt: new Date(DEMO_NOW - 86_400_000).toISOString(),
  desk: {
    v: 2,
    columns: 24,
    panels: [
      { id: 'chart', type: 'chart', settings: { interval: '1h' }, grid: { x: 0, y: 0, w: 9, h: 16 } },
      { id: 'chart-2', type: 'chart', settings: { interval: '1h' }, grid: { x: 9, y: 0, w: 9, h: 16 } },
      { id: 'positions', type: 'positions', settings: {}, grid: { x: 0, y: 16, w: 18, h: 8 } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 18, y: 0, w: 6, h: 24 } },
    ],
    links: {
      members: { chart: 'green', positions: 'green', order: 'green', 'chart-2': 'blue' },
      groups: { green: context[own], blue: context[other] },
    },
  },
});
const OPENS = { timeout: 60_000 };
const chartOf = (page, symbol) =>
  page.locator('section.pd-panel[data-type="chart"]').filter({ has: page.locator(`[data-market="${symbol}"]`) });

async function openMixed(page, own, other, path) {
  const moneyCalls = [];
  page.on('request', (request) => {
    if (/\/venue\/(preview|prepare|submit)(\?|$)/.test(request.url())) moneyCalls.push(request.url());
  });
  const kept = {
    layouts: [],
    active: null,
    deleted: [],
    [own === SPOT ? 'spot' : 'perps']: { layouts: [mixed(own, other)], active: 'mixed-1' },
  };
  await openDesk(
    page,
    1440,
    900,
    async () => {
      await routeChartMarkets(page);
      await routeDeskSettings(page, 'trade.desk.layouts', kept);
    },
    path,
  );
  await expect(chartOf(page, own), `the chart of ${own}`).toHaveCount(1, OPENS);
  await expect(chartOf(page, other), `the chart of ${other}`).toHaveCount(1);
  return moneyCalls;
}


const say = (what, value) => console.log('DBG ' + what + ' ' + JSON.stringify(value));
for (let n = 0; n < 3; n++)
test('dbg mixed ' + n, async ({ page }) => {
  test.setTimeout(60_000);
  const events = [];
  const t0 = Date.now();
  page.on('pageerror', (e) => events.push([Date.now() - t0, 'pageerror ' + String(e.stack ?? e).slice(0, 900)]));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load/.test(m.text())) events.push([Date.now() - t0, 'console ' + m.text().slice(0, 900)]); });
  page.on('framenavigated', (f) => events.push([Date.now() - t0, 'nav ' + f.url()]));
  await page.addInitScript(() => {
    window.__log = [];
    let last = '';
    const look = () => {
      const now = JSON.stringify({ b: [...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((x) => /onnect/.test(x)), p: [...document.querySelectorAll('.pd-slot')].map((n) => n.dataset.panel), pd: document.querySelectorAll('.pd').length, tab: document.querySelector('[data-testid="perps-layouts"] [aria-current="true"]')?.textContent ?? null, l: document.querySelector('.wy-load__words')?.textContent ?? null });
      if (now !== last) window.__log.push([Math.round(performance.now()), last = now]);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const opened = openMixed(page, SPOT, PERP, '/trade/spot/' + SPOT).then(() => 'opened', (e) => 'refused ' + String(e).slice(0, 300));
  const how = await Promise.race([opened, new Promise((r) => setTimeout(() => r('late'), 35_000))]);
  if (how !== 'opened' || n === 0) {
    say('how ' + n, how);
    say('events ' + n, events);
    say('log ' + n, await page.evaluate(() => window.__log).catch((e) => String(e)));
    await page.screenshot({ path: process.env.PERPS_FIT_SHOTS + '/dbg-mixed-' + n + '.png' });
  }
  expect(how).toBe('opened');
});

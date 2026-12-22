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
test('dbg mixed', async ({ page }) => {
  test.setTimeout(120_000);
  page.on('pageerror', (e) => say('pageerror', String(e.stack ?? e).slice(0, 1500)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load/.test(m.text())) say('console', m.text().slice(0, 1500)); });
  const opened = openMixed(page, SPOT, PERP, '/trade/spot/' + SPOT).then(() => say('opened', true), (e) => say('refused', String(e).slice(0, 300)));
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, i < 6 ? 1000 : 3000));
    say('t' + i, await page.evaluate(() => ({ path: location.pathname, buttons: [...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((x) => /onnect/.test(x)), panels: [...document.querySelectorAll('.pd-slot')].map((n) => n.dataset.panel), tab: document.querySelector('[data-testid="perps-layouts"] [aria-current="true"]')?.textContent })).catch((e) => String(e).slice(0, 200)));
  }
  await page.screenshot({ path: process.env.PERPS_FIT_SHOTS + '/dbg-mixed.png' });
  say('text', await page.evaluate(() => document.body.innerText.slice(0, 3000)));
});

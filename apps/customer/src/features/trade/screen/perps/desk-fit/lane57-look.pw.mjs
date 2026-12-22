import { openDesk, publishLiveFigures, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { testChain } from '../../options/fixtures.ts';
import { OPTIONS_CATALOGUE, OPTIONS_POLICY } from '../testing/options-world.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });
test.describe.configure({ mode: 'parallel' });
const shots = process.env.PERPS_FIT_SHOTS;
const SIZES = [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
];
const shot = (page, name) => (shots ? page.screenshot({ path: shots + '/57-' + name + '.png' }) : undefined);
const world = async (page) => {
  await publishLiveFigures(page);
  await page.route(/\/api\/v1\/markets(\?|$)/, (route) => route.fulfill({ json: testChain }));
  await page.route(/\/options\.policy(\?|$)/, (route) => route.fulfill({ json: { result: { data: OPTIONS_POLICY } } }));
  await page.route(/\/options\.catalogue(\?|$)/, (route) => route.fulfill({ json: { result: { data: OPTIONS_CATALOGUE } } }));
  await page.route(/\/api\/v1\/ohlcv\/TEST-BTC-/, (route) => route.fulfill({ json: [] }));
};
const places = (page) =>
  page.locator('[data-testid="perps-frame"] section.pd-panel').evaluateAll((all) =>
    all.map((el) => {
      const r = el.getBoundingClientRect();
      return [el.dataset.testid, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
    }),
  );
const say = (name, value) => console.log('LANE57 ' + name + ' ' + JSON.stringify(value));

for (const [width, height] of [...SIZES, [1920, 1080], [1280, 800]]) {
  test('lane57 layouts at ' + width, async ({ page }) => {
    test.setTimeout(150_000);
    await openDesk(page, width, height, () => world(page));
    await page.waitForTimeout(1500);
    const tab = (name) => page.getByTestId('perps-layouts').getByRole('button', { name, exact: true });
    await tab('Scanner').click();
    await page.waitForTimeout(2500);
    say('scanner ' + width, await places(page));
    await shot(page, 'scanner-' + width);
    await tab('Options').click();
    await page.waitForTimeout(2500);
    say('options ' + width, await places(page));
    await shot(page, 'options-' + width);
    await page.keyboard.press('Alt+n');
    await page.getByTestId('perps-preset-scratch').waitFor();
    await shot(page, 'chooser-' + width);
    await page.getByTestId('perps-preset-trade').click();
    await page.waitForTimeout(2500);
    say('trade ' + width, await places(page));
    await shot(page, 'trade-' + width);
  });
}

const study = (kind, inputs, color) => ({ id: kind + '-1', kind, inputs, color, hiddenOn: [] });
const store = (...studies) => ({
  chart: { studies: { studies, remembered: { volume: { inputs: {}, color: 'ma-1' } }, legendAlways: false } },
});
const SETS = {
  profile: store(study('candle-profile', { rows: '48' }, 'ma-1'), study('keltner', { period: '20', range: '10', multiplier: '2' }, 'ma-2')),
  cloud: store(
    study('ichimoku', { tenkan: '9', kijun: '26', senkou: '52' }, 'ma-1'),
    study('parabolic', { step: '0.02', most: '0.2' }, 'ma-2'),
  ),
  many: store(
    study('ema', { period: '200', source: 'close' }, 'ma-1'),
    study('vwap', {}, 'ma-2'),
    study('donchian', { period: '20' }, 'ma-1'),
    study('candle-profile', { rows: '48' }, 'ma-1'),
  ),
};
for (const [width, height] of SIZES)
  for (const [name, value] of Object.entries(SETS))
    test('lane57 studies ' + name + ' at ' + width, async ({ page }) => {
      test.setTimeout(120_000);
      await openDesk(page, width, height, async () => {
        await publishLiveFigures(page);
        await routeDeskSettings(page, 'trade.desk.settings', value);
      });
      const chart = page.getByTestId('perps-chart').first();
      await expect(chart.getByTestId('pc-host').locator('canvas').first()).toBeAttached({ timeout: 60_000 });
      await page.waitForTimeout(2500);
      say('study ' + name + ' ' + width, await chart.getByTestId('study-price-labels').locator('p').allInnerTexts());
      await shot(page, 'study-' + name + '-' + width);
      const folds = chart.locator('.st-pane-label-fold');
      for (let n = 0; n < (await folds.count()); n += 1) {
        await folds.nth(n).focus();
        await page.waitForTimeout(200);
        say('fold ' + name + ' ' + width, await chart.locator('.st-pane-label-rest').allInnerTexts());
        await shot(page, 'study-' + name + '-fold' + n + '-' + width);
        await folds.nth(n).blur();
      }
    });

for (const [width, height] of SIZES)
  test('lane57 anchored vwap at ' + width, async ({ page }) => {
    test.setTimeout(150_000);
    await openDesk(page, width, height, () => publishLiveFigures(page));
    const chart = page.getByTestId('perps-chart').first();
    const plot = chart.getByTestId('pc-host');
    await expect(plot.locator('canvas').first()).toBeAttached({ timeout: 60_000 });
    await page.waitForTimeout(2000);
    const box = await plot.boundingBox();
    await chart.getByTestId('perps-chart-drawings').click();
    const tools = chart.getByTestId('perps-drawing-tools');
    await tools.getByRole('button', { name: 'Lines', exact: true }).click();
    await tools.getByRole('button', { name: 'Anchored VWAP', exact: true }).click();
    await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.3);
    await page.waitForTimeout(800);
    await chart.getByTestId('perps-chart-drawings').click();
    await page.waitForTimeout(500);
    await shot(page, 'vwap-picked-' + width);
    await page.keyboard.press('Escape');
    await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.12);
    await page.mouse.move(5, 5);
    await page.waitForTimeout(600);
    await shot(page, 'vwap-rest-' + width);
    const row = chart.getByTestId('study-price-labels').locator('p').filter({ hasText: 'Anchored VWAP' });
    say('vwap ' + width, [await row.allInnerTexts(), await row.boundingBox()]);
    await row.hover();
    await page.waitForTimeout(400);
    await shot(page, 'vwap-hover-' + width);
    await row.getByRole('button', { name: /Anchored VWAP/ }).click();
    await page.mouse.move(5, 5);
    await page.waitForTimeout(500);
    say('vwap picked ' + width, await row.allInnerTexts());
    await shot(page, 'vwap-legend-picked-' + width);
  });

const none = (page, kinds, how) =>
  Promise.all(
    kinds.map((kind) =>
      page.route(new RegExp('/api/v1/venue/' + kind + '(\\?|$)'), (route) =>
        how === 'empty'
          ? route.fulfill({ json: { venueId: 'test', asOf: new Date().toISOString(), reportedAt: null, test: true, value: [] } })
          : how === 'failed'
            ? route.fulfill({ status: 504, json: { code: 'trade.venue_unavailable', message: 'TEST no answer' } })
            : new Promise(() => {}),
      ),
    ),
  );
for (const [width, height] of SIZES)
  for (const how of ['empty', 'loading', 'failed'])
    test('lane57 lists ' + how + ' at ' + width, async ({ page }) => {
      test.setTimeout(150_000);
      await openDesk(page, width, height, async () => {
        await publishLiveFigures(page);
        await none(page, ['positions', 'orders/open', 'fills'], how);
      });
      const panel = page.getByTestId('perps-blotter');
      for (const tab of ['Positions', 'Open orders', 'History', 'Funding']) {
        const key = panel
          .getByRole('tab', { name: new RegExp('^' + tab) })
          .or(panel.getByRole('button', { name: new RegExp('^' + tab) }))
          .first();
        await key.click({ timeout: 5000 }).catch((e) => say('no tab ' + tab, String(e).slice(0, 120)));
        await page.waitForTimeout(900);
        await shot(page, 'list-' + how + '-' + tab.toLowerCase().replace(' ', '-') + '-' + width);
        say('list ' + how + ' ' + tab + ' ' + width, (await panel.innerText()).slice(0, 400));
      }
    });

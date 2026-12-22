import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
test.use({ actionTimeout: 15_000 });
test.describe.configure({ mode: 'parallel' });
const shots = process.env.PERPS_FIT_SHOTS;
const shot = (page, name) => (shots ? page.screenshot({ path: shots + '/57-' + name + '.png' }) : undefined);
const say = (name, value) => console.log('LANE57 ' + name + ' ' + JSON.stringify(value));
const crowd = (page, held) =>
  page.route(/\/api\/v1\/venue\/orders\/open(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW }).json;
    const like = answer.value.find((one) => one.symbol === 'BTC-PERP');
    const value = held.map(([side, price, amount], n) => ({
      ...like,
      venueOrderId: String(930_000 + n),
      venueClientOrderId: '0x' + String(n + 1).padStart(32, '0'),
      side,
      price,
      amount,
      remaining: amount,
      filled: '0',
      status: 'open',
      reduceOnly: false,
    }));
    return route.fulfill({ json: { ...answer, value } });
  });
const nothing = (page) =>
  page.route(/\/api\/v1\/venue\/positions(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    return route.fulfill({ json: { ...answer.json, value: [] } });
  });
const MANY = Array.from({ length: 14 }, (_, n) => [n % 2 ? 'sell' : 'buy', String(58000 + n * 12), '0.' + (n + 1)]);
const TWINS = [
  ['buy', '58400', '0.1'],
  ['buy', '58400', '0.1'],
  ['buy', '58400', '0.25'],
  ['sell', '58410', '0.1'],
  ['buy', '58395', '0.3'],
  ['buy', '58392', '0.4'],
];
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
]) {
  test('lane57 crowd at ' + width, async ({ page }) => {
    test.setTimeout(120_000);
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await crowd(page, MANY);
    });
    const chart = page.getByTestId('perps-chart').first();
    await expect(chart.locator('[data-testid="chart-tag"]:visible').first()).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    say('crowd ' + width, await chart.locator('[data-testid="chart-tag"]:visible').allInnerTexts());
    await shot(page, 'orders-crowd-' + width);
    const group = chart.locator('[data-testid="chart-tag"]:visible[data-orders*=" "]').first();
    if (await group.count()) {
      await group.click();
      await expect(page.getByTestId('chart-order-menu')).toBeVisible();
      await page.waitForTimeout(400);
      await shot(page, 'orders-crowd-menu-' + width);
    }
  });
  test('lane57 twins at ' + width, async ({ page }) => {
    test.setTimeout(120_000);
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await crowd(page, TWINS);
    });
    const chart = page.getByTestId('perps-chart').first();
    const tag = chart.locator('[data-testid="chart-tag"]:visible[data-orders]').first();
    await expect(tag).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1000);
    const box = await tag.boundingBox();
    const plot = await chart.getByTestId('pc-host').boundingBox();
    await page.mouse.click(plot.x + plot.width * 0.45, box.y + box.height / 2, { button: 'right' });
    const menu = page.getByTestId('chart-order-menu');
    await page.waitForTimeout(500);
    say('twins at ' + width, [box, plot, await tag.innerText()]);
    await shot(page, 'orders-twins-' + width);
    await expect(menu).toBeVisible();
    say('twins ' + width, [await menu.boundingBox(), (await menu.innerText()).replaceAll('\n', ' ')]);
    await shot(page, 'orders-twins-' + width);
    await page.keyboard.press('Escape');
    await page.mouse.click(plot.x + plot.width * 0.85, plot.y + plot.height * 0.93, { button: 'right' });
    await page.waitForTimeout(500);
    say('corner ' + width, [plot, await menu.boundingBox()]);
    await shot(page, 'orders-corner-' + width);
  });
  for (const how of ['held', 'none'])
    test('lane57 types ' + how + ' at ' + width, async ({ page }) => {
      test.setTimeout(120_000);
      await openDesk(page, width, height, async () => {
        await publishLiveFigures(page);
        if (how === 'none') await nothing(page);
      });
      const types = page.getByTestId('perps-ticket').getByTestId('venue-order-types');
      await types.getByRole('combobox', { name: 'Order type', exact: true }).click();
      await page.waitForTimeout(400);
      say('types ' + how + ' ' + width, [
        await types.getByRole('listbox').boundingBox(),
        (await types.getByRole('listbox').innerText()).replaceAll('\n', ' '),
      ]);
      await shot(page, 'orders-types-' + how + '-' + width);
      if (how === 'none') {
        await types.getByRole('option', { name: 'Stop market', exact: true }).click();
        await page.waitForTimeout(300);
        await shot(page, 'orders-types-chosen-' + width);
      }
    });
}

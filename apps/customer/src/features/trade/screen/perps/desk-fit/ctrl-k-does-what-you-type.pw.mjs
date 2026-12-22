import { connectDeskWallet, node, openDesk, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const SENDS = /\/venue\/(orders|actions|cancel|submit)|price-alerts|exchange/;
const shots = process.env.PERPS_FIT_SHOTS;
const picture = (page, name) => (shots ? page.screenshot({ path: `${shots}/ctrl-k-${name}.png` }) : null);

async function openWindow(page, width = 1440, height = 900) {
  const sent = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET' && SENDS.test(request.url()) && !/review|preview|prepare|quote/.test(request.url()))
      sent.push(request.url());
  });
  await openDesk(page, width, height, () => routeChartMarkets(page));
  await expect(page.getByTestId('perps-ticket')).toBeVisible();
  await page.keyboard.press('Control+k');
  const input = page.locator('.finder-dialog input[name=global-search]');
  await expect(input).toBeFocused();
  return { input, sent, rows: page.locator('.finder-dialog .finder-results [role=option]') };
}
const row = (page, name) => page.locator('.finder-dialog .finder-results').getByRole('option', { name, exact: true });

test('typing a coin shows its price and chart, then what you hold in it, an alert and its desk', async ({ page }) => {
  const { input, rows } = await openWindow(page);
  await expect(page.locator('.finder-widgets')).toContainText('Ready to use');
  await expect(page.locator('.finder-widgets')).toContainText('BTC long');
  await picture(page, 'start-1440');
  await input.fill('btc');
  const card = page.locator('.finder-dialog .finder-card');
  await expect(card).toHaveAttribute('aria-selected', 'true');
  await expect(card).toContainText('Bitcoin');
  await expect(card.locator('.finder-chart svg path').first()).toBeAttached();
  await expect(row(page, 'Your Bitcoin long')).toContainText('0.25 BTC · 10×');
  await expect(row(page, 'Your order to buy 0.1 BTC')).toContainText('waiting at');
  await expect(row(page, 'Your order to sell 0.05 BTC')).toBeVisible();
  await expect(row(page, 'Tell me when Bitcoin reaches…')).toBeVisible();
  await expect(row(page, 'Bitcoin on Pro Desk')).toBeVisible();
  const height = (await card.boundingBox()).height;
  await picture(page, 'btc-1440');
  for (const range of ['Past week', 'Past month', 'Past year']) {
    await page.getByRole('button', { name: range }).click();
    await expect(card.locator('.finder-chart svg')).toBeVisible();
    expect((await card.boundingBox()).height).toBe(height);
  }
  await picture(page, 'btc-year-1440');
  await input.press('Control+k');
  const menu = page.locator('.finder-actions');
  await expect(menu).toBeVisible();
  await expect(menu.locator('input')).toBeFocused();
  await picture(page, 'menu-1440');
  await page.keyboard.type('half');
  await expect(menu.getByRole('option')).toHaveText(['Close half of your Bitcoin long']);
  await page.keyboard.press('Control+k');
  await expect(menu).toBeHidden();
  await expect(input).toBeFocused();
  await input.press('Tab');
  await expect(rows.first()).toBeVisible();
});

for (const typed of ['buy eth 25', 'buy 25 eth'])
  test(`"${typed}" shows dollars and coins, picks neither, and sends nothing`, async ({ page }) => {
    const { input, rows, sent } = await openWindow(page);
    await input.fill(typed);
    await expect(row(page, 'Buy $25.00 of Ethereum')).toBeVisible();
    await expect(row(page, 'Buy 25 ETH')).toBeVisible();
    await expect(page.locator('.finder-dialog .finder-results [aria-selected=true]')).toHaveCount(0);
    await expect(input).not.toHaveAttribute('aria-activedescendant', /./);
    await picture(page, `${typed.replaceAll(' ', '-')}-1440`);
    await input.press('Enter');
    await expect(input).toBeVisible();
    await rows.first().hover();
    await expect(page.locator('.finder-dialog .finder-results [aria-selected=true]')).toHaveCount(0);
    await input.press('ArrowDown');
    await expect(row(page, 'Buy $25.00 of Ethereum')).toHaveAttribute('aria-selected', 'true');
    await input.press('Enter');
    await expect(input).toHaveCount(0);
    const review = page.getByTestId('venue-review');
    await expect(review).toBeVisible();
    await expect(review).toContainText('ETH');
    await picture(page, `${typed.replaceAll(' ', '-')}-review-1440`);
    expect(sent).toEqual([]);
  });

test('"sell half my btc" and "close btc" open the review with the size already in it', async ({ page }) => {
  const { input, sent } = await openWindow(page);
  await input.fill('sell half my btc');
  await expect(row(page, 'Close half of your Bitcoin long')).toHaveAttribute('aria-selected', 'true');
  await input.press('Enter');
  const review = page.getByTestId('venue-review');
  await expect(review).toContainText('0.125');
  await picture(page, 'sell-half-review-1440');
  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(input).toHaveValue('');
  await input.fill('close btc');
  await input.press('Enter');
  await expect(review).toContainText('0.25');
  expect(sent).toEqual([]);
});

test('"cancel my eth orders" lists the orders and asks first', async ({ page }) => {
  const { input, sent } = await openWindow(page);
  await input.fill('cancel my eth orders');
  await expect(row(page, 'Cancel the buy of 1.5 ETH')).toHaveAttribute('aria-selected', 'true');
  await input.press('Enter');
  await expect(page.getByTestId('venue-cancel-asked')).toContainText('1.5');
  await picture(page, 'cancel-eth-1440');
  expect(sent).toEqual([]);
});

test('"tell me when btc hits 60000" opens the alert form with the market and the price', async ({ page }) => {
  const { input, sent } = await openWindow(page);
  await input.fill('tell me when btc hits 60000');
  await expect(row(page, 'Tell me when Bitcoin reaches 60,000.00')).toHaveAttribute('aria-selected', 'true');
  await input.press('Enter');
  const form = page.getByTestId('perps-alert-dialog');
  await expect(form).toBeVisible();
  await expect(form.locator('.pda-price input')).toHaveValue(/^60,?000/);
  await expect(form).toContainText('BTC');
  await picture(page, 'alert-1440');
  expect(sent).toEqual([]);
});

test('an order typed on Home opens the desk with its review, once the wallet is there', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeChartMarkets(page);
  await page.goto('/home');
  await expect(page.locator('button.tb-search')).toBeVisible();
  await page.keyboard.press('Control+k');
  const input = page.locator('.finder-dialog input[name=global-search]');
  await expect(input).toBeFocused();
  await picture(page, 'home-start-1440');
  await input.fill('btc');
  await expect(page.locator('.finder-card')).toBeVisible();
  await picture(page, 'home-btc-1440');
  await input.fill('buy 0.01 coins eth');
  await expect(row(page, 'Buy 0.01 ETH')).toHaveAttribute('aria-selected', 'true');
  await input.press('Enter');
  await expect(page).toHaveURL(/\/trade\/futures/);
  await connectDeskWallet(page);
  await expect(page.getByTestId('venue-review')).toContainText('0.01');
  await picture(page, 'home-to-review-1440');
});

test('a slow answer never moves the row under the cursor', async ({ page }) => {
  let letGo = () => {};
  const held = new Promise((done) => {
    letGo = done;
  });
  await page.route(/support\.searchKb/, async (route) => {
    await held;
    await route.fulfill({
      json: { result: { data: [{ id: 'kb-account-access', titleKey: 'support.kb.account_access.title', bodyKey: 'b', version: 1 }] } },
    });
  });
  const { input, rows } = await openWindow(page);
  await input.fill('account');
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  for (let step = 1; step < count; step++) await input.press('ArrowDown');
  const chosen = page.locator('.finder-dialog .finder-results [aria-selected=true]');
  const before = { name: await chosen.getAttribute('aria-label'), box: await chosen.boundingBox() };
  letGo();
  await expect(row(page, 'Open Help')).toBeVisible();
  expect(await chosen.getAttribute('aria-label')).toBe(before.name);
  expect((await chosen.boundingBox()).y).toBe(before.box.y);
});

test('nonsense gets sentences that work, and pressing one fills it in', async ({ page }) => {
  const { input } = await openWindow(page);
  await input.fill('asdfgh');
  const none = page.locator('.finder-none');
  await expect(none).toContainText('No results for "asdfgh"');
  await expect(page.locator('.finder-dialog')).not.toContainText('no limit');
  await picture(page, 'nonsense-1440');
  await none.getByRole('button', { name: /^buy / }).click();
  await expect(input).toHaveValue(/^buy \w+ \$50$/);
  await expect(page.locator('.finder-dialog .finder-results [aria-selected=true]')).toContainText('$50.00');
  await input.fill('bitcon');
  await expect(row(page, 'Bitcoin').first()).toContainText('Did you mean this?');
});

test('what the app already holds answers a key within the next two frames', async ({ page }) => {
  const { input } = await openWindow(page);
  await input.fill('btc');
  await expect(page.locator('.finder-card')).toBeVisible();
  const slow = await page.evaluate(async () => {
    const box = document.querySelector('.finder-dialog input[name=global-search]');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const took = [];
    for (const text of ['e', 'et', 'eth', 'eth ', 'buy eth', 'buy eth $25', 'close btc', 'btc']) {
      const from = performance.now();
      set.call(box, text);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      took.push({ text, work: performance.now() - from });
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }
    return took;
  });
  test.info().annotations.push({ type: 'work per key, ms', description: JSON.stringify(slow) });
  console.log(JSON.stringify(slow.map(({ text, work }) => `${text}: ${work.toFixed(1)} ms`)));
  await expect(page.locator('.finder-card')).toContainText('Bitcoin');
  const sorted = slow.map(({ work }) => work).sort((a, b) => a - b);
  expect(sorted[Math.floor(sorted.length / 2)]).toBeLessThan(50);
});

for (const [width, height] of [
  [2560, 1440],
  [5120, 1440],
])
  test(`the command window at ${width}x${height}`, async ({ page }) => {
    const { input } = await openWindow(page, width, height);
    await input.fill('btc');
    await expect(page.locator('.finder-card .finder-chart svg')).toBeVisible();
    await picture(page, `btc-${width}`);
    await input.fill('buy eth 25');
    await expect(row(page, 'Buy 25 ETH')).toBeVisible();
    await picture(page, `buy-${width}`);
  });

import { routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openWindow, picture, row } from '../testing/command-window.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const APPROVED_ACTIONS = [
  'Open Bitcoin',
  'Buy',
  'Close half of your long',
  'Protect it with a stop',
  'Tell me at a price',
  'Open on Pro Desk',
];

// Catches: the coin card losing its price, chart, own position or orders, or the Actions menu drifting from the order Nino approved; only a painted window shows that they fit.
test('typing a coin shows its price and chart, then what you hold in it, an alert and its desk', async ({ page }) => {
  const { input, rows } = await openWindow(page);
  await expect(page.locator('.finder-widgets')).toContainText('Ready to use');
  await expect(page.locator('.finder-widgets')).toContainText('BTC long');
  await expect(page.locator('.finder-widgets a')).toHaveCount(4);
  expect(await rows.evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')))).toEqual([
    'Buy or sell',
    'Deposit',
    'Move between your accounts',
  ]);
  await picture(page, 'start-1440');
  await input.fill('btc');
  const card = page.locator('.finder-dialog .finder-card');
  await expect(card).toHaveAttribute('aria-selected', 'true');
  await expect(card).toContainText('Bitcoin');
  await expect(card.locator('.finder-chart svg path').first()).toBeAttached();
  await expect(card.locator('.finder-chart__prices > span').first()).toHaveText(/^\d\d,\d{3}/);
  await expect(row(page, 'Your Bitcoin long')).toContainText('0.25 BTC · 10×');
  await expect(row(page, 'Your order to buy 0.1 BTC')).toContainText('waiting at');
  await expect(row(page, 'Your order to sell 0.05 BTC')).toBeVisible();
  await expect(row(page, 'Tell me when Bitcoin reaches…')).toBeVisible();
  await expect(row(page, 'Bitcoin on Pro Desk')).toBeVisible();
  const open = await page.locator('.finder-foot__go').boundingBox();
  const actions = await page.locator('.finder-capsule summary').boundingBox();
  expect(open.x + open.width, 'the two halves of the footer stand beside each other').toBeLessThanOrEqual(actions.x);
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
  const names = await menu.getByRole('option').locator('> span:not(.finder-keycaps)').allTextContents();
  expect(names.slice(0, APPROVED_ACTIONS.length)).toEqual(APPROVED_ACTIONS);
  const [last, field] = await Promise.all(
    [menu.getByRole('option').nth(APPROVED_ACTIONS.length - 1), menu.locator('.finder-menu__field')].map((part) => part.boundingBox()),
  );
  expect(last.y + last.height, 'the approved actions show without scrolling').toBeLessThanOrEqual(field.y + 0.5);
  const lines = await menu.locator('.finder-menu__scroll').evaluate((box) => {
    const { bottom } = box.getBoundingClientRect();
    return [...box.querySelectorAll('.finder-menu__row')].filter((line) => {
      const at = line.getBoundingClientRect();
      return at.top < bottom - 0.5 && at.bottom > bottom + 0.5;
    }).length;
  });
  expect(lines, 'no line is cut by the field below it').toBe(0);
  await picture(page, 'menu-1440');
  await page.keyboard.type('half');
  await expect(menu.getByRole('option')).toHaveCount(1);
  await expect(menu.getByRole('option')).toContainText('Close half of your long');
  await page.keyboard.press('Control+k');
  await expect(menu).toBeHidden();
  await expect(input).toBeFocused();
  await input.press('Tab');
  await expect(rows.first()).toBeVisible();
});

// Catches: a key in the head or foot that does nothing, does something else than it says, or keeps a keyboard from the way out.
test('More, Tab, Actions and Escape each do what their key says', async ({ page }) => {
  const { input, rows } = await openWindow(page);
  const head = page.locator('.finder-headkeys');
  const menu = page.locator('.finder-actions');
  await expect(rows).toHaveCount(3);
  await input.press('Control+k');
  await expect(menu.getByRole('option')).toHaveText([/^Buy/, 'Sell', 'Close a position', 'Cancel an order']);
  await picture(page, 'start-menu-1440');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(input).toBeFocused();
  await input.press('ArrowDown');
  await expect(row(page, 'Deposit')).toHaveAttribute('aria-selected', 'true');
  expect(await rows.count(), 'the rest shows below the three').toBeGreaterThan(3);
  await expect(head.getByRole('button', { name: 'More' })).toHaveCount(0);
  await picture(page, 'more-1440');
  await input.press('ArrowUp');
  await input.press('Tab');
  await expect(input, 'Tab goes on with the chosen row').toHaveValue('buy ');
  await input.fill('btc');
  await head.getByRole('button', { name: 'Tab: next control' }).click();
  await expect(input, 'and otherwise moves on').not.toBeFocused();
  await input.focus();
  await input.press('Shift+Tab');
  const way = page.locator('.finder-dialog').getByRole('button', { name: 'Close search' });
  await expect(way).toBeFocused();
  await expect(page.locator('.finder-close')).toHaveCSS('opacity', '1');
  await way.press('Enter');
  await expect(page.locator('.finder-dialog')).toHaveCount(0);
});

// Catches: the third action opening some other money form, or the form left below the fold of a long sheet.
test('moving money between your accounts opens on that form, with nothing sent', async ({ page }) => {
  const { sent } = await openWindow(page);
  await row(page, 'Move between your accounts').click();
  const form = page.getByTestId('mode-move');
  await expect(form).toBeFocused();
  const sheet = page.getByTestId('trading-account-sheet');
  await expect(sheet.getByText('USDC-PERP').first(), 'the balances above it are drawn').toBeAttached();
  await expect(sheet.getByTestId('account-mode-line')).toBeAttached();
  await expect(form.getByRole('heading')).toBeInViewport();
  await expect(form.getByTestId('mode-move-review')).toBeInViewport();
  await picture(page, 'move-1440');
  expect(sent).toEqual([]);
});

// Catches: the window stretching or leaving the middle on a wide monitor, or its head and facts drifting from the drawn sizes.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
])
  test(`the window is the drawn size in the middle of a ${width} wide screen`, async ({ page }) => {
    const { input } = await openWindow(page, { width, height });
    const window = await page.locator('.finder-dialog').boundingBox();
    expect([window.width, window.height]).toEqual([750, 475]);
    expect(Math.abs(window.x + window.width / 2 - width / 2)).toBeLessThanOrEqual(1);
    expect((await page.locator('.finder-dialog .app-commandbar').boundingBox()).height).toBe(64);
    expect((await page.locator('.finder-dialog .app-widgetgrid').boundingBox()).height).toBe(60);
    if (width > 1440) await picture(page, `start-${width}`);
    await input.fill('buy 25 eth');
    const choices = page.locator('.finder-dialog .finder-choice');
    await expect(choices).toHaveCount(2);
    expect(await choices.evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height))).toEqual([62, 62]);
    if (width > 1440) await picture(page, `buy-25-eth-${width}`);
  });

// Catches: a card with an empty price when the venue publishes no figures for the day, though its candles hold one.
test('a venue that publishes no price for the day still shows its last traded price and the day’s move', async ({ page }) => {
  const { input } = await openWindow(page, { answers: routeChartMarkets });
  await input.fill('btc');
  const card = page.locator('.finder-dialog .finder-card');
  await expect(card.locator('.finder-chart svg path').first()).toBeAttached();
  await expect(card.locator('.app-row__value')).toHaveText(/^58,8\d\d/);
  await expect(card.locator('.finder-card__move')).toContainText('%');
});

// Catches: ↵ sending someone into an order for 25 coins when they meant 25 dollars, because one reading was already chosen.
for (const typed of ['buy eth 25', 'buy 25 eth'])
  test(`"${typed}" shows dollars and coins, picks neither, and sends nothing`, async ({ page }) => {
    const { input, rows, sent } = await openWindow(page);
    await input.fill(typed);
    await expect(row(page, 'Buy $25 of ETH')).toBeVisible();
    await expect(page.getByTestId('finder-say')).toContainText('Buy $25 of ETH or 25 ETH?');
    await expect(page.getByTestId('finder-say')).toContainText('You’re short 3 ETH');
    await expect(row(page, 'Buy $25 of ETH')).toContainText('Reduces your short to about 2.985 ETH');
    await expect(row(page, 'Buy 25 ETH')).toContainText('Closes your short and opens a 22 ETH long');
    await expect(row(page, 'Buy 25 ETH')).toBeVisible();
    await expect(page.locator('.finder-dialog .finder-results [aria-selected=true]')).toHaveCount(0);
    await expect(input).not.toHaveAttribute('aria-activedescendant', /./);
    await picture(page, `${typed.replaceAll(' ', '-')}-1440`);
    await input.press('Enter');
    await expect(input).toBeVisible();
    await rows.first().hover();
    await expect(page.locator('.finder-dialog .finder-results [aria-selected=true]')).toHaveCount(0);
    await input.press('ArrowDown');
    await expect(row(page, 'Buy $25 of ETH')).toHaveAttribute('aria-selected', 'true');
    await input.press('Enter');
    await expect(input).toHaveCount(0);
    const review = page.getByTestId('venue-review');
    await expect(review).toBeVisible();
    await expect(review).toContainText('ETH');
    await picture(page, `${typed.replaceAll(' ', '-')}-review-1440`);
    expect(sent).toEqual([]);
  });

// Catches: the buy form drifting from the approved picture: a label under its field, a row out of line, or a Review key lit while nothing can be reviewed.
test('the buy form stands as it was approved, and its Actions menu opens over it', async ({ page }) => {
  const { input, sent } = await openWindow(page);
  await input.fill('purr');
  await expect(page.locator('.finder-dialog [data-market="PURR-USDC"]')).toBeVisible();
  await input.press('Control+Enter');
  const form = page.locator('.finder-buy').getByRole('dialog');
  const amount = form.getByRole('textbox', { name: 'Amount' });
  await expect(amount).toBeFocused();
  const review = form.getByRole('button', { name: 'Review buy' });
  await expect(review, 'nothing to review yet').toBeDisabled();
  await picture(page, 'form-empty-1440');
  await amount.fill('25');
  await expect(form.locator('[data-line="get"] dd')).toContainText('PURR');
  const labels = await form.locator('.finder-form__label').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().right));
  expect(Math.max(...labels) - Math.min(...labels), 'the labels end on one line').toBeLessThanOrEqual(1);
  const field = await amount.boundingBox();
  expect(field.x, 'the field stands beside its label').toBeGreaterThan(Math.max(...labels));
  expect((await form.locator('.app-entry__amount').boundingBox()).height, 'the field is as low as approved').toBeLessThanOrEqual(46);
  const middle = (box) => box.y + box.height / 2;
  const label = await form.locator('.finder-form__label').first().boundingBox();
  expect(Math.abs(middle(label) - middle(field)), 'Amount stands on its field’s line').toBeLessThanOrEqual(1);
  for (const fact of await form.locator('.finder-form__facts [data-line]').all()) {
    const [name, value] = [await fact.locator('dt').boundingBox(), await fact.locator('dd').boundingBox()];
    expect(Math.abs(middle(name) - middle(value)), 'each name stands on its value’s line').toBeLessThanOrEqual(2);
  }
  await picture(page, 'form-1440');
  await page.keyboard.press('Control+k');
  const menu = form.locator('.finder-actions');
  await expect(menu.locator('input')).toBeFocused();
  await expect(menu.getByRole('option').first()).toContainText('Half');
  await picture(page, 'form-menu-1440');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(amount).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(input).toHaveValue('purr');
  expect(sent).toEqual([]);
});

// Catches: a late answer inserted above the chosen row, so ↵ runs something else than the person was looking at.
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

// Catches: an internal message or an empty window for words nobody understands, with no way on.
test('nonsense gets sentences that work, and pressing one fills it in', async ({ page }) => {
  const { input } = await openWindow(page);
  await input.fill('asdfgh');
  await expect(page.getByTestId('finder-say')).toContainText('No results for "asdfgh"');
  await expect(page.locator('.finder-dialog')).not.toContainText('no limit');
  await picture(page, 'nonsense-1440');
  const works = page.locator('.finder-dialog').getByRole('group', { name: 'Try' });
  await expect(works.getByRole('button', { name: 'sell half my btc' }), 'only offers to close what is held').toBeVisible();
  await expect(row(page, 'sell half my btc'), 'a sentence to try is not listed as something found').toHaveCount(0);
  await works.getByRole('button', { name: /^buy / }).click();
  await expect(input).toHaveValue(/^buy \w+ \$50$/);
  await expect(page.locator('.finder-dialog .finder-results [aria-selected=true]')).toContainText('$50');
  await input.fill('asdfgh');
  await expect(page.locator('.finder-foot__go')).toContainText('Use example');
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(input, 'the key fills the words in and runs nothing').toHaveValue(/^buy \w+ \$50$/);
  await input.fill('asdfgh');
  await expect(works).toBeVisible();
  await input.press('ArrowUp');
  await expect(row(page, 'Open Help')).toHaveAttribute('aria-selected', 'true');
  await input.fill('bitcon');
  await expect(row(page, 'Bitcoin').first()).toContainText('Did you mean this?');
});

// Catches: a key that waits for a search before anything is drawn.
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

// Catches: the window stretched or cut on a wide desk.
for (const [width, height] of [
  [2560, 1440],
  [5120, 1440],
])
  test(`the command window at ${width}x${height}`, async ({ page }) => {
    const { input } = await openWindow(page, { width, height });
    await input.fill('btc');
    await expect(page.locator('.finder-card .finder-chart svg')).toBeVisible();
    await picture(page, `btc-${width}`);
    await input.fill('buy eth 25');
    await expect(row(page, 'Buy 25 ETH')).toBeVisible();
    await picture(page, `buy-${width}`);
  });

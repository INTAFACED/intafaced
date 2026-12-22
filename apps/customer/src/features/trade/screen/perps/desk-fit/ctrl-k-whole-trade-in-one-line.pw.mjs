import { connectDeskWallet, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openWindow, picture, row, venueAnswers } from '../testing/command-window.test-util.mjs';
import { expect, test } from '@playwright/test';
import { prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const chosen = (page) => page.locator('.finder-dialog .finder-results [aria-selected=true]');
const said = (page) => page.getByTestId('finder-say');
const review = (page) => page.getByTestId('venue-review');
const exitIn = (page, kind) => page.locator('dialog:modal').locator(`[data-line="${kind}"]`);

// Catches: a second place to type, a stop or target missing from the review, or figures in the box that are not the ticket’s; only the running desk joins the box, the ticket and the review.
test('one line opens the one review with its size, stop and target, and sends nothing', async ({ page }) => {
  const { input, rows, sent } = await openWindow(page);
  await input.fill('long btc risk $200 stop 57000 target 2r');
  const card = page.getByTestId('finder-trade');
  await expect(card).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(card.locator('[data-fact="stop"]')).toContainText('Loss at stop, est.');
  await expect(card.locator('[data-fact="stop"] [data-money]')).toHaveText(/^−\$1\d\d\.\d\d$/);
  await expect(card.locator('[data-fact="target"] [data-money]')).toHaveText(/^\+\$[23]\d\d\.\d\d$/);
  await expect(card).toContainText('Stop 57,000');
  const [body, foot] = await Promise.all([card.boundingBox(), page.locator('.finder-foot').boundingBox()]);
  expect(body.y + body.height, 'the whole trade shows without scrolling').toBeLessThanOrEqual(foot.y);
  const cut = await card.locator('[data-money]').evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth + 1).length);
  expect(cut, 'no figure is cut').toBe(0);
  const estimate = await card.locator('[data-fact="stop"] [data-money]').textContent();
  const [most] = (await card.innerText()).match(/At most \$1\d\d\.\d\d/);
  const size = (await chosen(page).getAttribute('aria-label')).match(/^Long ([\d.]+) BTC$/)[1];
  await picture(page, 'whole-trade-1440');
  await input.press('Enter');
  await expect(review(page)).toBeVisible();
  await expect(page.locator('dialog:modal')).toHaveCount(1);
  await expect(page.locator('dialog:modal')).toContainText(`${size} BTC`);
  await expect(exitIn(page, 'stop_loss')).toHaveAttribute('data-price', '57000');
  await expect(exitIn(page, 'take_profit')).toHaveAttribute('data-price', /^6\d{4}$/);
  await expect(exitIn(page, 'risk-estimate'), 'the review says the same loss as the box').toHaveText(estimate);
  await expect(exitIn(page, 'risk-loss')).toHaveText(`${most} at the stop, for your $200 risk`);
  await picture(page, 'whole-trade-review-1440');
  await page.keyboard.press('Escape');
  await expect(review(page)).toHaveCount(0);
  await expect(page.getByTestId('perps-ticket').getByLabel('Stop loss (optional)')).toHaveValue('57000');
  await expect(page.getByTestId('venue-ticket-stop_loss-result')).toContainText(`Loss at stop, est. ${estimate} at 57,000`);
  await expect(page.getByTestId('venue-risk-size')).toContainText(`${most} at the stop`);
  await picture(page, 'whole-trade-ticket-kept-1440');
  expect(sent).toEqual([]);
});

// Catches: an order offered from the words that were understood, or the line under another word than the one that was not.
test('a word it cannot place is underlined and named, and Enter does nothing', async ({ page }) => {
  const { input, rows, sent } = await openWindow(page);
  await input.fill('long btc risk $200 stpo 57000');
  await expect(said(page)).toHaveText('“stpo” isn’t recognised. Nothing filled in.');
  await expect(rows).toHaveCount(0);
  const mark = page.locator('.finder-marks u');
  await expect(mark).toHaveText('stpo');
  const [left, width, before] = await input.evaluate((box) => {
    const pen = document.createElement('canvas').getContext('2d');
    const style = getComputedStyle(box);
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const wide = (text) => pen.measureText(text).width;
    return [box.getBoundingClientRect().left, wide('stpo'), wide('long btc risk $200 ')];
  });
  const drawn = await mark.boundingBox();
  expect(Math.abs(drawn.x - left - before), 'the line starts under its word').toBeLessThan(2);
  expect(Math.abs(drawn.width - width), 'the line is as long as its word').toBeLessThan(2);
  await picture(page, 'unknown-word-1440');
  await input.press('Enter');
  await expect(input).toHaveValue('long btc risk $200 stpo 57000');
  expect(sent).toEqual([]);
});

// Catches: a stop chosen for the person, or a correction that opens a review at once.
test('a risk without a stop asks where it goes, and the choice only fills the line', async ({ page }) => {
  const { input, rows, sent } = await openWindow(page);
  await input.fill('long btc risk $200');
  await expect(said(page)).toContainText('Where should the stop go?');
  await expect(rows).toHaveCount(3);
  await expect(chosen(page)).toHaveCount(0);
  await picture(page, 'where-stop-1440');
  await input.press('Enter');
  await expect(input).toHaveValue('long btc risk $200');
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(input).toHaveValue(/^long btc risk \$200 stop \d{5}(\.\d)?$/);
  await expect(page.getByTestId('finder-trade')).toBeVisible();
  await input.fill('long btc risk $200 stop 70000 target 2r');
  await expect(said(page)).toContainText('A long’s stop goes below');
  await picture(page, 'wrong-side-1440');
  await input.press('Enter');
  await expect(input).toHaveValue(/^long btc risk \$200 stop 5\d{4}(\.\d)? target 2r$/);
  await expect(page.getByTestId('finder-trade')).toBeVisible();
  expect(sent).toEqual([]);
});

// Catches: an order for a later price sent now.
test('“if” never acts now, and offers an alert at its price', async ({ page }) => {
  const { input, rows, sent } = await openWindow(page);
  await input.fill('if btc breaks 62000 long risk $200 stop 60000');
  await expect(said(page)).toHaveText('This desk can’t wait for a price.');
  await expect(rows).toHaveCount(1);
  await picture(page, 'cannot-wait-1440');
  await input.press('Enter');
  await expect(page.getByTestId('perps-alert-dialog').locator('.pda-price input')).toHaveValue(/^62,?000/);
  expect(sent).toEqual([]);
});

// Catches: a whole order typed away from the desk losing its stop or its size while the wallet connects.
test('typed on Home, the desk opens with all of it and its one review', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await venueAnswers(page);
  await page.goto('/home');
  await expect(page.locator('button.tb-search')).toBeVisible();
  await page.keyboard.press('Control+k');
  const input = page.locator('.finder-dialog input[name=global-search]');
  await expect(input).toBeFocused();
  await input.fill('long btc risk $200 stop 57000 target 2r');
  await expect(said(page)).toContainText('Connect your trading wallet');
  await expect(chosen(page)).toContainText('Stop 57,000');
  await picture(page, 'whole-trade-home-1440');
  await input.press('Enter');
  await expect(page).toHaveURL(/\/trade\/futures/);
  await connectDeskWallet(page);
  await expect(review(page)).toBeVisible();
  await expect(exitIn(page, 'stop_loss')).toHaveAttribute('data-price', '57000');
  await expect(exitIn(page, 'take_profit')).toHaveAttribute('data-price', /^6\d{4}$/);
  await expect(page.locator('dialog:modal')).toContainText(/0\.0\d+ BTC/);
  await picture(page, 'whole-trade-home-review-1440');
});

// Catches: the trade in one line stretched or cut on a wide desk.
for (const [width, height] of [
  [2560, 1440],
  [5120, 1440],
])
  test(`the trade in one line at ${width}x${height}`, async ({ page }) => {
    const { input } = await openWindow(page, { width, height });
    await input.fill('short eth risk $100 stop 3% target 2r 5x');
    await expect(page.getByTestId('finder-trade')).toBeVisible();
    await expect(row(page, /^Short [\d.]+ ETH$/)).toBeVisible();
    await picture(page, `whole-trade-${width}`);
  });

import { connectDeskWallet, node, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openWindow, picture, row, venueAnswers, venuePublishes } from '../testing/command-window.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Catches: a close from ⌘K opening a new order in the ticket instead of the close review, which can only shrink the position.
test('"sell half my btc" and "close btc" open the close review with the size already in it', async ({ page }) => {
  const { input, sent } = await openWindow(page);
  await input.fill('sell half my btc');
  await expect(row(page, 'Close half of your Bitcoin long')).toHaveAttribute('aria-selected', 'true');
  await input.press('Enter');
  const review = page.getByTestId('venue-close-review');
  await expect(review.locator('[data-line="close-size"]')).toHaveAttribute('data-value', '0.125');
  await picture(page, 'sell-half-review-1440');
  await expect(async () => {
    const [body, key] = await review.evaluate((shown) =>
      [shown.closest('.lt-sheet-body'), shown.querySelector('.lt-actions button')].map((one) => one.getBoundingClientRect()),
    );
    expect(body.bottom - key.bottom, 'the ring around the chosen key is drawn whole').toBeGreaterThanOrEqual(4);
  }).toPass();
  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(input).toHaveValue('');
  await input.fill('close btc');
  await input.press('Enter');
  await expect(review.locator('[data-line="close-size"]')).toHaveAttribute('data-value', '0.25');
  await expect(review).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await input.fill('btc');
  await expect(page.locator('.finder-card')).toBeVisible();
  await input.press('Alt+Enter');
  await expect(review.locator('[data-line="close-size"]'), '⌥↵ closes half, as its key in the menu says').toHaveAttribute(
    'data-value',
    '0.125',
  );
  expect(sent).toEqual([]);
});

// Catches: a price typed after “at” lost on the way to the ticket, or read as the amount.
test('"buy 0.1 btc at 60000" opens the review of that limit order', async ({ page }) => {
  const { input, sent } = await openWindow(page);
  await input.fill('buy 0.1 btc at 60000');
  await expect(row(page, 'Buy 0.1 BTC')).toHaveAttribute('aria-selected', 'true');
  await picture(page, 'buy-at-price-1440');
  await input.press('Enter');
  const review = page.getByTestId('venue-review');
  await expect(review.locator('[data-line="limit-price"]')).toContainText('60,000');
  await expect(review).toContainText('0.1 BTC');
  await picture(page, 'buy-at-price-review-1440');
  expect(sent).toEqual([]);
});

// Catches: a stop typed in ⌘K opening an empty form, or one for a different price than the sentence names.
test('"put a stop on my btc at 55000" opens the review of that stop', async ({ page }) => {
  const { input, sent } = await openWindow(page);
  await input.fill('put a stop on my btc at 55000');
  await expect(row(page, 'Put a stop on your Bitcoin long at 55,000.00')).toHaveAttribute('aria-selected', 'true');
  await picture(page, 'stop-1440');
  await input.press('Enter');
  const review = page.getByTestId('protect-arm-review');
  await expect(review.locator('[data-line="trigger"]')).toHaveAttribute('data-value', '55000');
  await expect(review.locator('[data-line="order"]')).toHaveAttribute('data-value', '0.25');
  await picture(page, 'stop-review-1440');
  expect(sent).toEqual([]);
});

// Catches: an order from ⌘K getting past the session the desk asks for before anything can be signed.
test('without a trading session the desk asks for one first, and sends nothing', async ({ page }) => {
  const { input, sent } = await openWindow(page, {
    answers: async (on) => {
      await routeOwnerSignedReview(on);
      await venuePublishes(on);
      await on.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
        const status = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
        return route.fulfill({ status: status.status, json: status.json });
      });
    },
  });
  await input.fill('buy 0.01 coins btc');
  await input.press('Enter');
  await expect(page.locator('dialog:modal')).toContainText(/trading session/i);
  await picture(page, 'session-first-1440');
  expect(sent).toEqual([]);
});

// Catches: a cancel sent from the search box without a review of which orders go.
test('"cancel my eth orders" lists the orders and asks first', async ({ page }) => {
  const { input, sent } = await openWindow(page);
  await input.fill('cancel my eth orders');
  await expect(row(page, 'Cancel the buy of 1.5 ETH')).toHaveAttribute('aria-selected', 'true');
  await input.press('Enter');
  await expect(page.getByTestId('venue-cancel-asked')).toContainText('1.5');
  await picture(page, 'cancel-eth-1440');
  expect(sent).toEqual([]);
});

// Catches: “cancel my btc orders” naming fewer orders in its review than the row promised.
test('"cancel my btc orders" lists both orders in one review', async ({ page }) => {
  const { input, sent } = await openWindow(page);
  await input.fill('cancel my btc orders');
  await expect(row(page, 'Cancel your 2 Bitcoin orders')).toHaveAttribute('aria-selected', 'true');
  await input.press('Enter');
  await expect(page.getByTestId('venue-cancel-asked').getByRole('listitem')).toHaveText([/Buy 0\.1 BTC/, /Sell 0\.05 BTC/]);
  await picture(page, 'cancel-btc-1440');
  expect(sent).toEqual([]);
});

// Catches: an alert set at once, or a form that opens without the price and coin that were typed.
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

// Catches: a price typed alone being taken for a search, or for a coin other than the one on the desk.
test('"tell me at 65000" is about the coin on the desk', async ({ page }) => {
  const { input, sent } = await openWindow(page);
  await input.fill('tell me at 65000');
  await expect(row(page, 'Tell me when Bitcoin reaches 65,000.00')).toHaveAttribute('aria-selected', 'true');
  await input.press('Enter');
  await expect(page.getByTestId('perps-alert-dialog').locator('.pda-price input')).toHaveValue(/^65,?000/);
  expect(sent).toEqual([]);
});

// Catches: an order typed outside the desk lost while the desk opens and the wallet connects.
test('an order typed on Home opens the desk with its review, once the wallet is there', async ({ page }) => {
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
  await picture(page, 'home-start-1440');
  await input.fill('btc');
  await expect(page.locator('.finder-card')).toBeVisible();
  await expect(page.locator('.finder-card .finder-chart svg')).toBeVisible();
  await picture(page, 'home-btc-1440');
  await input.fill('buy 0.01 coins eth');
  const futures = page.locator('.finder-dialog .finder-results').getByRole('option', { name: 'Buy 0.01 ETH', description: /Futures/ });
  await expect(futures).toHaveCount(1);
  while ((await futures.getAttribute('aria-selected')) !== 'true') await input.press('ArrowDown');
  await input.press('Enter');
  await expect(page).toHaveURL(/\/trade\/futures/);
  await connectDeskWallet(page);
  await expect(page.getByTestId('venue-review')).toContainText('0.01');
  await picture(page, 'home-to-review-1440');
});

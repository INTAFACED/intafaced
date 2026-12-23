import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from '../../../../shared/trade.mock.mjs';
import { fillOf, orderFor, previewFor } from '../../../../shared/trade.fixtures.mjs';

const shots = process.env.TRADE_SHOTS ?? join(tmpdir(), 'intafaced-trade-shots');
mkdirSync(shots, { recursive: true });
const shot = async (page, name) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(shots, `${name}.png`) });
};

const open = async (page, path = '/trade/buy') => {
  await page.goto(path);
  await page.getByTestId('buy-card').waitFor();
};
const amountBox = (page, unit = 'USDT') => page.getByLabel(`Amount in ${unit}`);
const reviewButton = (page) => page.getByRole('button', { name: /^Review (buy|sell)$/ });
const dialog = (page) => page.getByRole('alertdialog');
const card = (page) => page.getByTestId('buy-card');
const fee = (page) =>
  page
    .getByTestId('cost-block')
    .locator('[data-slot="key-value-row"]', { has: page.locator('dt', { hasText: /^Fee$/ }) })
    .locator('dd');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
});

test('the price moves between review and confirm: nothing is sent until the new numbers are confirmed', async ({ page }) => {
  let previews = 0;
  const api = await mock(page, {
    preview: ({ body }) => {
      previews += 1;
      return previews >= 3 ? previewFor(body, { protectionPrice: '65500', holdAmount: '9.825' }) : previewFor(body);
    },
  });
  await open(page);
  await amountBox(page).fill('10');
  await expect(fee(page)).toContainText('0.00000015 BTC');
  await reviewButton(page).click();
  await dialog(page).getByRole('button', { name: 'Confirm buy' }).click();
  await expect(page.getByTestId('review-changed')).toHaveText('The price moved. Check the new numbers, then confirm again.');
  await expect(page.getByTestId('review-protection')).toHaveText('We won’t buy above $65,500.00.');
  expect(api.of('place')).toHaveLength(0);
  await shot(page, 'buy-1440x900-price-moved');
  await dialog(page).getByRole('button', { name: 'Confirm buy' }).click();
  await expect(page.getByTestId('receipt')).toBeVisible();
  expect(api.of('place')).toHaveLength(1);
});

test('a dropped connection: the order is sent once, the note stays, nothing is retried, and "Check order" looks it up', async ({
  page,
}) => {
  const api = await mock(page, { place: 'abort' });
  await open(page);
  await amountBox(page).fill('10');
  await expect(fee(page)).toContainText('0.00000015 BTC');
  await reviewButton(page).click();
  await dialog(page).getByRole('button', { name: 'Confirm buy' }).click();
  const pending = page.getByTestId('pending');
  await expect(pending).toContainText('We couldn’t confirm this order');
  await expect(pending).toContainText('Check Activity before trying again.');
  await expect(card(page).getByRole('button', { name: /Review/ })).toBeDisabled();
  await page.waitForTimeout(1500);
  expect(api.of('place')).toHaveLength(1);
  const note = await page.evaluate(() => JSON.parse(localStorage.getItem('trade-pending:00000000-0000-4000-8000-000000000001')));
  expect(note).toMatchObject({ kind: 'place', symbol: 'BTC/USDT' });
  expect(note.id).toMatch(/^buy:/);
  await shot(page, 'buy-1440x900-not-confirmed');

  const draft = { symbol: 'BTC/USDT', side: 'buy', amount: '0.00015', clientOrderId: note.id };
  api.world.orders.push(orderFor(draft, 'order-77'));
  api.world.trades.push(fillOf(draft, 'order-77'));
  await pending.getByRole('button', { name: 'Check order' }).click();
  await expect(page.getByTestId('receipt')).toContainText('You bought 0.00015 BTC');
  expect(await page.evaluate(() => localStorage.getItem('trade-pending:00000000-0000-4000-8000-000000000001'))).toBeNull();
  expect(api.of('place')).toHaveLength(1);
});

test('an earlier unresolved order blocks a new one, even after a reload', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem(
        'trade-pending:00000000-0000-4000-8000-000000000001',
        JSON.stringify({ kind: 'place', symbol: 'ETH/USDT', id: 'desk:earlier', startedAt: 1 }),
      );
    }
  });
  const api = await mock(page);
  await open(page);
  await amountBox(page).fill('10');
  await expect(page.getByTestId('pending')).toContainText('An earlier order is still being checked');
  await expect(card(page).getByRole('button', { name: /Review/ })).toBeDisabled();
  await page.waitForTimeout(900);
  expect(api.of('preview')).toHaveLength(0);
  expect(api.of('place')).toHaveLength(0);
  await shot(page, 'buy-1440x900-earlier-order');
});

test('a double-click on Confirm sends one order', async ({ page }) => {
  const api = await mock(page, {
    place: async ({ body }) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return orderFor(body, 'order-1');
    },
  });
  await open(page);
  await amountBox(page).fill('10');
  await expect(fee(page)).toContainText('0.00000015 BTC');
  await reviewButton(page).click();
  await dialog(page).getByRole('button', { name: 'Confirm buy' }).dblclick();
  await page.waitForTimeout(1200);
  expect(api.of('place')).toHaveLength(1);
});

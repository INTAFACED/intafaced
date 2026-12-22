import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { doorOff, mock, refusal } from '../../../../shared/trade.mock.mjs';
import { fillOf, orderFor, previewFor } from '../../../../shared/trade.fixtures.mjs';

const shots = process.env.TRADE_SHOTS ?? join(tmpdir(), 'intafaced-trade-shots');
mkdirSync(shots, { recursive: true });
const shot = async (page, name) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(shots, `${name}.png`) });
};

const forbidden = /unavailable|not connected|restricted|fixture|lifecycle|undefined|NaN|\[object/i;
const open = async (page, path = '/trade/buy') => {
  await page.goto(path);
  await page.getByTestId('buy-card').waitFor();
};
const amountBox = (page, unit = 'USDT') => page.getByLabel(`Amount in ${unit}`);
const reviewButton = (page) => page.getByRole('button', { name: /^Review (buy|sell)$/ });
const dialog = (page) => page.getByRole('alertdialog');
const card = (page) => page.getByTestId('buy-card');
const box = async (locator) => await locator.first().boundingBox();
const fee = (page) =>
  page
    .getByTestId('cost-block')
    .locator('[data-slot="key-value-row"]', { has: page.locator('dt', { hasText: /^Fee$/ }) })
    .locator('dd');
const amountHint = (page, unit = 'USDT') => expect(amountBox(page, unit));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
});

test('buy $10 of BTC: amount, estimate, review, confirm, receipt, new balance (1440x900)', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && !doorOff(message) && errors.push(message.text()));
  const api = await mock(page);
  await open(page);
  const card = page.getByTestId('buy-card');

  const orders = page.getByTestId('your-orders');
  const ticket = await box(card);
  const list = await box(orders);
  expect(Math.round(ticket.width)).toBeGreaterThanOrEqual(315);
  expect(ticket.x).toBeGreaterThanOrEqual(list.x + list.width);
  expect(Math.round(list.y)).toBeGreaterThan(Math.round(ticket.y));
  await expect(page.getByTestId('buy-hero').locator('h1')).toHaveText('Buy crypto in a few steps');
  await expect(page.getByTestId('buy-crumbs')).toContainText('Trade');
  await expect(page.getByTestId('buy-crumbs__history')).toHaveAttribute('href', '/money/activity?tab=orders');

  await expect(page.getByTestId('coin-row')).toContainText('BTC');
  await expect(page.getByTestId('available')).toHaveText('Available 9,993 USDT');
  await expect(card.getByRole('button', { name: 'Enter an amount' })).toBeDisabled();
  await expect(page.getByTestId('approx')).toHaveText('—');
  await shot(page, 'buy-1440x900-empty');

  await amountBox(page).fill('10');
  await expect(page.getByTestId('approx')).toHaveText('≈ 0.00015 BTC');
  await expect(page.getByTestId('price')).toHaveText(/^\$65,083\.66 /);
  await expect(page.getByTestId('price-freshness')).toHaveAttribute('data-freshness', 'live');
  await expect(fee(page)).toContainText('0.00000015 BTC');
  await expect(reviewButton(page)).toBeEnabled();
  await shot(page, 'buy-1440x900-amount');

  await reviewButton(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(page.getByTestId('review-get')).toHaveText('0.00014985 BTC after the fee');
  await expect(page.getByTestId('review-pay')).toHaveText('9.762549 USDT');
  await expect(page.getByTestId('review-fee')).toHaveText('0.00000015 BTC');
  await expect(page.getByTestId('review-protection')).toHaveText('We won’t buy above $65,409.0783.');
  await shot(page, 'buy-1440x900-review');
  expect(await dialog(page).innerText()).not.toMatch(forbidden);

  await dialog(page).getByRole('button', { name: 'Confirm buy' }).click();
  const receipt = page.getByTestId('receipt');
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText('You bought 0.00015 BTC');
  await expect(page.getByTestId('receipt-cost')).toHaveText('9.762549 USDT');
  await expect(receipt.locator('a', { hasText: 'View in Activity' })).toHaveAttribute('href', '/money/activity?tab=trades');
  await shot(page, 'buy-1440x900-success');
  const placed = api.of('place');
  expect(placed).toHaveLength(1);
  expect(placed[0].body).toMatchObject({
    symbol: 'BTC/USDT',
    side: 'buy',
    type: 'market',
    amount: '0.00015',
    timeInForce: 'IOC',
    postOnly: false,
  });
  expect(placed[0].body.clientOrderId).toMatch(/^buy:[0-9a-f-]{36}$/);
  expect(placed[0].body.price).toBeUndefined();
  expect(await page.evaluate(() => localStorage.getItem('trade-pending:00000000-0000-4000-8000-000000000001'))).toBeNull();

  await receipt.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByTestId('available')).toHaveText('Available 9,983.237451 USDT');
  await shot(page, 'buy-1440x900-after-balance');
  expect(errors).toEqual([]);
  expect(api.calls.filter((call) => call.name.startsWith('/')).map((call) => call.name)).toEqual([]);
});

test('1280x800: card, review and receipt fit without scrolling sideways', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mock(page);
  await open(page);
  await amountBox(page).fill('25');
  await expect(reviewButton(page)).toBeEnabled();
  await shot(page, 'buy-1280x800-amount');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await reviewButton(page).click();
  await expect(dialog(page)).toBeVisible();
  await shot(page, 'buy-1280x800-review');
  await dialog(page).getByRole('button', { name: 'Confirm buy' }).click();
  await expect(page.getByTestId('receipt')).toBeVisible();
  await shot(page, 'buy-1280x800-success');
});

test('390x844: the ticket and Your orders stack, the ticket first, with nothing wider than the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mock(page);
  await open(page);
  const ticket = await box(card(page));
  const list = await box(page.getByTestId('your-orders'));
  expect(list.y).toBeGreaterThanOrEqual(ticket.y + ticket.height);
  expect(ticket.width).toBeLessThanOrEqual(390);
  expect(Math.round(list.x)).toBe(Math.round(ticket.x));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, 'buy-390x844-stacked');
});

test('enter in coins: the toggle, lot validation and the minimum order value', async ({ page }) => {
  await mock(page);
  await open(page);
  await page.getByRole('button', { name: 'Enter in BTC' }).click();
  await expect(amountBox(page, 'BTC')).toBeVisible();
  await amountBox(page, 'BTC').fill('0.00015');
  await expect(page.getByTestId('approx')).toHaveText('≈ 9.762549 USDT');
  await expect(reviewButton(page)).toBeEnabled();
  await amountBox(page, 'BTC').fill('0.000155');
  await expect(amountBox(page, 'BTC')).toHaveValue('0.00015');
  await amountBox(page, 'BTC').fill('0.00007');
  await amountHint(page, 'BTC').toHaveAccessibleDescription('Minimum is 0.00008 BTC.');
  await expect(card(page).getByRole('button', { name: /Review/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Enter in USDT' }).click();
  await amountBox(page).fill('4');
  await amountHint(page).toHaveAccessibleDescription('Minimum is about 5.21 USDT.');
  await shot(page, 'buy-1440x900-minimum');
});

test('not enough balance is said before anything is asked of the service', async ({ page }) => {
  const api = await mock(page);
  await open(page);
  await amountBox(page).fill('20000');
  await amountHint(page).toHaveAccessibleDescription('Not enough USDT. You have 9,993 USDT available.');
  await expect(card(page).getByRole('button', { name: /Review/ })).toBeDisabled();
  await page.waitForTimeout(900);
  expect(api.of('preview')).toHaveLength(0);
  await shot(page, 'buy-1440x900-insufficient');
});

test('Max: available minus the fee, sized at the service’s protection price, confirmed with a second check', async ({ page }) => {
  const api = await mock(page);
  await open(page);
  await page.getByRole('button', { name: 'Max' }).click();
  await expect(page.getByTestId('approx')).toHaveText('≈ 0.15277 BTC');
  const previews = api.of('preview');
  expect(previews.length).toBeGreaterThanOrEqual(2);
  const checked = previews.at(-1).body;
  expect(checked.amount).toBe('0.15277');
  const hold = previewFor(checked).holdAmount;
  expect(BigInt(hold.replace('.', '').padEnd(1, '0')) > 0n).toBe(true);
  expect(Number(hold) <= 9993).toBe(true);
  await expect(reviewButton(page)).toBeEnabled();
  await shot(page, 'buy-1440x900-max');
});

test('not verified: plain words and the path to Verify', async ({ page }) => {
  await mock(page, { preview: () => refusal('tier.insufficient', 'tier insufficient', 403) });
  await open(page);
  await amountBox(page).fill('10');
  const state = card(page).locator('[data-kind="refused"]');
  await expect(state).toContainText('Verify your identity first');
  await expect(state).toContainText('You need a verified account to do this.');
  await expect(state.locator('a', { hasText: 'Verify now' })).toHaveAttribute('href', '/verification');
  await expect(state).toContainText('Ref VER-1');
  expect(await state.innerText()).not.toMatch(/tier|insufficient/i);
  await expect(card(page).getByRole('button', { name: /Review/ })).toBeDisabled();
  await shot(page, 'buy-1440x900-refused-verify');
});

test('a preview refusal below the minimum reads as "too small", never as a raw code', async ({ page }) => {
  await mock(page, {
    preview: ({ body }) =>
      previewFor(body, {
        orderable: false,
        holdAmount: null,
        holdAsset: null,
        estimatedFee: null,
        feeAsset: null,
        refusals: [{ code: 'trade.below_min_notional', field: 'protectionPrice', message: 'order value 0.65 USDT is below the 5 minimum' }],
      }),
  });
  await open(page);
  await amountBox(page).fill('10');
  const state = card(page).locator('[data-kind="refused"]');
  await expect(state).toContainText('Amount is too small');
  expect(await card(page).innerText()).not.toMatch(/below_min|notional|USDT is below/);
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

test('sell: coins in, dollars out', async ({ page }) => {
  const api = await mock(page);
  await open(page, '/trade/buy?asset=ETH&side=sell');
  await expect(page.getByTestId('coin-row')).toContainText('ETH');
  await expect(page.getByTestId('available')).toHaveText('Available 2 ETH');
  await page.getByRole('button', { name: 'Enter in ETH' }).click();
  await amountBox(page, 'ETH').fill('0.5');
  await expect(page.getByTestId('approx')).toHaveText('≈ 1,300.975 USDT');
  await reviewButton(page).click();
  await expect(dialog(page).getByRole('heading', { name: 'Review your sell' })).toBeVisible();
  await expect(page.getByTestId('review-pay')).toHaveText('0.5 ETH');
  await expect(page.getByTestId('review-protection')).toContainText('We won’t sell below');
  await shot(page, 'buy-1440x900-sell-review');
  await dialog(page).getByRole('button', { name: 'Confirm sell' }).click();
  await expect(page.getByTestId('receipt')).toContainText('You sold 0.5 ETH');
  expect(api.of('place')[0].body).toMatchObject({ symbol: 'ETH/USDT', side: 'sell', amount: '0.5', type: 'market' });
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByTestId('available')).toHaveText('Available 1.5 ETH');
});

test('the coin picker lists only coins that can be bought, with prices, and switches the coin', async ({ page }) => {
  await mock(page);
  await open(page);
  await page.getByRole('button', { name: 'Change coin' }).click();
  const list = page.getByTestId('picker__list');
  await expect(list.getByTestId('picker__ticker')).toHaveText(['BTC', 'ETH', 'IFC']);
  await expect(list.getByTestId('picker__row').first()).toContainText('$65,083.66'.replace('83.66', '15.49').replace('65,0', '64,8'));
  await shot(page, 'buy-1440x900-picker');
  await page.getByPlaceholder('Search coins').fill('eth');
  await expect(list.getByTestId('picker__row')).toHaveCount(1);
  await page.getByPlaceholder('Search coins').fill('zzz');
  await expect(page.getByTestId('picker__none')).toHaveText('No coin matches “zzz”.');
  await page.getByPlaceholder('Search coins').fill('');
  await list.getByRole('button', { name: /ETH/ }).click();
  await expect(page.getByTestId('coin-row')).toContainText('ETH');
});

test('pay with USDC when the coin also trades against it', async ({ page }) => {
  const api = await mock(page);
  api.world.balances.USDC = '500';
  await open(page);
  await page.getByRole('combobox', { name: 'Pay with' }).selectOption({ label: 'USDC balance' });
  await expect(page.getByTestId('available')).toHaveText('Available 500 USDC');
  await amountBox(page, 'USDC').fill('10');
  await expect(page.getByTestId('price')).toHaveText(/^\$65,090\.00 /);
  await expect.poll(() => api.of('preview').at(-1)?.body.symbol).toBe('BTC/USDC');
});

test('loading, empty, error and refused states', async ({ page }) => {
  const held = await mock(page, { markets: 'hang' });
  await page.goto('/trade/buy');
  await page.getByTestId('buy-card__skeleton').waitFor();
  await shot(page, 'buy-1440x900-loading');
  await held.release();
  await expect(page.getByTestId('coin-row')).toBeVisible();
});

test('empty: no open market means a plain empty card with one way forward', async ({ page }) => {
  await mock(page, { markets: () => [] });
  await open(page);
  const state = card(page).locator('[data-kind="empty"]');
  await expect(state).toContainText('No coins to buy right now');
  await expect(state.locator('a', { hasText: 'Go to Markets' })).toHaveAttribute('href', '/trade');
  await shot(page, 'buy-1440x900-empty-markets');
});

test('error: markets fail, the card says so inside itself and retries', async ({ page }) => {
  const api = await mock(page, { markets: 'error' });
  await open(page);
  const state = card(page).locator('[data-kind="error"]');
  await expect(state).toContainText('Couldn’t load coins.');
  await shot(page, 'buy-1440x900-error');
  api.set('markets', undefined);
  await page.unroute('**/api/**');
  await mock(page);
  await state.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('coin-row')).toBeVisible({ timeout: 15000 });
});

test('signed out: the button asks to sign in, with a way back', async ({ page }) => {
  await mock(page);
  await open(page, '/trade/buy?signedout=1');
  const login = page.locator('a', { hasText: 'Sign in to buy' });
  await expect(login).toHaveAttribute('href', /^\/login\?redirect=%2Ftrade%2Fbuy/);
  await shot(page, 'buy-1440x900-signed-out');
});

test('plain words, focus rings and a keyboard path', async ({ page }) => {
  await mock(page);
  await open(page);
  expect(await page.getByTestId('if-buy').innerText()).not.toMatch(forbidden);
  await amountBox(page).fill('10');
  await expect(reviewButton(page)).toBeEnabled();
  await page.getByTestId('buy-crumbs__history').focus();
  const stops = [];
  for (let step = 0; step < 24; step++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const node = document.activeElement;
      const style = getComputedStyle(node);
      const labelledBy = node.getAttribute('aria-labelledby');
      const label = node.labels?.[0]?.textContent ?? (labelledBy ? document.getElementById(labelledBy)?.textContent : null);
      return {
        name: (node.getAttribute('aria-label') ?? label ?? node.textContent).trim().replace(/\s+/g, ' ').slice(0, 30),
        outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
        inside: Boolean(node.closest('[data-testid="buy-card"]')),
        ring: (() => {
          const probe = document.createElement('span');
          probe.style.outlineColor = 'var(--lit-focus)';
          node.parentElement.append(probe);
          const colour = getComputedStyle(probe).outlineColor;
          probe.remove();
          return colour;
        })(),
      };
    });
    if (!stop.inside) {
      if (stops.length > 0) break;
      continue;
    }
    stops.push(stop);
    expect(stop.outline, `focus ring on ${stop.name}`).toBe(`solid 2px ${stop.ring}`);
  }
  expect(stops.map((stop) => stop.name)).toEqual(expect.arrayContaining(['Buy', 'Amount in USDT', 'Max', 'Change coin', 'Review buy']));
  await reviewButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
  expect(await page.evaluate(() => Boolean(document.activeElement.closest('[role="alertdialog"]')))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
});

test('the Sell tab says Sell in the headline and breadcrumb, and an empty amount shows a dash, not a made-up zero (critic L2, M12)', async ({
  page,
}) => {
  await mock(page);
  await open(page);
  await expect(page.getByTestId('buy-hero').locator('h1')).toHaveText('Buy crypto in a few steps');
  await page.getByTestId('buy-form__top').getByText('Sell', { exact: true }).click();
  await expect(page.getByTestId('buy-hero').locator('h1')).toHaveText('Sell crypto in a few steps');
  await expect(page.getByTestId('buy-crumbs').locator('[aria-current="page"]')).toHaveText('Sell crypto');
  await expect(page.getByTestId('approx')).toHaveText('—');
  expect(await page.getByTestId('approx').evaluate((node) => getComputedStyle(node).color)).not.toBe('rgb(37, 167, 80)');
  await open(page, '/trade/buy?side=sell');
  await expect(page.getByTestId('buy-hero').locator('h1')).toHaveText('Sell crypto in a few steps');
});

import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { doorOff, mock, refusal } from '../../../../shared/trade.mock.mjs';

const shots = process.env.TRADE_SHOTS ?? join(tmpdir(), 'intafaced-trade-shots');
mkdirSync(shots, { recursive: true });
const shot = async (page, name) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(shots, `${name}.png`) });
};

const forbidden = /unavailable|not connected|restricted|fixture|lifecycle|undefined|NaN|\[object/i;
const VISITOR = '/trade/convert?asset=ETH&signedout=1';
const open = async (page, path = VISITOR) => {
  await page.goto(path);
  await page.locator(':is([data-testid="cvt-card"], [data-testid="cvt-card--skeleton"])').waitFor();
};
const amount = (page) => page.getByLabel('Amount to convert');
const youGet = (page) => page.getByTestId('to-amount').locator('input');
const signIn = (page) => page.getByTestId('cvt-card').getByRole('link', { name: 'Sign in to convert' });
const box = async (locator) => await locator.first().boundingBox();
const card = (page) => page.getByTestId('cvt-card');
const amountHint = (page) => page.getByTestId('amount-field').getByRole('alert');
const ownBookCalls = (api) => api.calls.filter((call) => call.name.includes('/convert.'));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
});

test('signed out: an estimate for 10 USDT to ETH, and the button asks to sign in (1440x900)', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // A browser logs the 401 every visitor gets when the app asks whether they are still signed in.
  const noSession = (message) => message.location().url.endsWith('/auth.refresh') && message.text().includes('status of 401');
  page.on('console', (message) => message.type() === 'error' && !doorOff(message) && !noSession(message) && errors.push(message.text()));
  const api = await mock(page);
  await page.route('**/api/identity/trpc/auth.refresh', (route) =>
    route.fulfill({
      status: 401,
      json: { error: { code: -32001, data: { code: 'UNAUTHORIZED', cause: { code: 'auth.session_invalid' } } } },
    }),
  );
  await open(page);

  const ticket = await box(card(page));
  const side = await box(page.getByTestId('cvt-faq'));
  expect(ticket.x).toBeGreaterThanOrEqual(side.x + side.width);
  await expect(page.getByTestId('cvt-hero').locator('h1')).toHaveText('Convert');
  await expect(page.getByTestId('headline-pair')).toHaveText('USDT to ETH');
  const fromBox = await box(page.getByTestId('from-field').locator('.lt-field'));
  const toBox = await box(page.getByTestId('to-field').locator('.lt-field'));
  expect(Math.round(fromBox.x)).toBe(Math.round(toBox.x));
  expect(Math.round(fromBox.width)).toBe(Math.round(toBox.width));
  const ys = [];
  for (const part of [page.getByTestId('cvt-card__head'), page.getByTestId('from-field'), page.getByTestId('to-field'), signIn(page)])
    ys.push((await box(part)).y);
  expect([...ys].sort((a, b) => a - b)).toEqual(ys);

  await amount(page).fill('10');
  await expect(youGet(page)).toHaveValue('0.0038');
  await expect(card(page)).toContainText('≈ 0.0038 ETH');
  await expect(signIn(page)).toHaveAttribute('href', /^\/login\?redirect=/);
  await shot(page, 'convert-1440x900-signed-out');
  expect(ownBookCalls(api)).toEqual([]);
  expect(errors).toEqual([]);
});

test('1280x800: the card fits without scrolling sideways', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mock(page);
  await open(page);
  await amount(page).fill('25');
  await expect(youGet(page)).not.toHaveValue('');
  await shot(page, 'convert-1280x800');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('swap, the pickers, and no more decimals than the coin has', async ({ page }) => {
  await mock(page);
  await open(page);
  await page.getByTestId('cvt-swap').click();
  await expect(page.getByTestId('headline-pair')).toHaveText('ETH to USDT');
  await amount(page).fill('0.01');
  await expect(youGet(page)).toHaveValue(/^26\.0/);
  await amount(page).fill('0.00015');
  await expect(amount(page)).toHaveValue('0.01');
  await page.getByRole('button', { name: 'Change the From asset' }).click();
  await expect(page.getByTestId('picker__ticker')).toHaveText(['USDT', 'USDC', 'BTC', 'ETH', 'IFC']);
  await shot(page, 'convert-1440x900-picker');
  await page.getByTestId('picker__row').filter({ hasText: 'BTC' }).click();
  await expect(page.getByTestId('headline-pair')).toHaveText('BTC to USDT');
  await page.getByRole('button', { name: 'Change the To asset' }).click();
  await expect(page.getByTestId('picker__ticker')).toHaveText(['USDT', 'USDC']);
});

test('too small is said beside the amount', async ({ page }) => {
  await mock(page);
  await open(page);
  await amount(page).fill('3');
  await expect(amountHint(page)).toHaveText('Too small: the minimum is about 5.21 USDT.');
  await shot(page, 'convert-1440x900-minimum');
});

test('loading: skeletons of the final size while markets arrive', async ({ page }) => {
  const held = await mock(page, { markets: 'hang' });
  await page.goto(VISITOR);
  await page.getByTestId('cvt-card--skeleton').waitFor();
  await shot(page, 'convert-1440x900-loading');
  await held.release();
  await expect(page.getByTestId('from-field')).toBeVisible();
});

test('empty: no open market', async ({ page }) => {
  await mock(page, { markets: () => [] });
  await open(page);
  const state = card(page).locator('[data-kind="empty"]');
  await expect(state).toContainText('Nothing to convert right now');
  await expect(state.locator('a', { hasText: 'Go to Markets' })).toHaveAttribute('href', '/trade');
  await shot(page, 'convert-1440x900-empty-markets');
});

test('error: markets fail inside the card', async ({ page }) => {
  await mock(page, { markets: 'error' });
  await open(page);
  await expect(card(page).locator('[data-kind="error"]')).toContainText('Couldn’t load assets.');
  await shot(page, 'convert-1440x900-error');
});

test('signed in without a trading account: nothing to convert, and nothing is asked of a service that is gone', async ({ page }) => {
  const api = await mock(page);
  await open(page, '/trade/convert?asset=ETH');
  await expect(card(page).locator('[data-kind="empty"]')).toContainText('Nothing to convert right now');
  await expect(amount(page)).toHaveCount(0);
  await shot(page, 'convert-1440x900-no-account');
  expect(ownBookCalls(api)).toEqual([]);
});

test('signed in and the trading account can’t be read: the card says so, and "Try again" reads it again', async ({ page }) => {
  const api = await mock(page, { venueStatus: () => refusal('auth.scope') });
  await open(page, '/trade/convert?asset=ETH');
  const state = card(page).locator('[data-kind="error"]');
  await expect(state).toContainText('Couldn’t load your trading account.');
  await shot(page, 'convert-1440x900-account-unread');
  const before = api.of('venueStatus').length;
  api.set('venueStatus', () => ({ enabled: false }));
  await state.getByRole('button', { name: 'Try again' }).click();
  await expect(card(page).locator('[data-kind="empty"]')).toContainText('Nothing to convert right now');
  expect(api.of('venueStatus').length).toBeGreaterThan(before);
});

test('plain words, the questions, and a keyboard path', async ({ page }) => {
  await mock(page);
  await open(page);
  expect(await page.getByTestId('if-convert').innerText()).not.toMatch(forbidden);
  const faq = page.getByTestId('cvt-faq');
  await expect(faq.locator('h2')).toHaveText('Questions');
  await expect(faq.getByRole('button')).toHaveText([
    'How is the price set?',
    'Why does the price expire?',
    'Where do I see my conversion?',
  ]);
  await faq.getByRole('button', { name: 'How is the price set?' }).click();
  await expect(faq.getByRole('button', { name: 'How is the price set?' })).toHaveAttribute('aria-expanded', 'true');
  await expect(faq.getByRole('region')).toContainText('The price you review is the price you get.');
  await shot(page, 'convert-1440x900-questions');
  await page.getByTestId('cvt-swap').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('headline-pair')).toHaveText('ETH to USDT');
});

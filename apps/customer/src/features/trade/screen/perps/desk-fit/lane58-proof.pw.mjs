import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openTradingDesk, signInWallet } from '../testing/trading-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
const shot = (page, name) => page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/proof-${name}.png` });
const FULL = (venue, remaining = '0.25', price = '56000') => ({
  ...venue.orders[0],
  venueOrderId: '900001' + remaining,
  venueClientOrderId: '0x' + '9'.repeat(30) + remaining.replace('.', '').padStart(2, '0').slice(-2),
  symbol: 'BTC-PERP',
  side: 'sell',
  type: 'stop_loss',
  price,
  amount: remaining,
  remaining,
  filled: '0',
  status: 'open',
  reduceOnly: true,
  trigger: { price, source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
});
const rows = async (review) => {
  const out = {};
  await expect(review.locator('[data-line="after-fill"]')).toBeVisible();
  for (const line of ['after-fill', 'stops-already', 'new-stop', 'without-stop', 'this-order'])
    out[line] = (await review.locator(`[data-line="${line}"]`).count()) ? await review.locator(`[data-line="${line}"]`).innerText() : null;
  return out;
};
const open = async (page, seed) => {
  const desk = await openTradingDesk(page, 1440, 900);
  if (seed) desk.venue.orders.unshift(...seed(desk.venue));
  if (seed) await expect(desk.btc.locator('[data-cell="stop"]')).toContainText('56,000');
  await desk.ticket.getByRole('button', { name: 'Market', exact: true }).click();
  return desk;
};

test('full stop already set, add with a stop, exit orders from the review', async ({ page }) => {
  const { venue, ticket, size, stop, review, confirm, btc } = await open(page, (v) => [FULL(v)]);
  await size.fill('0.01');
  await stop.fill('55000');
  await ticket.getByRole('button', { name: 'Review long' }).click();
  console.log('FULL+STOP', JSON.stringify(await rows(review)));
  await shot(page, 'full-stop-review');
  await confirm.click();
  await signInWallet(page, venue, () => venue.orders.filter((one) => one.trigger).length > 1);
  await expect(review.getByTestId('venue-stop-receipt')).toHaveAttribute('data-cover', 'whole');
  console.log('RECEIPT', await review.getByTestId('venue-stop-receipt').innerText());
  await shot(page, 'full-stop-receipt');
  await page.keyboard.press('Escape');
  console.log('ROW', await btc.locator('[data-cell="stop"]').innerText());
});

test('full stop already set, add with none', async ({ page }) => {
  const { venue, ticket, size, review, confirm } = await open(page, (v) => [FULL(v)]);
  await size.fill('0.01');
  await ticket.getByRole('button', { name: 'Review long' }).click();
  console.log('FULL+NONE', JSON.stringify(await rows(review)));
  await confirm.click();
  await signInWallet(page, venue, () => venue.sent.length > 0);
  await expect(review.getByTestId('venue-stop-receipt')).toHaveAttribute('data-cover', 'short');
  console.log('RECEIPT', await review.getByTestId('venue-stop-receipt').innerText());
  await review.getByRole('button', { name: 'Exit orders' }).click();
  await expect(page.getByRole('dialog', { name: 'Exit orders for BTC-PERP' })).toBeVisible();
  await shot(page, 'exit-orders-over-review');
});

test('flip, reduce and reduce-only', async ({ page }) => {
  const { venue, ticket, size, stop, review } = await open(page, (v) => [FULL(v)]);
  await ticket.getByRole('button', { name: 'Short', exact: true }).click();
  await size.fill('0.3');
  await stop.fill('61000');
  await ticket.getByRole('button', { name: 'Review short' }).click();
  console.log('FLIP', JSON.stringify(await rows(review)));
  await shot(page, 'flip-review');
  await review.getByRole('button', { name: 'Back', exact: true }).click();
  await size.fill('0.1');
  await stop.fill('');
  await ticket.getByRole('button', { name: 'Review short' }).click();
  console.log('REDUCE', JSON.stringify(await rows(review)));
  await review.getByRole('button', { name: 'Back', exact: true }).click();
  await ticket.getByRole('checkbox', { name: 'Reduce-only' }).click();
  await size.fill('0.25');
  await ticket.getByRole('button', { name: 'Review short' }).click();
  console.log('REDUCE-ONLY', JSON.stringify(await rows(review)));
  console.log('sent', venue.sent.length);
});

test('sized from risk', async ({ page }) => {
  const { ticket, stop, review } = await open(page);
  await stop.fill('55000');
  await ticket.getByText('More order options').click();
  await ticket.getByRole('switch', { name: 'Size from my risk', exact: true }).click();
  await ticket.getByLabel('Loss at the stop (USDC)').fill('50');
  await ticket.getByRole('button', { name: 'Review long' }).click();
  await expect(review).toBeVisible();
  console.log('RISK', JSON.stringify(await rows(review)));
  await review.locator('[data-line="risk-loss"]').scrollIntoViewIfNeeded();
  await shot(page, 'risk-review');
});

test('stops cannot be read', async ({ page }) => {
  const { ticket, size, stop, review, btc } = await open(page);
  await page.route(/\/api\/v1\/venue\/protections/, (route) => route.fulfill({ status: 503, json: { code: 'trade.venue.unavailable', message: 'TEST' } }));
  await page.reload();
  await expect(btc.locator('[data-cell="stop"]')).toContainText('Unknown', { timeout: 30_000 });
  await ticket.getByRole('button', { name: 'Market', exact: true }).click();
  await size.fill('0.01');
  await stop.fill('55000');
  await ticket.getByRole('button', { name: 'Review long' }).click();
  console.log('UNREAD', JSON.stringify(await rows(review)));
  await shot(page, 'unread-review');
});

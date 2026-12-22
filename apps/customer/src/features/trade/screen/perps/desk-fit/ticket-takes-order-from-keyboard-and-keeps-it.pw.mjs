import path from 'node:path';
import { expect, test } from '@playwright/test';
import { boxOf, connectDeskWallet, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const shots = process.env.PERPS_FIT_SHOTS;
const known = (value) => ({ known: true, value });

async function answerPreviews(page) {
  const venueId = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.venue.id;
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
  });
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    const value = answer.json.value.map((market) => ({ ...market, triggerSources: ['mark'] }));
    return route.fulfill({ status: answer.status, json: { ...answer.json, value } });
  });
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    return route.fulfill({
      json: {
        venueId,
        asOf: new Date(DEMO_NOW).toISOString(),
        test: true,
        value: {
          symbol: intent.symbol,
          kind: 'perpetual',
          lock: { asset: 'USDC', amount: '100' },
          role: 'maker',
          venueFee: known({ asset: 'USDC', amount: '0.15' }),
          builderFee: known({ asset: 'USDC', amount: '0.1' }),
          perpetual: { leverageBps: 100000, marginMode: 'cross', initialMargin: known('100'), liquidationPrice: known('45500') },
        },
      },
    });
  });
}

async function tabTo(page, box, most) {
  for (let presses = 1; presses <= most; presses += 1) {
    await page.keyboard.press('Tab');
    if (await box.evaluate((el) => el === document.activeElement)) return presses;
  }
  throw new Error(`not reached in ${most} presses of Tab`);
}

// Catches: a ticket that needs the mouse between the size and the review, a typed order lost to a reload, a side switch as wide as
// the ticket, and boxes that stop lining up; focus order, the kept draft and drawn widths exist only in a browser.
test('desk at 1440x900: an order is typed from the keyboard alone to its review, in rows that line up, and is still there after a reload', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openDesk(page, 1440, 900, () => answerPreviews(page));
  const ticket = page.getByTestId('perps-ticket');
  const size = ticket.getByTestId('perps-ticket-size');
  const price = ticket.getByTestId('perps-ticket-price');
  const stop = ticket.getByTestId('venue-ticket-stop_loss');
  const review = page.getByRole('dialog', { name: 'Review: add to your long' });
  await expect(size).toBeVisible();

  await page.keyboard.press('Shift+Q');
  await expect(size).toBeFocused();
  await page.keyboard.type('0.01');
  await tabTo(page, price, 3);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('59000');
  await tabTo(page, stop, 3);
  await page.keyboard.type('58000');
  await expect(ticket.getByTestId('venue-ticket-stop_loss-result')).toHaveAttribute('data-side', 'loss');

  const [head, sides, sizeRow, priceRow, stopRow, keys] = await Promise.all([
    boxOf(ticket.locator('.pdt-head')),
    boxOf(ticket.locator('[data-lit-part="sides"]')),
    boxOf(ticket.locator('.pdt-size .lt-field-row')),
    boxOf(price.locator('xpath=ancestor::*[contains(@class,"lt-field-row")]')),
    boxOf(stop.locator('xpath=ancestor::*[contains(@class,"lt-field-row")]')),
    boxOf(ticket.getByRole('button', { name: 'Review long' })),
  ]);
  const lined = { head, sides, sizeRow, priceRow, stopRow, keys };
  expect(sides.width, `the side switch leaves room beside it: ${JSON.stringify(lined)}`).toBeLessThan(head.width * 0.62);
  for (const row of [priceRow, stopRow]) {
    expect(Math.abs(row.width - sizeRow.width), `one width: ${JSON.stringify(lined)}`).toBeLessThanOrEqual(1);
    expect(Math.abs(row.height - sizeRow.height), `one height: ${JSON.stringify(lined)}`).toBeLessThanOrEqual(1);
    expect(Math.abs(row.right - sizeRow.right), `one end edge: ${JSON.stringify(lined)}`).toBeLessThanOrEqual(1);
  }
  expect(keys.bottom, `Review in view: ${JSON.stringify(lined)}`).toBeLessThanOrEqual(900);
  if (shots) {
    await page.screenshot({ path: path.join(shots, 'ticket-1440.png') });
    await ticket.screenshot({ path: path.join(shots, 'ticket-1440-close.png') });
  }

  await page.keyboard.press('Enter');
  await expect(review).toBeVisible();
  await expect(review.locator('[data-line="order-size"]')).toHaveAttribute('data-size', '0.01');
  await expect(review.locator('[data-line="stop_loss"]')).toHaveAttribute('data-price', '58000');
  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);

  await page.reload();
  await connectDeskWallet(page);
  await expect(size).toHaveValue('0.01');
  await expect(price).toHaveValue('59000');
  await expect(stop).toHaveValue('58000');
  await expect(review).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Catches: a note squeezed to one line on a short screen, so its second line lies over the name of the field under it; only a browser wraps text.
test('desk at 1440x900: a short against an open long says what it closes first, and no line of the ticket lies over the next', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () => answerPreviews(page));
  const ticket = page.getByTestId('perps-ticket');
  await ticket.getByRole('button', { name: 'Market', exact: true }).click();
  await ticket.locator('[data-lit-part="sides"]').getByRole('button', { name: 'Short' }).click();
  await ticket.getByTestId('perps-ticket-size').fill('0.4');
  await ticket.getByTestId('venue-ticket-take_profit').fill('56000');
  await ticket.getByTestId('venue-ticket-stop_loss').fill('60000');
  await expect(ticket.getByTestId('perps-ticket-closes-first')).toHaveText(
    'Closes your 0.25 BTC long first, then opens a short of 0.15 BTC. Only that part needs margin.',
  );
  await expect(ticket.getByTestId('venue-ticket-stop_loss-result')).toBeVisible();
  const spilled = await ticket
    .locator('.pdt-fields > *')
    .evaluateAll((rows) =>
      rows.filter((row) => row.scrollHeight > row.clientHeight + 1 && row.clientHeight > 0).map((row) => row.textContent),
    );
  expect(spilled).toEqual([]);
  if (shots) await ticket.screenshot({ path: path.join(shots, 'ticket-1440-short-over-long.png') });
});

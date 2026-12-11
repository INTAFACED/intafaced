import { node, showPart, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

// Place again on a finished order, at the computer size the redesign draws it: three of the seeded trader's
// limit orders reported cancelled by the venue (TEST), pressed in Recent orders, by mouse and by keyboard. The ticket then holds that order's market, side, size and price, its review is asked of the venue with
// exactly that order, and no order is signed or sent.
test('desk at 1440x900: Place again on a cancelled limit order fills the ticket by mouse and by keyboard, sending nothing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  const CANCELLED = ['910003', '910002', '920004'];
  await page.route(/\/api\/v1\/venue\/orders\/history(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    const orders = answer.json.orders.map((e) =>
      CANCELLED.includes(e.order.venueOrderId) ? { ...e, order: { ...e.order, status: 'canceled' } } : e,
    );
    return route.fulfill({ status: answer.status, json: { ...answer.json, orders } });
  });
  // TEST: the wallet signs each order, so the review is asked for without a trading session.
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
  });
  // Every write to the venue's door: the review's preview is the only one allowed, and nothing is signed or placed.
  const previews = [];
  const sent = [];
  page.on('request', (r) => {
    if (r.method() === 'GET' || !/\/api\/v1\/venue\//.test(r.url())) return;
    if (/\/api\/v1\/venue\/preview(\?|$)/.test(r.url())) previews.push(r.postDataJSON().intent);
    else sent.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const recent = page.getByTestId('perps-recent-orders');
  const ticket = page.getByTestId('perps-ticket');
  const market = ticket.locator('.pd-panel-search input');
  const size = ticket.getByTestId('perps-ticket-size');
  const price = ticket.getByTestId('perps-ticket-price');
  const rowOf = (id) => recent.locator(`tr[data-client-order-id="0x${id.padStart(32, '0')}"]`);

  // By mouse: the ETH-PERP buy of 1.5, cancelled. Its button shows only on the hovered row.
  const ethRow = rowOf('910003');
  await expect(ethRow.locator('td[data-cell="status"]')).toHaveText('Cancelled');
  await page.mouse.move(0, 0);
  await expect(ethRow.getByRole('button', { name: 'Place again: Buy 1.5 ETH-PERP' })).toHaveCSS('opacity', '0');
  await ethRow.hover();
  const ethAgain = ethRow.getByRole('button', { name: 'Place again: Buy 1.5 ETH-PERP' });
  await expect(ethAgain).toBeVisible();
  const ethLimit = (await ethRow.locator('td[data-cell="limit"]').textContent()).replace(/,/g, '');
  await expect(ethAgain).toHaveCSS('opacity', '1');
  await ethAgain.click();
  await expect(market).toHaveValue('ETH-PERP');
  await expect(size).toHaveValue('1.5');
  await expect(price).toHaveValue(ethLimit);
  await expect(ticket.getByRole('button', { name: 'Review long' })).toBeVisible();
  // Its review is asked for, with the venue's own checks, as for any order typed in.
  await expect.poll(() => previews.length).toBe(1);
  expect(previews[0]).toMatchObject({
    kind: 'place_order',
    symbol: 'ETH-PERP',
    side: 'buy',
    type: 'limit',
    amount: '1.5',
    price: ethLimit,
    reduceOnly: false,
  });

  // By keyboard: the BTC-PERP buy of 0.15, part filled and then cancelled, reached with focus and pressed with Enter.
  const btcRow = rowOf('920004');
  const btcAgain = btcRow.getByRole('button', { name: 'Place again: Buy 0.15 BTC-PERP' });
  const btcLimit = (await btcRow.locator('td[data-cell="limit"]').textContent()).replace(/,/g, '');
  await page.mouse.move(-1, -1);
  await btcAgain.focus();
  await expect(btcAgain).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(market).toHaveValue('BTC-PERP');
  await expect(size).toHaveValue('0.15');
  await expect(price).toHaveValue(btcLimit);
  await expect(ticket.getByRole('button', { name: 'Review long' })).toBeVisible();
  await expect.poll(() => previews.length).toBe(2);
  expect(previews[1]).toMatchObject({
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    amount: '0.15',
    price: btcLimit,
    reduceOnly: false,
  });

  // The ticket's own checks still stand: the seeded sell's old price, off BTC-PERP's 0.1 tick, is refused before any review.
  const offTick = rowOf('910002');
  await offTick.hover();
  await offTick.getByRole('button', { name: 'Place again: Sell 0.05 BTC-PERP' }).click();
  await expect(size).toHaveValue('0.05');
  await expect(ticket.getByText('Price must be a multiple of 0.1.')).toBeVisible();
  expect(previews).toHaveLength(2);

  // An order still resting has no Place again.
  await expect(rowOf('910001').getByRole('button', { name: /^Place again/ })).toHaveCount(0);
  // Nothing was placed: only the review's confirm sends.
  expect(sent).toEqual([]);
});

// On a phone each recent order is a stacked card: an order with no Place again (one still resting) ends at its time,
// with no empty line for the key it lacks, and a cancelled limit order's card still carries the key.
test('desk at 390x844: a Recent orders card with no Place again draws no empty line; a cancelled order keeps the key', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.route(/\/api\/v1\/venue\/orders\/history(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    const orders = answer.json.orders.map((e) =>
      e.order.venueOrderId === '910003' ? { ...e, order: { ...e.order, status: 'canceled' } } : e,
    );
    return route.fulfill({ status: answer.status, json: { ...answer.json, orders } });
  });
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  await showPart(page, 'Positions');
  const recent = page.getByTestId('perps-recent-orders');
  const card = (id) => recent.locator(`tr[data-client-order-id="0x${id.padStart(32, '0')}"]`);
  const lastDrawn = (row) =>
    row.evaluate((tr) => {
      const drawn = [...tr.children].filter((td) => getComputedStyle(td).display !== 'none' && td.getBoundingClientRect().height > 0);
      return drawn.at(-1)?.getAttribute('data-label') ?? drawn.at(-1)?.getAttribute('data-cell') ?? null;
    });

  // The resting BTC-PERP buy has no Place again: its card's last line is its time, and the empty cell takes no line.
  const open = card('910001');
  await open.scrollIntoViewIfNeeded();
  await expect(open.locator('td[data-cell="status"]')).toHaveText('Open');
  await expect(open.locator('td[data-cell="again"]')).toBeHidden();
  expect(await lastDrawn(open)).toBe('Time');

  // The cancelled ETH-PERP buy keeps its key on its card, drawn with the pointer off the card, in a browser that can
  // hover: opacity is read, since toBeVisible counts a key at opacity 0 as visible.
  expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(true);
  await page.mouse.move(0, 0);
  const cancelled = card('910003');
  await expect(cancelled.locator('td[data-cell="again"]')).toBeVisible();
  const again = cancelled.getByRole('button', { name: 'Place again: Buy 1.5 ETH-PERP' });
  await expect(again).toHaveCount(1);
  await expect(cancelled).not.toBeFocused();
  await expect(again).toHaveCSS('opacity', '1');
});

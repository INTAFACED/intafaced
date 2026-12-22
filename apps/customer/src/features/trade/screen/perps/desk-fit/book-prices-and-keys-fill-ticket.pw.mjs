import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const BOOK = demoAnswer('/api/v1/venue/book?symbol=BTC-PERP&depth=20', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.value;
const BEST_ASK = BOOK.asks[0].price;
const BEST_BID = BOOK.bids[0].price;
const shown = (price) => Number(price).toLocaleString('en-US');

const SENDS = /\/api\/v1\/venue\/(prepare|submit|orders|spot-orders|agent\/orders|protections)(\/|\?|$)/;

test('desk at 1440x900: a book price fills the ticket at its price and the book size, Long and Short carry the size, nothing is sent', async ({
  page,
}) => {
  const sent = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && SENDS.test(new URL(r.url()).pathname)) sent.push(`${r.method()} ${r.url()}`);
  });
  await openDesk(page, 1440, 900, async () => {
    await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
    });
  });
  await page.getByTestId('venue-book-tape-toggle').click();
  const column = page.getByTestId('perps-chart').getByTestId('venue-book-tape');
  await expect(column.getByTestId('perps-book-row').first()).toBeVisible();
  const ticket = page.getByTestId('perps-ticket');
  const side = (name) => ticket.getByRole('button', { name, exact: true });
  const type = ticket.getByTestId('venue-order-types');
  const size = ticket.getByTestId('perps-ticket-size');
  const price = ticket.getByTestId('perps-ticket-price');

  const bookSize = column.getByRole('textbox', { name: 'Order size from the book (BTC)' });
  await bookSize.fill('0.001');
  await bookSize.blur();
  await column.getByRole('button', { name: 'More BTC', exact: true }).click();
  await column.getByRole('button', { name: 'More BTC', exact: true }).click();
  await column.getByRole('button', { name: 'Less BTC', exact: true }).click();
  await expect(bookSize).toHaveValue('0.00101');

  const ask = column
    .locator('[data-testid="perps-book-row"][data-side="ask"]')
    .getByRole('button', { name: new RegExp(`^Long limit at ${shown(BEST_ASK)}\\. `) });
  await ask.click();
  await expect(side('Long')).toHaveAttribute('aria-pressed', 'true');
  await expect(side('Short')).toHaveAttribute('aria-pressed', 'false');
  await expect(type).toHaveAttribute('data-value', 'limit');
  await expect(price).toHaveValue(BEST_ASK);
  await expect(size).toHaveValue('0.00101');
  await expect(column.getByTestId('perps-book-said')).toContainText('On the ticket. Nothing sent.');

  const bid = column
    .locator('[data-testid="perps-book-row"][data-side="bid"]')
    .getByRole('button', { name: new RegExp(`^Short limit at ${shown(BEST_BID)}\\. `) });
  await bid.click();
  await expect(side('Short')).toHaveAttribute('aria-pressed', 'true');
  await expect(side('Long')).toHaveAttribute('aria-pressed', 'false');
  await expect(type).toHaveAttribute('data-value', 'limit');
  await expect(price).toHaveValue(BEST_BID);
  await expect(size).toHaveValue('0.00101');

  await column.getByRole('button', { name: 'More BTC', exact: true }).click();
  await expect(bookSize).toHaveValue('0.00102');
  await column.getByRole('button', { name: 'Set the ticket to short on BTC-PERP', exact: true }).click();
  await expect(side('Short')).toHaveAttribute('aria-pressed', 'true');
  await expect(size).toHaveValue('0.00102');
  await column.getByRole('button', { name: 'Set the ticket to long on BTC-PERP', exact: true }).click();
  await expect(side('Long')).toHaveAttribute('aria-pressed', 'true');
  await expect(size).toHaveValue('0.00102');

  await page.getByTestId('venue-book-tape-toggle').click();
  await expect(column, 'the key that opened the book is never under it').toBeHidden();

  await page.waitForResponse((r) => new URL(r.url()).pathname.startsWith('/api/v1/venue/'));
  expect(sent, 'no press sends an order').toEqual([]);
});

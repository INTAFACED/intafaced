import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

/** The demo world's recorded BTC-PERP book: the prices a press must carry to the ticket as they are. */
const BOOK = demoAnswer('/api/v1/venue/book?symbol=BTC-PERP&depth=20', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.value;
const BEST_ASK = BOOK.asks[0].price;
const BEST_BID = BOOK.bids[0].price;
const shown = (price) => Number(price).toLocaleString('en-US');

/** The calls that send an order on its way to the venue (`features/trade/venue-api.ts`): prepared, signed and submitted. */
const SENDS = /\/api\/v1\/venue\/(prepare|submit|orders|spot-orders|agent\/orders|protections)(\/|\?|$)/;

// The book column's own keys fill the ticket and never send: an ask fills a buy and a bid a sell, each at that price and the size the book holds; the book's − and + change that size, and
// its Long and Short give the ticket that size.
test('desk at 1440x900: a book price fills the ticket at its price and the book size, Long and Short carry the size, nothing is sent', async ({
  page,
}) => {
  const sent = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && SENDS.test(new URL(r.url()).pathname)) sent.push(`${r.method()} ${r.url()}`);
  });
  await openDesk(page, 1440, 900, async () => {
    // The wallet signs each order, so the ticket's review opens without a trading session: a press that sent would show.
    await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
    });
  });
  // At this width the book starts closed; its key opens it.
  await page.getByTestId('venue-book-tape-toggle').click();
  const column = page.getByTestId('perps-chart').getByTestId('venue-book-tape');
  await expect(column.getByTestId('perps-book-row').first()).toBeVisible();
  const ticket = page.getByTestId('perps-ticket');
  const side = (name) => ticket.getByRole('button', { name, exact: true });
  const type = ticket.getByTestId('venue-order-types');
  const size = ticket.getByTestId('perps-ticket-size');
  const price = ticket.getByTestId('perps-ticket-price');

  // The book's size: typed, then two lots more with +, one less with −.
  const bookSize = column.getByRole('textbox', { name: 'Order size from the book (BTC)' });
  await bookSize.fill('0.001');
  await bookSize.blur();
  await column.getByRole('button', { name: 'More BTC', exact: true }).click();
  await column.getByRole('button', { name: 'More BTC', exact: true }).click();
  await column.getByRole('button', { name: 'Less BTC', exact: true }).click();
  await expect(bookSize).toHaveValue('0.00101');

  // An ask fills a buy at that ask and the book's size.
  const ask = column
    .locator('[data-testid="perps-book-row"][data-side="ask"]')
    .getByRole('button', { name: `Use ${shown(BEST_ASK)} on the ticket` });
  await ask.click();
  await expect(side('Long')).toHaveAttribute('aria-pressed', 'true');
  await expect(side('Short')).toHaveAttribute('aria-pressed', 'false');
  await expect(type).toHaveAttribute('data-value', 'limit');
  await expect(price).toHaveValue(BEST_ASK);
  await expect(size).toHaveValue('0.00101');

  // A bid fills a sell at that bid and the book's size.
  const bid = column
    .locator('[data-testid="perps-book-row"][data-side="bid"]')
    .getByRole('button', { name: `Use ${shown(BEST_BID)} on the ticket` });
  await bid.click();
  await expect(side('Short')).toHaveAttribute('aria-pressed', 'true');
  await expect(side('Long')).toHaveAttribute('aria-pressed', 'false');
  await expect(type).toHaveAttribute('data-value', 'limit');
  await expect(price).toHaveValue(BEST_BID);
  await expect(size).toHaveValue('0.00101');

  // One lot more with +: Short and Long give the ticket that size, each on its side.
  await column.getByRole('button', { name: 'More BTC', exact: true }).click();
  await expect(bookSize).toHaveValue('0.00102');
  await column.getByRole('button', { name: 'Set the ticket to short on BTC-PERP', exact: true }).click();
  await expect(side('Short')).toHaveAttribute('aria-pressed', 'true');
  await expect(size).toHaveValue('0.00102');
  await column.getByRole('button', { name: 'Set the ticket to long on BTC-PERP', exact: true }).click();
  await expect(side('Long')).toHaveAttribute('aria-pressed', 'true');
  await expect(size).toHaveValue('0.00102');

  // Nothing reached the venue: every press filled the ticket and left the sending to its review's confirm.
  await page.waitForLoadState('networkidle').catch(() => {});
  expect(sent, 'no press sends an order').toEqual([]);
});

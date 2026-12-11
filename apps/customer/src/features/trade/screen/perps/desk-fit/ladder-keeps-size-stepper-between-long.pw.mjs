import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The book column's order row and middle: Long, the size stepper and Short on one line inside
// the column, and the venue's last trade highlighted between the asks and the bids, the same print the tape shows first.
test('desk at 1440x900: the ladder keeps its size stepper between Long and Short on one row, and shows the last trade', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  // At this width the book starts closed, so the chart fills its panel; its key opens it.
  await page.getByTestId('venue-book-tape-toggle').click();
  const column = page.getByTestId('perps-chart').getByTestId('venue-book-tape');
  await expect(column.getByTestId('perps-book-row').first()).toBeVisible();
  const col = await column.boundingBox();
  const keys = [];
  for (const id of ['perps-book-long', 'perps-book-size', 'perps-book-short']) {
    const box = await column.getByTestId(id).boundingBox();
    expect(box, id).not.toBeNull();
    keys.push({ id, ...box });
  }
  const [long, size, short] = keys;
  // One row: each key's middle on the same line, in the order Long, the size, Short, none on another.
  for (const key of [size, short]) expect(Math.abs(key.y + key.height / 2 - (long.y + long.height / 2)), key.id).toBeLessThanOrEqual(2);
  expect(long.x + long.width).toBeLessThanOrEqual(size.x + 0.5);
  expect(size.x + size.width).toBeLessThanOrEqual(short.x + 0.5);
  // All inside the column, with the words of both keys whole.
  expect(long.x).toBeGreaterThanOrEqual(col.x - 0.5);
  expect(short.x + short.width).toBeLessThanOrEqual(col.x + col.width + 0.5);
  for (const id of ['perps-book-long', 'perps-book-short']) {
    const cut = await column.getByTestId(id).evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(cut, `${id} cuts its word`).toBe(false);
  }
  // The limit key on its own row under them, inside the column, its words and price whole.
  const limit = await column.getByTestId('perps-book-long-limit').boundingBox();
  expect(limit.y).toBeGreaterThanOrEqual(long.y + long.height);
  expect(limit.x).toBeGreaterThanOrEqual(col.x - 0.5);
  expect(limit.x + limit.width).toBeLessThanOrEqual(col.x + col.width + 0.5);
  await expect(column.getByTestId('perps-book-long-limit-price')).not.toHaveText('—');
  const limitCut = await column.getByTestId('perps-book-long-limit').evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  expect(limitCut, 'the limit key cuts its words').toBe(false);
  const input = await column
    .getByTestId('perps-book-size')
    .locator('input')
    .evaluate((el) => ({ value: el.value, scroll: el.scrollWidth, client: el.clientWidth }));
  expect(input.scroll, `the size shows whole: ${JSON.stringify(input)}`).toBeLessThanOrEqual(input.client + 1);

  // The last trade sits between the best ask and the best bid, and it is the tape's newest print.
  const last = column.getByTestId('perps-book-last');
  await expect(last).toBeVisible();
  const lastText = (await last.textContent()).trim();
  const order = await column.evaluate((el) => {
    const mid = el.querySelector('[data-testid="perps-book-last"]');
    const asks = [...el.querySelectorAll('[data-testid="perps-book-row"][data-side="ask"]')];
    const bids = [...el.querySelectorAll('[data-testid="perps-book-row"][data-side="bid"]')];
    const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    return { afterAsks: asks.every((a) => follows(a, mid)), beforeBids: bids.every((b) => follows(mid, b)) };
  });
  expect(order).toEqual({ afterAsks: true, beforeBids: true });
  await column.getByRole('tab', { name: 'Last trades' }).click();
  const newest = (await column.getByTestId('perps-tape-row').first().locator('td').first().textContent()).trim();
  expect(lastText).toBe(newest);
});

import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 1440x900: the chart book keeps its size stepper over Long, Short and Flatten, each whole, and shows the last trade', async ({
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
  expect(Math.abs(short.y + short.height / 2 - (long.y + long.height / 2)), short.id).toBeLessThanOrEqual(2);
  expect(size.y + size.height).toBeLessThanOrEqual(long.y);
  expect(Math.abs(size.x - long.x)).toBeLessThanOrEqual(1);
  expect(size.x + size.width).toBeGreaterThanOrEqual(short.x + short.width - 0.5);
  expect(long.x + long.width).toBeLessThanOrEqual(short.x + 0.5);
  expect(long.x).toBeGreaterThanOrEqual(col.x - 0.5);
  expect(short.x + short.width).toBeLessThanOrEqual(col.x + col.width + 0.5);
  for (const id of ['perps-book-long', 'perps-book-short', 'perps-book-flatten']) {
    const cut = await column.getByTestId(id).evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(cut, `${id} cuts its word`).toBe(false);
  }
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
  expect(lastText).toBe(newest.replace(/^[▲▼]/, ''));
});

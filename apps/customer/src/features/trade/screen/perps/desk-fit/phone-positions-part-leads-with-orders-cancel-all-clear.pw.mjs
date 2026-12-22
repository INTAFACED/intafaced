import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

test('desk at 390x844, P&L layout: the Positions part opens on the positions and orders, and Cancel all in the market lies whole above the Long and Short bar (issue 15965)', async ({
  page,
}) => {
  await openDesk(page, 390, 844);
  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-pnl').click();
  await showPart(page, 'Positions');

  const blotter = page.getByTestId('perps-blotter');
  const pnl = page.getByTestId('perps-pnl-value');
  await expect(blotter).toBeVisible();
  await expect(pnl).toBeAttached();
  const order = await page.evaluate(() => {
    const part = document.querySelector('.pd-phone-part:not([hidden])');
    const a = part.querySelector('[data-testid="perps-blotter"]');
    const b = part.querySelector('[data-testid="perps-pnl-value"]');
    return a && b ? a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING : null;
  });
  expect(order, 'the P&L panel comes after the positions and orders').toBeTruthy();
  const openOrders = blotter.getByText('Open orders', { exact: true });
  await expect(openOrders).toBeInViewport({ ratio: 1 });
  await openOrders.click();

  const cancelAll = blotter.getByRole('button', { name: /^Cancel all in BTC-PERP/ });
  await expect(cancelAll).toBeVisible();
  await cancelAll.evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
  await expect(cancelAll).toBeInViewport({ ratio: 1 });
  const bar = page.getByTestId('venue-phone-bar');
  await expect(bar).toBeInViewport({ ratio: 1 });
  const key = await cancelAll.boundingBox();
  const foot = await bar.boundingBox();
  expect(key.y + key.height, JSON.stringify({ key, foot })).toBeLessThanOrEqual(foot.y);
  const lands = await cancelAll.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [
      [r.left + 4, r.top + 4],
      [r.right - 4, r.bottom - 4],
    ].every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
  });
  expect(lands, 'a tap anywhere on Cancel all lands on it').toBe(true);
});

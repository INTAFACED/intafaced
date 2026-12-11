import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issues 12846, 12942: on a phone the chart comes first, under one row of keys and the bar of the desk's parts, and Short
// shows the order ticket's part on its short side, the page at its top.
test('desk at 390x844: one row of keys, the desk’s parts in order with the chart shown first; Short shows the ticket', async ({ page }) => {
  await openDesk(page, 390, 844);
  const top = async (id) => (await page.getByTestId(id).first().boundingBox()).y;
  await expect(page.getByTestId('tb')).toHaveCount(0);
  expect((await page.getByTestId('perps-bar').boundingBox()).height).toBeLessThanOrEqual(56);
  expect(await top('pc-host'), 'the candles start in the first screen').toBeLessThan(500);
  const tabs = page.getByTestId('perps-phone-tabs');
  await expect(tabs.getByRole('button')).toHaveText(['Chart', 'Order', 'Positions', 'Markets']);
  await expect(tabs.getByRole('button', { name: 'Chart', exact: true })).toHaveAttribute('aria-pressed', 'true');
  for (const hidden of ['perps-ticket', 'perps-blotter', 'perps-orders', 'perps-account', 'perps-markets'])
    await expect(page.getByTestId(hidden), hidden).toBeHidden();

  await page.getByTestId('perps-chart-short').click();
  const ticket = page.getByTestId('perps-ticket');
  await expect(ticket).toBeInViewport();
  await expect(tabs.getByRole('button', { name: 'Order', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(ticket.locator('[data-lit-part="sides"] button[aria-pressed="true"]')).toHaveText('Short');
  await expect(page.getByTestId('perps-floating-ticket')).toHaveCount(0);
  await expect(page.getByTestId('pc-host')).toBeHidden();
});

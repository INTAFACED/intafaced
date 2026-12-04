import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 12846: the chart comes first on a phone, under one row of keys, and the ticket opens over the desk.
test('desk at 390x844: one row of keys, then the chart, the positions and orders, the account and the markets; Short opens the ticket over them', async ({
  page,
}) => {
  await openDesk(page, 390, 844);
  const top = async (id) => (await page.getByTestId(id).first().boundingBox()).y;
  await expect(page.getByTestId('tb')).toHaveCount(0);
  expect((await page.getByTestId('perps-bar').boundingBox()).height).toBeLessThanOrEqual(56);
  expect(await top('pc-host'), 'the candles start in the first screen').toBeLessThan(500);
  const order = ['perps-bar', 'perps-chart', 'perps-blotter', 'perps-orders', 'perps-ticket', 'perps-account', 'perps-markets'];
  const tops = await Promise.all(order.map(top));
  expect(tops).toEqual([...tops].sort((a, b) => a - b));

  await page.getByTestId('perps-chart-short').click();
  const ticket = page.getByTestId('perps-floating-ticket');
  await expect(ticket).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY), 'the page stays where it was').toBe(0);
  await expect(ticket.locator('[data-lit-part="sides"] button[aria-pressed="true"]')).toHaveText('Short');
  await ticket.getByRole('button', { name: 'Close order ticket' }).click();
  await expect(ticket).toHaveCount(0);
});

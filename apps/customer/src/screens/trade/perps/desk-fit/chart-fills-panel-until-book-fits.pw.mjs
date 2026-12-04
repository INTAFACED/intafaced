import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 12846: at 1440 the chart fills its panel and each table's TEST mark ends its title's line; wider, the book opens.
test('desk at 1440x900 and 1710x985: the chart fills its panel until the book fits too, and both tables start under their titles', async ({
  page,
}) => {
  await openDesk(page, 1440, 900);
  const chart = page.getByTestId('perps-chart');
  const book = chart.getByTestId('venue-book-tape');
  await expect(book).toBeHidden();
  expect((await chart.getByTestId('pc-host').boundingBox()).width).toBeGreaterThanOrEqual((await chart.boundingBox()).width - 2);
  const middle = async (part) => {
    const box = await part.boundingBox();
    return box.y + box.height / 2;
  };
  for (const [id, title] of [
    ['perps-orders', page.getByTestId('perps-orders').locator('.widget-title')],
    ['perps-blotter', page.getByTestId('perps-blotter').getByRole('button', { name: 'Positions', exact: true })],
  ]) {
    const panel = page.getByTestId(id);
    const mark = panel.getByTestId('venue-test').first();
    await expect(mark).toBeInViewport({ ratio: 1 });
    expect(Math.abs((await middle(mark)) - (await middle(title))), `${id}: the mark is on the title's line`).toBeLessThanOrEqual(6);
    const head = await panel.locator('thead').first().boundingBox();
    expect(head.y - (await panel.boundingBox()).y, `${id}: where its table starts`).toBeLessThanOrEqual(112);
  }

  await page.setViewportSize({ width: 1710, height: 985 });
  await expect(book).toBeVisible();
  const tabs = page.getByRole('navigation', { name: 'Layouts' });
  await expect(tabs.getByRole('button', { name: 'Options', exact: true })).toBeInViewport({ ratio: 1 });
  expect(await tabs.evaluate((strip) => strip.scrollWidth - strip.clientWidth), 'every layout shows whole').toBeLessThanOrEqual(0);
});

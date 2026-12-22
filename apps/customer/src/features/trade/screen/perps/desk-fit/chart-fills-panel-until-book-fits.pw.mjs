import { openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

test('desk at 1440x900 and 1710x985: the chart fills its panel until the book fits too, and both tables start under their titles', async ({
  page,
}) => {
  await openTradeDesk(page, 1440, 900);
  const chart = page.getByTestId('perps-chart');
  const book = chart.getByTestId('venue-book-tape');
  await expect(book).toBeHidden();
  expect((await chart.getByTestId('pc-host').boundingBox()).width).toBeGreaterThanOrEqual((await chart.boundingBox()).width - 2);
  for (const id of ['perps-orders', 'perps-blotter']) {
    const panel = page.getByTestId(id);
    const title =
      id === 'perps-blotter'
        ? panel.locator(':is(.pd-head-tabs, .pd-blotter > .lit-segmented) :is([aria-selected="true"], [aria-pressed="true"])').first()
        : panel.locator('[data-panel-title]').locator('visible=true').first();
    await expect(panel.getByTestId('venue-test')).toHaveCount(0);
    await expect(title).toBeInViewport({ ratio: 1 });
    expect(await title.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), `${id}: title fits whole`).toBe(true);
    const head = await panel.locator(':is(thead, tbody tr)').locator('visible=true').first().boundingBox();
    const tabs = panel.locator('.pd-blotter > .lit-segmented');
    if (await tabs.count()) {
      const line = await tabs.evaluate((row) => ({
        tops: new Set([...row.children].map((tab) => Math.round(tab.getBoundingClientRect().top))).size,
        whole: row.scrollWidth <= row.clientWidth,
      }));
      expect(line, `${id}: its tabs on one line, whole`).toEqual({ tops: 1, whole: true });
    }
    const bound = (await tabs.count()) ? 112 + 30 : 112;
    expect(head.y - (await panel.boundingBox()).y, `${id}: where its table starts`).toBeLessThanOrEqual(bound);
  }

  await page.setViewportSize({ width: 1710, height: 985 });
  await expect(book).toBeVisible();
  const tabs = page.getByRole('navigation', { name: 'Layouts' });
  await expect(tabs.getByRole('button', { name: 'Options', exact: true })).toBeInViewport({ ratio: 1 });
  expect(await tabs.evaluate((strip) => strip.scrollWidth - strip.clientWidth), 'every layout shows whole').toBeLessThanOrEqual(0);
});

import { connectDeskWallet, openDesk, routeChartMarkets, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

for (const layout of ['Trade', 'P&L']) {
  test(`desk at 390x844, ${layout} layout: indicators and a horizontal line added on the phone chart are still there after a reload (issue 16071)`, async ({
    page,
  }) => {
    await openDesk(page, 390, 844, async () => {
      await routeDeskSettings(page);
      await routeChartMarkets(page);
    });
    const layouts = page.getByRole('navigation', { name: 'Layouts' });
    const picked = layouts.locator('[aria-current="true"]');
    if ((await picked.textContent())?.trim() !== layout) await layouts.getByRole('button', { name: layout, exact: true }).click();
    await expect(picked).toHaveText(layout);
    const chart = page.getByTestId('perps-chart');
    const plot = chart.getByTestId('pc-host');
    await expect(plot.locator('canvas').first()).toBeAttached();
    const studiesKey = chart.getByRole('button', { name: 'Indicators', exact: true });
    const drawingsKey = chart.getByRole('button', { name: 'Drawing tools', exact: true });
    const labels = chart.getByTestId('study-price-labels').locator('p');
    const lineRows = page.getByTestId('perps-drawing-tools').locator('[data-drawing-id][data-kind="horizontal"]');
    const open = async (key) => {
      if ((await key.getAttribute('aria-expanded')) !== 'true') await key.click();
    };
    const shut = async (key) => {
      if ((await key.getAttribute('aria-expanded')) === 'true') await key.click();
    };

    await open(studiesKey);
    for (const name of ['Add Exponential moving average', 'Add Relative Strength Index']) {
      await page.getByRole('button', { name: 'Add indicator', exact: true }).click();
      await page.getByRole('button', { name, exact: true }).click();
    }
    await expect(labels.filter({ hasText: /^EMA 20/ })).toHaveCount(1);
    await page.keyboard.press('Escape');
    await shut(studiesKey);
    const studied = await labels.count();

    await open(drawingsKey);
    const tools = chart.getByTestId('perps-drawing-tools');
    await tools.getByRole('button', { name: 'Lines', exact: true }).click();
    await tools.getByRole('button', { name: 'Horizontal line', exact: true }).click();
    const box = await plot.boundingBox();
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);
    await expect(lineRows).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await shut(drawingsKey);
    if (process.env.PERPS_FIT_SHOTS)
      await page.screenshot({
        path: `${process.env.PERPS_FIT_SHOTS}/phone-chart-before-reload-390-${layout === 'P&L' ? 'pnl' : 'trade'}.png`,
      });

    await page.reload();
    await connectDeskWallet(page);
    await expect(plot.locator('canvas').first()).toBeAttached();
    await expect(labels.filter({ hasText: /^EMA 20/ }), 'the EMA is still on the phone chart after a reload').toHaveCount(1);
    await expect(labels).toHaveCount(studied);
    await open(drawingsKey);
    await expect(lineRows, 'the horizontal line is still on the phone chart after a reload').toHaveCount(1);
    await expect.poll(() => plot.evaluate((el) => el.readDrawnLines?.().length ?? 0)).toBe(1);
    if (process.env.PERPS_FIT_SHOTS)
      await page.screenshot({
        path: `${process.env.PERPS_FIT_SHOTS}/phone-chart-after-reload-390-${layout === 'P&L' ? 'pnl' : 'trade'}.png`,
      });
    await expect(picked, 'the reload keeps the layout').toHaveText(layout);
  });
}

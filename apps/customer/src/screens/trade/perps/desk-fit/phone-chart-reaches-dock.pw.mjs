import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13514: on a phone the Chart part has the screen to itself, so a layout's one chart reaches down to the bottom dock,
// with no empty band between them and nothing of the chart under the dock.
/** Local and CI pixels differ by a fraction. */
const SLACK = 2;
for (const [width, height] of [
  [390, 844],
  [360, 780],
]) {
  test(`desk at ${width}x${height}: each layout's one chart reaches down to the dock, nothing of it under the dock`, async ({ page }) => {
    await openDesk(page, width, height);
    const dock = page.getByRole('navigation', { name: 'Customer doors on phone', exact: true });
    await expect(dock).toBeVisible();
    const layouts = page.getByRole('navigation', { name: 'Layouts' });
    for (const tab of ['Trade', 'Chart focus', 'Scanner', 'Options']) {
      await layouts.getByRole('button', { name: tab, exact: true }).click();
      await expect(layouts.getByRole('button', { name: tab, exact: true })).toHaveAttribute('aria-current', 'true');
      await showPart(page, 'Chart');
      await page.evaluate(() => scrollTo(0, 0));
      const chart = page.getByTestId('perps-chart');
      await expect(chart.getByTestId('pc-host').locator('canvas').first()).toBeVisible();
      const dockTop = (await dock.boundingBox()).y;
      // The chart part's last row: what ends lowest in it.
      const end = await page.evaluate(() => {
        const part = document.querySelector('.pd-phone-part:not([hidden])');
        return Math.max(...[...part.querySelectorAll('*')].map((el) => el.getBoundingClientRect().bottom));
      });
      const box = await chart.boundingBox();
      const at = JSON.stringify({ tab, dockTop, end, chart: box });
      expect(end, `${tab}: the chart part runs under the dock ${at}`).toBeLessThanOrEqual(dockTop + SLACK);
      expect(box.y + box.height, `${tab}: an empty band between the chart and the dock ${at}`).toBeGreaterThanOrEqual(dockTop - SLACK);
    }
  });
}

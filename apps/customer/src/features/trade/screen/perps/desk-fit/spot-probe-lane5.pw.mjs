import { expect, test } from '@playwright/test';
import { openDesk, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const cells = (page) =>
  page.evaluate(() => ({
    summit: !!document.querySelector('.summit-room'),
    surface: document.querySelector('.pd')?.getAttribute('data-summit-surface') ?? null,
    screen: document.querySelector('.pd')?.getAttribute('data-screen') ?? null,
    tabs: [...document.querySelectorAll('[role=tab]')].map((t) => t.textContent?.trim()).slice(0, 12),
    panels: [...document.querySelectorAll('section.pd-panel')].map((p) => `${p.getAttribute('data-type')}:${p.getAttribute('data-testid')}`),
    charts: document.querySelectorAll('section.pd-panel[data-type=chart]').length,
  }));

for (const [w, h] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
]) {
  for (const [name, path] of [
    ['perps', '/trade/futures'],
    ['spot', '/trade/spot/PURR-USDC'],
  ]) {
    test(`probe ${name} ${w}`, async ({ page }) => {
      test.setTimeout(90_000);
      await openDesk(page, w, h, () => routeChartMarkets(page), path);
      await expect(page.getByTestId('perps-frame').or(page.locator('.sm-canvas')).first()).toBeVisible();
      await page.waitForTimeout(1500);
      console.log('PROBE', name, w, JSON.stringify(await cells(page)));
      const add = page.getByTestId('perps-panel-add');
      if (await add.count()) {
        await add.click();
        const gallery = await page
          .getByTestId('perps-gallery')
          .locator('button')
          .evaluateAll((all) => all.map((b) => `${b.dataset.testid}|${b.disabled}`));
        console.log('GALLERY', name, w, JSON.stringify(gallery));
        await page.keyboard.press('Escape');
      }
      if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/before-${name}-${w}.png` });
    });
  }
}

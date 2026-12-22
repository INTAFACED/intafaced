import { openDesk, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { test } from '@playwright/test';
import { writeFileSync } from 'node:fs';

useDemoNode();

for (const [width, height] of [
  [1440, 900],
  [5120, 1440],
]) {
  test(`probe ${width}`, async ({ page }) => {
    const seen = [];
    page.on('response', async (res) => {
      const url = res.url();
      if (/positions|open-orders|openOrders|orders\?|candles|alerts/.test(url)) {
        let body = '';
        try {
          body = (await res.text()).slice(0, 600);
        } catch {}
        seen.push(`${res.status()} ${url.slice(0, 200)} ${body}`);
      }
    });
    await openDesk(page, width, height, () => routeChartMarkets(page));
    await page.waitForTimeout(1500);
    await page.keyboard.press('Control+k');
    const input = page.locator('.finder-dialog input[name=global-search]');
    await input.waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/before-idle-${width}.png` });
    for (const words of ['btc', 'buy eth 25', 'sell half my btc', 'close btc', 'tell me when btc hits 60000', 'help']) {
      await input.fill(words);
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/before-${words.replaceAll(' ', '-')}-${width}.png` });
    }
    writeFileSync(`${process.env.PERPS_FIT_SHOTS}/probe-${width}.txt`, seen.join('\n'));
  });
}

import { openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { routeSessionVenue, sessionWorld } from '../testing/session-venue.test-util.mjs';
import { expect, test } from '@playwright/test';
useDemoNode();
for (const [width, height] of [[1440, 900],[1710, 1100],[1920, 1080],[2560, 1440],[3440, 1440],[5120, 1440]])
  test(`probe ${width}`, async ({ page }) => {
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page);
      await routeOwnerSignedReview(page);
      await routeSessionVenue(page, { ...sessionWorld(), lost: 0, closeSlippageBps: 1_000 });
    });
    const positions = page.getByTestId('venue-blotter').getByTestId('venue-positions');
    await expect(positions.locator('tr[data-symbol="BTC-PERP"]')).toBeVisible({ timeout: 30_000 });
    await page.waitForLoadState('networkidle').catch(() => null);
    const got = await positions.evaluate((el) => {
      const s = el.querySelector('.lt-table-scroll');
      const row = el.querySelector('tr[data-symbol="BTC-PERP"]');
      return { blotter: el.closest('.pd-blotter').getBoundingClientRect().width, client: s.clientWidth, scroll: s.scrollWidth, row: row.getBoundingClientRect().height, keys: [...row.querySelectorAll('.pd-row-key')].map((k) => Math.round(k.getBoundingClientRect().width)) };
    });
    console.log('PROBE ' + width + ' ' + JSON.stringify(got));
    const box = await positions.boundingBox();
    await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/probe-${width}.png`, clip: { x: box.x, y: Math.max(0, box.y - 60), width: Math.min(box.width, width - box.x), height: 300 } });
  });

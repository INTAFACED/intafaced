import { test } from '@playwright/test';
import { openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { settled } from '../testing/link-desk.test-util.mjs';
useDemoNode();
for (const [w, h] of [[390, 844], [844, 390]])
for (const early of [true, false])
test('dbg phone ' + w + early, async ({ page }) => {
  test.setTimeout(120_000);
  await openDesk(page, w, h, async () => { await publishLiveFigures(page); await routeBusyAccount(page, { rounds: 40 }); await routeOwnerSignedReview(page); });
  await settled(page); await page.waitForTimeout(3000);
  const say = async (as) => console.log('DBG', w, early, as, await page.evaluate(() => (document.querySelector('[data-testid=perps-watchlist] tbody tr')?.innerText ?? 'no row').replace(/\s+/g, ' ').slice(0, 200)));
  const go = (name) => page.getByRole('button', { name, exact: true }).or(page.getByRole('link', { name, exact: true })).first().click();
  if (early) for (const one of ['Order', 'Positions']) { await go(one); await page.waitForTimeout(2000); await page.screenshot({ fullPage: true, path: process.env.PERPS_FIT_SHOTS + '/x.png' }); }
  await go('Markets');
  await page.waitForTimeout(3000); await say('before');
  await page.screenshot({ path: process.env.PERPS_FIT_SHOTS + '/dbg-view-' + w + early + '.png' }); await say('after view shot');
  await page.screenshot({ fullPage: true, path: process.env.PERPS_FIT_SHOTS + '/dbg-full-' + w + early + '.png' }); await say('after full shot');
  await page.waitForTimeout(2000); await say('2s later');
  await page.locator('[data-testid=perps-watchlist] tbody tr').first().scrollIntoViewIfNeeded(); await page.waitForTimeout(1000); await say('scrolled to');
});

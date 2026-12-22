import { test } from '@playwright/test';
import { openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { settled } from '../testing/link-desk.test-util.mjs';
useDemoNode();
for (const n of [1, 2, 3, 4, 5, 6, 7, 8])
test('dbg phone ' + n, async ({ page }) => {
  test.setTimeout(180_000);
  const t0 = Date.now();
  const lines = [];
  const note = (...a) => lines.push([Date.now() - t0, ...a].join(' '));
  page.on('request', (r) => { if (/interval=1d/.test(r.url())) note('ask', r.url().slice(-60)); });
  page.on('response', async (r) => { if (/interval=1d/.test(r.url())) note('got', r.status(), r.url().slice(-60), r.ok() ? '' : (await r.text().catch(() => '?')).slice(0, 200)); });
  page.on('requestfailed', (r) => { if (/interval=1d/.test(r.url())) note('FAILED', r.failure()?.errorText); });
  await openDesk(page, 390, 844, async () => { await publishLiveFigures(page); await routeBusyAccount(page, { rounds: 40 }); await routeOwnerSignedReview(page); });
  await settled(page); await page.waitForTimeout(5000);
  const say = async (as) => note(as, await page.evaluate(() => (document.querySelector('[data-testid=perps-watchlist] tbody tr')?.innerText ?? 'no row').replace(/\s+/g, ' ').slice(0, 120)));
  await page.screenshot({ fullPage: true, path: process.env.PERPS_FIT_SHOTS + '/x' + n + '.png' });
  for (const one of ['Order', 'Positions', 'Markets']) {
    await page.getByRole('button', { name: one, exact: true }).or(page.getByRole('link', { name: one, exact: true })).first().click();
    note('to', one);
    await page.waitForTimeout(5000);
    if (one === 'Markets') await say('before shot');
    await page.screenshot({ fullPage: true, path: process.env.PERPS_FIT_SHOTS + '/x' + n + one + '.png' });
    if (one === 'Markets') await say('after shot');
  }
  await page.waitForTimeout(4000); await say('4s later');
  console.log(lines.map((l) => 'DBG ' + n + ' ' + l).join('\n'));
});

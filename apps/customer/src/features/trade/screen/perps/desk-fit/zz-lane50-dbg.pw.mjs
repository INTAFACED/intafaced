import { test } from '@playwright/test';
import { openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { settled } from '../testing/link-desk.test-util.mjs';
useDemoNode();
for (const busy of [true, false])
test('dbg phone ' + busy, async ({ page }) => {
  test.setTimeout(120_000);
  const t0 = Date.now();
  page.on('console', (m) => { if (m.type() === 'error') console.log('DBG', busy, 'console', m.text().slice(0, 300)); });
  page.on('response', async (r) => { if (/candles|sparkl|history/.test(r.url())) { let n = ''; try { n = (await r.text()).length; } catch (e) { n = String(e).slice(0, 60); } console.log('DBG', busy, Date.now() - t0, r.status(), n, r.url().replace(/^https?:..[^/]+/, '').slice(0, 160)); } });
  page.on('requestfailed', (r) => { if (/candles/.test(r.url())) console.log('DBG', busy, Date.now() - t0, 'FAILED', r.failure()?.errorText, r.url().slice(-140)); });
  await openDesk(page, 390, 844, async () => { await publishLiveFigures(page); if (busy) await routeBusyAccount(page, { rounds: 40 }); await routeOwnerSignedReview(page); });
  await settled(page); await page.waitForTimeout(3000);
  console.log('DBG', busy, Date.now() - t0, 'to markets');
  await page.getByRole('button', { name: 'Markets', exact: true }).or(page.getByRole('link', { name: 'Markets', exact: true })).first().click();
  for (const i of [1, 2, 3]) {
    await page.waitForTimeout(3000);
    console.log('DBG', busy, Date.now() - t0, JSON.stringify(await page.evaluate(() => { const r = document.querySelector('[data-testid=perps-watchlist] tbody tr') ?? document.querySelector('[data-testid=perps-watchlist] li'); if (!r) return 'no row'; return { text: r.innerText.replace(/\s+/g, ' ').slice(0, 300), cells: [...r.querySelectorAll('td')].filter((c) => /week|Avg/.test(c.innerText + c.getAttribute('data-label') + c.dataset.colKey)).map((c) => { const s = c.querySelector('.lt-num'); const b = s?.getBoundingClientRect(); return [c.outerHTML.slice(0, 300), b && [b.x, b.y, b.width, b.height]]; }), scroller: getComputedStyle(document.querySelector('[data-testid=perps-watchlist]')).cssText?.length }; })));
  }
});

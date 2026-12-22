import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { settled } from '../testing/link-desk.test-util.mjs';
useDemoNode();
const hear = (page) => { page.on('pageerror', (e) => console.log('DBG pageerror', String(e.stack ?? e).slice(0, 1500).replace(/\n/g, ' | '))); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load|ERR_/.test(m.text())) console.log('DBG console', m.text().slice(0, 2500).replace(/\n/g, ' | ')); }); };
const said = (page) => page.evaluate(() => ({ on: navigator.onLine, all: [...document.querySelectorAll('[data-testid^="venue-read"]')].map((e) => [e.dataset.testid, e.dataset.kind, e.textContent.slice(0, 60), e.checkVisibility(), e.closest('[data-type]')?.dataset.type]) }));
test('dbg offline', async ({ page }) => {
  test.setTimeout(120_000);
  hear(page);
  let gone = false;
  await openDesk(page, 1440, 900, async () => {
    await page.route(/\/api\//, (route) => (gone ? route.abort('internetdisconnected') : route.fallback()));
    await page.route((url) => url.port !== '' && /^\/(info|exchange)?$/.test(url.pathname), (route) => (gone && route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.fallback()));
  });
  await page.waitForTimeout(2000);
  gone = true;
  await page.context().setOffline(true);
  for (let i = 0; i < 8; i++) { await page.waitForTimeout(2500); console.log('DBG offline', i, JSON.stringify(await said(page))); }
  await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/dbg-offline.png` });
});
test('dbg silent', async ({ page }) => {
  test.setTimeout(120_000);
  hear(page);
  let silent = false;
  await openDesk(page, 1440, 900, async () => {
    await page.route(/\/api\/v1\/venue\/(?!status(\?|$))/, (route) => (silent && route.request().method() === 'GET' ? route.fulfill({ status: 503, json: { code: 'ExchangeNotAvailable', message: 'TEST: the venue is not answering', intafacedCode: 'trade.venue.venue_down' } }) : route.fallback()));
  });
  await page.waitForTimeout(2000);
  silent = true;
  for (let i = 0; i < 5; i++) { await page.waitForTimeout(2500); console.log('DBG silent', i, JSON.stringify(await said(page))); }
  await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/dbg-silent.png` });
});
test('dbg wide', async ({ page }) => {
  await openDesk(page, 844, 390, async () => { await publishLiveFigures(page); await routeBusyAccount(page, { rounds: 40 }); await routeOwnerSignedReview(page); });
  await settled(page);
  await page.getByRole('button', { name: 'Positions', exact: true }).or(page.getByRole('link', { name: 'Positions', exact: true })).first().click();
  await page.waitForTimeout(900);
  console.log('DBG wide', JSON.stringify(await page.evaluate(() => { const t = document.querySelector('[data-testid="venue-positions"] table'); const r = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left * 10) / 10, Math.round(b.width * 10) / 10]; }; return { table: r(t), heads: [...t.querySelectorAll('thead th')].map((h) => [h.dataset.colKey, h.textContent, ...r(h), getComputedStyle(h).paddingInline]), row: [...t.querySelectorAll('tbody tr')].slice(0, 2).map((tr) => [...tr.cells].map((c) => [c.dataset.cell, c.textContent.slice(0, 40), ...r(c)])) }; })));
});

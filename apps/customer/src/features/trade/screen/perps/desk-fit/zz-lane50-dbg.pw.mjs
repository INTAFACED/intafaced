import { test } from '@playwright/test';
import { openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { holdsStopAndTarget } from '../testing/many-charts.test-util.mjs';
import { settled, shot } from '../testing/link-desk.test-util.mjs';
useDemoNode();
const cut = (page) => page.evaluate(() => {
  const out = [];
  for (const e of document.querySelectorAll('.pd *')) {
    if (!e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const s = getComputedStyle(e);
    const b = e.getBoundingClientRect();
    if (b.width < 3 || b.height < 3) continue;
    const words = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const where = e.closest('[data-type]')?.dataset.type ?? '';
    if (s.overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1 && s.overflowX !== 'auto' && s.overflowX !== 'scroll' && e.textContent.trim() && b.width > 12) out.push(['cut', where, e.className?.baseVal ?? String(e.className).slice(0, 40), e.textContent.trim().slice(0, 50), e.clientWidth, e.scrollWidth]);
    if (words) {
      const r = document.createRange(); r.selectNodeContents(e);
      const t = r.getBoundingClientRect();
      let p = e.parentElement;
      while (p && p !== document.body) { const o = getComputedStyle(p); if (o.overflowX !== 'visible') { const c = p.getBoundingClientRect(); if ((t.right > c.right + 1.5 && t.left < c.right - 1) || (t.left < c.left - 1.5 && t.right > c.left + 1)) out.push(['clipped by ' + String(p.className).slice(0, 30), where, String(e.className).slice(0, 30), e.textContent.trim().slice(0, 40), Math.round(t.left - c.left), Math.round(c.right - t.right)]); break; } p = p.parentElement; }
    }
  }
  return out;
});
for (const [w, h] of [[1280, 1440], [1440, 900], [2560, 1440]])
test('dbg cut ' + w, async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(12_000);
  await openDesk(page, w, h, async () => { await publishLiveFigures(page); await routeBusyAccount(page, { rounds: 40 }); await routeOwnerSignedReview(page); await holdsStopAndTarget(page, { stop: 0.985, target: 1.045 }); });
  await settled(page); await page.waitForTimeout(1500); await page.mouse.move(2, 2);
  const say = async (name) => { for (const one of await cut(page)) console.log('CUT', w, name, JSON.stringify(one)); };
  await say('summit'); await shot(page, 'dbg-summit-' + w);
  if (w === 1280) console.log('DBG watch', JSON.stringify(await page.evaluate(() => { const l = document.querySelector('[data-type="watchlist"]'); const x = l.getBoundingClientRect().left; const r = (e) => { const b = e.getBoundingClientRect(); return [Math.round((b.left - x) * 10) / 10, Math.round(b.width * 10) / 10]; }; const s = l.querySelector('.lt-table-scroll'); return { panel: l.clientWidth, scroll: [s?.clientWidth, s?.scrollWidth], heads: [...l.querySelectorAll('thead th')].map((h) => [h.dataset.colKey, ...r(h), getComputedStyle(h).paddingInline]) }; })));
  await page.getByTestId('perps-ticket').first().getByLabel(/^(Size|Quantity)/).first().fill('0.05');
  await page.waitForTimeout(900);
  await say('summit sized');
  for (const name of ['P&L', 'Options', 'Two charts', 'Scanner', 'Chart focus', 'Trade']) {
    try {
      const row = page.getByRole('navigation', { name: 'Layouts' });
      const direct = row.getByRole('button', { name, exact: true });
      if (await direct.isVisible()) await direct.click();
      else { await row.getByRole('button').first().click(); await page.getByRole('menuitem', { name, exact: true }).or(page.getByRole('button', { name, exact: true })).first().click({ timeout: 4000 }); }
      await settled(page); await page.waitForTimeout(1500); await page.mouse.move(2, 2); await page.waitForTimeout(500);
      await say(name); await shot(page, 'dbg-' + name.toLowerCase().replace(/\W+/g, '-') + '-' + w);
    } catch (why) { console.log('CUT', w, name, 'failed', String(why).slice(0, 200)); await page.keyboard.press('Escape'); }
  }
});

import { expect, test } from '@playwright/test';
import { host } from '../testing/chart-settings.test-util.mjs';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
useDemoNode();
const say = (what, value) => console.log('DBG ' + what + ' ' + JSON.stringify(value));
for (const n of [1, 2, 3])
test('dbg face ' + n, async ({ page }) => {
  const asked = [];
  page.on('request', (request) => { if (request.resourceType() === 'font') asked.push([Date.now() % 1000000, new URL(request.url()).pathname.split('/').at(-1)]); });
  await page.addInitScript(() => {
    window.__seen = {};
    const look = () => {
      if (document.body) {
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let t = walk.nextNode(); t; t = walk.nextNode()) {
          const el = t.parentElement;
          if (!t.data.trim() || !el || ['SCRIPT', 'STYLE'].includes(el.tagName)) continue;
          const s = getComputedStyle(el);
          if (s.fontFamily.startsWith('"Inter Desk"') || s.display === 'none') continue;
          const r = document.createRange(); r.selectNodeContents(t);
          if (!r.getClientRects().length) continue;
          const up = []; for (let n = el; n && up.length < 7; n = n.parentElement) up.push(n.tagName + '.' + String(n.className?.baseVal ?? n.className).slice(0, 40) + (n.dataset?.testid ? '#' + n.dataset.testid : ''));
          const key = t.data.trim().slice(0, 60) + ' | ' + up.join(' < ');
          window.__seen[key] ??= [Date.now() % 1000000, s.fontFamily.slice(0, 40), s.visibility, s.fontSize];
        }
        for (const el of document.querySelectorAll('input, textarea, select')) { const s = getComputedStyle(el); if (!s.fontFamily.startsWith('"Inter Desk"') && el.getClientRects().length) window.__seen['input ' + (el.placeholder || el.value) + ' ' + el.className] ??= [Date.now() % 1000000, s.fontFamily.slice(0, 40)]; }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await openDesk(page, 1440, 900);
  await expect(host(page).locator('canvas').first()).toBeAttached({ timeout: 60_000 });
  say('asked', asked);
  say('seen', await page.evaluate(() => window.__seen));
  say('odd', await page.evaluate(() => { const out = {}; const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let t = walk.nextNode(); t; t = walk.nextNode()) for (const c of t.data) { const n = c.codePointAt(0); if (n > 0x7f) out[c + ' ' + n.toString(16)] = t.data.trim().slice(0, 40); } return out; }));
});

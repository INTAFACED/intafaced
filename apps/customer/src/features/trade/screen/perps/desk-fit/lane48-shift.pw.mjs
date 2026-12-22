import { useDemoNode, openDesk } from '../testing/desk-fit.test-util.mjs';
import { test } from '@playwright/test';
useDemoNode();
test('lane48 shift', async ({ page }) => {
  let silent = false;
  await openDesk(page, 1440, 900, async () => {
    await page.route(/\/api\/v1\/venue\/(?!status(\?|$))/, (route) =>
      silent && route.request().method() === 'GET'
        ? route.fulfill({ status: 503, json: { code: 'ExchangeNotAvailable', message: 'TEST', intafacedCode: 'trade.venue.venue_down' } })
        : route.fallback(),
    );
  });
  await page.getByTestId('venue-positions').getByRole('row').nth(1).waitFor();
  const boxes = () => page.evaluate(() => {
    window.__n ??= 0;
    return [...document.querySelectorAll('.pd-room *')].map((el) => {
      el.__id ??= ++window.__n;
      const b = el.getBoundingClientRect();
      return [el.__id, el.tagName + '.' + String(el.className?.baseVal ?? el.className).slice(0, 50) + '#' + (el.dataset?.testid ?? '') + ' ' + (el.children.length ? '' : (el.textContent ?? '').slice(0, 30)), Math.round(b.top * 100) / 100, Math.round(b.height * 100) / 100];
    });
  });
  const before = new Map((await boxes()).map((b) => [b[0], b]));
  silent = true;
  await page.getByTestId('venue-last-said').first().waitFor();
  await page.waitForTimeout(1500);
  let shown = 0;
  for (const [id, name, top, height] of await boxes()) {
    const was = before.get(id);
    if (was && Math.abs(was[3] - height) > 0.5 && shown++ < 40) console.log('CHANGED', name, was[2], '->', top, 'h', was[3], '->', height);
    if (!was && shown < 60) console.log('NEW', name, top, height), shown++;
  }
  await page.screenshot({ path: (process.env.PERPS_FIT_SHOTS ?? '/tmp') + '/lane48-shift.png' });
});

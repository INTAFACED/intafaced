import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

/**
 * Each headline link's part that shows (its box cut to every box that clips it), and whether that part meets the app's
 * dock or the foot's Long and Short: a press there could land on either.
 */
const headlinesUnderBars = (page) =>
  page.evaluate(() => {
    const bars = [
      document.querySelector('nav[aria-label="Customer doors on phone"]'),
      document.querySelector('[data-testid="venue-phone-bar"]'),
    ].flatMap((bar) => (bar && bar.getBoundingClientRect().height > 0 ? [bar.getBoundingClientRect()] : []));
    const shown = (el) => {
      let [l, t, r, b] = [
        el.getBoundingClientRect().left,
        el.getBoundingClientRect().top,
        el.getBoundingClientRect().right,
        el.getBoundingClientRect().bottom,
      ];
      for (let up = el.parentElement; up; up = up.parentElement) {
        const s = getComputedStyle(up);
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const q = up.getBoundingClientRect();
        [l, t, r, b] = [Math.max(l, q.left), Math.max(t, q.top), Math.min(r, q.right), Math.min(b, q.bottom)];
      }
      return { l, t, r, b };
    };
    return [...document.querySelectorAll('[data-testid="perps-asset-headlines"] .news-link')].flatMap((link) => {
      const p = shown(link);
      if (p.r - p.l <= 2 || p.b - p.t <= 2 || p.b <= 0 || p.t >= innerHeight) return [];
      const under = bars.some(
        (q) => Math.min(p.r, q.right) - Math.max(p.l, q.left) > 2 && Math.min(p.b, q.bottom) - Math.max(p.t, q.top) > 2,
      );
      return under ? [`${link.textContent.trim().slice(0, 40)} (shows ${Math.round(p.t)} to ${Math.round(p.b)})`] : [];
    });
  });

// Issue 14753: on a phone the Scanner layout opens on its Markets part (#14582), and the asset panel's Recent headlines
// lay under the app's dock: "TEST headline 1 naming Bitcoin" was drawn under Home, Money, Trade, Pay and More, so a press
// there could land on either. The part scrolls in its own box, which ends above the bars: no headline is ever drawn under
// them, and scrolled to, each is pressed at its middle.
test('desk at 390x844: the Scanner layout draws no headline under the dock or Long and Short, and each is pressable (issue 14753)', async ({
  page,
}) => {
  await openDesk(page, 390, 844);
  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-scanner').click();
  const links = page.getByTestId('perps-asset-headlines').locator('.news-link');
  await expect(links.first()).toContainText('TEST headline 1 naming');
  expect(await headlinesUnderBars(page)).toEqual([]);

  const count = await links.count();
  expect(count).toBeGreaterThan(1);
  for (let i = 0; i < count; i += 1) {
    const link = links.nth(i);
    await link.scrollIntoViewIfNeeded();
    expect(await headlinesUnderBars(page)).toEqual([]);
    const lands = await link.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit?.closest('a') === el ? 'itself' : `${hit?.tagName}.${hit?.className}`;
    });
    expect(lands).toBe('itself');
  }
});

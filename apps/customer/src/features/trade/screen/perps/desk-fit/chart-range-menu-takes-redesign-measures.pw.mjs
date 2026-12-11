import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

test('desk at 390x844: the Range menu is the redesign range picker, 32 tall with 13px bold words and 12px ends', async ({ page }) => {
  await openDesk(page, 390, 844);
  const chart = page.getByTestId('perps-chart');
  await chart.getByTestId('perps-chart-foot').scrollIntoViewIfNeeded();
  const key = chart.getByTestId('perps-chart-range-menu');
  await expect(key).toBeVisible();
  if (process.env.PERPS_FIT_SHOTS)
    await chart.getByTestId('perps-chart-foot').screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/range-menu-390.png` });
  const look = () =>
    key.evaluate((el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const words = [...el.querySelectorAll('*')].find((e) => e.childNodes[0]?.nodeType === 3 && e.textContent.trim()) ?? el;
      const w = getComputedStyle(words);
      return {
        height: Math.round(r.height),
        corners: Math.round(Number.parseFloat(s.borderTopLeftRadius)),
        ends: [s.paddingInlineStart, s.paddingInlineEnd].map((v) => Math.round(Number.parseFloat(v))),
        type: `${Math.round(Number.parseFloat(w.fontSize))}px ${w.fontWeight}`,
        fade: s.transitionDuration.split(',').every((d) => Number.parseFloat(d) === 0),
        inside: r.left >= 0 && r.right <= innerWidth,
        fill: `${s.backgroundColor} ${s.backgroundImage}`,
        text: s.color,
      };
    });
  await page.mouse.move(1, 1);
  const rest = await look();
  expect(rest).toMatchObject({ height: 32, corners: 4, ends: [12, 12], type: '13px 700', fade: true, inside: true });
  await key.hover();
  const over = await look();
  await page.mouse.down();
  await expect(key).toHaveAttribute('aria-expanded', 'true');
  await key.evaluate(
    (el) =>
      new Promise((settled) => {
        const r = el.getBoundingClientRect();
        let calm = 0;
        const frame = () => {
          const under = el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
          calm = under && el.matches(':hover') ? calm + 1 : 0;
          if (calm >= 3) settled();
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
  );
  const held = await look();
  await page.mouse.move(1, 1);
  await page.mouse.up();
  expect(over.fill, 'its fill changes under the pointer').not.toBe(rest.fill);
  expect(held.fill, 'and while pressed').not.toBe(rest.fill);
  expect([over.text, held.text], 'its words keep their colour').toEqual([rest.text, rest.text]);
});

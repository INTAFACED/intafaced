import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the scan title's up and down pair is S03's, in the title's colour`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
    const title = page.getByTestId('perps-scan-saved');
    await expect(title).toBeVisible();
    const drawn = await title.evaluate((el) => {
      const words = el.querySelector(':scope > span:first-child').getBoundingClientRect();
      const marks = el.querySelector('.scan-sort svg');
      const box = marks.getBoundingClientRect();
      const shapes = [...marks.querySelectorAll('path')].map((p) => {
        const cs = getComputedStyle(p);
        return { fill: cs.fill, stroke: cs.stroke };
      });
      const round = (n) => Math.round(n * 2) / 2;
      return {
        width: round(box.width),
        height: round(box.height),
        filled: shapes.every((s) => s.fill === getComputedStyle(el).color && (s.stroke === 'none' || s.stroke === '')),
        sameColourAsTitle: getComputedStyle(marks).color === getComputedStyle(el).color,
        afterWords: round(box.left - words.right),
        centred: Math.abs(box.top + box.height / 2 - (words.top + words.height / 2)) <= 1.5,
        points: (() => {
          const path = marks.querySelector('path');
          const box = path.getBBox();
          const inked = (x, y) => path.isPointInFill(new DOMPoint(x, y));
          return {
            bounds: [box.width, box.height],
            upBody: inked(3.5, 3),
            downBody: inked(3.5, 9),
            between: [4.5, 6, 7.5].some((y) => inked(3.5, y)),
            besideTips: inked(0.5, 0.5) || inked(6.5, 11.5),
          };
        })(),
      };
    });
    expect(drawn).toEqual({
      width: 7,
      height: 12,
      filled: true,
      sameColourAsTitle: true,
      afterWords: 13,
      centred: true,
      points: { bounds: [7, 12], upBody: true, downBody: true, between: false, besideTips: false },
    });
  });

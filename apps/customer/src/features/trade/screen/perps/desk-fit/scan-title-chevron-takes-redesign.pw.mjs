import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the scan's name is its panel's title, with a list mark after it, in the 32px head`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
    const title = page.getByTestId('perps-scan-saved');
    await expect(title).toBeVisible();
    const drawn = await title.evaluate((el) => {
      const words = el.querySelector('[data-panel-title]').getBoundingClientRect();
      const mark = el.querySelector('.scan-sort svg').getBoundingClientRect();
      const head = el.closest('.pd-panel-head').getBoundingClientRect();
      const name = getComputedStyle(el.querySelector('[data-panel-title]'));
      const round = (n) => Math.round(n * 2) / 2;
      return {
        head: round(head.height),
        name: [name.fontSize, name.fontWeight],
        mark: [round(mark.width), round(mark.height)],
        afterWords: round(mark.left - words.right),
        centred: [words, mark].every((box) => Math.abs(box.top + box.height / 2 - (head.top + head.height / 2)) <= 1),
      };
    });
    expect(drawn).toEqual({ head: 32, name: ['13px', '550'], mark: [10, 10], afterWords: 8, centred: true });
    await expect(page.getByTestId('perps-scanner').locator('[data-panel-title]:visible'), 'the name is drawn once').toHaveCount(1);
  });

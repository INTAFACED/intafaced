import { boxOf, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const shot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` });
};
test.use({ isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'Delete'];

// Catches: the row with the point, 0 and Delete lying under the foot of the convert form, where no finger reaches it.
for (const [width, height] of [
  [390, 844],
  [360, 740],
])
  test(`phone at ${width}x${height}: every number key of the convert form is whole, on top and types without scrolling`, async ({
    page,
  }) => {
    await openDesk(page, width, height, async () => {}, '/trade/convert');
    const pad = page.getByRole('group', { name: 'Amount keys' });
    await expect(pad).toBeVisible({ timeout: 30_000 });
    for (const name of KEYS) {
      const key = pad.getByRole('button', { name, exact: true });
      const box = await boxOf(key);
      expect(box.top, `${name} ${JSON.stringify(box)}`).toBeGreaterThanOrEqual(0);
      expect(box.bottom, `${name} ${JSON.stringify(box)}`).toBeLessThanOrEqual(height);
      expect(box.height, name).toBeGreaterThanOrEqual(44);
      const onTop = await key.evaluate((el) => {
        const b = el.getBoundingClientRect();
        return [b.top + 2, b.bottom - 2].every((y) => el.contains(document.elementFromPoint(b.left + b.width / 2, y)));
      });
      expect(onTop, `${name} is covered`).toBe(true);
    }
    await shot(page, `phone-convert-${width}`);
  });

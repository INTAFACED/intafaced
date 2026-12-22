import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { test } from '@playwright/test';

useDemoNode();
const dir = process.env.PERPS_FIT_SHOTS;
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
])
  test(`pictures ${width}`, async ({ page }) => {
    await openDesk(page, width, height, undefined, '/trade/futures');
    const shot = (name) => page.screenshot({ path: `${dir}/tabs-${name}-${width}.png` });
    const strip = page.getByRole('navigation', { name: 'Layouts' });
    const names = await strip.locator('.tab-main > span').allTextContents();
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-presets').waitFor();
    await page.waitForFunction(() =>
      document.getAnimations().every((one) => one.playState !== 'running' || one.effect?.getComputedTiming().iterations === Infinity),
    );
    await shot('chooser');
    await page.getByTestId('perps-preset-scalping').click();
    await shot('scalping');
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-swing').click();
    await shot('swing');
    await strip.getByRole('button', { name: names[1], exact: true }).hover();
    await strip.getByRole('button', { name: `${names[1]}: layout menu`, exact: true }).click();
    await page.getByRole('menu').waitFor();
    await shot('menu');
    await page.getByRole('menuitem', { name: 'Icon', exact: true }).click();
    await page.getByTestId('perps-icon').waitFor();
    await shot('icons');
    await page.getByTestId('perps-icon-flame').click();
    await strip.getByRole('button', { name: names[1], exact: true }).hover();
    await strip.getByRole('button', { name: `${names[1]}: layout menu`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await page.getByTestId('perps-delete-confirm').click();
    await page.getByTestId('perps-layouts-notice').waitFor();
    await shot('undo');
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-layouts-removed').waitFor();
    await shot('removed');
    await page.keyboard.press('Escape');
    const box = await strip.locator('[aria-current="true"]').boundingBox();
    await page.mouse.move(box.x + 70, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 130, box.y + box.height / 2, { steps: 6 });
    await shot('drag');
    await page.mouse.up();
  });

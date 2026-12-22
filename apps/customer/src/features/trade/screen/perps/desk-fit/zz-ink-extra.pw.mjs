import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
useDemoNode();
const dir = process.env.PERPS_FIT_SHOTS;
test('ink buy sheet', async ({ page }) => {
  await openDesk(page, 1440, 900);
  await page.keyboard.press('Control+k');
  await page.locator('.finder-dialog input[name=global-search]').fill('purr');
  await expect(page.locator('.finder-dialog [data-market="PURR-USDC"]')).toBeVisible();
  await page.keyboard.press('Control+Enter');
  const sheet = page.locator('.finder-buy').getByRole('dialog');
  await expect(sheet).toBeVisible();
  const look = async (name) => {
    await page.waitForTimeout(1200);
    const said = await sheet.evaluate((box) => {
      const out = [];
      for (let at = box.querySelector('input'); at && at !== box; at = at.parentElement) {
        const css = getComputedStyle(at);
        const r = at.getBoundingClientRect();
        out.push([at.tagName, at.className, document.activeElement === at, at.matches(':focus-visible'), css.outline, css.outlineOffset, css.boxShadow, css.border, css.overflow, css.backgroundColor, css.borderRadius, [r.x, r.y, r.width, r.height].join(' ')].join(' | '));
      }
      return out.join('\n');
    });
    console.log(`LOOK ${name}\n${said}`);
    await sheet.screenshot({ path: `${dir}/ink-1440-${name}.png` });
  };
  await look('buy-sheet');
  await page.keyboard.type('25');
  await look('buy-typed');
});

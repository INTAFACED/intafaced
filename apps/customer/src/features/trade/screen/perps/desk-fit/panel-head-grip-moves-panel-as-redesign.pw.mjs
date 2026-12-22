import { boxOf, openDesk, openTradeDesk, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

test("desk at 1710x985: every panel head has the redesign's draggable handle, and its arrow keys move the panel", async ({ page }) => {
  await openTradeDesk(page, 1710, 985);
  const grips = page.locator('.pd-panel-head > .pd-panel-grip');
  await expect.soft(page.getByTestId('perps-chart').locator('.pd-panel-grip[role=button]')).toBeVisible();
  await expect.soft(grips.first()).toBeVisible();
  const n = await grips.count();
  expect.soft(n).toBeGreaterThan(1);
  for (let i = 0; i < n; i++) {
    const grip = grips.nth(i);
    if (!(await grip.isVisible())) continue;
    if (!(await grip.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))) {
      await grip.evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await expect.poll(() => grip.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight + 0.5)).toBe(true);
    }
    await expect.soft(grip).toHaveAttribute('role', 'button');
    await expect.soft(grip).toHaveAttribute('aria-roledescription', 'draggable');
    await expect.soft(grip).toHaveAccessibleName(/^Move the .+ panel$/);
    await expect.soft(grip).toHaveAccessibleDescription(/arrow key/);
    const [head, box] = [await boxOf(grip.locator('xpath=..')), await boxOf(grip)];
    expect.soft(Math.round(box.height)).toBe(33);
    expect.soft([Math.round(box.left), Math.round(box.width)]).toEqual([Math.round(head.left), Math.round(head.width)]);
    for (const key of await grip.locator('xpath=..').locator('button:visible').all()) {
      const k = await boxOf(key);
      const hit = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest('.pd-panel-grip') !== null,
        [k.left + k.width / 2, k.top + k.height / 2],
      );
      expect.soft(hit, 'a key of the head lies under the handle').toBe(false);
    }
    expect.soft(await sized(grip, 'font-size', 'font-weight', 'padding-left', 'padding-right', 'border-top-left-radius')).toEqual({
      'font-size': '13px',
      'font-weight': '700',
      'padding-left': '0px',
      'padding-right': '12px',
      'border-top-left-radius': '0px',
    });
  }

  const boxes = await page.locator('section.pd-panel[data-testid]').evaluateAll((all) =>
    all.map((s) => ({
      id: s.getAttribute('data-testid'),
      grip: !!s.querySelector('.pd-panel-grip[role=button]'),
      ...JSON.parse(JSON.stringify(s.getBoundingClientRect())),
    })),
  );
  const pair = boxes.find((a) => a.grip && boxes.some((b) => b !== a && Math.abs(b.top - a.top) < 2 && b.left > a.right - 1));
  expect.soft(pair).toBeTruthy();
  const panel = () => page.getByTestId(pair.id);
  const leftOf = async () => Math.round((await boxOf(panel())).left);
  await panel().locator('.pd-panel-grip[role=button]').focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(leftOf).toBeGreaterThan(Math.round(pair.left));
  await panel().locator('.pd-panel-grip[role=button]').focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(leftOf).toBe(Math.round(pair.left));
});

test('desk at 390x844: the panel heads draw no empty handle, and their keys stay whole and a finger wide', async ({ page }) => {
  await openDesk(page, 390, 844);
  await expect.soft(page.locator('.pd-panel-head').first()).toBeVisible();
  for (const grip of await page.locator('.pd-panel-grip').all()) await expect.soft(grip).toBeHidden();
  for (const key of await page.locator('.pd-panel-head :is(.chrome-btn, .pd-link-key)').all()) {
    if (!(await key.isVisible())) continue;
    const box = await boxOf(key);
    expect.soft(box.left).toBeGreaterThanOrEqual(-0.5);
    expect.soft(box.right).toBeLessThanOrEqual(390.5);
    expect.soft(Math.round(box.height)).toBeGreaterThanOrEqual(24);
  }
});

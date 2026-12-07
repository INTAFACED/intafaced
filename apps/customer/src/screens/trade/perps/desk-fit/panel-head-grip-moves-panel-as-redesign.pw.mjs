import { boxOf, openDesk, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13829 (`header`, the workspace, S01): each panel of the redesign's desk is dragged by its head, a draggable button
// the head's full height (44), its words 13 bold, no padding at its start and 12 at its end, square corners. Ours lies
// under the head's whole box, so the head's search, link square, figures and menu stay controls of their own above it and
// a press on the head's empty room takes it. With the handle focused, an arrow key swaps the panel with the one beside it on that side, as the
// panel menu's Move items do; a drag on the handle still moves it. Below 1024 wide the panels stack and are not dragged,
// so the stretch is gone and every key of the head stays whole.
test("desk at 1710x985: every panel head has the redesign's draggable handle, and its arrow keys move the panel", async ({ page }) => {
  await openDesk(page, 1710, 985);
  const grips = page.locator('.pd-panel-head > .pd-panel-grip');
  await expect(page.getByTestId('perps-chart').locator('.pd-panel-grip[role=button]')).toBeVisible();
  await expect(grips.first()).toBeVisible();
  const n = await grips.count();
  expect(n).toBeGreaterThan(1);
  for (let i = 0; i < n; i++) {
    const grip = grips.nth(i);
    if (!(await grip.isVisible())) continue;
    // A panel below the window (Trade's order ticket, issue 13830) is the last column's second window, never drawn on the
    // first screen: a point there finds nothing to press, so its keys are read once the column rests on it.
    if (!(await grip.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))) {
      await grip.evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await expect.poll(() => grip.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight + 0.5)).toBe(true);
    }
    await expect(grip).toHaveAttribute('role', 'button');
    await expect(grip).toHaveAttribute('aria-roledescription', 'draggable');
    await expect(grip).toHaveAccessibleName(/^Move the .+ panel$/);
    await expect(grip).toHaveAccessibleDescription(/arrow key/);
    const [head, box] = [await boxOf(grip.locator('xpath=..')), await boxOf(grip)];
    expect(Math.round(box.height)).toBe(44);
    expect([Math.round(box.left), Math.round(box.width)]).toEqual([Math.round(head.left), Math.round(head.width)]);
    // The head's own keys stay above it: a press on one reaches the key, not the handle.
    for (const key of await grip.locator('xpath=..').locator('button:visible').all()) {
      const k = await boxOf(key);
      const hit = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest('.pd-panel-grip') !== null,
        [k.left + k.width / 2, k.top + k.height / 2],
      );
      expect(hit, 'a key of the head lies under the handle').toBe(false);
    }
    expect(await sized(grip, 'font-size', 'font-weight', 'padding-left', 'padding-right', 'border-top-left-radius')).toEqual({
      'font-size': '13px',
      'font-weight': '700',
      'padding-left': '0px',
      'padding-right': '12px',
      'border-top-left-radius': '0px',
    });
  }

  // A panel with another to its right, at the same top: the arrow key swaps the two, and back.
  const boxes = await page.locator('section.pd-panel[data-testid]').evaluateAll((all) =>
    all.map((s) => ({
      id: s.getAttribute('data-testid'),
      grip: !!s.querySelector('.pd-panel-grip[role=button]'),
      ...JSON.parse(JSON.stringify(s.getBoundingClientRect())),
    })),
  );
  const pair = boxes.find((a) => a.grip && boxes.some((b) => b !== a && Math.abs(b.top - a.top) < 2 && b.left > a.right - 1));
  expect(pair).toBeTruthy();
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
  await expect(page.locator('.pd-panel-head').first()).toBeVisible();
  for (const grip of await page.locator('.pd-panel-grip').all()) await expect(grip).toBeHidden();
  for (const key of await page.locator('.pd-panel-head :is(.chrome-btn, .pd-link-key)').all()) {
    if (!(await key.isVisible())) continue;
    const box = await boxOf(key);
    expect(box.left).toBeGreaterThanOrEqual(-0.5);
    expect(box.right).toBeLessThanOrEqual(390.5);
    expect(Math.round(box.height)).toBeGreaterThanOrEqual(24);
  }
});

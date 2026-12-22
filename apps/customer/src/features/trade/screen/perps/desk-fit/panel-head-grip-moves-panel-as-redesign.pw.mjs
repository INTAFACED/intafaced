import { boxOf, openDesk, openTradeDesk, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { openLinkedDesk } from '../testing/link-desk.test-util.mjs';

useDemoNode();

const LEAST_HANDLE_PX = 24;

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
])
  // Catches: a panel nobody can grab, because its name and keys fill the whole head at a laptop's width; the handle's own box stays the head's, so a size check on it passes.
  test(`desk at ${width}x${height}: every panel head keeps 24 px that no key covers, to grab the panel by`, async ({ page }) => {
    await openLinkedDesk(page, width, height);
    await expect(page.locator('.pd-head-title-at .watchlist-title').first()).toBeVisible();
    const free = await page.locator('.pd-panel-head:has(> .pd-panel-grip[role=button]):visible').evaluateAll((heads) =>
      heads.map((head) => {
        const box = head.getBoundingClientRect();
        let run = 0;
        let longest = 0;
        for (let x = Math.ceil(box.left); x < box.right; x += 1) {
          const hit = document.elementFromPoint(x, box.top + box.height / 2);
          run = hit && head.contains(hit) && !hit.closest('button, input, a, label') ? run + 1 : 0;
          longest = Math.max(longest, run);
        }
        return { panel: head.closest('[data-testid]')?.getAttribute('data-testid'), longest };
      }),
    );
    expect(free.length).toBeGreaterThan(3);
    expect(free.filter((one) => one.longest < LEAST_HANDLE_PX)).toEqual([]);
  });

test("desk at 1710x985: every panel head has the redesign's draggable handle, and its arrow keys move the panel", async ({ page }) => {
  await openTradeDesk(page, 1710, 985);
  const grips = page.locator('.pd-panel-head > .pd-panel-grip');
  await expect(page.getByTestId('perps-chart').locator('.pd-panel-grip[role=button]')).toBeVisible();
  await expect(grips.first()).toBeVisible();
  const n = await grips.count();
  expect(n).toBeGreaterThan(1);
  for (let i = 0; i < n; i++) {
    const grip = grips.nth(i);
    if (!(await grip.isVisible())) continue;
    if (!(await grip.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))) {
      await grip.evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await expect.poll(() => grip.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight + 0.5)).toBe(true);
    }
    await expect(grip).toHaveAttribute('role', 'button');
    await expect(grip).toHaveAttribute('aria-roledescription', 'draggable');
    await expect(grip).toHaveAccessibleName(/^Move the .+ panel$/);
    await expect(grip).toHaveAccessibleDescription(/arrow key/);
    const [head, box] = [await boxOf(grip.locator('xpath=..')), await boxOf(grip)];
    expect(Math.round(box.height)).toBe(33);
    expect([Math.round(box.left), Math.round(box.width)]).toEqual([Math.round(head.left), Math.round(head.width)]);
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

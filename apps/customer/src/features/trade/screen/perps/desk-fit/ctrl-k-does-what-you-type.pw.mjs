import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openWindow, picture, row } from '../testing/command-window.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Catches: ↵ sending someone into an order for 25 coins when they meant 25 dollars, because one reading was already chosen.
for (const typed of ['buy eth 25', 'buy 25 eth'])
  test(`"${typed}" shows dollars and coins, picks neither, and sends nothing`, async ({ page }) => {
    const { input, rows, sent } = await openWindow(page);
    await input.fill(typed);
    await expect(row(page, 'Buy $25.00 of Ethereum')).toBeVisible();
    await expect(row(page, 'Buy 25 ETH')).toBeVisible();
    await expect(page.locator('.finder-dialog .finder-results [aria-selected=true]')).toHaveCount(0);
    await expect(input).not.toHaveAttribute('aria-activedescendant', /./);
    await picture(page, `${typed.replaceAll(' ', '-')}-1440`);
    await input.press('Enter');
    await expect(input).toBeVisible();
    await rows.first().hover();
    await expect(page.locator('.finder-dialog .finder-results [aria-selected=true]')).toHaveCount(0);
    await input.press('ArrowDown');
    await expect(row(page, 'Buy $25.00 of Ethereum')).toHaveAttribute('aria-selected', 'true');
    await input.press('Enter');
    await expect(input).toHaveCount(0);
    const review = page.getByTestId('venue-review');
    await expect(review).toBeVisible();
    await expect(review).toContainText('ETH');
    await picture(page, `${typed.replaceAll(' ', '-')}-review-1440`);
    expect(sent).toEqual([]);
  });

// Catches: a late answer inserted above the chosen row, so ↵ runs something else than the person was looking at.
test('a slow answer never moves the row under the cursor', async ({ page }) => {
  let letGo = () => {};
  const held = new Promise((done) => {
    letGo = done;
  });
  await page.route(/kbPopular/, async (route) => {
    await held;
    await route.fulfill({
      json: { result: { data: [{ id: 'kb-account-access', titleKey: 'support.kb.account_access.title', bodyKey: 'b', version: 1 }] } },
    });
  });
  const { input, rows } = await openWindow(page);
  await input.fill('account');
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  for (let step = 1; step < count; step++) await input.press('ArrowDown');
  const chosen = page.locator('.finder-dialog .finder-results [aria-selected=true]');
  const before = { name: await chosen.getAttribute('aria-label'), box: await chosen.boundingBox() };
  letGo();
  await expect(row(page, 'Open Help')).toBeVisible();
  expect(await chosen.getAttribute('aria-label')).toBe(before.name);
  expect((await chosen.boundingBox()).y).toBe(before.box.y);
});

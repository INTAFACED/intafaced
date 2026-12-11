// The desk's table and watchlist keys at the redesign's sizes and reactions (intafaced issue 13768), measured in a
// production build on the demo world at the reference's window (perps-fit.playwright.config.mjs): every table's Customise
// view key in a panel head looks and reacts as the others do, each sortable
// header's key is its whole header cell, 30px high, the watchlist's title switch is 28px high (its + is in the
// panel's head: perpetuals-add-key-in-head-before-menu.pw.mjs).
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const SIZE = [1710, 985];

// No desk table on the Trade layout draws its key with its rows: Recent orders, Positions and the watchlist each draw it
// in their head, where it reacts as the head's ⋮ does, the same in each.
test('desk at 1710x985: every table key in a panel head looks and reacts the same, at rest, under the pointer and pressed', async ({
  page,
}) => {
  await openDesk(page, ...SIZE);
  await expect(page.locator('.pd .pd-panel-body .lt-table-key')).toHaveCount(0);
  const keys = page.locator('.pd .pd-panel-head .lt-table-key');
  await expect(keys).toHaveCount(3);
  const looks = [];
  for (const key of await keys.all()) {
    const read = () => key.evaluate((e) => ({ text: getComputedStyle(e).color, edge: getComputedStyle(e).borderTopColor }));
    await page.mouse.move(1, 1);
    const rest = await read();
    await key.hover();
    const hover = await read();
    await page.mouse.down();
    const held = await read();
    await page.mouse.move(1, 1);
    await page.mouse.up();
    await page.keyboard.press('Escape');
    looks.push({ rest, hover, held });
  }
  for (const look of looks.slice(1)) expect(look).toEqual(looks[0]);
});

test('desk at 1710x985: every sortable header key is its whole header cell, 30px high', async ({ page }) => {
  await openDesk(page, ...SIZE);
  await expect(page.locator('.pdm .lt-sort').first()).toBeVisible();
  const keys = await page.locator('.pd .lt-sort').evaluateAll((all) =>
    all
      .filter((e) => e.getClientRects().length > 0)
      .map((e) => {
        const cell = e.closest('th');
        const s = getComputedStyle(cell);
        const inner = cell.clientWidth - Number.parseFloat(s.paddingLeft) - Number.parseFloat(s.paddingRight);
        const r = e.getBoundingClientRect();
        return { words: e.textContent.trim(), height: Math.round(r.height), fills: r.width >= inner - 0.5 };
      }),
  );
  expect(keys.length).toBeGreaterThan(3);
  expect(keys.filter((k) => k.height !== 30 || !k.fills)).toEqual([]);
});

test("desk at 1710x985: the watchlist's title switch is 28px high", async ({ page }) => {
  await openDesk(page, ...SIZE);
  const title = page.locator('.pdm .watchlist-title').first();
  await expect(title).toBeVisible();
  expect(await title.evaluate((e) => Math.round(e.getBoundingClientRect().height))).toBe(28);
});

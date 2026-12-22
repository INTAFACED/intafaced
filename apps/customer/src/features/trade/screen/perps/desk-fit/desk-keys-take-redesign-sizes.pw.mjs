import { expect, test } from '@playwright/test';
import { openDesk, openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const SIZE = [1710, 985];

test('desk at 1710x985: every table key in a panel head looks and reacts the same, at rest, under the pointer and pressed', async ({
  page,
}) => {
  await openTradeDesk(page, ...SIZE);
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

test('desk at 1710x985: every sortable header key is its whole header cell, 24px high in the watchlist and the positions and 30px elsewhere', async ({
  page,
}) => {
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
        const tall = e.closest('[data-type="watchlist"], [data-type="positions"]') ? 24 : 30;
        return { words: e.textContent.trim(), height: Math.round(r.height), tall, fills: r.width >= inner - 0.5 };
      }),
  );
  expect(keys.length).toBeGreaterThan(3);
  expect(keys.filter((k) => k.height !== k.tall || !k.fills)).toEqual([]);
});

test("desk at 1710x985: the watchlist's title switch is 28px high", async ({ page }) => {
  await openDesk(page, ...SIZE);
  const title = page.locator('[data-type="watchlist"] .watchlist-title');
  await expect(title).toBeVisible();
  expect(await title.evaluate((e) => Math.round(e.getBoundingClientRect().height))).toBe(28);
});

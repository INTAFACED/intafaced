// The desk's table and watchlist keys at the redesign's sizes and reactions (intafaced issue 13768), measured in a
// production build on the demo world at the reference's window (perps-fit.playwright.config.mjs): a table's Customise view
// key keeps its words' and edge's colour under the pointer and while pressed (only the layer reacts), each sortable
// header's key is its whole header cell, 30px high, the watchlist's title switch is 28px high and its Add row 40px.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const SIZE = [1710, 985];

test('desk at 1710x985: a table key keeps its colour and edge under the pointer and while pressed', async ({ page }) => {
  await openDesk(page, ...SIZE);
  const key = page.locator('.pd .lt-table-key').first();
  await expect(key).toBeVisible();
  const read = () => key.evaluate((e) => ({ text: getComputedStyle(e).color, edge: getComputedStyle(e).borderTopColor }));
  await page.mouse.move(1, 1);
  const rest = await read();
  await key.hover();
  expect(await read()).toEqual(rest);
  await page.mouse.down();
  expect(await read()).toEqual(rest);
  await page.mouse.move(1, 1);
  await page.mouse.up();
});

test('desk at 1710x985: every sortable header key is its whole header cell, 30px high, its words inside it', async ({ page }) => {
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
        // Its lines fit inside it: a two-line heading drawn past its 30px key reaches the heading under it (issue 13851).
        const words = document.createRange();
        words.selectNodeContents(e.firstChild);
        const lines = new Set([...words.getClientRects()].map((line) => Math.round(line.top))).size;
        const whole = lines * Number.parseFloat(getComputedStyle(e).lineHeight) <= r.height + 0.5;
        return { words: e.textContent.trim(), height: Math.round(r.height), fills: r.width >= inner - 0.5, whole };
      }),
  );
  expect(keys.length).toBeGreaterThan(3);
  expect(keys.filter((k) => k.height !== 30 || !k.fills || !k.whole)).toEqual([]);
});

test("desk at 1710x985: the watchlist's title switch is 28px high and its Add row 40px", async ({ page }) => {
  await openDesk(page, ...SIZE);
  const title = page.locator('.pdm .watchlist-title').first();
  const add = page.locator('.pdm > .pdm-add').first();
  await expect(title).toBeVisible();
  await expect(add).toBeVisible();
  const height = (l) => l.evaluate((e) => Math.round(e.getBoundingClientRect().height));
  expect({ title: await height(title), add: await height(add) }).toEqual({ title: 28, add: 40 });
});

import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../tests/demo-world/index.mjs';

useDemoNode();

/** The demo venue's own listing and market states, each perpetual's entry copied under TEST symbols to make `total`. */
async function listMorePerps(page, total) {
  const widen = (list) => {
    const perps = list.filter((m) => m.kind === 'perpetual');
    const extra = Array.from({ length: Math.max(0, total - perps.length) }, (_, i) => {
      const base = `TST${String(i + 1).padStart(2, '0')}`;
      return { ...perps[i % perps.length], symbol: `${base}-PERP`, baseAsset: base };
    });
    return [...list, ...extra];
  };
  for (const [path, at] of [
    ['/api/v1/venue/markets', (json, f) => ({ ...json, value: f(json.value) })],
    ['/api/v1/venue/market-states', (json, f) => ({ ...json, value: { ...json.value, markets: f(json.value.markets) } })],
  ])
    await page.route(
      (url) => url.pathname === path,
      (route) => {
        const r = route.request();
        const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
        return route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(at(answer.json, widen)) });
      },
    );
}

// The default desk's Markets panel at a computer, with more perpetuals listed than it shows at once: every perpetual a
// distinct numbered row, "+ Add" below the list and the venue's information below that, no text drawn over other text.
test('desk at 1440x900: the Markets rows, + Add and the venue information are drawn apart', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await listMorePerps(page, 16);
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const panel = page.getByTestId('perps-markets');
  const grid = panel.getByRole('grid', { name: 'Markets' });
  const rows = grid.getByRole('row').filter({ has: page.getByRole('gridcell') });
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  expect(count, 'every perpetual listed is a row').toBe(16);
  for (let i = 0; i < count; i++) await expect(rows.nth(i).getByRole('gridcell').first()).toHaveText(String(i + 1));

  const add = panel.getByTestId('perps-watchlist-add');
  const list = await panel.getByTestId('venue-contract-list').boundingBox();
  const addBox = await add.boundingBox();
  expect(addBox.y, '+ Add starts below the list').toBeGreaterThanOrEqual(list.y + list.height - 0.5);
  // Each row, as far as it is painted (cut to every box that scrolls or clips it), lies clear of "+ Add" and of
  // everything after the markets column: the venue's information.
  const crossings = await panel.evaluate((root) => {
    const column = root.querySelector('[data-testid="perps-watchlist"]');
    const painted = (el) => {
      let r = el.getBoundingClientRect();
      let box = { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const c = getComputedStyle(a);
        if (c.overflowX === 'visible' && c.overflowY === 'visible') continue;
        r = a.getBoundingClientRect();
        box = {
          top: Math.max(box.top, r.top),
          bottom: Math.min(box.bottom, r.bottom),
          left: Math.max(box.left, r.left),
          right: Math.min(box.right, r.right),
        };
      }
      return box.bottom - box.top > 1 && box.right - box.left > 1 ? box : null;
    };
    const others = [column.querySelector('[data-testid="perps-watchlist-add"]')];
    for (let next = column.nextElementSibling; next; next = next.nextElementSibling) others.push(next);
    const found = [];
    for (const row of column.querySelectorAll('tbody tr')) {
      const a = painted(row);
      if (!a) continue;
      for (const other of others) {
        const b = painted(other);
        if (!b) continue;
        const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (across > 1 && down > 1) found.push(`${row.textContent.trim().slice(0, 20)} × ${other.textContent.trim().slice(0, 30)}`);
      }
    }
    return found;
  });
  expect(crossings, 'a Markets row drawn over + Add or the venue information').toEqual([]);
});

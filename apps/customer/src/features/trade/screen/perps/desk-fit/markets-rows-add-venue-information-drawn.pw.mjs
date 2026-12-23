import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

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

test('desk at 1440x900: the Markets rows, + and the venue information are drawn apart', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await listMorePerps(page, 16);
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const panel = page.getByTestId('perps-markets');
  const grid = panel.getByRole('grid', { name: 'Markets' });
  const rows = grid.getByRole('row').filter({ has: page.getByRole('gridcell') });
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  expect(count, 'every perpetual listed is a row').toBe(16);
  for (let i = 0; i < count; i++) await expect(rows.nth(i).locator('.lt-market-rank')).toHaveText(String(i + 1));
  const cutNames = await grid
    .locator('.lt-market-full')
    .evaluateAll((names) => names.filter((n) => n.scrollWidth > n.clientWidth + 0.5).map((n) => n.textContent));
  expect(cutNames, 'market names that end in dots').toEqual([]);

  const add = panel.getByTestId('perps-watchlist-add');
  const list = await panel.getByTestId('venue-contract-list').boundingBox();
  const addBox = await add.boundingBox();
  expect(addBox.y + addBox.height, '+ ends above the list').toBeLessThanOrEqual(list.y + 0.5);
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
    const others = [root.querySelector('[data-testid="perps-watchlist-add"]')];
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
  expect(crossings, 'a Markets row drawn over + or the venue information').toEqual([]);
});

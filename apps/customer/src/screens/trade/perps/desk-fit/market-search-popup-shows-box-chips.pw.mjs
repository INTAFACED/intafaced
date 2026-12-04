import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The market search at a 1440x900 computer (intafaced issue 12226): with BTC-PERP picked in Markets, the watchlist's
// magnifier opens the whole popup over the workspace: its search box, the All, Perps and Spot chips, each result's open
// key from its first letter and its add key, and the close key all lie inside the window and are what a pointer hits
// there (no ancestor clips them), with the Markets column not scrolled sideways to show them. The Markets column is
// first narrowed as far as its border goes (a person may drag it there), so the popup is wider than the column.
test('desk at 1440x900: the market search popup shows its box, chips and results whole over the workspace', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  // The border at the Markets column's end, moved back by keys until it stops: the column at its least width.
  const column = page.getByTestId('perps-markets');
  const end = (await column.boundingBox()).x + (await column.boundingBox()).width;
  const borders = page.getByRole('separator');
  let border = null;
  for (let i = 0; i < (await borders.count()); i += 1) {
    const box = await borders.nth(i).boundingBox();
    if (box && box.height > 300 && Math.abs(box.x + box.width / 2 - end) < 12) border = borders.nth(i);
  }
  expect(border, 'the Markets column has a border to drag').not.toBeNull();
  const least = await border.getAttribute('aria-valuemin');
  for (let i = 0; i < 24 && (await border.getAttribute('aria-valuenow')) !== least; i += 1) await border.press('ArrowLeft');
  await expect(border).toHaveAttribute('aria-valuenow', least);
  const narrow = await column.boundingBox();
  expect(narrow.width, 'the column is now narrower than the popup').toBeLessThan(320);

  const markets = page.getByTestId('venue-contract-list');
  await markets
    .getByLabel(/^BTC-PERP · /)
    .first()
    .click();
  await page.getByTestId('perps-market-search-open').click();
  const search = page.getByRole('dialog', { name: 'Search markets' });
  await expect(search).toBeVisible();
  await expect(search.getByRole('textbox', { name: 'Search markets', exact: true })).toBeFocused();
  await expect(search.locator('.pdm-hit').first()).toBeVisible();

  const seen = await search.evaluate((popup) => {
    // A part is seen whole when its box lies in the window and a pointer at its start, middle and end lands on it.
    const whole = (el) => {
      const r = el.getBoundingClientRect();
      const y = r.top + r.height / 2;
      const hits = [r.left + 2, r.left + r.width / 2, r.right - 2].map((x) => {
        const at = document.elementFromPoint(x, y);
        return at !== null && (at === el || el.contains(at));
      });
      return { left: r.left, right: r.right, inWindow: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, hits };
    };
    const parts = {
      field: popup.querySelector('input'),
      close: popup.querySelector('button[aria-label="Close"]'),
      ...Object.fromEntries([...popup.querySelectorAll('.pdm-chips button')].map((b) => [`chip ${b.textContent.trim()}`, b])),
    };
    for (const [i, hit] of [...popup.querySelectorAll('.pdm-hit')].slice(0, 3).entries()) {
      parts[`result ${i} open`] = hit.querySelector('.pdm-hit-open');
      const key = hit.querySelector('button:not(.pdm-hit-open)');
      if (key) parts[`result ${i} add`] = key;
    }
    const column = document.querySelector('[data-testid="perps-markets"]');
    const scrolled = [column, ...column.querySelectorAll('*')].some((el) => el.scrollLeft > 0);
    const c = column.getBoundingClientRect();
    return {
      scrolled,
      column: { left: c.left, right: c.right },
      parts: Object.fromEntries(Object.entries(parts).map(([k, el]) => [k, el ? whole(el) : null])),
    };
  });
  expect(seen.scrolled, `the Markets column scrolled sideways: ${JSON.stringify(seen)}`).toBe(false);
  // Every key drawn: the add keys too, when the signed-in list has loaded.
  for (const name of ['field', 'close', 'chip All', 'chip Perps', 'chip Spot', 'result 0 open', ...Object.keys(seen.parts)]) {
    const part = seen.parts[name];
    expect(part, `${name}: ${JSON.stringify(seen)}`).toBeTruthy();
    expect(part.inWindow, `${name} in the window: ${JSON.stringify(seen)}`).toBe(true);
    expect(part.hits, `${name} seen at its start, middle and end: ${JSON.stringify(seen)}`).toEqual([true, true, true]);
  }
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/market-search-1440.png` });
});

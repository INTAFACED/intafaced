import { expect, test } from '@playwright/test';
import { boxOf, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const SIZES = [
  { name: 'laptop', width: 1440, height: 900, strip: 36, deck: 236, columns: { depth: 240, order: 280 } },
  { name: 'half of an ultrawide', width: 2560, height: 1440, strip: 40, deck: 330, columns: { depth: 260, order: 300, tape: 220 } },
  { name: 'ultrawide', width: 5120, height: 1440, strip: 40, deck: 330, columns: { depth: 260, order: 300, tape: 220 } },
];
const CORE = 2560;
const BAR = 32;
const FOOT = 22;
const EDGE = 2;
const LEAST_TYPE = 11;

const near = (seen, wanted, what) =>
  expect(Math.abs(seen - wanted), `${what}: ${seen} where ${wanted} is approved`).toBeLessThanOrEqual(EDGE);
const panelOf = (page, id) => page.locator(`[data-panel="${id}"] .pd-panel`);

const typeDrawn = (page) =>
  page.evaluate(() => {
    const sizes = new Map();
    for (const el of document.querySelectorAll('.pd *')) {
      if (el.closest('.lit-sr, .lit-asset, svg') || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      if (!el.checkVisibility() || !el.getClientRects().length) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (!size) continue;
      if (!sizes.has(size)) sizes.set(size, el.textContent.trim().slice(0, 40));
    }
    return Object.fromEntries(sizes);
  });

for (const { name, width, height, strip, deck, columns } of SIZES) {
  // Catches: a panel, row or key of the desk drawn away from the desk the owner approved: an edge more than 2 px out, a
  // book level, trade, position or key at another height, or type under 11 px. No other test reads the whole desk at once.
  test(`${name}, ${width}x${height}: the desk's panels, rows and keys are drawn as approved`, async ({ page }) => {
    await openDesk(page, width, height);
    await expect(panelOf(page, 'depth').getByTestId('perps-book-row').first()).toBeVisible();
    await expect(page.getByTestId('venue-positions').locator('tbody tr').first()).toBeVisible();

    const core = width > CORE ? { left: (width - CORE) / 2, right: (width + CORE) / 2 } : { left: 0, right: width };
    const bar = await boxOf(page.getByTestId('perps-bar'));
    const foot = await boxOf(page.getByTestId('perps-foot'));
    const head = await boxOf(page.getByTestId('perps-market-strip'));
    near(bar.height, BAR, 'the top bar');
    near(foot.height, FOOT, 'the status line');
    near(foot.bottom, height, "the status line's foot");
    near(head.top, BAR, "the market strip's top");
    near(head.height, strip, 'the market strip');

    const positions = await boxOf(panelOf(page, 'positions'));
    near(positions.left, core.left, 'where the positions start');
    near(positions.bottom, height - FOOT, 'where the positions end');
    near(positions.height, deck, "the positions' height");
    let end = core.right;
    for (const id of ['tape', 'order', 'depth'].filter((one) => columns[one])) {
      const box = await boxOf(panelOf(page, id));
      near(box.width, columns[id], `the ${id} column`);
      near(box.right, end, `where the ${id} column ends`);
      near(box.top, BAR + strip, `the ${id} column's top`);
      end = box.left;
    }
    const chart = await boxOf(panelOf(page, 'chart'));
    near(chart.left, core.left, 'where the chart starts');
    near(chart.right, end, 'where the chart ends');

    expect((await boxOf(panelOf(page, 'depth').getByTestId('perps-book-row').first())).height).toBeCloseTo(16, 0);
    if (columns.tape) expect((await boxOf(panelOf(page, 'tape').getByTestId('perps-tape-row').first())).height).toBeCloseTo(14, 0);
    expect((await boxOf(page.getByTestId('venue-positions').locator('tbody tr').first())).height).toBeCloseTo(24, 0);
    const review = page.getByTestId('perps-ticket').getByRole('button', { name: 'Review long', exact: true });
    expect((await boxOf(review)).height).toBeCloseTo(32, 0);
    await expect(review).toBeInViewport({ ratio: 1 });

    const type = await typeDrawn(page);
    expect(Math.min(...Object.keys(type).map(Number)), JSON.stringify(type)).toBeGreaterThanOrEqual(LEAST_TYPE);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}

for (const { width, height } of SIZES.filter((one) => one.width <= CORE))
  // Catches: the markets or the account out of reach on a window too narrow for the wings, or a drawer that its own key or
  // Escape does not close. The wings' other tests draw them without a window's real width.
  test(`desk at ${width}x${height}: the market and the account open as drawers over the desk and close by their key and Escape`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    for (const [side, shows] of [
      ['start', 'perps-watchlist'],
      ['end', 'perps-wing-equity'],
    ]) {
      const key = page.getByTestId(`perps-drawer-key-${side}`);
      const drawer = page.getByTestId(`perps-drawer-${side}`);
      await expect(drawer).toHaveCount(0);
      await key.click();
      await expect(drawer.getByTestId(shows)).toBeVisible();
      const box = await boxOf(drawer);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
      expect(box.bottom).toBeLessThanOrEqual(height);
      await page.keyboard.press('Escape');
      await expect(drawer).toHaveCount(0);
      await key.click();
      await expect(drawer).toBeVisible();
      await key.click();
      await expect(drawer).toHaveCount(0);
    }
  });

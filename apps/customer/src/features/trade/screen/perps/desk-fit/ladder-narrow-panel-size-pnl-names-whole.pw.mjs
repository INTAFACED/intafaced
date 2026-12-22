import { expect, test } from '@playwright/test';
import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const AT = '2026-12-01T00:00:00.000Z';
const layout = (id, name, panels) => ({
  id,
  name,
  savedAt: AT,
  desk: { v: 2, columns: 24, panels: panels.map(([pid, type, x, y, w, h]) => ({ id: pid, type, settings: {}, grid: { x, y, w, h } })) },
});
const LAYOUTS = {
  layouts: [],
  active: null,
  deleted: [],
  perps: {
    active: 'my-desk',
    layouts: [
      layout('my-desk', 'My desk', [
        ['chart', 'chart', 0, 0, 18, 24],
        ['depth', 'depth', 18, 0, 3, 24],
        ['order', 'order-entry', 21, 0, 3, 24],
      ]),
      layout('wider', 'Wider', [
        ['chart', 'chart', 0, 0, 12, 24],
        ['depth', 'depth', 12, 0, 6, 24],
        ['order', 'order-entry', 18, 0, 6, 24],
      ]),
      layout('scalp', 'Scalp', [
        ['chart', 'chart', 0, 0, 10, 24],
        ['asset', 'asset', 10, 0, 14, 8],
        ['order', 'order-entry', 10, 8, 14, 16],
      ]),
    ],
  },
};

const ladderFits = (panel) =>
  panel.evaluate((root) => {
    const lines = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
    };
    const body = root.querySelector(':scope > .pd-panel-body').getBoundingClientRect();
    const inside = (el) => {
      const r = el.getBoundingClientRect();
      return r.left >= body.left - 0.5 && r.right <= body.right + 0.5;
    };
    const input = root.querySelector('[data-testid="perps-book-size"] input');
    const said = ['perps-book-position', 'perps-book-open-pnl', 'perps-book-as-of'].map((id) =>
      root.querySelector(`[data-testid="${id}"]`),
    );
    const head = root.querySelector('[data-testid="perps-book-orders"]');
    const keys = ['perps-book-long', 'perps-book-size', 'perps-book-short'].map((id) => root.querySelector(`[data-testid="${id}"]`));
    return {
      size: { value: input.value, width: input.clientWidth, cut: input.scrollWidth > input.clientWidth + 1 },
      said: said.map((el) => ({ words: el.textContent, lines: lines(el), cut: el.scrollWidth > el.clientWidth + 1, inside: inside(el) })),
      name: said[1].getAttribute('aria-label'),
      headInside: [...head.querySelectorAll('*')].filter((el) => el.getClientRects().length).every(inside),
      keysWhole: keys.every((key) => inside(key) && key.scrollWidth <= key.clientWidth + 1),
    };
  });

test('desk at 1440x900 in a 3- and a 6-column ladder: the size shows whole and the position, its P&L and the read state each keep one line inside the panel; the 24h range row scrolls whole into its panel (#15281)', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () => routeDeskSettings(page, 'trade.desk.layouts', LAYOUTS));
  const nav = page.getByRole('navigation', { name: 'Layouts' });
  for (const name of ['My desk', 'Wider']) {
    await nav.getByRole('button', { name, exact: true }).click();
    const panel = page.getByTestId('perps-depth');
    await expect(panel.getByTestId('perps-book-open-pnl')).toBeVisible();
    await expect(panel.getByTestId('perps-book-size').locator('input')).not.toHaveValue('');
    const seen = await ladderFits(panel);
    const at = `${name}: ${JSON.stringify(seen)}`;
    expect(seen.size.width, at).toBeGreaterThan(0);
    expect(seen.size.cut, at).toBe(false);
    expect(seen.name, at).toBe('Open P&L before fees');
    expect(seen.said[1].words, at).toMatch(/\d/);
    for (const one of seen.said) expect([one.lines, one.cut, one.inside], at).toEqual([1, false, true]);
    expect(seen.headInside, at).toBe(true);
    expect(seen.keysWhole, at).toBe(true);
  }

  await nav.getByRole('button', { name: 'Scalp', exact: true }).click();
  const range = page.getByTestId('perps-asset').locator('.range-labels').first();
  await expect(range).toBeAttached();
  await range.scrollIntoViewIfNeeded();
  const fits = await range.evaluate((row) => {
    const r = row.getBoundingClientRect();
    const scroller = row.closest('.scan-body').getBoundingClientRect();
    return { inside: r.top >= scroller.top - 0.5 && r.bottom <= scroller.bottom + 0.5, cut: row.scrollWidth > row.clientWidth + 1 };
  });
  expect(fits).toEqual({ inside: true, cut: false });
});

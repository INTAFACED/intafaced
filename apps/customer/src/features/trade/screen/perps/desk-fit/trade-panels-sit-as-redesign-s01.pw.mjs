import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13830: the desk opens on Trade, and its panels sit as the redesign's workspace picture S01 has them, on the
// 24-column grid and the window's 24 rows under the top bar: the account over the markets list (columns 0-6, rows 0-10
// and 10-24), the chart the whole height (columns 6-18), and the recent orders over the positions in the last column
// (rows 0-12 and 12-24), under the redesign's 48 px top bar. The order ticket has no panel in the window.
// Each edge within 8 px of where the grid puts it, as the desk-parity reading counts a panel placed.
const S01 = {
  account: [0, 0, 6, 10],
  markets: [0, 10, 6, 24],
  chart: [6, 0, 18, 24],
  orders: [18, 0, 24, 12],
  positions: [18, 12, 24, 24],
};
const TOL = 8;

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
])
  test(`desk at ${width}x${height}: Trade's panels sit as the redesign's S01`, async ({ page }) => {
    await openDesk(page, width, height);
    await expect(page.getByRole('navigation', { name: 'Layouts' }).getByRole('button', { name: 'Trade', exact: true })).toHaveAttribute(
      'aria-current',
      'true',
    );
    const seen = await page.evaluate(() => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, right: r.right, bottom: r.bottom };
      };
      const panels = Object.fromEntries(
        [...document.querySelectorAll('[data-panel]')]
          .filter((e) => !e.parentElement?.closest('[data-panel]'))
          .map((e) => [e.dataset.panel, box(e)]),
      );
      return { bar: box(document.querySelector('[data-testid="perps-bar"]')), panels, window: { width: innerWidth, height: innerHeight } };
    });
    const why = JSON.stringify(seen);
    // The desk's room: from the panels' top to the window's foot, the panels' own outer gutter inside it. Above it, the top
    // bar is the redesign's, 48 px tall; on a test build the TEST banner sits over it (a safety label the redesign has no
    // need of), and the desk's own notices, when it has one, under it.
    expect(Math.round(seen.bar.bottom - seen.bar.y), `the top bar's height: ${why}`).toBe(48);
    const xs = Object.values(seen.panels).filter((p) => p.y < seen.window.height);
    const room = {
      x: Math.min(...xs.map((p) => p.x)),
      y: Math.min(...xs.map((p) => p.y)),
      right: Math.max(...xs.map((p) => p.right)),
      bottom: Math.max(...xs.map((p) => p.bottom)),
    };
    const col = (room.right - room.x) / 24;
    const row = (room.bottom - room.y) / 24;
    for (const [id, [c0, r0, c1, r1]] of Object.entries(S01)) {
      const p = seen.panels[id];
      expect(p, `${id} drawn: ${why}`).toBeTruthy();
      const want = { x: room.x + c0 * col, y: room.y + r0 * row, right: room.x + c1 * col, bottom: room.y + r1 * row };
      for (const edge of ['x', 'y', 'right', 'bottom'])
        expect(Math.abs(p[edge] - want[edge]), `${id} ${edge}: ${p[edge]} where S01 puts ${want[edge]}; ${why}`).toBeLessThanOrEqual(TOL);
    }
    // The order ticket has no panel in the window: an order opens it over the desk (trade-shows-order-ticket-first-screen).
    const ticket = Object.entries(seen.panels).filter(([id, p]) => !(id in S01) && p.y < seen.window.height && p.bottom > 0);
    expect(ticket, why).toEqual([]);
  });

// At a phone's size the Trade layout's parts keep the chart first, and each part's key is whole inside the window.
test('desk at 390x844: Trade keeps the chart first, each part’s key whole', async ({ page }) => {
  await openDesk(page, 390, 844);
  const tabs = page.getByTestId('perps-phone-tabs');
  await expect(tabs.getByRole('button')).toHaveText(['Chart', 'Order', 'Positions', 'Markets']);
  await expect(tabs.getByRole('button', { name: 'Chart', exact: true })).toHaveAttribute('aria-pressed', 'true');
  for (const key of await tabs.getByRole('button').all()) {
    const box = await key.boundingBox();
    expect(box.x, await key.textContent()).toBeGreaterThanOrEqual(-0.5);
    expect(box.x + box.width, await key.textContent()).toBeLessThanOrEqual(390.5);
    const whole = await key.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(whole, await key.textContent()).toBe(true);
  }
});

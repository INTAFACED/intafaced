import { openDesk, openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const PLACES = {
  account: [0, 0, 6, 10],
  markets: [0, 10, 6, 24],
  chart: [6, 0, 18, 15],
  positions: [6, 15, 12, 24],
  orders: [12, 15, 18, 24],
  order: [18, 0, 24, 24],
};
const TOL = 8;

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
])
  test(`desk at ${width}x${height}: Trade's panels sit where its preset puts them, the ticket whole beside the chart`, async ({ page }) => {
    await openTradeDesk(page, width, height);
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
    for (const [id, [c0, r0, c1, r1]] of Object.entries(PLACES)) {
      const p = seen.panels[id];
      expect(p, `${id} drawn: ${why}`).toBeTruthy();
      const want = { x: room.x + c0 * col, y: room.y + r0 * row, right: room.x + c1 * col, bottom: room.y + r1 * row };
      for (const edge of ['x', 'y', 'right', 'bottom'])
        expect(Math.abs(p[edge] - want[edge]), `${id} ${edge}: ${p[edge]} where the preset puts ${want[edge]}; ${why}`).toBeLessThanOrEqual(
          TOL,
        );
    }
    const others = Object.entries(seen.panels).filter(([id, p]) => !(id in PLACES) && p.y < seen.window.height && p.bottom > 0);
    expect(others, why).toEqual([]);
  });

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

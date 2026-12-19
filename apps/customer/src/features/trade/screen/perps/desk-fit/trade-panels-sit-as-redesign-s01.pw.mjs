import { deskRoles, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const ALONG = ['chart', 'depth', 'order'];

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  // Catches: Trade opening without one of its panels in the first screen, or two of them overlapping or with a gap between
  test(`desk at ${width}x${height}: Trade is the chart, the book and the ticket in one row over the positions, all in the first screen`, async ({
    page,
  }) => {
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
          .filter((e) => e.getClientRects().length > 0 && !e.parentElement?.closest('[data-panel]'))
          .map((e) => [e.dataset.panel, box(e)]),
      );
      const review = document.querySelector('[data-testid="perps-ticket"] [data-lit-part="go"]');
      return { bar: box(document.querySelector('[data-testid="perps-bar"]')), review: box(review), panels };
    });
    const why = JSON.stringify(seen);
    const roles = await deskRoles(page);
    expect(seen.bar.bottom - seen.bar.y, `the top bar's height: ${why}`).toBeCloseTo(roles.bar, 0);
    expect(Object.keys(seen.panels).sort(), why).toEqual([...ALONG, 'positions'].sort());
    const { chart, depth, order, positions } = seen.panels;
    const near = (a, b, what) => expect(Math.abs(a - b), `${what}: ${why}`).toBeLessThanOrEqual(1.5);
    near(chart.x, 0, 'the chart starts at the window');
    near(order.right, width, 'the ticket ends at the window');
    near(depth.x, chart.right, 'the book starts where the chart ends');
    near(order.x, depth.right, 'the ticket starts where the book ends');
    for (const id of ALONG) {
      near(seen.panels[id].y, chart.y, `${id} level with the chart`);
      near(seen.panels[id].bottom, positions.y, `${id} down to the positions`);
    }
    near(positions.x, 0, 'the positions start at the window');
    near(positions.right, width, 'the positions end at the window');
    expect(positions.bottom, why).toBeLessThanOrEqual(height + 0.5);
    expect(chart.right - chart.x, why).toBeGreaterThan(width / 2);
    expect(seen.review.y, why).toBeGreaterThanOrEqual(order.y);
    expect(seen.review.bottom, why).toBeLessThanOrEqual(order.bottom + 0.5);
  });
}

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

import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The panel gallery: every panel it adds is drawn inside the window with none on another, and a panel dragged by its name
// onto another's side docks there.
test('desk at 1440x900: panels added from the gallery are all drawn, and one dragged by its row docks where it is dropped', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const shot = (name) =>
    process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-1440.png` }) : undefined;
  /** Every panel's box, each inside the window (the order ticket may wait below it) and none on another. */
  const boxes = async () => {
    const all = await page
      .getByTestId('perps-frame')
      .locator('section.pd-panel')
      .evaluateAll((els) =>
        els.map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return { id: el.getAttribute('data-testid'), x, y, width, height };
        }),
      );
    for (const a of all) {
      expect(a.x + a.width, a.id).toBeLessThanOrEqual(1440 + 0.5);
      if (a.id !== 'perps-ticket' || a.y < 900 - 0.5) expect(a.y + a.height, a.id).toBeLessThanOrEqual(900 + 0.5);
      expect(Math.min(a.width, a.height), a.id).toBeGreaterThan(60);
      for (const b of all) {
        if (a === b) continue;
        const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(across > 1 && down > 1, `${a.id} on ${b.id}`).toBe(false);
      }
    }
    return all;
  };
  await page.getByTestId('perps-panel-add').click();
  await expect(page.getByTestId('perps-gallery')).toBeVisible();
  await shot('gallery');
  await page.getByTestId('perps-gallery-depth').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('perps-depth').getByTestId('perps-book-row').first()).toBeVisible();
  await shot('trade-ladder');
  await boxes();

  // The ladder, dragged by its row to the start side of the chart.
  const name = await page.getByTestId('perps-depth').locator('.pd-panel-head .color-chip').boundingBox();
  const chart = await page.getByTestId('perps-chart').boundingBox();
  await page.mouse.move(name.x + name.width / 2, name.y + name.height / 2);
  await page.mouse.down();
  await page.mouse.move(chart.x + 30, chart.y + chart.height / 2, { steps: 5 });
  await expect(page.locator('.pd-slot[data-drop="start"]')).toHaveCount(1);
  await shot('drag');
  await page.mouse.up();
  const after = await boxes();
  const at = (id) => after.find((one) => one.id === id);
  expect(at('perps-depth').x + at('perps-depth').width).toBeLessThanOrEqual(at('perps-chart').x + 1);
  expect(Math.abs(at('perps-depth').y - at('perps-chart').y)).toBeLessThanOrEqual(1);

  // Its menu removes it with a real click: the press on the menu is not a drag of the row it opened from (issue 12872).
  await page.getByTestId('perps-depth').getByRole('button', { name: 'Panel menu' }).click();
  await page.getByTestId('perps-depth-remove').click();
  await expect(page.getByTestId('perps-depth')).toHaveCount(0);

  // From scratch: the gallery opens by itself, and each panel picked closes it, so it opens again for the next.
  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-scratch').click();
  for (const type of ['chart', 'watchlist', 'orders', 'tape', 'account']) {
    if (type !== 'chart') await page.getByTestId('perps-panel-add').click();
    await page.getByTestId(`perps-gallery-${type}`).click();
    await expect(page.getByTestId('perps-gallery')).toHaveCount(0);
  }
  expect(await boxes()).toHaveLength(6);
  await shot('scratch-all');
});

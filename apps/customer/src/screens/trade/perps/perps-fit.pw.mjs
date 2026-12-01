// The perp desk's docked frame at a 1440x900 computer with a position open: the chart panel shows the whole
// plot, its candles and its time axis, above the positions panel, with nothing scrolled. The demo world's seeded trader
// holds a BTC-PERP long and a resting order, so the totals strip, the flatten hold and the position lines are all drawn.
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage, startDemoNode } from '../../../../tests/demo-world/page.mjs';

/** The least plot height that still reads as a chart: the kit's short canvas (templates.css, .lt-canvas-short, 12rem). */
const LEAST_PLOT = 12 * 16;

let node;
test.beforeAll(async () => {
  node = await startDemoNode();
});
test.afterAll(async () => {
  await node?.close();
});

test('desk at 1440x900: the whole chart plot and its time axis show above the positions panel', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();
  // A position is open: its row is in the positions panel.
  await expect(page.getByTestId('perps-blotter').getByRole('row').filter({ hasText: 'BTC-PERP' }).first()).toBeVisible();
  // From the top of the page, as the desk opens.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  });

  const fit = await chart.evaluate((panel) => {
    const body = panel.querySelector('.pd-panel-body');
    const host = panel.querySelector('[data-testid="pc-host"]');
    const blotter = document.querySelector('[data-testid="perps-blotter"]');
    const b = body.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    return {
      scrolled: body.scrollTop,
      bodyTop: b.top,
      bodyBottom: b.bottom,
      plotTop: h.top,
      plotBottom: h.bottom,
      plotHeight: h.height,
      blotterTop: blotter.getBoundingClientRect().top,
      windowBottom: innerHeight,
    };
  });
  // Nothing scrolled: the default desk as it opens.
  expect(fit.scrolled).toBe(0);
  // The plot (candles and time axis, which the engine draws inside its host) lies wholly inside the chart panel's
  // visible body, and so above the positions panel.
  expect(fit.plotTop).toBeGreaterThanOrEqual(fit.bodyTop);
  expect(fit.plotBottom, JSON.stringify(fit)).toBeLessThanOrEqual(fit.bodyBottom + 0.5);
  expect(fit.plotBottom).toBeLessThanOrEqual(fit.blotterTop);
  expect(fit.plotBottom).toBeLessThanOrEqual(fit.windowBottom);
  expect(fit.plotHeight).toBeGreaterThanOrEqual(LEAST_PLOT);
});

// On a phone the positions stack as cards, and the headers they hide must still leave a sort key a finger can
// reach: the Size key is drawn on screen, a real tap (no force) lands on it, and the column turns sorted with its arrow.
test('desk at 390x844: the positions can be sorted by Size with a tap (a real pointer click, no force)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
  await expect(positions.getByRole('row').filter({ hasText: 'BTC-PERP' }).first()).toBeVisible();
  const size = positions.locator('thead').getByRole('button', { name: /^Size/ });
  await size.scrollIntoViewIfNeeded();
  const box = await size.boundingBox();
  expect(box, 'the Size sort key has a box on screen').not.toBeNull();
  // A key a finger can find: not clipped to nothing.
  expect(box.width).toBeGreaterThanOrEqual(16);
  expect(box.height).toBeGreaterThanOrEqual(16);
  await size.click({ timeout: 5_000 });
  const head = positions.locator('thead th').filter({ has: page.getByRole('button', { name: /^Size/ }) });
  await expect(head).toHaveAttribute('aria-sort', 'descending');
  await expect(head.locator('.lt-arrow-down')).toHaveCount(1);
});

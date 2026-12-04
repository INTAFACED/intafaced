import { LEAST_PLOT, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The perp desk's docked frame at a 1440x900 computer with a position open: the chart panel shows the whole
// plot, its candles and its time axis, clear of the positions panel, with nothing scrolled. The demo world's seeded trader
// holds a BTC-PERP long and a resting order, so the risk totals, the flatten hold and the position lines are all drawn.
test('desk at 1440x900: the whole chart plot and its time axis show clear of the positions panel', async ({ page }) => {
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
      plotEnd: h.right,
      blotterStart: blotter.getBoundingClientRect().left,
      blotterTop: blotter.getBoundingClientRect().top,
      windowBottom: innerHeight,
    };
  });
  // Nothing scrolled: the default desk as it opens.
  expect(fit.scrolled).toBe(0);
  // The plot (candles and time axis, which the engine draws inside its host) lies wholly inside the chart panel's
  // visible body, and clear of the positions panel (Trade draws them under the chart, issue 13097), never under it.
  expect(fit.plotTop).toBeGreaterThanOrEqual(fit.bodyTop);
  expect(fit.plotBottom, JSON.stringify(fit)).toBeLessThanOrEqual(fit.bodyBottom + 0.5);
  expect(fit.plotEnd <= fit.blotterStart || fit.plotBottom <= fit.blotterTop, JSON.stringify(fit)).toBe(true);
  expect(fit.plotBottom).toBeLessThanOrEqual(fit.windowBottom);
  expect(fit.plotHeight).toBeGreaterThanOrEqual(LEAST_PLOT);
});

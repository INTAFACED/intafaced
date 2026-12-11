import { LEAST_PLOT, node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 1440x900: the whole chart plot and its time axis show clear of the positions panel', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();
  await expect(page.getByTestId('perps-blotter').getByRole('row').filter({ hasText: 'BTC-PERP' }).first()).toBeVisible();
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
  expect(fit.scrolled).toBe(0);
  expect(fit.plotTop).toBeGreaterThanOrEqual(fit.bodyTop);
  expect(fit.plotBottom, JSON.stringify(fit)).toBeLessThanOrEqual(fit.bodyBottom + 0.5);
  expect(fit.plotEnd <= fit.blotterStart || fit.plotBottom <= fit.blotterTop, JSON.stringify(fit)).toBe(true);
  expect(fit.plotBottom).toBeLessThanOrEqual(fit.windowBottom);
  expect(fit.plotHeight).toBeGreaterThanOrEqual(LEAST_PLOT);
});

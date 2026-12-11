import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 12921: in a wide room the chart's order strip lies over the plot, and the redesign's pictures (S01, S02, S03) end
// its readout well before the price scale. The strip used to end a fixed 59 before the panel's end, but a BTC scale
// (62,800.0) is wider than that, so at 1440 the readout's figures ran under the scale's labels. The strip now ends 10
// before the scale as the chart draws it: every figure shown on the readout's line lies clear of the scale.
const LAYOUTS = ['Trade', 'Options', 'Scanner'];
const WINDOWS = [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
];

for (const size of WINDOWS) {
  test(`desk at ${size.width}x${size.height}: the chart readout over the plot ends before the price scale`, async ({ page }) => {
    await page.setViewportSize(size);
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    const layouts = page.getByRole('navigation', { name: 'Layouts' });
    const found = {};
    for (const tab of LAYOUTS) {
      await layouts.getByRole('button', { name: tab, exact: true }).click();
      await expect(layouts.getByRole('button', { name: tab, exact: true })).toHaveAttribute('aria-current', 'true');
      const chart = page.getByTestId('perps-chart').first();
      await expect(chart.getByTestId('pc-host')).toBeVisible();
      await expect(chart.getByTestId('pc-legend')).toBeVisible();
      if (process.env.PERPS_FIT_SHOTS)
        await chart.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/chart-readout-scale-${tab}-${size.width}.png` });
      // The scale's cell is the last of the chart's first row; it is drawn once the chart has its candles.
      await expect
        .poll(() =>
          chart.evaluate(
            (root) => root.querySelector('[data-testid="pc-host"] table tr td:last-child')?.getBoundingClientRect().width ?? 0,
          ),
        )
        .toBeGreaterThan(0);
      found[tab] = await chart.evaluate((root) => {
        const readout = root.querySelector('.order-bar > .ohlc').getBoundingClientRect();
        const scale = root.querySelector('[data-testid="pc-host"] table tr td:last-child').getBoundingClientRect();
        // The figures on the readout's one shown line; one wrapped to the line under it is not shown.
        const shown = [...root.querySelectorAll('[data-testid="pc-legend"] > *')]
          .map((el) => ({ text: el.textContent, box: el.getBoundingClientRect() }))
          .filter(({ box }) => box.width > 0 && box.top < readout.bottom - 0.5);
        return {
          position: getComputedStyle(root.querySelector('.order-bar')).position,
          shown: shown.length,
          underScale: shown.filter(({ box }) => box.right > scale.left - 0.5).map(({ text }) => text),
        };
      });
    }
    const at = JSON.stringify(found);
    for (const tab of LAYOUTS) {
      expect(found[tab].position, at).toBe('absolute');
      expect(found[tab].shown, at).toBeGreaterThan(0);
      expect(found[tab].underScale, at).toEqual([]);
    }
  });
}

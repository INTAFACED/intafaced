import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13812: in a wide room 1024 to 1440 wide, the chart's order strip lies over the plot on one row with Long, Short
// and the position mark, and the candle's readout keeps to that one line. The candle's change stays on it, whole; the
// figures the Volume line under the strip already shows give way first.
for (const [width, height] of [
  [1024, 768],
  [1280, 800],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the chart readout over the plot shows the candle's change whole`, async ({ page }) => {
    await openDesk(page, width, height);
    const chart = page.getByTestId('perps-chart');
    await expect(chart.getByTestId('pc-host')).toBeVisible();
    await expect(chart.getByTestId('pc-legend')).toBeVisible();

    if (process.env.PERPS_FIT_SHOTS) await chart.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/chart-readout-${width}.png` });

    const m = await chart.evaluate((root) => {
      const box = (el) => el.getBoundingClientRect();
      const readout = root.querySelector('.order-bar > .ohlc');
      const legend = root.querySelector('[data-testid="pc-legend"]');
      const change = legend.querySelector('.lt-signed');
      const short = root.querySelector('[data-testid="perps-chart-short"]');
      const r = box(readout);
      const c = change ? box(change) : null;
      return {
        position: getComputedStyle(root.querySelector('.order-bar')).position,
        readout: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
        change: c && { text: change.textContent, top: c.top, bottom: c.bottom, left: c.left, right: c.right, width: c.width },
        keysRow: { top: box(short).top, bottom: box(short).bottom },
      };
    });
    const at = JSON.stringify(m);
    // The strip is the wide room's, over the plot on one row.
    expect(m.position, at).toBe('absolute');
    expect(m.change, at).not.toBeNull();
    expect(m.change.text, at).toMatch(/^Chg /);
    expect(m.change.width, at).toBeGreaterThan(0);
    // Whole, on the readout's one shown line, beside the keys.
    expect(m.change.top, at).toBeGreaterThanOrEqual(m.readout.top - 0.5);
    expect(m.change.bottom, at).toBeLessThanOrEqual(m.readout.bottom + 0.5);
    expect(m.change.left, at).toBeGreaterThanOrEqual(m.readout.left - 0.5);
    expect(m.change.right, at).toBeLessThanOrEqual(m.readout.right + 0.5);
    expect(m.change.bottom, at).toBeLessThanOrEqual(m.keysRow.bottom + 0.5);
  });
}

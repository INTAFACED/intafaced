// The redesign's workspace picture (S01, issue 12921) opens its 5m chart with its candles about 7.2px apart (72 candles
// from 15:00 to 21:00 over 516px). The desk's chart opens at that spacing whatever its plot's width, the newest candle in
// view, so a plot narrowed by the book beside it shows fewer candles, never thinner ones. Read back from the chart
// library's own time scale (testing/chart-drawn.test-util.mjs), on the Trade layout at 1710x985 and 1440x900.
import { expect, test } from '@playwright/test';
import { deskAt, host } from '../testing/chart-settings.test-util.mjs';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the chart opens with its candles spaced as S01's, the newest in view`, async ({ page }) => {
    await deskAt(page, width, height);
    const seen = await host(page).evaluate((element) => {
      const { chart } = window.__drawnCharts.findLast((one) => one.element === element);
      const time = chart.timeScale();
      const range = time.getVisibleLogicalRange();
      const bars = chart.panes()[0].getSeries().at(-1).data().length;
      return { plot: time.width(), from: range.from, to: range.to, bars, spacing: time.options().barSpacing };
    });
    const said = JSON.stringify(seen);
    const spacing = seen.plot / (seen.to - seen.from);
    expect(spacing, said).toBeGreaterThanOrEqual(6.9);
    expect(spacing, said).toBeLessThanOrEqual(7.5);
    expect(seen.to, said).toBeGreaterThanOrEqual(seen.bars - 1);
    expect(seen.from, said).toBeGreaterThan(0);
  });

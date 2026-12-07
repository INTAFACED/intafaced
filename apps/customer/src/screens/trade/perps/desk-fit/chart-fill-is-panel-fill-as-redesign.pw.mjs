import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 12921, set beside the redesign's own pictures (shots/ S01, S02, S03 at 1710x985): the chart's panel is filled
// with the same colour as every other panel, #141414 under the plot as beside it. The hand copy (clone/) filled it with
// the darker room colour, so our chart sat darker than the panels around it. What the chart paints under its plot (its
// panel, its body, the book's foot and the plot's own canvas) is the fill of a panel that is no chart.
const fillsOf = (page) =>
  page.evaluate(() => {
    const fill = (el) => (el ? getComputedStyle(el).backgroundColor : null);
    // The colour the chart library paints at the plot's top-left corner, as the screen shows it, in the browser's rgb().
    const plotOf = (chart) => {
      const canvas = [...chart.querySelectorAll('.tv-lightweight-charts canvas')].find((el) => el.width > 100 && el.height > 100);
      if (!canvas) return 'no plot';
      const copy = document.createElement('canvas');
      copy.width = copy.height = 1;
      const pen = copy.getContext('2d');
      pen.drawImage(canvas, 2, 2, 1, 1, 0, 0, 1, 1);
      const [r, g, b] = pen.getImageData(0, 0, 1, 1).data;
      return `rgb(${r}, ${g}, ${b})`;
    };
    const panels = [...document.querySelectorAll('.pd-panel')].filter((el) => el.getClientRects().length);
    const other = panels.find((el) => !el.classList.contains('chart-panel'));
    const charts = panels.filter((el) => el.classList.contains('chart-panel'));
    return {
      panel: fill(other),
      charts: charts.map((chart) => ({
        panel: fill(chart),
        body: fill(chart.querySelector('.chart-body')),
        foot: fill(chart.querySelector('.pdc-book-foot')),
        plot: plotOf(chart),
      })),
    };
  });

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  for (const preset of ['trade', 'options', 'scanner'])
    test(`desk at ${width}x${height}: the ${preset} layout's chart is filled as its other panels are, as S01, S02 and S03 fill it (#12921)`, async ({
      page,
    }) => {
      await openDesk(page, width, height);
      if (preset !== 'trade') {
        await page.getByTestId('perps-layout-add').first().click();
        await page.getByTestId(`perps-preset-${preset}`).first().click();
      }
      await expect(page.locator('.pd-panel.chart-panel .tv-lightweight-charts canvas').first()).toBeVisible();
      const fills = await fillsOf(page);
      const at = JSON.stringify(fills);
      expect(fills.panel, at).not.toBe('rgba(0, 0, 0, 0)');
      expect(fills.charts.length, at).toBeGreaterThan(0);
      for (const chart of fills.charts) {
        expect(chart.panel, at).toBe(fills.panel);
        expect(chart.body, at).toBe(fills.panel);
        if (chart.foot) expect(chart.foot, at).toBe(fills.panel);
        expect(chart.plot, at).toBe(fills.panel);
      }
    });

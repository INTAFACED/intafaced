import { openDesk, openTradeDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const fillsOf = (page) =>
  page.evaluate(() => {
    const fill = (el) => (el ? getComputedStyle(el).backgroundColor : null);
    const plotOf = (chart) => {
      const canvas = [...chart.querySelectorAll('.tv-lightweight-charts canvas')].find((el) => el.width > 100 && el.height > 100);
      if (!canvas) return 'no plot';
      const copy = document.createElement('canvas');
      copy.width = copy.height = 1;
      const pen = copy.getContext('2d');
      pen.drawImage(canvas, 2, 2, 1, 1, 0, 0, 1, 1);
      const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
      if (a === 0) return 'transparent';
      return `rgb(${r}, ${g}, ${b})`;
    };
    const panels = [...document.querySelectorAll('.pd-panel')].filter((el) => el.getClientRects().length);
    const other = panels.find((el) => !el.classList.contains('chart-panel'));
    const charts = panels.filter((el) => el.classList.contains('chart-panel'));
    const sample = document.createElement('i');
    document.querySelector('.pd-room').append(sample);
    sample.style.backgroundColor = 'var(--ds-summit-panel)';
    const surface = fill(sample);
    sample.style.backgroundColor = 'var(--ds-summit-chart)';
    const sticky = fill(sample);
    sample.remove();
    return {
      surface,
      sticky,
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
    test(`desk at ${width}x${height}: the ${preset} chart lets the shared panel show through the plot (#12921)`, async ({ page }) => {
      await openTradeDesk(page, width, height);
      if (preset !== 'trade') {
        await page.getByTestId('perps-layout-add').first().click();
        await page.getByTestId(`perps-preset-${preset}`).first().click();
      }
      await expect(page.locator('.pd-panel.chart-panel .tv-lightweight-charts canvas').first()).toBeVisible();
      const fills = await fillsOf(page);
      const at = JSON.stringify(fills);
      expect(fills.panel, at).not.toBe('rgba(0, 0, 0, 0)');
      expect(fills.panel, at).toBe(fills.surface);
      expect(fills.surface, at).toMatch(/^rgba\(/);
      expect(fills.sticky, at).toMatch(/^rgb\(/);
      expect(fills.charts.length, at).toBeGreaterThan(0);
      for (const chart of fills.charts) {
        expect(chart.panel, at).toBe(fills.panel);
        expect(chart.body, at).toBe('rgba(0, 0, 0, 0)');
        if (chart.foot) expect(chart.foot, at).toBe(fills.sticky);
        expect(chart.plot, at).toBe('transparent');
      }
    });

// Catches: the canvas or its wrapper painting a second, opaque surface over Summit. Panel styles alone miss the chart engine.
test('a fresh desktop opens Summit with its panel visible behind the candles and scales', async ({ page }) => {
  await openDesk(page, 1440, 900);
  await expect(page.getByRole('navigation', { name: 'Layouts' }).getByRole('button', { name: 'Summit', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  const chart = page.getByTestId('perps-chart');
  await expect(chart.locator('.tv-lightweight-charts canvas').first()).toBeVisible();
  const fills = await fillsOf(page);
  expect(fills.panel).not.toBe('rgba(0, 0, 0, 0)');
  expect(fills.charts).toHaveLength(1);
  expect(fills.charts[0]).toMatchObject({ panel: fills.panel, body: 'rgba(0, 0, 0, 0)', plot: 'transparent' });
  const axes = await chart
    .locator('.tv-lightweight-charts canvas')
    .evaluateAll((layers) =>
      layers
        .filter((el) => el.width > 10 && el.height > 10 && (el.width < 100 || el.height < 100))
        .map((el) => el.getContext('2d').getImageData(2, 2, 1, 1).data[3]),
    );
  expect(axes.length).toBeGreaterThanOrEqual(2);
  expect(axes.every((alpha) => alpha === 0)).toBe(true);
});

// Catches: a time such as 12:00 painted as :00 on the edge of a narrow pane.
test('four charts keep the first and last time labels inside each scale', async ({ page }) => {
  await page.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.fillText;
    const scales = new Map();
    window.timeEdges = () => [...scales].filter(([canvas]) => canvas.isConnected).map(([, space]) => space);
    CanvasRenderingContext2D.prototype.fillText = function (text, x, ...rest) {
      if (this.textAlign === 'center' && /^\d{1,2}:\d{2}$/.test(text) && this.canvas.closest('.tv-lightweight-charts')) {
        const half = this.measureText(text).width / 2;
        const width = this.canvas.width / this.getTransform().a;
        scales.set(this.canvas, Math.min(scales.get(this.canvas) ?? Infinity, x - half, width - x - half));
      }
      return draw.call(this, text, x, ...rest);
    };
  });
  await openDesk(page, 1440, 900, () => publishLiveFigures(page));
  await page.getByTestId('perps-layout-add').first().click();
  await page.getByTestId('perps-preset-charts-4').click();
  await expect.poll(() => page.evaluate(() => window.timeEdges().length)).toBe(4);
  const edges = await page.evaluate(() => window.timeEdges());
  expect(Math.min(...edges), JSON.stringify(edges)).toBeGreaterThanOrEqual(-1);
});

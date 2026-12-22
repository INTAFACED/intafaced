import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const readoutOf = (chart) =>
  chart.evaluate((root) => {
    const line = root.querySelector('.order-bar > .ohlc').getBoundingClientRect();
    return {
      position: getComputedStyle(root.querySelector('.order-bar')).position,
      figures: [...root.querySelectorAll('[data-testid="pc-legend"] > *')].map((el) => {
        const box = el.getBoundingClientRect();
        const { left } = box;
        const shown = Math.min(box.bottom, line.bottom) - Math.max(box.top, line.top) > 0.5;
        return {
          text: el.textContent,
          left,
          shown,
          whole:
            box.top >= line.top - 0.5 && box.bottom <= line.bottom + 0.5 && box.left >= line.left - 0.5 && box.right <= line.right + 0.5,
        };
      }),
    };
  });

for (const [width, height, keepsChange] of [
  [1280, 800, false],
  [1440, 900, true],
  [1710, 985, true],
]) {
  test(`desk at ${width}x${height}: the chart readout over the plot keeps open, high, low and close whole, then the candle's change`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    const chart = page.getByTestId('perps-chart');
    await expect(chart.getByTestId('pc-host')).toBeVisible();
    await expect(chart.getByTestId('pc-legend')).toBeVisible();

    if (process.env.PERPS_FIT_SHOTS) await chart.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/chart-readout-${width}.png` });

    const { position, figures } = await readoutOf(chart);
    const at = JSON.stringify(figures);
    expect(position, at).toBe('absolute');
    for (const one of figures.filter((figure) => figure.shown)) expect(one.whole, `${one.text} is cut: ${at}`).toBe(true);
    const shown = figures.filter((figure) => figure.shown).map((figure) => figure.text);
    for (const name of ['O', 'H', 'L', 'C'])
      expect(
        shown.some((text) => new RegExp(`^${name} ?[\\d,]`).test(text)),
        `${name}: ${at}`,
      ).toBe(true);
    if (keepsChange)
      expect(
        shown.some((text) => text.startsWith('Chg ')),
        at,
      ).toBe(true);
    const read = figures.filter((figure) => figure.shown).sort((a, b) => a.left - b.left);
    const wanted = ['O ', 'H ', 'L ', 'C ', 'Chg ', 'V ', ''].slice(0, read.length);
    expect(
      read.every(({ text }, i) => text.startsWith(wanted[i])),
      `open, high, low, close, change, volume, time: ${JSON.stringify(read)}`,
    ).toBe(true);
  });
}

// Catches: the order keys and the readout kept in a chart too narrow for them, over its first candles, or a chart left with an empty row where they were.
test('desk at 1024x768: a chart under 520 wide gives its candles the row of the order keys and the readout', async ({ page }) => {
  await openDesk(page, 1024, 768);
  const chart = page.getByTestId('perps-chart');
  await expect(chart.getByTestId('pc-host')).toBeVisible();
  const { wide, top, bodyTop } = await chart.evaluate((root) => ({
    wide: root.querySelector('.pdc-main').getBoundingClientRect().width,
    top: root.querySelector('[data-testid="pc-host"]').getBoundingClientRect().top,
    bodyTop: root.querySelector('.chart-header').getBoundingClientRect().bottom,
  }));
  expect(wide).toBeLessThan(520);
  await expect(chart.getByTestId('pc-legend')).toBeHidden();
  await expect(chart.getByTestId('perps-chart-long')).toBeHidden();
  expect(top - bodyTop).toBeLessThanOrEqual(1);
});

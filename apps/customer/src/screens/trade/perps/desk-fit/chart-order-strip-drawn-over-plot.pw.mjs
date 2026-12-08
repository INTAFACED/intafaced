import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 12921: the chart's order strip as the redesign's workspace picture (S01) measures it. It is drawn over the plot,
// so the plot starts at the head's rule: Long and Short 66 by 24, 4 apart, 8 under the rule and 9.5 in, 13px bold; the
// position mark 24 square, 8 after Short; the candle's readout at 13px, 16.5 after the mark; the Volume word and its
// 24px key under the strip. Only the strip's keys take a press: the plot under its readout still takes the pointer.
test('desk at 1710x985: the chart order strip is drawn over the plot as the redesign workspace picture measures it', async ({ page }) => {
  await openDesk(page, 1710, 985);
  const chart = page.getByTestId('perps-chart');
  await expect(chart.getByTestId('pc-host')).toBeVisible();
  await expect(chart.getByTestId('perps-chart-volume')).toBeVisible();
  await expect(chart.getByTestId('pc-legend')).toBeVisible();

  if (process.env.PERPS_FIT_SHOTS) await chart.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/chart-strip-1710.png` });

  const m = await chart.evaluate((root) => {
    const q = (id) => root.querySelector(`[data-testid="${id}"]`);
    const box = (el) => el.getBoundingClientRect();
    const css = (el) => getComputedStyle(el);
    const rule = box(root.querySelector('.chart-header')).bottom;
    const main = box(q('venue-chart'));
    const host = box(q('pc-host'));
    const [long, short, mark] = ['perps-chart-long', 'perps-chart-short', 'perps-chart-position'].map(q);
    const readout = root.querySelector('.order-bar > .ohlc');
    const legend = q('pc-legend');
    const volume = q('perps-chart-volume');
    const word = volume.querySelector('span');
    const fold = q('perps-chart-volume-fold');
    const r = box(legend);
    const under = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2);
    return {
      keys: [long, short].map((el) => ({
        top: box(el).top - rule,
        left: box(el).left,
        right: box(el).right,
        width: box(el).width,
        height: box(el).height,
        size: parseFloat(css(el).fontSize),
        weight: css(el).fontWeight,
      })),
      inset: box(long).left - main.left,
      mark: { left: box(mark).left, width: box(mark).width, height: box(mark).height },
      readout: { left: box(readout).left, size: parseFloat(css(readout).fontSize) },
      plotFromRule: host.top - rule,
      stripOverPlot: box(long).top >= host.top && box(short).bottom <= host.bottom,
      readoutLetsPointerThrough: Boolean(under) && q('pc-host').contains(under),
      wordUnderStrip: box(word).top - box(long).bottom,
      fold: [box(fold).width, box(fold).height],
    };
  });
  const at = JSON.stringify(m);
  const [long, short] = m.keys;
  for (const key of m.keys) {
    expect(key.top, at).toBeCloseTo(8, 0);
    expect(key.height, at).toBeCloseTo(24, 0);
    expect(key.width, at).toBeCloseTo(66, 0);
    expect(key.size, at).toBeCloseTo(13, 1);
    expect(key.weight, at).toBe('700');
  }
  expect(Math.abs(m.inset - 9.5), at).toBeLessThanOrEqual(1);
  expect(short.left - long.right, at).toBeCloseTo(4, 0);
  expect(m.mark.left - short.right, at).toBeCloseTo(8, 0);
  expect(m.mark.width, at).toBeCloseTo(24, 0);
  expect(m.mark.height, at).toBeCloseTo(24, 0);
  expect(Math.abs(m.readout.left - (m.mark.left + m.mark.width) - 16.5), at).toBeLessThanOrEqual(1);
  expect(m.readout.size, at).toBeCloseTo(13, 1);
  // The plot starts at the head's rule, and the strip lies on it.
  expect(Math.abs(m.plotFromRule), at).toBeLessThanOrEqual(1);
  expect(m.stripOverPlot, at).toBe(true);
  expect(m.readoutLetsPointerThrough, at).toBe(true);
  // The Volume word and its key stand clear under the strip.
  expect(m.wordUnderStrip, at).toBeGreaterThanOrEqual(8);
  expect(m.fold[0], at).toBeCloseTo(24, 0);
  expect(m.fold[1], at).toBeCloseTo(24, 0);
});

// A phone: the strip stands in its own rows above the plot, so its wrapped readout covers neither the plot, nor the Volume
// word and its key, nor the price axis.
test('desk at 390x844: the chart order strip stands above the plot, its readout clear of the Volume word', async ({ page }) => {
  await openDesk(page, 390, 844);
  const chart = page.getByTestId('perps-chart');
  await expect(chart.getByTestId('pc-host')).toBeVisible();
  await expect(chart.getByTestId('perps-chart-volume')).toBeVisible();
  await expect(chart.getByTestId('pc-legend')).toBeVisible();

  if (process.env.PERPS_FIT_SHOTS) await chart.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/chart-strip-390.png` });

  const m = await chart.evaluate((root) => {
    const box = (id) => root.querySelector(`[data-testid="${id}"]`).getBoundingClientRect();
    const legend = box('pc-legend');
    const strip = root.querySelector('.order-bar').getBoundingClientRect();
    return {
      position: getComputedStyle(root.querySelector('.order-bar')).position,
      legendBottom: legend.bottom,
      stripBottom: strip.bottom,
      plotTop: box('pc-host').top,
      volumeTop: box('perps-chart-volume').top,
    };
  });
  const at = JSON.stringify(m);
  expect(m.position, at).toBe('static');
  expect(m.legendBottom, at).toBeLessThanOrEqual(m.stripBottom + 0.5);
  expect(m.stripBottom, at).toBeLessThanOrEqual(m.plotTop + 0.5);
  expect(m.legendBottom, at).toBeLessThanOrEqual(m.volumeTop);
});

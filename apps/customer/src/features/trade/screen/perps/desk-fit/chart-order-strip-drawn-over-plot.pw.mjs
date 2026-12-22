import { openDesk, openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

test('desk at 1710x985: the chart order strip is drawn over the plot as the redesign workspace picture measures it', async ({ page }) => {
  await openTradeDesk(page, 1710, 985);
  await checkStrip(page);
});

// Catches: the Trade preset's wider spacing crowding Summit's candle figures. Both strips must pass clicks through to the plot.
test('Summit at 1710x985: the compact order strip keeps the candle readout clear of its keys', async ({ page }) => {
  await openDesk(page, 1710, 985);
  await checkStrip(page);
});

async function checkStrip(page) {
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
      mark: { left: box(mark).left, width: box(mark).width, height: box(mark).height, fill: css(mark).backgroundColor },
      drawnMark: { left: box(mark.querySelector('svg')).left, right: box(mark.querySelector('svg')).right },
      readout: { left: box(readout).left, size: parseFloat(css(readout).fontSize) },
      plotFromRule: host.top - rule,
      stripOverPlot: box(long).top >= host.top && box(short).bottom <= host.bottom,
      readoutLetsPointerThrough: Boolean(under) && q('pc-host').contains(under),
      wordUnderStrip: box(word).top - box(long).bottom,
      fold: [box(fold).width, box(fold).height],
      foldBesideWord: Math.abs(box(fold).top + box(fold).height / 2 - (box(word).top + box(word).height / 2)),
    };
  });
  const at = JSON.stringify(m);
  const [long, short] = m.keys;
  for (const key of m.keys) {
    expect(key.top, at).toBeCloseTo(6, 0);
    expect(key.height, at).toBeCloseTo(24, 0);
    expect(key.width, at).toBeGreaterThanOrEqual(44);
    expect(key.width, at).toBeLessThanOrEqual(52);
    expect(key.size, at).toBeCloseTo(12, 1);
    expect(key.weight, at).toBe('540');
  }
  expect(Math.abs(m.inset - 10), at).toBeLessThanOrEqual(1);
  expect(short.left - long.right, at).toBeCloseTo(8, 0);
  expect(m.mark.left, at).toBeGreaterThanOrEqual(short.right);
  expect(Math.abs(m.drawnMark.left - short.right - 8), at).toBeLessThanOrEqual(1);
  expect(m.mark.fill, at).toBe('rgba(0, 0, 0, 0)');
  expect(m.mark.width, at).toBeCloseTo(24, 0);
  expect(m.mark.height, at).toBeCloseTo(24, 0);
  expect(m.readout.left, at).toBeGreaterThanOrEqual(m.mark.left + m.mark.width);
  expect(Math.abs(m.readout.left - m.drawnMark.right - 8), at).toBeLessThanOrEqual(1);
  expect(m.readout.size, at).toBeCloseTo(11, 1);
  expect(Math.abs(m.plotFromRule), at).toBeLessThanOrEqual(1);
  expect(m.stripOverPlot, at).toBe(true);
  expect(m.readoutLetsPointerThrough, at).toBe(true);
  expect(m.wordUnderStrip, at).toBeGreaterThanOrEqual(8);
  expect(m.fold[0], at).toBeCloseTo(24, 0);
  expect(m.fold[1], at).toBeCloseTo(24, 0);
  expect(m.foldBesideWord, at).toBeLessThanOrEqual(2);
}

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

import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13769: the chart's and the account panel's keys measure as the redesign's own code draws them, at its 1710x985:
// height and width in px, the words' size and weight, the padding at each end, the corners and whether the key moves.
const measure = (locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    const px = (v) => (/^-?[\d.]+px$/.test(v) ? `${Math.round(Number.parseFloat(v))}px` : v);
    return {
      height: Math.round(r.height),
      width: Math.round(r.width),
      font: `${px(s.fontSize)} ${s.fontWeight}`,
      padding: `${px(s.paddingLeft)} ${px(s.paddingRight)}`,
      corners: px(s.borderTopLeftRadius),
      motion: s.transitionDuration.split(',').some((d) => Number.parseFloat(d) > 0) ? 'moves' : 'still',
    };
  });

test('desk at 1710x985: the chart and account keys take the redesign size, type, corners and motion (issue 13769)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  const chart = page.getByTestId('perps-chart');
  const key24 = { height: 24, font: '13px 700', padding: '8px 8px', corners: '4px' };

  expect(await measure(page.locator('.account-head .deposit'))).toMatchObject({ ...key24, motion: 'still' });
  expect(await measure(chart.locator('.chart-header .chart-symbol'))).toMatchObject({ height: 43, padding: '8px 12px', corners: '4px' });
  expect(await measure(chart.getByTestId('perps-chart-long'))).toMatchObject(key24);
  expect(await measure(chart.getByTestId('perps-chart-short'))).toMatchObject(key24);
  for (const id of ['perps-chart-position', 'perps-chart-workbench', 'perps-chart-volume-fold'])
    expect(await measure(chart.getByTestId(id)), id).toMatchObject({ corners: '4px' });

  // The footer: the ranges 32 tall with 4px ends; the interval a 32 square key beside the chosen interval's words;
  // Auto-scale a 36-wide lock key.
  expect(await measure(chart.locator('.chart-footer .tf').first())).toMatchObject({ height: 32, padding: '4px 4px', corners: '4px' });
  expect(await measure(chart.getByTestId('perps-chart-interval'))).toMatchObject({
    height: 32,
    width: 32,
    padding: '4px 4px',
    corners: '4px',
  });
  const chosen = (await chart.getByTestId('perps-chart-interval').textContent()).trim();
  expect(chosen).toMatch(/^\d+[mhdw]$/i);
  await expect(chart.locator('.chart-footer .interval-now')).toHaveText(chosen);
  expect(await measure(chart.getByTestId('perps-chart-autoscale'))).toMatchObject({ width: 36, corners: '4px' });

  // The account panel's ranges: 13px bold, 8px ends, 4px corners, still; the chosen one differs by its fill alone.
  const ranges = page.locator('.account-timeframes button');
  await expect(ranges.first()).toBeVisible();
  for (const range of await ranges.all())
    expect(await measure(range)).toMatchObject({ font: '13px 700', padding: '8px 8px', corners: '4px', motion: 'still' });
  const looks = await ranges.evaluateAll((all) =>
    all.map((el) => ({
      on: el.getAttribute('aria-pressed') === 'true',
      fill: getComputedStyle(el).backgroundColor,
      text: getComputedStyle(el).color,
    })),
  );
  const [on, off] = [looks.find((l) => l.on), looks.find((l) => !l.on)];
  expect(on && off, JSON.stringify(looks)).toBeTruthy();
  expect(on.text).toBe(off.text);
  expect(on.fill).not.toBe(off.fill);
});

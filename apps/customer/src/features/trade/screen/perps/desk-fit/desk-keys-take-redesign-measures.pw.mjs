import { openDesk, openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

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
  await openTradeDesk(page, 1710, 985);
  await checkControls(page);
});

// Catches: the taller Trade symbol field spilling out of Summit's header while the rest of the controls still fit.
test('Summit at 1710x985: the symbol field fits the compact header and the desk controls keep their targets', async ({ page }) => {
  await openDesk(page, 1710, 985);
  await checkControls(page);
});

async function checkControls(page) {
  const chart = page.getByTestId('perps-chart');
  const key24 = { height: 24, font: '13px 700', padding: '8px 8px', corners: '4px' };

  expect(await measure(page.locator('.account-head .deposit'))).toMatchObject({
    ...key24,
    font: '12px 530',
    padding: '7px 7px',
    motion: 'still',
  });
  expect(await measure(chart.locator('.chart-header .chart-symbol'))).toMatchObject({
    height: 32,
    padding: '8px 0px',
    corners: '4px',
  });
  expect(await measure(chart.getByTestId('perps-chart-long'))).toMatchObject({ ...key24, font: '12px 540' });
  expect(await measure(chart.getByTestId('perps-chart-short'))).toMatchObject({ ...key24, font: '12px 540' });
  for (const id of ['perps-chart-position', 'perps-chart-workbench', 'perps-chart-volume-fold'])
    expect(await measure(chart.getByTestId(id)), id).toMatchObject({ corners: '4px' });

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

  const ranges = page.locator('[data-type="account"] [data-lit-segmented="ranges"] button');
  await expect(ranges.first()).toBeVisible();
  for (const range of await ranges.all()) {
    const font = (await range.getAttribute('aria-pressed')) === 'true' ? '11px 600' : '11px 540';
    expect(await measure(range)).toMatchObject({ height: 24, font, padding: '8px 8px', corners: '3px', motion: 'still' });
  }
  const looks = await ranges.evaluateAll((all) =>
    all.map((el) => ({
      on: el.getAttribute('aria-pressed') === 'true',
      fill: getComputedStyle(el).backgroundColor,
      text: getComputedStyle(el).color,
    })),
  );
  const [on, off] = [looks.find((l) => l.on), looks.find((l) => !l.on)];
  expect(on && off, JSON.stringify(looks)).toBeTruthy();
  expect(on.text).not.toBe(off.text);
  expect(on.fill).not.toBe(off.fill);
}

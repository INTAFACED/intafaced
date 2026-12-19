import { deskRoles, openOwnDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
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

test('desk at 1710x985: the chart and account keys take the desk’s size, type, corners and motion (issue 13769)', async ({ page }) => {
  await openOwnDesk(page, 1710, 985);
  const roles = await deskRoles(page);
  const chart = page.getByTestId('perps-chart');
  const { control, corner, pad } = roles;
  const key = { height: control, font: `${roles.label} ${roles.strong}`, padding: '8px 8px', corners: `${corner}px` };

  expect(await measure(page.locator('.account-head .deposit'))).toMatchObject({
    ...key,
    font: `${roles.label} ${roles.key}`,
    padding: `${pad}px ${pad}px`,
    motion: 'still',
  });
  expect(await measure(chart.locator('.chart-header .chart-symbol'))).toMatchObject({ height: control, corners: `${corner}px` });
  expect(await measure(chart.getByTestId('perps-chart-long'))).toMatchObject(key);
  expect(await measure(chart.getByTestId('perps-chart-short'))).toMatchObject(key);
  for (const id of ['perps-chart-position', 'perps-chart-workbench', 'perps-chart-volume-fold'])
    expect(await measure(chart.getByTestId(id)), id).toMatchObject({ corners: '4px' });

  expect(await measure(chart.locator('.chart-footer .tf').first())).toMatchObject({
    height: control,
    padding: '4px 4px',
    corners: `${corner}px`,
  });
  expect(await measure(chart.getByTestId('perps-chart-interval'))).toMatchObject({
    height: control,
    padding: '4px 4px',
    corners: '4px',
  });
  const chosen = (await chart.getByTestId('perps-chart-interval').textContent()).trim();
  expect(chosen).toMatch(/^\d+[mhdw]$/i);
  await expect(chart.locator('.chart-footer .interval-now')).toHaveText(chosen);
  expect(await measure(chart.getByTestId('perps-chart-autoscale'))).toMatchObject({ width: 36, corners: '4px' });

  const ranges = page.locator('.account-timeframes button');
  await expect(ranges.first()).toBeVisible();
  for (const range of await ranges.all())
    expect(await measure(range)).toMatchObject({ font: `${roles.label} ${roles.key}`, padding: '8px 8px', motion: 'still' });
  const looks = await ranges.evaluateAll((all) =>
    all.map((el) => ({
      on: el.getAttribute('aria-pressed') === 'true',
      fill: getComputedStyle(el).backgroundColor,
      text: getComputedStyle(el).color,
    })),
  );
  const [on, off] = [looks.find((l) => l.on), looks.find((l) => !l.on)];
  expect(on && off, JSON.stringify(looks)).toBeTruthy();
  expect(on.text, 'the range in use is the brighter one').not.toBe(off.text);
  expect(on.fill).not.toBe(off.fill);
});

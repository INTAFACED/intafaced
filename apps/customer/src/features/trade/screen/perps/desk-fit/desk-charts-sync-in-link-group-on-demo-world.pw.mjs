import { expect, test } from '@playwright/test';
import { crosshairsSet, spyOnCharts } from '../testing/chart-drawn.test-util.mjs';
import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const groupOf = async (panel) =>
  (
    await panel
      .getByRole('img', { name: /^Link group \d, on / })
      .first()
      .getAttribute('aria-label')
  ).match(/^Link group (\d)/)[1];
const COLOUR = { 1: 'green', 2: 'blue', 3: 'amber', 4: 'red' };

const intervalOf = (chart) => expect(chart.getByTestId('perps-chart-interval'));

async function setSync(page, chart, testId, part, on) {
  await chart.getByRole('button', { name: 'Panel menu' }).click();
  const item = page.getByTestId(`${testId}-sync-${part}`);
  if ((await item.getAttribute('aria-checked')) !== String(on)) await item.click();
  await expect(item).toHaveAttribute('aria-checked', String(on));
  await page.keyboard.press('Escape');
}

async function hover(page, host, from = 0.1) {
  const box = await host.boundingBox();
  for (let f = from; f < 0.95; f += 0.05) {
    await page.mouse.move(box.x + box.width * f, box.y + box.height / 2);
    const at = await host.getAttribute('data-crosshair');
    if (at) return at;
  }
  throw new Error('no bar under the pointer anywhere across the chart');
}

for (const [width, height, feedback] of [
  [390, 844],
  [1440, 900],
  // Catches: the beta form left the first plot out of reach after changing interval in Two charts.
  [390, 844, true],
]) {
  test(`desk at ${width}x${height}${feedback ? ' with beta feedback' : ''}: two charts in one link group follow each other's interval, crosshair and dates once synced, and not before`, async ({
    page,
  }) => {
    if (feedback)
      await page.addInitScript(() => {
        window.__BETA_VOLT_ROOMS__ = [];
      });
    await spyOnCharts(page);
    await openDesk(page, width, height);
    if (feedback) await expect(page.getByTestId('beta-move-question')).toBeVisible();
    const layouts = page.getByTestId('perps-layouts');
    await layouts.getByRole('button', { name: 'Two charts', exact: true }).click();
    await expect(layouts.locator('[aria-current="true"]')).toHaveText('Two charts');
    if (width < 800) await showPart(page, 'Chart');
    const one = page.getByTestId('perps-chart');
    const two = page.getByTestId('perps-chart-2');
    const hostOne = one.getByTestId('pc-host');
    const hostTwo = two.getByTestId('pc-host');

    const group = await groupOf(one);
    expect(await groupOf(two)).not.toBe(group);
    await two.getByRole('button', { name: 'Panel menu' }).click();
    await page.getByTestId(`perps-chart-2-link-${COLOUR[group]}`).click();
    await expect.poll(() => groupOf(two)).toBe(group);
    await expect(two.locator('input.chart-symbol')).toHaveValue(await one.locator('input.chart-symbol').inputValue());
    await expect(hostOne.locator('canvas').first()).toBeAttached();
    await expect(hostTwo.locator('canvas').first()).toBeAttached();

    await intervalOf(two).toHaveAccessibleName(/Interval: 5m\./);
    await one.getByTestId('perps-chart-interval').click();
    await page.getByTestId('perps-chart-interval-1h').click();
    await intervalOf(one).toHaveAccessibleName(/Interval: 1h\./);
    await intervalOf(two).toHaveAccessibleName(/Interval: 5m\./);
    const unsynced = await hover(page, hostOne);
    expect((await crosshairsSet(hostTwo)).map(({ time }) => String(time))).not.toContain(unsynced);
    await expect(hostTwo).not.toHaveAttribute('data-crosshair', unsynced);

    for (const part of ['interval', 'crosshair', 'range']) await setSync(page, one, 'perps-chart', part, true);
    await two.getByRole('button', { name: 'Panel menu' }).click();
    for (const part of ['interval', 'crosshair', 'range'])
      await expect(page.getByTestId(`perps-chart-2-sync-${part}`)).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');

    await one.getByTestId('perps-chart-interval').click();
    await page.getByTestId('perps-chart-interval-4h').click();
    await intervalOf(one).toHaveAccessibleName(/Interval: 4h\./);
    await intervalOf(two).toHaveAccessibleName(/Interval: 4h\./);
    await expect(hostTwo.locator('canvas').first()).toBeAttached();

    await page.mouse.move(0, 0);
    const at = await hover(page, hostOne);
    await expect(hostTwo).toHaveAttribute('data-crosshair', at);
    await expect.poll(async () => (await crosshairsSet(hostTwo)).map(({ time }) => String(time))).toContain(at);

    const before = await hostOne.getAttribute('data-range');
    const box = await hostOne.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -400);
    await expect
      .poll(async () => {
        const [first, second] = await Promise.all([hostOne.getAttribute('data-range'), hostTwo.getAttribute('data-range')]);
        return first !== null && first !== before && second === first;
      })
      .toBe(true);

    await page.mouse.move(0, 0);
    await setSync(page, two, 'perps-chart-2', 'crosshair', false);
    const told = (await crosshairsSet(hostTwo)).length;
    const later = await hover(page, hostOne, 0.5);
    await expect(hostOne).toHaveAttribute('data-crosshair', later);
    await expect(hostTwo).not.toHaveAttribute('data-crosshair', later);
    expect((await crosshairsSet(hostTwo)).length).toBe(told);
  });
}

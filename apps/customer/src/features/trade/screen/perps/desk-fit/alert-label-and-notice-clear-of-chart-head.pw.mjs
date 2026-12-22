import { boxOf, openDesk, routeDeskAlerts, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const shot = (page, name) =>
  process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` }) : undefined;
const lies = (one, over) => one.left < over.right && over.left < one.right && one.top < over.bottom && over.top < one.bottom;

// Catches: an alert's label cut by the chart's top or drawn over the Long and Short keys, and a notice drawn over the
// chart's head or still naming the old price while the line is carried; each part is right by itself, only the page shows it.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
]) {
  test(`desk at ${width}x${height}: near the chart's top an alert's label and its notice stay clear of the keys there, and a carry closes the notice`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => routeDeskAlerts(page));
    const chart = page.getByTestId('perps-chart').first();
    const plot = chart.getByTestId('pc-host');
    await expect(plot.locator('canvas').first()).toBeVisible();
    const box = await boxOf(plot);
    const at = { x: box.left + box.width * 0.5, y: box.top + 8 };
    const bars = async () => [await boxOf(chart.locator('.chart-header')), await boxOf(chart.locator('.order-bar'))];
    const [, keys] = await bars();
    const level = keys.bottom + 3;
    await page.mouse.move(at.x, level, { steps: 4 });
    const bell = page.getByTestId('perps-alert-at-pointer').first();
    await expect(bell).toBeVisible();
    const spot = await boxOf(bell);
    await page.mouse.move(spot.left + spot.width / 2, level, { steps: 8 });
    await bell.click();
    const dialog = page.getByRole('dialog', { name: 'Add price alert' });
    const price = await dialog.getByRole('textbox', { name: 'Target price' }).inputValue();
    await dialog.getByRole('button', { name: 'Save alert' }).click();
    await expect(dialog).toHaveCount(0);

    const label = page.getByTestId('chart-alert-line').first();
    await expect(label).toHaveAttribute('data-price', price);
    const clearOfTop = async (where) => {
      const own = await boxOf(label);
      for (const bar of await bars())
        expect(lies(own, bar), `${where}: the label ${JSON.stringify(own)} on ${JSON.stringify(bar)}`).toBe(false);
      for (const legend of await chart.locator('.volume-line').all())
        expect(lies(own, await boxOf(legend)), `${where}: the label on the volume's words`).toBe(false);
      const body = await boxOf(plot);
      expect(own.top, `${where}: whole inside the chart`).toBeGreaterThanOrEqual(body.top);
      expect(own.bottom, `${where}: whole inside the chart`).toBeLessThanOrEqual(body.bottom);
      const covered = await label.evaluate((el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return [top + 2, bottom - 2].flatMap((y) => {
          const over = document.elementFromPoint((left + right) / 2, y);
          return el.contains(over)
            ? []
            : [`${over?.tagName}.${over?.getAttribute('class')} at ${y} in ${over?.closest('[data-testid]')?.outerHTML.slice(0, 200)}`];
        });
      });
      expect(covered, `${where}: nothing lies on the label`).toEqual([]);
    };
    await shot(page, `alert-set-near-top-${width}`);
    await clearOfTop('set');

    const notice = page.locator('[data-slot="toast"]').filter({ hasText: 'Alert' });
    await expect(notice).toHaveCount(1);
    await expect(notice).toBeVisible();
    const said = await boxOf(notice);
    for (const bar of await bars()) expect(lies(said, bar), `the notice ${JSON.stringify(said)} on ${JSON.stringify(bar)}`).toBe(false);
    await shot(page, `alert-near-top-${width}`);

    await page.mouse.move(at.x, level, { steps: 3 });
    await expect(page.locator('[data-alert-line]')).toHaveCount(1);
    await page.mouse.down();
    await expect(notice).toHaveCount(0);
    await page.mouse.move(at.x, level + 80, { steps: 6 });
    await expect(label).not.toHaveAttribute('data-price', price);
    await shot(page, `alert-carried-no-notice-${width}`);
    await page.mouse.move(at.x, keys.bottom - 6, { steps: 6 });
    await clearOfTop('carried up');
    await page.mouse.up();
  });
}

// Catches: the price's edge bright at all times, so it and the field in use both look chosen; the fields' own checks press one.
test('desk at 1440x900: only the field in use has a bright edge, and a fired alert names the price it watched', async ({ page }) => {
  let store;
  await openDesk(page, 1440, 900, async () => {
    store = await routeDeskAlerts(page);
  });
  await page.getByTestId('perps-chart').first().getByRole('button', { name: 'Set an alert at the last price' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add price alert' });
  const typed = dialog.getByRole('textbox', { name: 'Target price' });
  const edge = () => dialog.locator(".pda-price > [data-part='box']").evaluate((el) => getComputedStyle(el).borderTopColor);
  await typed.fill('61000');
  const bright = await edge();
  await dialog.getByRole('combobox', { name: 'Price watched' }).selectOption('bid');
  await dialog.getByRole('textbox', { name: 'Note' }).fill('Sell half here');
  await shot(page, 'alert-form-one-field-1440');
  expect(await edge()).not.toBe(bright);
  expect(await edge()).toBe('rgba(0, 0, 0, 0)');
  await dialog.getByRole('button', { name: 'Save alert' }).click();
  await expect(dialog).toHaveCount(0);
  store.fire(store.items[0].id, '61000.5', new Date(DEMO_NOW - 5 * 60_000).toISOString());
  await page.reload();
  await page.getByTestId('perps-alerts-bell').click();
  const panel = page.getByRole('dialog', { name: 'Alerts' });
  await expect(panel.getByTestId('perps-alert-fired')).toContainText('At or above 61,000 (best bid 61,000.5)');
  await shot(page, 'alert-fired-activity-1440');
  await panel.getByRole('tab', { name: 'Manage' }).click();
  await expect(panel.getByTestId('perps-alert-last-fired')).toContainText('(best bid 61,000.5)');
  await shot(page, 'alert-fired-manage-1440');
});

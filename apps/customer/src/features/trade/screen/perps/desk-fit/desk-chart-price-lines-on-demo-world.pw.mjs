import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: a price line from the drawing menu draws at its exact price, an off-tick one is refused`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    const chart = page.getByTestId('perps-chart');
    const drawn = async () =>
      ((await chart.locator('[data-drawn-price-lines]').getAttribute('data-drawn-price-lines')) ?? '')
        .split('\n')
        .filter(Boolean)
        .map((row) => ({ price: row.split('|')[0], title: row.split('|').slice(1).join('|') }));
    const openLines = async () => {
      await chart.getByTestId('perps-chart-drawings').click();
      const fly = chart.getByTestId('perps-fly-drawings');
      await expect(fly).toBeVisible();
      await fly.getByRole('button', { name: 'Price line', exact: true }).click();
      return fly;
    };

    const fly = await openLines();
    const form = fly.getByRole('form', { name: 'Add a price line' });
    await form.getByLabel('Price', { exact: true }).fill('60000.000000000005');
    await form.getByRole('button', { name: 'Add line' }).click();
    const refusal = fly.getByRole('status').filter({ hasText: 'whole multiple of the tick size' });
    await expect(refusal).toBeVisible();
    const tick = /tick size (\d+(?:\.\d+)?)/.exec((await refusal.textContent()) ?? '')?.[1];
    expect(tick).toMatch(/^\d+(\.\d+)?$/);
    await expect(chart.getByTestId('perps-price-lines')).toHaveCount(0);
    expect((await drawn()).filter((line) => line.title === 'Support')).toEqual([]);

    const places = (tick.split('.')[1] ?? '').length;
    const units = (v) => BigInt(v.split('.')[0] + (v.split('.')[1] ?? '').padEnd(places, '0'));
    const level = places === 0 ? '60000' : `60000.${'0'.repeat(places)}`;
    expect(units(level) % units(tick)).toBe(0n);
    await form.getByLabel('Price', { exact: true }).fill(level);
    await form.getByLabel('Label (optional)').fill('Support');
    await form.getByRole('button', { name: 'Add line' }).click();
    await expect(fly.getByRole('list', { name: 'Price lines' })).toContainText(`Support at ${level}`);
    await expect(refusal).toHaveCount(0);
    await expect
      .poll(async () => (await drawn()).filter((line) => line.title === 'Support'))
      .toEqual([{ price: String(Number(level)), title: 'Support' }]);

    await page.reload();
    await expect(chart.getByTestId('perps-price-lines')).toContainText(`Support at ${level}`);
    await expect.poll(async () => (await drawn()).filter((line) => line.title === 'Support')).toHaveLength(1);

    const again = await openLines();
    await again.getByRole('button', { name: `Remove the line at ${level}` }).click();
    await expect(chart.getByTestId('perps-price-lines')).toHaveCount(0);
    await expect.poll(async () => (await drawn()).filter((line) => line.title === 'Support')).toEqual([]);
  });
}

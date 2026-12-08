import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// Issue 13043 (J-charts-desk-03 #8 moving onto the desk): the desk's chart adds a price line the way the Charts room does.
// From the drawing menu a person types a level and a label; an off-tick price is refused by name and draws nothing; a
// price on the tick grid draws one labelled line at exactly that price on the chart's canvas, kept for this market on this
// device across a reload, and removed from the chart at once. At a phone and at a laptop.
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
    // A price finer than any tick is refused, and the refusal names the market's tick size.
    await form.getByLabel('Price', { exact: true }).fill('60000.000000000005');
    await form.getByRole('button', { name: 'Add line' }).click();
    const refusal = fly.getByRole('status').filter({ hasText: 'whole multiple of the tick size' });
    await expect(refusal).toBeVisible();
    const tick = /tick size (\d+(?:\.\d+)?)/.exec((await refusal.textContent()) ?? '')?.[1];
    expect(tick).toMatch(/^\d+(\.\d+)?$/);
    await expect(chart.getByTestId('perps-price-lines')).toHaveCount(0);
    expect((await drawn()).filter((line) => line.title === 'Support')).toEqual([]);

    // A level on that tick grid, near the demo world's BTC price.
    const places = (tick.split('.')[1] ?? '').length;
    const units = (v) => BigInt(v.split('.')[0] + (v.split('.')[1] ?? '').padEnd(places, '0'));
    const level = places === 0 ? '60000' : `60000.${'0'.repeat(places)}`;
    expect(units(level) % units(tick)).toBe(0n);
    await form.getByLabel('Price', { exact: true }).fill(level);
    await form.getByLabel('Label (optional)').fill('Support');
    await form.getByRole('button', { name: 'Add line' }).click();
    await expect(fly.getByRole('list', { name: 'Price lines' })).toContainText(`Support at ${level}`);
    await expect(refusal).toHaveCount(0);
    // The library drew exactly one line titled Support, at exactly that price.
    await expect
      .poll(async () => (await drawn()).filter((line) => line.title === 'Support'))
      .toEqual([{ price: String(Number(level)), title: 'Support' }]);

    // Kept for this market on this device: after a reload the chart draws it again before any menu opens.
    await page.reload();
    await expect(chart.getByTestId('perps-price-lines')).toContainText(`Support at ${level}`);
    await expect.poll(async () => (await drawn()).filter((line) => line.title === 'Support')).toHaveLength(1);

    // Removing it takes it off the chart.
    const again = await openLines();
    await again.getByRole('button', { name: `Remove the line at ${level}` }).click();
    await expect(chart.getByTestId('perps-price-lines')).toHaveCount(0);
    await expect.poll(async () => (await drawn()).filter((line) => line.title === 'Support')).toEqual([]);
  });
}

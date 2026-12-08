import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';
import { connectDeskWallet, openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

// Issue 13043 (`/charts/:symbol` forwards to the desk's Chart focus layout), J-charts-desk-01 #8: the old address told a
// person by name when it asked for an interval the feed does not offer (`/charts/BTC-PERP?interval=3d`, with the typed
// code trade.datafeed.interval_unsupported). The desk's address does too: `?open=chart&interval=3d` opens Chart focus on
// the market, its chart stays at its own interval and says so, and the interval menu has no 3d. At a phone and a laptop.

for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  const phone = width < 600;
  test(`desk at ${width}x${height}: ?open=chart&interval=3d is refused by name and the chart stays at its interval`, async ({ page }) => {
    test.setTimeout(120_000);
    await openDesk(page, width, height);
    const chart = page.getByTestId('perps-chart');
    // The desk's own address names no interval: no refusal.
    await expect(chart.locator('[data-code="trade.datafeed.interval_unsupported"]')).toHaveCount(0);

    await page.goto('/trade/futures?symbol=BTC-PERP&open=chart&interval=3d');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await expect(page.getByTestId('perps-layouts').locator('.tab-main', { hasText: 'Chart focus' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(chart.getByRole('button', { name: 'Link group 1, on BTC-PERP' })).toHaveCount(1);
    if (phone) await showPart(page, 'Chart');
    const host = chart.getByTestId('pc-host');
    await expect.poll(async () => Number(await host.getAttribute('data-bars'))).toBeGreaterThan(1);

    const shown = ((await chart.getByTestId('perps-chart-interval').textContent()) ?? '').trim();
    expect(shown).not.toBe('3d');
    const note = chart.locator('[data-code="trade.datafeed.interval_unsupported"]');
    await expect(note).toHaveCount(1);
    await expect(note).toHaveText(`This chart doesn’t offer the 3d interval Pick one of the intervals above. The chart stays at ${shown}.`);
    await expect(note).toBeVisible();
    const box = await note.boundingBox();
    expect(box, 'the refusal is drawn').not.toBeNull();
    expect(box.x + box.width, 'the refusal ends inside the window').toBeLessThanOrEqual(width + 0.5);
    // It stands clear of the strip of Long and Short over the chart, never under its keys.
    const strip = await chart.getByTestId('perps-chart-long').boundingBox();
    expect(box.y, 'the refusal starts below the Long key').toBeGreaterThanOrEqual(strip.y + strip.height - 0.5);

    // The interval is not offered: the menu lists the chart's intervals, and no 3d.
    await chart.getByTestId('perps-chart-interval').click();
    await expect(page.getByTestId(`perps-chart-interval-${shown.toLowerCase()}`)).toBeVisible();
    await expect(page.getByTestId('perps-chart-interval-3d')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // An interval the feed serves, on the same address, is no longer refused.
    await page.goto('/trade/futures?symbol=BTC-PERP&open=chart&interval=1h');
    await connectDeskWallet(page);
    if (phone) await showPart(page, 'Chart');
    await expect(chart.getByTestId('perps-chart-interval')).toContainText('1h');
    await expect(note).toHaveCount(0);
  });
}

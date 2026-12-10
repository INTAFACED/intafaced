import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';
import { connectDeskWallet, openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

// Issue 13043 (`/charts/:symbol` forwards to the desk's Chart focus layout): the old address named its chart's interval
// (`/charts/XRPY-PERP?interval=1m`, where the journal's Leave replay went, J-charts-desk-20 #4). The desk's address takes
// it too: `?open=chart&interval=1h` opens Chart focus on the market with its chart reading 1 hour candles, and a reload
// keeps it there. At a phone and at a laptop.

const HOUR_MS = 3_600_000;

for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  const phone = width < 600;
  test(`desk at ${width}x${height}: ?open=chart&interval=1h opens Chart focus on the market at 1 hour candles`, async ({ page }) => {
    test.setTimeout(120_000);
    await openDesk(page, width, height);
    const tabs = page.getByTestId('perps-layouts');
    const focusTab = tabs.locator('.tab-main', { hasText: 'Chart focus' });
    const chart = page.getByTestId('perps-chart');
    await expect(chart.getByTestId('perps-chart-interval')).not.toContainText('1h');

    const opened = async () => {
      await connectDeskWallet(page);
      await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
      await expect(focusTab).toHaveAttribute('aria-current', 'true');
      const url = new URL(page.url());
      expect(url.pathname).toBe('/trade/futures');
      expect(url.searchParams.get('open')).toBe('chart');
      expect(url.searchParams.get('interval')).toBe('1h');
      await expect(chart.getByRole('button', { name: 'Link group 1, on BTC-PERP' })).toHaveCount(1);
      if (phone) await showPart(page, 'Chart');
      await expect(chart.getByTestId('perps-chart-interval')).toContainText('1h');
      const host = chart.getByTestId('pc-host');
      await expect(host.locator('canvas').first()).toBeAttached();
      await expect.poll(async () => Number(await host.getAttribute('data-bars'))).toBeGreaterThan(1);
      // The candles drawn are an hour apart: each opens on the hour, and the first and last span whole hours.
      const first = Number(await host.getAttribute('data-first'));
      const last = Number(await host.getAttribute('data-last'));
      const bars = Number(await host.getAttribute('data-bars'));
      expect(first % HOUR_MS, 'the first candle opens on the hour').toBe(0);
      expect(last % HOUR_MS, 'the last candle opens on the hour').toBe(0);
      expect(last - first, 'the candles span at least an hour each').toBeGreaterThanOrEqual((bars - 1) * HOUR_MS);
      const box = await host.boundingBox();
      expect(box, 'the chart is drawn').not.toBeNull();
      expect(box.x + box.width, 'the chart ends inside the window').toBeLessThanOrEqual(width + 0.5);
    };

    // The address `chartFocusHref('BTC-PERP', 'perpetual', '1h')` makes (places.ts).
    await page.goto('/trade/futures?symbol=BTC-PERP&open=chart&interval=1h');
    await opened();
    await page.reload();
    await opened();
  });
}

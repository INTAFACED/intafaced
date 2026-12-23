import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, publishLiveFigures, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

test('Summit at 1280: account history recovers in place and a compact position keeps its drag target', async ({ page }) => {
  let ready = false;
  let held = Promise.resolve();
  await openDesk(page, 1280, 800, async () => {
    await publishLiveFigures(page);
    await routeChartMarkets(page, { more: true });
    await page.route('**/api/v1/venue/account-history?*', async (route) => {
      const range = new URL(route.request().url()).searchParams.get('range');
      await held;
      if (!ready || range !== 'day') return route.fulfill({ status: 503, json: { code: 'offline', message: 'No fixture' } });
      const asOf = new Date(DEMO_NOW).toISOString();
      const start = asOf.slice(0, 10) + 'T00:00:00.000Z';
      const series = (first, last) => ({
        known: true,
        value: [
          { at: start, value: first },
          { at: asOf, value: last },
        ],
      });
      return route.fulfill({
        json: {
          venueId: 'test',
          asOf,
          test: true,
          value: { range, asset: 'USDC-PERP', accountValue: series('25455.42', '25443.42'), pnl: series('12', '0') },
        },
      });
    });
  });
  const account = page.getByTestId('perps-account');
  const retry = account.getByRole('button', { name: 'Try again' });
  await expect(retry).toHaveCount(1);
  await expect(account).not.toContainText('No fixture');
  await expect(account.getByTestId('perps-account-today')).toContainText('unavailable');
  const risk = account.getByTestId('venue-risk-strip');
  await expect(risk.getByTestId('venue-risk-open')).toContainText('USDC');
  await expect(risk.locator('summary')).toContainText('without stops');
  const row = risk.getByTestId('venue-risk-open');
  expect(await row.evaluate((e) => e.clientHeight <= parseFloat(getComputedStyle(e).lineHeight) + 1)).toBe(true);
  await risk.locator('summary').click();
  await expect(risk.getByTestId('venue-risk-no-stop')).toBeVisible();
  await expect(risk.getByTestId('venue-risk-no-stop')).toContainText('BTC-PERP');
  await risk.locator('summary').click();
  const selected = page.getByTestId('perps-watchlist').locator('tbody tr[data-selected]').first();
  await selected.hover();
  const gap = await selected.evaluate((tr) => {
    const value = document.createRange();
    value.selectNodeContents(tr.querySelector('td:nth-child(4)'));
    return tr.querySelector('.pdm-row-keys').getBoundingClientRect().left - value.getBoundingClientRect().right;
  });
  expect(gap, 'The watchlist menu must leave the entire daily change visible').toBeGreaterThanOrEqual(0);
  const book = page.getByTestId('perps-depth');
  const short = book.getByTestId('perps-book-short');
  await expect(short).toBeVisible();
  expect(
    await short.evaluate(
      (el) => el.getBoundingClientRect().right <= el.closest('[data-testid="perps-book-alone"]').getBoundingClientRect().right + 0.5,
    ),
  ).toBe(true);
  const handle = page.getByTestId('exit-line-entry');
  await expect(handle).toBeVisible();
  await expect(handle).toHaveAttribute('data-entry-side', 'long');
  await expect(handle).toContainText('Long 0.25');
  // 0.25 from 57,638.2 to the 59,990 the whole desk shows, not to the older price in the position's own read (#16701).
  await expect(handle).toContainText('+587.95');
  const box = await handle.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(24);
  expect(box.width).toBeLessThan(135);
  // The desk also asks again by itself. No answer lands until the press is done, or one could take the button away first.
  let release;
  held = new Promise((resolve) => (release = resolve));
  await retry.click();
  ready = true;
  release();
  await expect(retry).toHaveCount(0);
  await expect(account.getByTestId('perps-account-today')).toContainText('−12');
  await expect(account.getByTestId('perps-account-chart')).toBeVisible();
  await expect(handle).toBeVisible();
});

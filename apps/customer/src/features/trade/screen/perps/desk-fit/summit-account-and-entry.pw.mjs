import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, publishLiveFigures, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

test('Summit at 1280: account history recovers in place and a compact position keeps its drag target', async ({ page }) => {
  let ready = false;
  await openDesk(page, 1280, 800, async () => {
    await publishLiveFigures(page);
    await routeChartMarkets(page, { more: true });
    await page.route('**/api/v1/venue/account-history?*', (route) => {
      const range = new URL(route.request().url()).searchParams.get('range');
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
  await expect(account.getByTestId('perps-account-today')).toContainText('Unavailable');
  const risk = account.getByTestId('venue-risk-strip');
  await expect(account.getByTestId('perps-account-equity')).toContainText('USDC');
  await expect(risk.getByTestId('venue-risk-open')).toHaveText(/^[+−][\d,]+\.\d\d$/);
  await expect(risk.locator('summary')).toContainText('without stops');
  const row = risk.getByTestId('venue-risk-open');
  const lines = await row.evaluate((e) => {
    const words = document.createRange();
    words.selectNodeContents(e);
    return new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size;
  });
  expect(lines, 'the open result stands on one line').toBe(1);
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
  await expect(handle).toContainText('+294.07');
  const box = await handle.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(24);
  expect(box.width).toBeLessThan(135);
  const askedAgain = page.waitForRequest((request) => request.url().includes('/venue/account-history'));
  await retry.click();
  await askedAgain;
  ready = true;
  await expect(retry).toHaveCount(0);
  await expect(account.getByTestId('perps-account-today')).toContainText('−12');
  await expect(account.getByTestId('perps-account-chart')).toBeVisible();
  await expect(handle).toBeVisible();
});

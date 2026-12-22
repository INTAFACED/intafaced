import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
])
  // Catches: the P&L layout opening on "No P&L for this range" beside "Data unavailable" while History lists the account's closed trades.
  test(`desk at ${width}x${height}: with no value history P&L opens on the calendar, beside the closed trades History lists`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await openDesk(page, width, height);
    const closedAt = (found) => found.evaluateAll((all) => all.map((one) => one.dataset.closedAt).sort());
    const blotter = page.getByTestId('venue-blotter');
    await blotter.getByRole('button', { name: 'History', exact: true }).click();
    await blotter.getByRole('button', { name: 'Last 90 days', exact: true }).click();
    await expect(blotter.locator('tr[data-closed]')).toHaveCount(10, { timeout: 30_000 });
    const listed = await closedAt(blotter.locator('tr[data-closed]'));

    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-pnl').click();
    const pnl = page.getByTestId('perps-pnl');
    const trades = page.getByTestId('perps-closed-trades');
    await expect(pnl.getByRole('button', { name: 'Calendar', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(pnl.getByTestId('perps-calendar').locator('[data-state="result"]').first()).toBeVisible({ timeout: 30_000 });
    const rows = trades.getByTestId('perps-closed-trade');
    await expect(rows.first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^No P&L for this range|^Data unavailable/)).toHaveCount(0);
    await expect(rows.first().locator('[data-cell="net"]')).toHaveText(/^[−+][\d,]+\.\d{2} USDC$/);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/pnl-opens-${width}.png` });

    await expect.poll(() => closedAt(rows)).toEqual(listed);

    await pnl.getByRole('button', { name: 'Charts', exact: true }).click();
    await expect(pnl.getByTestId('perps-pnl-value')).toBeVisible();
  });

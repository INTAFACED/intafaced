import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The calendar of daily results (issue 12968): the P&L panel's second view opens on the month, its cells inside the panel
// with no result cut, and it is still the view after a reload. The desk asks for no day's fills before it opens.
for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`desk at ${width}x${height}: the P&L panel's calendar opens, fits its panel and is open after a reload`, async ({ page }) => {
    const months = [];
    page.on('request', (r) => {
      const since = new URL(r.url()).searchParams.get('since');
      if (r.url().includes('/venue/fills') && since?.endsWith('-01T00:00:00.000Z')) months.push(since);
    });
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-pnl').click();
    await expect(page.getByTestId('perps-pnl-value')).toBeVisible();
    expect(months).toEqual([]);
    await page.getByRole('button', { name: 'Calendar', exact: true }).click();

    const calendar = page.getByTestId('perps-calendar');
    await expect(calendar.locator('[data-state="result"]').first()).toBeVisible();
    expect(months.length).toBeGreaterThan(0);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/calendar-${width}.png` });
    const fit = await calendar.evaluate((box) => {
      const { left, right } = box.getBoundingClientRect();
      const cells = [...box.querySelectorAll('[data-day]')];
      return {
        outside: cells.filter((c) => c.getBoundingClientRect().left < left - 0.5 || c.getBoundingClientRect().right > right + 0.5).length,
        cut: [...box.querySelectorAll('.pdl-day-result')].filter((r) => r.scrollWidth > r.clientWidth + 0.5).map((r) => r.textContent),
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    expect(fit).toEqual({ outside: 0, cut: [], page: 0 });

    await page.reload();
    await connectDemoWallet(page, { signedIn: true });
    await expect(calendar.locator('[data-state="result"]').first()).toBeVisible();
  });
}

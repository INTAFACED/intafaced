import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const cutIn = (root, selector) =>
  root.evaluate((el, selector) => {
    const view = el.closest('.pd-panel-body').getBoundingClientRect();
    return [...el.querySelectorAll(selector)]
      .filter((one) => one.getClientRects().length > 0)
      .flatMap((one) => {
        const words = document.createRange();
        words.selectNodeContents(one);
        const b = words.getBoundingClientRect();
        return b.left < view.left - 0.5 || b.right > view.right + 0.5 ? [`${one.dataset.cell ?? one.tagName} ${one.textContent}`] : [];
      });
  }, selector);

// Catches: "No stop" cut off in the market's column, and a stop, a total, a filter or a closed trade's net reached only by scrolling sideways.
for (const [width, height] of [
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
  [5120, 1440],
])
  test(`desk at ${width}x${height}: positions that need a trader come first, and no figure, total or filter is cut off`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page, { rounds: 90 });
    });
    const blotter = page.getByTestId('venue-blotter');
    const rows = blotter.getByTestId('venue-positions').locator('tbody tr');
    await expect(rows).toHaveCount(5, { timeout: 30_000 });
    await expect(rows.first()).toHaveAttribute('data-symbol', 'ETH-PERP');
    await expect(rows.first().locator('[data-cell="stop"]')).toContainText('No stop');
    await expect(rows.last()).toHaveAttribute('data-symbol', 'XSTK-PERP');
    await expect(blotter.getByTestId('venue-positions-total')).toContainText('5 positions');
    expect(await cutIn(blotter, 'tbody tr:first-child td, .pd-tabs-side b, .pd-tabs-side span')).toEqual([]);

    await blotter.getByRole('button', { name: 'History', exact: true }).click();
    const closed = blotter.locator('tr[data-closed]').first();
    await expect(closed.locator('[data-cell="net"]')).toHaveText(/^[−+]?\d/);
    expect(await cutIn(blotter, 'tr[data-closed] td, .pd-tabs-side :is(button, select)')).toEqual([]);
    await expect(blotter.getByTestId('venue-history')).not.toContainText('USDC-PERP');

    await blotter.getByRole('button', { name: 'Last 90 days', exact: true }).click();
    await expect(blotter.locator('tr[data-closed]')).toHaveCount(90);
    await blotter.getByRole('combobox', { name: 'Side' }).selectOption('short');
    await expect(blotter.locator('tr[data-closed]')).toHaveCount(0);
  });

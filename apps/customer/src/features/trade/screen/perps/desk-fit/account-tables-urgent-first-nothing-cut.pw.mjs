import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const shoot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/account-${name}.png` });
};

const cutIn = (root, selector) =>
  root.evaluate((el, selector) => {
    const view = (el.closest('.pd-panel-body') ?? el.querySelector('.pd-panel-body')).getBoundingClientRect();
    return [...el.querySelectorAll(selector)]
      .filter((one) => one.getClientRects().length > 0)
      .flatMap((one) => {
        const boxes = [one, ...one.querySelectorAll(':is(button, input, select):not([aria-hidden="true"])')]
          .filter((part) => part.matches('button, input, select'))
          .map((part) => part.getBoundingClientRect());
        const texts = document.createTreeWalker(one, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) {
          const says = texts.currentNode.parentElement;
          if (says.closest('.lit-sr, .lt-sr') || says.getBoundingClientRect().width <= 1) continue;
          const words = document.createRange();
          words.selectNodeContents(texts.currentNode);
          if (words.getClientRects().length > 0) boxes.push(words.getBoundingClientRect());
        }
        return boxes.some((b) => b.width > 1 && (b.left < view.left - 0.5 || b.right > view.right + 0.5))
          ? [`${one.dataset.cell ?? one.tagName} ${one.textContent}`]
          : [];
      });
  }, selector);

// Catches: "No stop" cut off in the market's column, and a stop, a total, a filter or a closed trade's net reached only by scrolling sideways, or the net taking a line of its own.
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
    const blotter = page.getByTestId('perps-blotter');
    const rows = blotter.getByTestId('venue-positions').locator('tbody tr');
    await expect(rows).toHaveCount(5, { timeout: 30_000 });
    await expect(rows.first()).toHaveAttribute('data-symbol', 'ETH-PERP');
    await expect(rows.first().locator('[data-cell="stop"]')).toContainText('No stop');
    await expect(rows.last()).toHaveAttribute('data-symbol', 'XSTK-PERP');
    await expect(blotter.getByTestId('venue-positions-total')).toContainText('5 positions');
    expect(await cutIn(blotter, 'tbody tr:first-child td, .pd-tabs-side b, .pd-tabs-side span')).toEqual([]);
    await shoot(page, `positions-${width}`);

    await blotter.getByRole('button', { name: 'Open orders', exact: true }).click();
    await shoot(page, `open-orders-${width}`);

    await blotter.getByRole('button', { name: 'History', exact: true }).click();
    const closed = blotter.locator('tr[data-closed]').first();
    await expect(closed.locator('[data-cell="net"]')).toHaveText(/^[−+]?\d/);
    await expect(blotter.getByTestId('venue-history-sum-tabs').getByText(/^Net [−+-]?\d/)).toBeVisible();
    const middle = (one) => one.evaluate((el) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2);
    const filterLine = await middle(blotter.getByRole('combobox', { name: 'Side' }));
    expect(Math.abs((await middle(blotter.getByTestId('venue-history-sum-tabs'))) - filterLine)).toBeLessThan(12);
    expect(await cutIn(blotter, 'tr[data-closed] td, .pd-tabs-side :is(button, select, b)')).toEqual([]);
    await expect(blotter.getByTestId('venue-history')).not.toContainText('USDC-PERP');
    await shoot(page, `history-${width}`);

    await blotter.getByRole('button', { name: 'Last 90 days', exact: true }).click();
    await expect(blotter.locator('tr[data-closed]')).toHaveCount(90);
    await blotter.getByRole('combobox', { name: 'Side' }).selectOption('short');
    await expect(blotter.locator('tr[data-closed]')).toHaveCount(0);
  });

// Catches: profit by market offered only on one layout or forgotten by a reload, and a calendar that never says what funding did to the month.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: the P&L panel shows results by market whole, and still does after a reload`, async ({ page }) => {
    test.setTimeout(90_000);
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page, { rounds: 90 });
    });
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-pnl').click();
    await page.getByRole('button', { name: 'Calendar', exact: true }).click();
    await expect(page.getByTestId('perps-calendar').locator('[data-state="result"]').first()).toBeVisible();
    await expect(page.getByTestId('perps-calendar-net')).toHaveText(/^Net [−+-]\d/);
    await shoot(page, `calendar-${width}`);
    await page.getByRole('group', { name: 'Value and P&L view' }).getByRole('button', { name: 'Markets', exact: true }).click();
    const markets = page.getByTestId('perps-pnl-markets');
    await expect(markets.locator('tbody [data-cell="net"]').first()).toHaveText(/^[−+-]?\d/);
    expect(await cutIn(markets, 'td, th, .pdl-figure')).toEqual([]);
    await shoot(page, `by-market-${width}`);

    await page.reload();
    await connectDemoWallet(page, { signedIn: true });
    await expect(markets.locator('tbody [data-cell="net"]').first()).toBeVisible();
  });

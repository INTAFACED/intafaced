import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { keysUnderANotice, openTradingDesk, signInWallet } from '../testing/trading-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Catches: the "Filled on the venue" notice laid over a key of the ticket, the positions or an open review, and a ticket that takes the sent size and stop back when the position closes; each part passes its own tests, and only a whole trade on a whole desk shows either.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: after a fill no notice lies over a key, and the ticket stays empty through a close by the row, Ctrl K and Flatten`, async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const { venue, ticket, size, stop, btc, review, confirm, modal } = await openTradingDesk(page, width, height);
    const empty = async (after) => {
      await expect(size, `the size ${after}`).toHaveValue('');
      await expect(stop, `the stop ${after}`).toHaveValue('');
    };
    const trade = async () => {
      await ticket.getByRole('button', { name: 'Market', exact: true }).click();
      await size.fill('0.01');
      await stop.fill('55000');
      await ticket.getByRole('button', { name: 'Review long' }).click();
      await expect(review).toBeVisible();
      await confirm.click();
      await signInWallet(page, venue, () => venue.orders.some((one) => one.trigger));
      await expect(page.getByText('Filled on the venue').filter({ visible: true }).first()).toBeVisible();
      expect(await keysUnderANotice(page), 'keys under a notice after the fill').toEqual([]);
      if ((await modal.count()) > 0) await page.keyboard.press('Escape');
      await expect(modal).toHaveCount(0);
      await empty('after the order');
    };
    const closed = async (how, done = () => !venue.positions.some((one) => one.symbol === 'BTC-PERP')) => {
      await signInWallet(page, venue, done);
      expect(await keysUnderANotice(page), `keys under a notice after a close by ${how}`).toEqual([]);
      if ((await modal.count()) > 0) await page.keyboard.press('Escape');
      await expect(modal).toHaveCount(0);
      await expect(btc).toHaveCount(0);
      await empty(`after a close by ${how}`);
    };

    await trade();
    await btc
      .getByTestId('venue-close')
      .getByRole('button', { name: /^Close \d+%$/ })
      .click();
    await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true }).click();
    await closed('the row');

    await trade();
    await expect(btc).toHaveCount(1);
    await page.keyboard.press('Control+k');
    await page.locator('.finder-dialog input[name=global-search]').fill('close btc');
    await page.locator('.finder-dialog .finder-results [role=option]').first().click();
    await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true }).click();
    await closed('Ctrl K');

    await trade();
    await expect(btc).toHaveCount(1);
    await page.getByTestId('venue-flatten').first().getByRole('button', { name: 'Flatten everything', exact: true }).hover();
    await page.mouse.down();
    await expect(page.getByTestId('venue-flatten-review')).toBeVisible();
    await page.mouse.up();
    await page.getByTestId('venue-flatten-review').getByRole('button', { name: 'Confirm flatten', exact: true }).click();
    await closed('Flatten', () => page.getByTestId('venue-flatten-verdict').first().isVisible());
  });

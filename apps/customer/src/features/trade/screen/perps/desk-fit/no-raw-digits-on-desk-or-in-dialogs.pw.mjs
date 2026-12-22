import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openTradingDesk, rawDigits, signInWallet } from '../testing/trading-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Catches: a price or an amount written with every digit the venue's sum gave (20,641.9635443038) anywhere on the desk, in a field or in a name a screen reader says; each is a plain string to the types, and the recorded world only holds round ones.
for (const [width, height] of [
  [1440, 900],
  [5120, 1440],
])
  test(`desk at ${width}x${height}: with a venue that answers in ten decimals, the desk and each of its dialogs write every figure in its own step`, async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const { venue, ticket, size, stop, btc, review, confirm, blotter, modal } = await openTradingDesk(page, width, height);
    const clean = (where) => expect.poll(() => rawDigits(page), where).toEqual([]);
    const leave = async () => {
      await page.keyboard.press('Escape');
      await expect(modal).toHaveCount(0);
    };
    await clean('the desk');

    await ticket.getByRole('button', { name: 'Market', exact: true }).click();
    await size.fill('0.01');
    await stop.fill('55000');
    await ticket.getByRole('button', { name: 'Review long' }).click();
    await expect(review.locator('[data-line="liquidation"]')).toContainText(/\d/);
    await clean('the order review');
    await confirm.click();
    await signInWallet(page, venue, () => venue.orders.some((one) => one.trigger));
    await clean('the answer to the order');
    if ((await modal.count()) > 0) await leave();

    await btc.getByRole('button', { name: 'Reverse BTC-PERP' }).click();
    await expect(page.getByTestId('reverse-cost')).toBeVisible();
    await clean('the reverse review');
    await leave();

    await btc.getByRole('button', { name: 'Exit orders BTC-PERP' }).click();
    await expect(modal).toHaveCount(1);
    await clean('the exit orders');
    await leave();

    await btc
      .getByTestId('venue-close')
      .getByRole('button', { name: /^Close \d+%$/ })
      .click();
    await expect(page.getByTestId('venue-close-review')).toBeVisible();
    await clean('the close review');
    await leave();

    for (const list of ['Open orders', 'History', 'Funding', 'Positions']) {
      await blotter.getByRole('button', { name: list, exact: true }).click();
      await clean(list);
    }

    await page.getByTestId('venue-flatten').first().getByRole('button', { name: 'Flatten everything', exact: true }).hover();
    await page.mouse.down();
    await expect(page.getByTestId('venue-flatten-review')).toBeVisible();
    await page.mouse.up();
    await clean('the flatten review');
    await leave();

    for (const layout of ['Chart focus', 'Scanner', 'P&L']) {
      await page.getByTestId('perps-layouts').getByRole('button', { name: layout, exact: true }).click();
      await clean(layout);
    }
  });

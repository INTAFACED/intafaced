// World: book, restart
import { test } from './journey.mjs';
import { coinsOnRecord, reviewCoin } from './next-coins.mjs';
import { expectFront, openToTrade } from './next-front.mjs';
import { nextVenue, wallet } from './next-venue.mjs';

const run = nextVenue('spot');

// Catches: selling more coins than the review named, or buying a future instead of the coin. The old spot desk uses a different ticket.
test('buy a coin and sell part of it from Markets, matching each review and both balances to the fills', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  await openToTrade(page, run.read().listed, privateKey);

  const granted = new Set();
  await coinsOnRecord(
    page,
    owner,
    async (buy, typed) => {
      if (buy) await page.goto('/trade');
      else await page.getByRole('tab', { name: 'Markets', exact: true }).click();
      await expectFront(page, 'next');
      await page
        .getByRole('listbox', { name: 'Markets' })
        .getByRole('option', { name: /\bBTC\b/ })
        .click({ timeout: 30_000 });
      return reviewCoin(page, { coin: 'BTC', buy, typed, granted });
    },
    async () => {
      await page.getByRole('tab', { name: 'Home', exact: true }).click();
      return (owned, shown) =>
        owned
          .getByText(/^(Bitcoin|BTC)$/)
          .locator('..')
          .getByText(shown, { exact: true });
    },
    '0.00001',
  );
});

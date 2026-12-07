// World: book, restart
import { test, expect } from './journey.mjs';
import { signUp } from './desk.mjs';
import { venueForThisFile } from './venue.mjs';

// intafaced#14337: with the venue door on, as the beta runs it, a spot pair the venue doesn't list opens the new desk's
// "not on the venue" state with a way to a pair it lists, never today's custodial desk and its order entry. The TEST venue
// lists BTC-USDC as its one spot market (tooling/scripts/local-test-venue.mjs); BTC-USDT, the pair Margin's "Trade spot"
// opens, is one only the house book has.

venueForThisFile(test);

const UNLISTED = 'BTC-USDT';
const LISTED = 'BTC-USDC';

test('an unlisted spot pair shows the new desk’s not-on-the-venue state, with no order entry of today’s desk', async ({ page }) => {
  await signUp(page, 'unlisted');
  await page.goto('/trade/margin');
  await page.getByRole('link', { name: 'Trade spot', exact: true }).click();
  const desk = page.locator(`[data-testid="if-desk"][data-unlisted="${UNLISTED}"]`);
  await expect(desk).toBeVisible();
  await expect(desk.getByText(`${UNLISTED} isn’t on the venue`, { exact: true })).toBeVisible();
  // Nothing of today's desk: no order entry, no Buy or Sell.
  await expect(page.getByTestId('dk-order')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Buy|Sell)\b/ })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/trade/spot/${UNLISTED}$`));

  // The way back opens the venue's own desk on the pair it lists.
  await desk.getByRole('link', { name: `Open ${LISTED}`, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/trade/spot/${LISTED}$`));
  await expect(page.locator(`[data-testid="if-desk"][data-market="${LISTED}"]`)).toBeVisible();
  await expect(page.getByTestId('perps-frame')).toHaveCount(1);
});

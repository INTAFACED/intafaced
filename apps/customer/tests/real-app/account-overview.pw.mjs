// World: restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { PASSKEY_ORIGIN, virtualAuthenticator } from './identity-factors.mjs';
import { openRoom, recorded } from './embedded-wallet.mjs';
import { sameDecimal, testDeposit, venueBalance, venueForThisFile } from './venue.mjs';

// The account overview's address (intafaced issue 14390), folded into Money by the beta blueprint (issue 15059): a new TEST
// person makes their own wallet, holds TEST USDC in its venue account, and opens /account/investing. The address stays in
// the bar and Money opens at its Trading account part (More's tile opens that part by Money's own address), whose free figure is the venue's own record for that wallet, read
// here straight from the TEST venue; nothing on the page writes. Every figure is TEST.

test.use({ baseURL: PASSKEY_ORIGIN });
venueForThisFile(test);

test("the account overview's address opens Money at the trading account, as the venue records it", async ({ page }) => {
  test.setTimeout(240_000);
  await virtualAuthenticator(page);
  const who = await signUp(page, 'acov');
  await openRoom(page, who);
  await page.getByRole('button', { name: 'Create with a passkey', exact: true }).click();
  await expect(page.locator('[data-embedded-address]')).toHaveText(/^0x[0-9a-fA-F]{40}$/, { timeout: 20_000 });
  const owner = (await recorded(who)).wallet.address.toLowerCase();
  // Verified as J-wallet-27 does, so the venue answers the person's own reads.
  await verify(page, who);
  await signIn(page, who);
  expect(await testDeposit(owner, 'USDC', '250', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);

  // Reached as a person reaches it: from All services, whose tile opens Money at the trading account.
  await page.goto('/more');
  // The tile's name is its title then its line.
  await page
    .getByRole('link', { name: /^Account overview/ })
    .first()
    .click();
  await expect(page).toHaveURL('/money?at=trading');
  const trading = page.getByRole('heading', { level: 2, name: /^Trading account/ });
  await expect(trading).toBeFocused({ timeout: 30_000 });
  // And by its old address, which stays in the bar.
  await page.goto('/account/investing');
  await expect(page).toHaveURL('/account/investing');
  await expect(trading).toBeFocused({ timeout: 30_000 });

  // The venue's own free USDC for the wallet, and the part's "Free to trade" figure for it.
  const usdc = await venueBalance(owner, 'USDC');
  expect(usdc.total, 'the TEST deposit is in the venue account').not.toBe('0');
  // "Free to trade" is the Trading account part's own line; nothing else on Money says it.
  // The drawn part writes it in dollars to the cent (USDC is a dollar coin), rounded half up as every Money figure is.
  const free = page.getByText(/^Free to trade/);
  await expect
    .poll(async () => {
      const shown = /Free to trade\s+\$([\d,.]+)/.exec(await free.innerText())?.[1]?.replaceAll(',', '');
      return shown !== undefined && sameDecimal(shown, toCents(usdc.free));
    })
    .toBe(true);
});

function toCents(decimal) {
  const [whole, fraction = ''] = decimal.split('.');
  const units = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0').slice(0, 3));
  const cents = units / 10n + (units % 10n >= 5n ? 1n : 0n);
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

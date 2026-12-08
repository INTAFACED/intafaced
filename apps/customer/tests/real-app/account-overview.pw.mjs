// World: restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { PASSKEY_ORIGIN, virtualAuthenticator } from './identity-factors.mjs';
import { openRoom, recorded } from './embedded-wallet.mjs';
import { sameDecimal, testDeposit, venueForThisFile, venueRecord } from './venue.mjs';

// The account overview (intafaced issue 14390, the redesign's S23), in the running app: a new TEST person makes their own
// wallet, holds TEST USDC in its venue account, and opens /account/investing. Every figure the page shows is the venue's
// own record for that wallet, read here straight from the TEST venue; nothing on the page writes. Every figure is TEST.

test.use({ baseURL: PASSKEY_ORIGIN });
venueForThisFile(test);

test('the account overview shows the person’s own venue account as the venue records it', async ({ page }) => {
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

  // Reached as a person reaches it: from All services, which lists every room.
  await page.goto('/more');
  await page.getByRole('link', { name: 'Account overview', exact: true }).first().click();
  await expect(page).toHaveURL('/account/investing');
  const overview = page.getByTestId('account-overview');
  await expect(overview.getByRole('heading', { level: 1 })).not.toBeEmpty();
  await expect(
    overview.getByRole('navigation', { name: 'Account sections', exact: true }).getByRole('link', { name: 'Overview', exact: true }),
  ).toHaveAttribute('aria-current', 'page');

  // The venue's own record for the wallet, and the page's figure for each, both as the venue writes them (data-value).
  const summary = (await venueRecord(owner, '/account-summary')).value;
  await expect(overview.getByTestId('account-overview-equity')).toHaveAttribute('data-value', summary.equity, { timeout: 30_000 });
  await expect(overview.getByTestId('account-overview-source')).toContainText('TEST');
  await expect(overview.locator('[data-part="free"]')).toHaveAttribute('data-value', summary.free);

  const usdc = (await venueRecord(owner, '/balances')).value.find((row) => row.asset === 'USDC');
  expect(usdc, 'the TEST deposit is in the venue account').toBeTruthy();
  const row = overview.locator('[data-testid="account-overview-holdings"] tr[data-asset="USDC"]');
  await expect.poll(async () => sameDecimal((await row.locator('td').last().innerText()).trim(), usdc.total)).toBe(true);

  const positions = (await venueRecord(owner, '/positions')).value;
  await expect(overview.locator('[data-programme="perps"] [data-state]')).toHaveText(
    positions.length === 0 ? 'None open' : `${positions.length} open`,
  );
});

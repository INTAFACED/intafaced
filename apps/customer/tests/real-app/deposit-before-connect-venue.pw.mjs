// World: restart
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { CHAIN_ID, testChain, openMoneyBreakdown } from './dex.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { venueDepositRoute, venueForThisFile } from './venue.mjs';

// intafaced#14801, from the beta walk of 8 Dec 2026, with the venue door on as the beta runs it: Money's Deposit opens
// Move money at Deposit (intafaced#15061, the app system's Money and Move money), with Money in the main menu bar, and
// before anything is connected or signed its "Another wallet" source names the network, the asset, the venue's minimum
// (or "not published") and the fee. The network has one name on Money, on
// Deposit and on Supported assets and networks. The TEST venue publishes its deposit route on the stack's TEST chain
// (tooling/scripts/local-test-venue.mjs); the expected terms are read from the TEST venue itself.

venueForThisFile(test);

const LAPTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

test.describe.configure({ mode: 'serial' });
let who;
let walletKey;

/** One fact of the deposit terms, by its term's words. */
const fact = (terms, term) =>
  terms
    .locator('div')
    .filter({
      has: terms
        .page()
        .getByRole('term')
        .filter({ hasText: new RegExp(`^${term}$`) }),
    })
    .getByRole('definition');

/** Money's Deposit, pressed as a trader does, and the terms Move money shows for a deposit from another wallet, before anything is signed. */
async function openDeposit(page) {
  await page.goto('/money');
  await openMoneyBreakdown(page);
  await expect(page.getByTestId('source-wallet')).toBeVisible();
  await page.getByTestId('assets-actions').getByRole('button', { name: 'Deposit', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Move money', exact: true });
  await expect(sheet.getByRole('tab', { name: 'Deposit', exact: true })).toHaveAttribute('aria-selected', 'true');
  await sheet.getByRole('button', { name: /^Your wallet/ }).click({ timeout: 30_000 });
  await page
    .getByRole('dialog', { name: 'From', exact: true })
    .getByRole('button', { name: /^Another wallet/ })
    .click();
  const terms = page.getByTestId('deposit-terms');
  await expect(terms).toBeVisible({ timeout: 30_000 });
  return terms;
}

test('Money’s Deposit, before connecting, names the network Money names, the asset, the minimum and the fee, with Money in the menu bar', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize(LAPTOP);
  const route = await venueDepositRoute();
  who = await signUp(page, 'depterms');
  await verify(page, who);
  walletKey = testWalletKey();
  await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signIn(page, who);

  const terms = await openDeposit(page);
  await expect(fact(terms, 'Asset')).toHaveText(route.asset);
  await expect(fact(terms, 'Minimum')).toContainText(route.minimum ?? 'not published');
  await expect(fact(terms, 'Fee')).not.toBeEmpty();
  const network = (await fact(terms, 'Network').innerText()).trim();
  expect(network.length).toBeGreaterThan(0);

  // The Exchange frame: Money is in the main menu bar.
  const nav = page.getByRole('navigation', { name: 'Main navigation', exact: true });
  await expect(nav.getByText('Money', { exact: true }).first()).toBeVisible();

  // One name for the network: Money's wallet panel names the same one.
  await page.goto('/money');
  await openMoneyBreakdown(page);
  await expect(page.getByTestId('source-wallet')).toContainText(network, { timeout: 30_000 });

  // And so does Supported assets and networks, for the asset the venue takes.
  await page.goto('/uc/assets');
  const venue = page.getByRole('region', { name: 'Deposits to your venue account', exact: true });
  await expect(venue).toBeVisible({ timeout: 30_000 });
  await expect(venue).toContainText(route.asset);
  await expect(venue).toContainText(network);
});

// Catches: Supported assets saying only "Your Basic covers trading only.", with neither the level deposits need nor the way
// there, because the room behind the sheet asks to verify too (#16621, met on the beta).
test('someone cleared for trading only reads on Supported assets which level deposits need, which one they have and the way there', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize(LAPTOP);
  await signUp(page, 'depneeds');
  await page.goto('/money');
  await expect(page.getByTestId('partner-verify-first'), 'the room behind the sheet asks too').toBeAttached({ timeout: 30_000 });
  await expect(page.getByText('Your spending account opens with Full verification, so it isn’t counted.', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Supported assets and networks', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Supported assets and networks', exact: true });
  await expect(sheet.getByText('Needs Full verification', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(sheet.getByText('Your Basic covers trading only.', { exact: true })).toBeVisible();
  await expect(sheet.getByRole('link', { name: 'Verify now', exact: true })).toBeVisible();
  // Account listed Basic's withdrawal limits for the same person, whose withdrawals still wait for Basic.
  await page.goto('/uc/account');
  await expect(page.getByTestId('account-limits')).toContainText(
    'These limits start at Basic verification. Your Basic covers trading only.',
    {
      timeout: 30_000,
    },
  );
});

test('on a phone, Deposit names the same terms before connecting', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(PHONE);
  const route = await venueDepositRoute();
  await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signIn(page, who);
  const terms = await openDeposit(page);
  await expect(fact(terms, 'Asset')).toHaveText(route.asset);
  await expect(fact(terms, 'Minimum')).toContainText(route.minimum ?? 'not published');
  await expect(fact(terms, 'Fee')).not.toBeEmpty();
});

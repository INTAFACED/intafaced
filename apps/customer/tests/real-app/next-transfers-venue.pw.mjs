// World: book, restart
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { signIn } from './desk.mjs';
import { CHAIN_ID, TOKEN_USDC, chainBalance, fundOnTestChain, testChain } from './dex.mjs';
import { totp } from './person-door.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { expectFront } from './next-front.mjs';
import { nextVenue } from './next-venue.mjs';

const run = nextVenue('transfers');
const wait = { timeout: 30_000 };

// Catches a reviewed recipient or a fractional dollar changing between the address check and the signed transfer.
test('a coin that only calls itself USDC is not counted as dollars and Send says why', async ({ page }) => {
  test.setTimeout(180_000);
  const privateKey = testWalletKey();
  const owner = privateKeyToAccount(privateKey).address.toLowerCase();
  const friend = privateKeyToAccount(testWalletKey()).address.toLowerCase();
  fundOnTestChain(owner);
  fundOnTestChain(owner, 'usdc');
  const browserWallet = await installTestWallet(page, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
  const balance = (address) => chainBalance(TOKEN_USDC.address, address);
  const before = await balance(owner);
  expect(await balance(friend)).toBe(0n);
  await signIn(page, run.read().listed, '/verification');
  await page.goto('/money');
  await expectFront(page, 'next');
  const button = (name) => page.getByRole('button', { name });
  const connect = button(/^Open your wallet/).first();
  const send = page.getByRole('tab', { name: 'Send', exact: true });
  await expect(send.or(connect).first()).toBeVisible(wait);
  if (await connect.isVisible()) await connect.click();
  await send.click(wait);
  const to = page.getByRole('textbox', { name: 'To', exact: true });
  await to.fill(friend);
  await to.press('Enter');
  await page.getByRole('textbox', { name: /^Amount/ }).fill('4.27');
  await expect(
    page.getByText('The 25 USDC in your wallet are another coin with the same name, so they can’t be sent from here.').first(),
  ).toBeVisible(wait);
  await expect(page.getByText('+25 Other USDC').first()).toBeVisible(wait);
  await expect(page.getByText('$25.00')).toHaveCount(0);
  await expect(page.getByText('$10,000.00')).toHaveCount(0);
  console.log('MONEY', (await page.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 6000));
  await test.info().attach('send-other-usdc', { body: await page.screenshot(), contentType: 'image/png' });
  expect(browserWallet.sends).toHaveLength(0);
  expect(await balance(owner)).toBe(before);
});

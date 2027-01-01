// World: book, restart
import { privateKeyToAccount } from 'viem/accounts';
import { CHAIN_ID, TOKEN_USD, TOKEN_USDC, chainBalance, fundOnTestChain, testChain } from './dex.mjs';
import { chainTransfers, chainUsd, mineBlocks } from './chain-node.mjs';
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { expectFront, openWallet } from './next-front.mjs';
import { nextVenue } from './next-venue.mjs';

test.use({ ...devices['iPhone 15'], viewport: { width: 393, height: 852 }, browserName: 'webkit', channel: '', launchOptions: {} });
const run = nextVenue('phone-send');
const button = (page, name) => page.getByRole('button', { name, exact: true });

// Catches a reviewed recipient or a fractional dollar changing between the address check and the signed transfer.
test('on the phone send dollars to the checked address once and reconcile both wallets on the chain', async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(30_000);
  const { listed: sender } = run.read();
  const wait = { timeout: 30_000 };
  const privateKey = testWalletKey();
  const owner = privateKeyToAccount(privateKey).address.toLowerCase();
  const friend = privateKeyToAccount(testWalletKey()).address.toLowerCase();
  // Hold a second TEST contract with the same symbol. Its units can neither fund this transfer nor leave with it.
  fundOnTestChain(owner, 'usdc');
  const other = (address) => chainBalance(TOKEN_USDC.address, address);
  expect(await other(owner)).toBe(25_000_000n);
  fundOnTestChain(owner, 'venue');
  const browserWallet = await installTestWallet(page, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
  const balance = chainUsd;
  const before = await balance(owner);
  expect(await balance(friend)).toBe(0n);
  await signIn(page, sender, '/verification');
  await page.goto('/home');
  await expectFront(page, 'next');
  await openWallet(page, 'tap');
  await expect(
    page
      .getByRole('region', { name: 'What you own' })
      .getByRole('button', { name: /^Dollars in your wallet/ })
      .getByText(/^\$/),
  ).toHaveText('$100.00', wait);
  await button(page, 'Send').tap(wait);
  const to = page.getByRole('textbox', { name: 'To', exact: true });
  await to.fill(friend);
  await to.press('Enter');
  const amount = page.getByRole('textbox', { name: /^Amount/ });
  await amount.fill('4.27');
  await amount.blur();
  await expect(page.getByText(/^\$100\.00 USDC available in your wallet/)).toBeVisible(wait);
  await button(page, 'Review').tap(wait);
  const hold = button(page, /^Hold to send \$4\.27$/);
  const sheet = page.getByRole('dialog').filter({ has: hold });
  // The whole address has a line of its own, and nothing in the review runs over the edge: its last four are compared there.
  await expect(sheet.locator('p').filter({ hasText: new RegExp('^' + friend + '$', 'i') })).toBeVisible(wait);
  expect(await sheet.locator('.sh-body').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await expect(sheet.getByText('Dollars in your wallet', { exact: true }).locator('..').locator('b')).toHaveText('$100.00 → $95.73');
  const four = sheet.getByRole('textbox', { name: /last four|last 4/i });
  await expect(four).toBeVisible(wait);
  for (const risk of await sheet.getByRole('checkbox').all()) await risk.check();
  await four.fill(friend.slice(-3));
  await expect(hold).toBeDisabled();
  // A wrong answer is said before anything is held, and holding all the same must stop before the wallet is asked.
  const signatures = browserWallet.requests.length;
  await four.fill(friend.endsWith('0000') ? 'ffff' : '0000');
  await four.blur();
  await expect(sheet.getByText(/aren.t the last four characters/i)).toBeVisible(wait);
  await expect(hold).toBeDisabled();
  await hold.click({ delay: 1200, force: true });
  expect(browserWallet.requests).toHaveLength(signatures);
  expect(browserWallet.sends).toHaveLength(0);
  expect(await balance(owner)).toBe(before);
  expect(await balance(friend)).toBe(0n);
  await four.fill(friend.slice(-4));
  await four.blur();
  await expect(hold).toBeEnabled(wait);
  expect(browserWallet.sends).toHaveLength(0);
  await hold.click({ delay: 1200 });
  await expect.poll(() => browserWallet.sends[0]?.hash, wait).toBeTruthy();
  await mineBlocks(2);
  expect(await chainTransfers(browserWallet.sends[0].hash)).toEqual([{ token: TOKEN_USD.address, to: friend, value: 4_270_000n }]);
  const receipt = page
    .getByRole('dialog')
    .filter({ has: page.getByText(new RegExp(`^${friend.slice(0, 6)}…${friend.slice(-4)} received$`, 'i')) });
  await expect(receipt.getByText('Paid', { exact: true }).locator('..')).toContainText('$4.27', { timeout: 60_000 });
  await page.reload();
  await expectFront(page, 'next');
  expect(await balance(owner)).toBe(before - 4_270_000n);
  expect(await balance(friend)).toBe(4_270_000n);
  expect(await other(owner)).toBe(25_000_000n);
  expect(await other(friend)).toBe(0n);
  expect(browserWallet.sends).toHaveLength(1);
});

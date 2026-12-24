// World: book, restart
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { signIn } from './desk.mjs';
import { CHAIN_ID, TOKEN_USD, TOKEN_USDC, chainBalance, fundOnTestChain, testChain } from './dex.mjs';
import { chainTransfers, chainUsd, mineBlocks } from './chain-node.mjs';
import { addAuthenticator, nextCode } from './identity-factors.mjs';
import { totp } from './person-door.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { venueRecord } from './venue.mjs';
import { expectFront } from './next-front.mjs';
import { api, restartWithSetting } from './stack.mjs';
import { FRONT, nextVenue, wallet } from './next-venue.mjs';

const run = nextVenue('transfers');
const wait = { timeout: 30_000 };

// Catches crediting a deposit twice on reload or taking the network fee from the wrong end of a withdrawal.
test('move dollars to trading and back once, matching the review to the chain and the exchange', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  fundOnTestChain(owner, 'venue');
  const browserWallet = await installTestWallet(page, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
  await signIn(page, run.read().listed, '/verification');
  const auth = await addAuthenticator(page, totp);
  const before = await chainUsd(owner);
  const read = async (path) => (await venueRecord(owner, path)).value;
  const dollars = async () => (await read('/balances')).find((b) => b.asset === 'USDC').free;
  expect(await dollars()).toBe('1000');
  const open = async (total) => {
    await page.goto('/money');
    await expectFront(page, 'next');
    const connect = page.getByRole('button', { name: /^Open your wallet/ }).first();
    const ready = page.getByRole('radiogroup', { name: 'From' });
    await expect(ready.or(connect).first()).toBeVisible(wait);
    if (await connect.isVisible()) await connect.click();
    await expect(ready).toBeVisible(wait);
    const { equity, withdrawable } = await read('/account-summary');
    const show = (n) => '$' + BigInt(n).toLocaleString('en-US') + '.00';
    expect(show(equity)).toBe(total);
    await expect(page.getByRole('button', { name: /^Dollars in trading/ }).getByText(/^\$/)).toHaveText(show(withdrawable), wait);
  };
  const receipt = async (expected, fee) => {
    const panel = page.getByRole('region', { name: 'Move, send, add' });
    await expect(panel.getByRole('heading', { name: 'It arrived' })).toBeVisible({ timeout: 60_000 });
    const fact = (name) => panel.getByText(name, { exact: true }).locator('..').locator('b');
    await expect(fact('Arrived')).toHaveText(expected);
    await expect(fact('Costs')).toHaveText(fee);
    await panel.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(panel.getByRole('tab', { name: 'Move', exact: true })).toBeVisible(wait);
  };
  const move = async (inbound) => {
    const select = (name, where) =>
      page.getByRole('radiogroup', { name, exact: true }).getByRole('radio', { name: where, exact: true }).click(wait);
    await select('From', inbound ? 'Your wallet' : 'Trading');
    await select('To', inbound ? 'Trading' : 'Your wallet');
    await page.getByRole('textbox', { name: /^Amount/ }).fill(inbound ? '25' : '11');
    await page.getByRole('button', { name: /^Review\b/ }).click(wait);
    await expect(page.getByRole('heading', { name: inbound ? 'Move to trading' : 'Withdraw to your wallet' })).toBeVisible(wait);
    const arrives = page.getByText('Arrives', { exact: true }).locator('..');
    if (inbound) {
      await expect(arrives).toContainText('$25.00');
      await arrives.locator('strong').evaluate((e) => {
        e.textContent = '$24.99';
      });
    }
    await expect(arrives).toContainText(inbound ? '$25.00' : '$9.75', wait);
    const hold = page.getByRole('button', { name: inbound ? /^Hold to move \$25\.00/ : /^Hold to move \$11\.00/ });
    for (const risk of await page.getByRole('checkbox').all()) await risk.check();
    await expect(hold).toBeEnabled(wait);
    await hold.click({ delay: 1200 });
  };
  await open('$1,000.00');
  await move(true);
  const sent = browserWallet.sends;
  await expect.poll(() => browserWallet.sends[0]?.hash, wait).toBeTruthy();
  await mineBlocks(2);
  const transfers = await chainTransfers(sent[0].hash);
  expect(transfers).toMatchObject([{ token: TOKEN_USD.address, value: 25_000_000n }]);
  await expect.poll(dollars, { timeout: 60_000 }).toBe('1025');
  const credited = async () =>
    expect(await read('/deposits')).toMatchObject([{ asset: 'USDC', amount: '25', status: 'credited', txHash: sent[0].hash }]);
  await credited();
  expect(await chainUsd(owner)).toBe(before - 25_000_000n);
  await receipt('$25.00', 'Nothing');
  await open('$1,025.00');
  await move(false);
  const code = page.getByRole('textbox', { name: 'The six digits from your authenticator' });
  await expect(code).toBeVisible(wait);
  await code.fill((await nextCode(totp, auth.secret, auth.step)).code);
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect.poll(dollars, { timeout: 60_000 }).toBe('1014');
  await expect.poll(() => chainUsd(owner), { timeout: 60_000 }).toBe(before - 25_000_000n + 9_750_000n);
  await receipt('$9.75', '$1.25');
  await open('$1,014.00');
  await credited();
  expect(sent).toHaveLength(1);
  expect(await dollars()).toBe('1014');
});

// Catches a reviewed recipient or a fractional dollar changing between the address check and the signed transfer.
test('send dollars to the checked address once and reconcile both wallets on the chain', async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(30_000);
  // The withdrawal customer enrolled an authenticator. Give this second wallet its own customer.
  const { other: sender } = run.read();
  restartWithSetting('identity', FRONT, (await api(sender)).userId);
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
  await expect(page.getByText('Dollars in your wallet', { exact: true }).locator('..')).toContainText('$100.00', wait);
  await button(/^Review\b/).click(wait);
  await expect(page.getByRole('heading', { name: 'Send to this address' })).toBeVisible(wait);
  await expect(page.getByText(new RegExp('^' + friend + '$', 'i'))).toBeVisible();
  const projection = page.getByText('Dollars in your wallet', { exact: true }).locator('..').locator('b');
  await expect(projection).toContainText('$95.73');
  await projection.evaluate((e) => {
    e.textContent = '$125.00 → $120.73';
  });
  await expect(projection).toHaveText(/^\$100\.00\s*(?:→\s*)?\$95\.73$/);
  const hold = button(/^Hold to send \$4\.27/);
  const four = page.getByRole('textbox', { name: /last four|last 4/i });
  await expect(four).toBeVisible(wait);
  await expect(hold).toBeDisabled();
  await four.fill(friend.slice(-4));
  for (const risk of await page.getByRole('checkbox').all()) await risk.check();
  await expect(hold).toBeEnabled(wait);
  expect(browserWallet.sends).toHaveLength(0);
  await hold.click({ delay: 1200 });
  await expect.poll(() => browserWallet.sends[0]?.hash, wait).toBeTruthy();
  await mineBlocks(2);
  expect(await chainTransfers(browserWallet.sends[0].hash)).toEqual([{ token: TOKEN_USD.address, to: friend, value: 4_270_000n }]);
  const receipt = page.getByRole('region', { name: 'Move, send, add' });
  await expect(receipt.getByRole('heading', { name: 'It arrived' })).toBeVisible({ timeout: 60_000 });
  await expect(receipt.getByText('Arrived', { exact: true }).locator('..').locator('strong')).toHaveText('$4.27');
  await page.reload();
  await expectFront(page, 'next');
  expect(await balance(owner)).toBe(before - 4_270_000n);
  expect(await balance(friend)).toBe(4_270_000n);
  expect(await other(owner)).toBe(25_000_000n);
  expect(await other(friend)).toBe(0n);
  expect(browserWallet.sends).toHaveLength(1);
});

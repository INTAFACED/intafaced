// World: book, restart
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { journeyState, toUnits } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { addAuthenticator } from './identity-factors.mjs';
import { personDoor, totp } from './person-door.mjs';
import { CHAIN_ID, chainBalance, connectWhenAsked, fundOnTestChain, testChain } from './dex.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { partnerMainBalance } from './partner.mjs';
import { continueInWallet, testVenue, venueForThisFile } from './venue.mjs';

// J-wallet-01's Withdraw from spending: Money says what is free to withdraw, so Withdraw must take it from where
// it is. With TEST 1000 USDC at the TEST partner bank and nothing on the trading account, Money's Withdraw opens on the
// spending account, shows the partner's fee, and ends in the person's own wallet: the partner's transfer, after a fresh
// authenticator code and the wallet's own signature. It is no step of J-wallet-01, so it is a part file with its own
// person. Laptop (1440x900) and phone (390x844) each show the amount, its source and the key that goes on.
const J = 'J-wallet-01';
const LAPTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const run = journeyState(`${J}-withdraw-spending-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });
venueForThisFile(test);
const { codeFor, signInNow, door, resetSession, bankGet, bankPost } = personDoor(J, run, test);

test('Withdraw takes what Money says is free: TEST 100 of 1,000 USDC in Spending reaches the own wallet, with nothing on the trading account', async ({
  page,
}) => {
  test.setTimeout(420_000);
  run.reset({});
  const who = await signUp(page, 'jwws');
  await verify(page, who);
  const walletKey = testWalletKey();
  const owner = privateKeyToAccount(walletKey).address.toLowerCase();
  run.write({ who, walletKey });
  fundOnTestChain(owner, 'venue');
  await bankPost('testPartner.set', { custody: 'off' });
  await bankPost('currencies.add', { assetId: 'USDC' }).catch(() => undefined);
  await bankPost('testPartner.fund', { fundId: `${J}-${who.email}`.slice(0, 64), assetId: 'USDC', amount: '1000' });
  const { userId } = await door();
  const ledger = await (await door()).balances();

  const wallet = await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signInNow(page, who);
  const { secret, step } = await addAuthenticator(page, totp);
  run.write({ secret, step });
  resetSession();
  const shortOwner = `${owner.slice(0, 6)}…${owner.slice(-4)}`;
  const { token, tokenDecimals } = (await testVenue('/venue')).body.deposit;
  const walletBefore = await chainBalance(token, owner);

  await page.setViewportSize(LAPTOP);
  await page.goto('/money');
  await connectWhenAsked(page, page.getByTestId('assets-total'));
  const withdraw = page.getByTestId('assets-actions').getByRole('button', { name: 'Withdraw', exact: true });
  const sheet = page.getByRole('dialog', { name: 'Move money', exact: true });
  const go = sheet.getByRole('button', { name: /^Withdraw 100(\.00)? USDC$/ });
  for (const size of [PHONE, LAPTOP]) {
    await page.setViewportSize(size);
    await withdraw.click();
    await expect(sheet.getByText('1,000.00 available in your spending account', { exact: true })).toBeVisible({ timeout: 30_000 });
    await sheet.getByRole('button', { name: '100', exact: true }).click();
    await expect(sheet.getByText('Partner fee', { exact: true })).toBeVisible();
    await expect(sheet).toContainText(shortOwner);
    await expect(go).toBeInViewport({ ratio: 1 });
    await test.info().attach(`withdraw from spending at ${size.width}`, { body: await page.screenshot(), contentType: 'image/png' });
    if (size === PHONE) await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  }

  await go.click();
  const confirm = page.getByTestId('step-up-confirm');
  await confirm.getByLabel('Code from your authenticator app', { exact: true }).fill(await codeFor());
  const asked = wallet.requests.length;
  const sends = wallet.sends.length;
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
  await continueInWallet(page);
  const receipt = page.getByTestId('move-receipt');
  await expect(receipt).toHaveAttribute('data-status', 'done', { timeout: 60_000 });
  await expect(receipt).toContainText('Sent to your wallet');
  await expect(receipt).toContainText(shortOwner);
  const ready = page.getByText('From your spending account', { exact: true }).locator('xpath=..');
  await expect(ready, 'Money asks the partner again once the money has left').toContainText('900 USDC', { timeout: 20_000 });
  await test.info().attach('withdrawn to the wallet', { body: await page.screenshot(), contentType: 'image/png' });
  expect(wallet.requests.length - asked, 'the wallet signs one proof that it is the person’s').toBe(1);
  expect(wallet.sends.length - sends, 'and sends nothing itself').toBe(0);

  // Each side's own record: the partner holds 100 less, the wallet 100 more on the TEST chain, and one move, out, is kept.
  expect(toUnits(await partnerMainBalance(userId, 'USDC'))).toBe(toUnits('900'));
  await expect
    .poll(async () => (await chainBalance(token, owner)) - walletBefore, { timeout: 30_000 })
    .toBe(100n * 10n ** BigInt(tokenDecimals));
  const moves = await bankGet('ownMoves.list', { limit: 10 });
  expect(moves).toHaveLength(1);
  expect(moves[0]).toMatchObject({ direction: 'out', amount: '100', assetId: 'USDC', wallet: owner, status: 'sent', depositTx: null });
  expect(await (await door()).balances()).toEqual(ledger);
});

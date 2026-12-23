// World: book, restart
import { privateKeyToAccount } from 'viem/accounts';
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { journeyState, toUnits } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { addAuthenticator } from './identity-factors.mjs';
import { personDoor, totp } from './person-door.mjs';
import { CHAIN_ID, connectWhenAsked, testChain } from './dex.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { continueInWallet, testDeposit, testVenue, venueForThisFile, venueRecord } from './venue.mjs';

// J-wallet-01's Withdraw from the trading account over the venue's fast way (intafaced#16523): the review names the network,
// its fee and its time before anything is signed, the receipt says arrived only once the venue shows the money in the wallet,
// and with the fast way closed the standing one is reviewed with its own fee and time. It is no step of J-wallet-01, so it is
// a part file with its own person.
const J = 'J-wallet-01';
const LAPTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const run = journeyState(`${J}-withdraw-fast-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });
venueForThisFile(test);
const { codeFor, signInNow } = personDoor(J, run, test);

const switches = async (body) => {
  const res = await testVenue('/test/switches', body);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
};
test.afterAll(() => switches({ fastWithdrawals: null }));

test('Withdraw takes the fast way: TEST 100 of 1,000 USDC, with its network, fee and time before signing, and arrived only once it has arrived', async ({
  page,
}) => {
  test.setTimeout(420_000);
  run.reset({});
  const who = await signUp(page, 'jwwf');
  await verify(page, who);
  const walletKey = testWalletKey();
  const owner = privateKeyToAccount(walletKey).address.toLowerCase();
  run.write({ who, walletKey });
  expect(await testDeposit(owner, 'USDC', '1000', `${CHAIN_ID}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  const { token, tokenDecimals } = (await testVenue('/venue')).body.deposit;
  const way = (chainId, network, over = {}) => ({
    chainId,
    network,
    token,
    tokenDecimals,
    networkFee: '0.2',
    openingFee: '0',
    sendFee: '0.01',
    arrivalSeconds: 10,
    ...over,
  });
  const ways = [way(CHAIN_ID, 'TEST chain', { openingFee: '1' }), way(421_614, 'Arbitrum Sepolia', { networkFee: '0.3' })];
  await switches({ fastWithdrawals: ways });

  const wallet = await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signInNow(page, who);
  const { secret, step } = await addAuthenticator(page, totp);
  run.write({ secret, step });

  const picture = async (name) => {
    for (const [at, size] of Object.entries({ phone: PHONE, laptop: LAPTOP })) {
      await page.setViewportSize(size);
      await test.info().attach(`${name} at ${at}`, { body: await page.screenshot(), contentType: 'image/png' });
    }
  };
  await page.setViewportSize(LAPTOP);
  await page.goto('/money');
  await connectWhenAsked(page, page.getByTestId('assets-total'));
  const sheet = page.getByRole('dialog', { name: 'Move money', exact: true });
  const review = async () => {
    await page.getByTestId('assets-actions').getByRole('button', { name: 'Withdraw', exact: true }).click();
    await sheet.getByRole('button', { name: '100', exact: true }).click();
  };

  await review();
  await expect(sheet).toContainText('About 10 seconds', { timeout: 30_000 });
  for (const words of ['TEST chain', '0.20 USDC', '1.00 USDC, first withdrawal only', 'Up to 0.01 USDC', '99.80 USDC']) {
    await expect(sheet).toContainText(words);
  }
  await picture('the fast way before signing');
  await sheet.getByRole('button', { name: 'TEST chain', exact: true }).click();
  const other = page.locator('[data-way="421614"]').getByRole('button');
  await expect(other).toContainText('Up to 0.31 USDC');
  await expect(page.locator('[data-way="standing"]'), 'the standard way names all it costs, not only the network’s part').toContainText(
    '1.25 USDC',
  );
  await picture('the networks to choose from');
  await other.click();
  await expect(sheet).toContainText('99.70 USDC');

  const freeBefore = (await venueRecord(owner, '/balances')).value.find((b) => b.asset === 'USDC').free;
  await sheet.getByRole('button', { name: /^Withdraw 100(\.00)? USDC$/ }).click();
  // This wallet has never been linked to the account, so the withdrawal asks for that first and then goes on by itself.
  await page.getByTestId('move-connect').getByRole('button', { name: 'Connect to my account', exact: true }).click();
  await page.locator('[data-sheet="sign"]').getByRole('button', { name: 'Continue in wallet', exact: true }).click();
  const confirm = page.getByTestId('step-up-confirm');
  await confirm.getByLabel('Code from your authenticator app', { exact: true }).fill(await codeFor());
  const asked = wallet.requests.length;
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
  await continueInWallet(page);
  const receipt = page.getByTestId('move-receipt');
  await expect(receipt).toContainText('Left your trading account, on its way', { timeout: 30_000 });
  await expect(receipt).toHaveAttribute('data-status', 'waiting');
  await expect(receipt).toContainText('Arbitrum Sepolia');
  await picture('on its way');
  expect(wallet.requests.length - asked, 'the wallet signs once').toBe(1);
  const freeAfter = (await venueRecord(owner, '/balances')).value.find((b) => b.asset === 'USDC').free;
  expect(toUnits(freeBefore) - toUnits(freeAfter), 'the amount and the venue fee left the trading account, once').toBe(toUnits('100.01'));

  expect((await testVenue('/test/settle-withdrawals', {})).body.settled).toBeGreaterThan(0);
  await expect(receipt).toHaveAttribute('data-status', 'done', { timeout: 60_000 });
  await expect(receipt).toContainText('99.70 USDC');
  await picture('arrived');

  await switches({ fastWithdrawals: [] });
  await page.goto('/money');
  await connectWhenAsked(page, page.getByTestId('assets-total'));
  await review();
  await expect(sheet.getByTestId('move-way-fallback')).toBeVisible({ timeout: 30_000 });
  await expect(sheet).toContainText('About a minute');
  await picture('the standard way while the fast one is closed');
});

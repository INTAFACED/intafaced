// World: book, restart
import { test, expect } from './journey.mjs';
import { partnerMainBalance, partnerBookMoves, holdAtPartner, fundAtPartner } from './partner.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { CHAIN_ID, fundOnTestChain, testChain } from './dex.mjs';
import { chainRpc, chainUsd } from './chain-node.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { testVenue, venueForThisFile, venueRecord } from './venue.mjs';
import { expectFront, openWallet, walletPress } from './next-front.mjs';
import { FRONT, wallet } from './next-venue.mjs';
import { fromUnits, toUnits, api, restartService, restartWithSetting } from './stack.mjs';

venueForThisFile(test);
const wait = { timeout: 30_000 };
test.afterAll(async () => {
  restartWithSetting('identity', FRONT, null);
  expect((await testVenue('/test/switches', { fastWithdrawals: null })).status).toBe(200);
});
// Catches the spending limit being taken from combined wallet and trading funds, or a refused move leaving a debit on either leg.
test('J-derivatives-25 #3 a cent over Spending cannot reach either the wallet or trading', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const who = await signUp(page, 'spend');
  await verify(page, who);
  const session = await api(who);
  const user = session.userId;
  await holdAtPartner(who);
  await fundAtPartner(who, 'in-' + who.handle, 'USDC', '431.27');
  const partner = () => partnerMainBalance(user, 'USDC');
  const free = toUnits(await partner());
  expect(free).toBe(toUnits('431.27'));
  const moves = await partnerBookMoves(user);
  await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
  restartWithSetting('identity', FRONT, user);
  const { owner, privateKey } = await wallet('BTC-PERP');
  fundOnTestChain(owner, 'venue');
  const walletInPage = await installTestWallet(page, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
  await signIn(page, who, '/verification');
  const read = async (path) => (await venueRecord(owner, path)).value;
  const { withdrawable } = await read('/account-summary');
  const funds = await chainUsd(owner);
  const submissions = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /ownMove|ownTransfer|transferToWallet|venue\/submit/i.test(r.url()))
      submissions.push(new URL(r.url()).pathname);
  });
  const nonce = () => chainRpc('eth_getTransactionCount', [owner, 'pending']);
  const before = await nonce();
  const deposits = await read('/deposits');
  const panel = page.getByRole('region', { name: 'Move, send, add' });
  const select = (name, where) =>
    panel.getByRole('radiogroup', { name, exact: true }).getByRole('radio', { name: where, exact: true }).click();
  const amount = panel.getByRole('textbox', { name: /^Amount/ });
  const review = panel.getByRole('button', { name: /^Review\b/ });
  // Publish a withdrawal route on the same TEST chain that Spending accepts.
  const { token, tokenDecimals } = (await testVenue('/venue')).body.deposit;
  const fastWithdrawals = [
    {
      chainId: CHAIN_ID,
      network: 'TEST chain',
      token,
      tokenDecimals,
      networkFee: '0.2',
      openingFee: '1',
      sendFee: '0.01',
      arrivalSeconds: 10,
    },
  ];
  expect((await testVenue('/test/switches', { fastWithdrawals })).status).toBe(200);
  await page.goto('/money');
  await expectFront(page, 'next');
  const connect = walletPress(page);
  await expect(panel.getByRole('radiogroup', { name: 'From' }).or(connect).first()).toBeVisible(wait);
  if (await connect.isVisible()) await openWallet(page);
  await select('From', 'Spending');
  const unchanged = async () => {
    expect(submissions).toEqual([]);
    expect(walletInPage.sends).toHaveLength(0);
    expect(walletInPage.requests.filter((r) => r.method === 'eth_sendTransaction' || r.method === 'eth_signTypedData_v4')).toHaveLength(0);
    expect(toUnits(await partner())).toBe(free);
    expect(await partnerBookMoves(user)).toEqual(moves);
    expect(await nonce()).toBe(before);
    expect(await chainUsd(owner)).toBe(funds);
    expect((await read('/account-summary')).withdrawable).toBe(withdrawable);
    expect(await read('/deposits')).toEqual(deposits);
  };
  for (const to of ['Your wallet', 'Trading']) {
    await select('To', to);
    await amount.fill(fromUnits(free + toUnits('0.01')));
    await expect(panel).toContainText('431.27 USDC may leave Spending now.', wait);
    await expect(review).toBeDisabled();
    await unchanged();
    await amount.fill(fromUnits(free));
    await expect(review).toBeEnabled(wait);
    await unchanged();
  }
  // J-bank-31 #5. Going the other way must use the exchange limit even though the partner has a different balance.
  await select('From', 'Trading');
  await select('To', 'Spending');
  const trading = toUnits(withdrawable);
  expect(trading).toBeGreaterThan(free);
  expect(trading % toUnits('0.01')).toBe(0n);
  await amount.fill(fromUnits(trading + toUnits('0.01')));
  await panel.getByText(/USDC may leave trading now/).evaluate((el) => {
    el.textContent = '431.27 USDC may leave trading now.';
  });
  await expect(panel).toContainText(fromUnits(trading) + ' USDC may leave trading now.', wait);
  await expect(review).toBeDisabled();
  await unchanged();
  await amount.fill(fromUnits(trading));
  await expect(review).toBeEnabled(wait);
  await unchanged();
});

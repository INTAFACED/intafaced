// World: book, restart
import { test, expect } from './journey.mjs';
import { signIn } from './desk.mjs';
import { CHAIN_ID, fundOnTestChain, testChain } from './dex.mjs';
import { chainRpc, chainUsd } from './chain-node.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { expectFront, openWallet, walletPress } from './next-front.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { fromUnits, toUnits } from './stack.mjs';

const run = nextVenue('boundaries');
const wait = { timeout: 30_000 };
const cent = toUnits('0.01');

// Catches a cent below the bridge floor slipping through, or using the trading total in place of what can leave.
test('J-wallet-24 #3 the last cent under the deposit minimum and the first over the withdrawal maximum never reach signing', async ({
  page,
}) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await wallet('BTC-PERP');
  fundOnTestChain(owner, 'stable');
  const walletInPage = await installTestWallet(page, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
  await signIn(page, run.read().listed, '/verification');
  const read = async (path) => (await venueRecord(owner, path)).value;
  const venue = await testVenue('/venue');
  expect(venue.status).toBe(200);
  const { minimum } = venue.body.deposit;
  expect(toUnits(minimum)).toBeGreaterThan(cent);
  const { withdrawable } = await read('/account-summary');
  const funds = await chainUsd(owner);
  expect(funds).toBeGreaterThan(0n);
  const nonce = async () => chainRpc('eth_getTransactionCount', [owner, 'pending']);
  const before = await nonce();
  const deposits = await read('/deposits');
  let submits = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/venue/submit')) submits++;
  });
  const panel = page.getByRole('region', { name: 'Move, send, add' });
  const select = (name, where) =>
    panel.getByRole('radiogroup', { name, exact: true }).getByRole('radio', { name: where, exact: true }).click();
  const amount = panel.getByRole('textbox', { name: /^Amount/ });
  const review = panel.getByRole('button', { name: /^Review\b/ });
  const open = async (inbound) => {
    await page.goto('/money');
    await expectFront(page, 'next');
    const connect = walletPress(page);
    const ready = panel.getByRole('radiogroup', { name: 'From' });
    await expect(ready.or(connect).first()).toBeVisible(wait);
    if (await connect.isVisible()) await openWallet(page);
    await select('From', inbound ? 'Your wallet' : 'Trading');
    await select('To', inbound ? 'Trading' : 'Your wallet');
  };
  const untouched = async () => {
    expect(walletInPage.sends.length).toBe(0);
    expect(walletInPage.requests.filter((r) => r.method === 'eth_sendTransaction' || r.method === 'eth_signTypedData_v4').length).toBe(0);
    expect(submits).toBe(0);
    expect(await nonce()).toBe(before);
    expect(await chainUsd(owner)).toBe(funds);
    expect((await read('/account-summary')).withdrawable).toBe(withdrawable);
    expect(await read('/deposits')).toEqual(deposits);
  };
  expect(BigInt(await chainRpc('eth_getBalance', [owner, 'latest']))).toBe(0n);
  await open(true);
  await amount.fill(minimum);
  await expect(panel).toContainText(/You need ETH on .* for the network.s fee/, wait);
  await expect(review).toBeDisabled();
  await untouched();
  await chainRpc('anvil_setBalance', [owner, '0x' + (10n ** 18n).toString(16)]);
  await open(true);
  await amount.fill(fromUnits(toUnits(minimum) - cent));
  await panel.getByText(/The least is/).evaluate((el) => {
    el.textContent = 'The least is 4.99 USDC.';
  });
  await expect(panel).toContainText('The least is ' + minimum + ' USDC. Less than that is never credited and doesn’t come back.', wait);
  await expect(review).toBeDisabled();
  await untouched();
  await amount.fill(minimum);
  await review.click();
  await expect(panel.getByRole('heading', { name: 'Move to trading' })).toBeVisible(wait);
  await expect(panel.getByText('Arrives', { exact: true }).locator('..')).toContainText('$' + minimum + '.00');
  await untouched();
  await open(false);
  await amount.fill(fromUnits(toUnits(withdrawable) + cent));
  const dollars = BigInt(withdrawable).toLocaleString('en-US');
  await expect(panel).toContainText(dollars + ' USDC may leave trading now.', wait);
  await expect(review).toBeDisabled();
  await untouched();
  await amount.fill(withdrawable);
  await expect(review).toBeEnabled(wait);
  await untouched();
});

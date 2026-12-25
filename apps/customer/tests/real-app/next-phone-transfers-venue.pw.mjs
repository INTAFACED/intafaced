// World: book, restart
import { enrolOnAccount } from './next-authenticator.mjs';
import { nextCode } from './identity-factors.mjs';
import { totp } from './person-door.mjs';
import { CHAIN_ID, fundOnTestChain, testChain } from './dex.mjs';
import { chainUsd, mineBlocks } from './chain-node.mjs';
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { testDeposit, venueInfo, venueRecord } from './venue.mjs';
import { button, openReview } from './next-phone.mjs';
import { openAtHome } from './next-phone-wallet.mjs';
import { expectFront } from './next-front.mjs';
import { nextVenue, wallet } from './next-venue.mjs';

const phone = devices['iPhone 15'];
test.use({ ...phone, viewport: { width: 393, height: 852 }, browserName: 'webkit', channel: '', launchOptions: {} });
const run = nextVenue('phone-transfers', { secondUser: true });

// Catches a phone review hiding the withdrawal fee, or a deposit leaving the wallet twice while waiting for its receipt.
test('the phone adds dollars to trading and withdraws to the same wallet once with both fees included', async ({ page }) => {
  test.setTimeout(360_000);
  page.setDefaultTimeout(30_000);
  const { other } = run.read();
  const { privateKey, owner } = await wallet('BTC-PERP');
  fundOnTestChain(owner, 'venue');
  const browserWallet = await installTestWallet(page, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
  await signIn(page, other, '/verification');
  const auth = await enrolOnAccount(page, totp, true);
  const before = await chainUsd(owner);
  const read = async (path) => (await venueRecord(owner, path)).value;
  const free = async () => (await read('/balances')).find((x) => x.asset === 'USDC').free;
  expect(await free()).toBe('1000');
  const wait = { timeout: 60_000 };
  const money = async (total) => {
    const { equity } = await read('/account-summary');
    expect('$' + BigInt(equity).toLocaleString('en-US') + '.00').toBe(total);
    await page.goto('/money');
    await expectFront(page, 'next');
    const trading = page.getByRole('region', { name: 'Where it lies' }).getByRole('button', { name: /^Trading\b/ });
    await expect(trading.getByText(/^\$/)).toHaveText(total, wait);
  };
  const fact = (sheet, name) => sheet.getByText(name, { exact: true }).locator('..');
  const choose = async (inbound) => {
    await button(page, inbound ? 'Add' : 'Withdraw').tap();
    if (inbound) await button(page, /^From your wallet to trading/).tap();
    const amount = page.getByRole('textbox', { name: /^Amount/ });
    await amount.fill(inbound ? '25' : '11');
    await amount.blur();
    const review = button(page, 'Review');
    await openReview(page, review, new Set());
    const hold = button(page, inbound ? /^Hold to move \$25\.00$/ : /^Hold to withdraw \$11\.00$/);
    const reviewSheet = page.getByRole('dialog').filter({ has: hold });
    await expect(fact(reviewSheet, 'Leaves')).toContainText(inbound ? '$25.00' : '$11.00');
    await expect(fact(reviewSheet, 'Fee')).toContainText(inbound ? /About|Less than|The network’s own/ : '$1.25');
    await expect(fact(reviewSheet, 'Arrives')).toContainText(inbound ? '$25.00' : '$9.75');
    for (const risk of await reviewSheet.getByRole('checkbox').all()) await risk.check();
    await expect(hold).toBeEnabled();
    await hold.click({ delay: 1200 });
  };
  const received = async (lead, amount) => {
    const sheet = page.getByRole('dialog').filter({ has: page.getByText(lead, { exact: true }) });
    await expect(fact(sheet, 'Arrived').getByText(amount, { exact: true })).toHaveText(amount, wait);
  };
  await openAtHome(page);
  await money('$1,000.00');
  await choose(true);
  await expect.poll(() => browserWallet.sends[0]?.hash, wait).toBeTruthy();
  await mineBlocks(2);
  await expect.poll(free, wait).toBe('1025');
  expect(await read('/deposits')).toMatchObject([{ asset: 'USDC', amount: '25', status: 'credited', txHash: browserWallet.sends[0].hash }]);
  expect(await chainUsd(owner)).toBe(before - 25_000_000n);
  await received('Arrived in trading', '$25.00');
  // Scratch only: a second credit at the TEST venue, without a second wallet send.
  await testDeposit(owner, 'USDC', '25', (await venueInfo()).chainId + ':0x' + 'ab'.repeat(32) + ':0');
  await money('$1,025.00');
  await choose(false);
  const code = page.getByRole('textbox', { name: /^Code/ });
  await expect(code).toBeVisible(wait);
  await code.fill((await nextCode(totp, auth.secret, auth.step)).code);
  await button(page, /^Confirm the code/).tap();
  await expect.poll(free, wait).toBe('1014');
  await expect.poll(() => chainUsd(owner), wait).toBe(before - 25_000_000n + 9_750_000n);
  await received('Arrived in your wallet', '$9.75');
  await money('$1,014.00');
  expect(browserWallet.sends).toHaveLength(1);
  expect(await read('/deposits')).toHaveLength(1);
});

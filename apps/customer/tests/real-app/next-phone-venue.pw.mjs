// World: book, restart
import { addAuthenticator, nextCode } from './identity-factors.mjs';
import { totp } from './person-door.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { CHAIN_ID, TOKEN_USD, TOKEN_USDC, chainBalance, fundOnTestChain, testChain } from './dex.mjs';
import { chainTransfers, chainUsd, mineBlocks } from './chain-node.mjs';
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { api, restartWithSetting, signOutBrowser, toUnits } from './stack.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { venueInfo, venueRecord } from './venue.mjs';
import { expectFront, signInThere } from './next-front.mjs';
import { nextVenue, wallet, START, FRONT } from './next-venue.mjs';
import { afterClosing } from './next-balances.mjs';

import { coinsOnRecord } from './next-coins.mjs';
// Unread notices also belong to the button. Check the whole handle separately.
const namedAccount = (page, handle) => page.getByRole('button').filter({ has: page.getByText(handle, { exact: true }) });
const phone = devices['iPhone 15'];
test.use({ ...phone, viewport: { width: 393, height: 852 }, browserName: 'webkit', channel: '', launchOptions: {} });
const run = nextVenue('phone');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const coin = async (page) => {
  await page.goto('/home');
  await expectFront(page, 'next');
  await expect(page.locator('html')).toHaveAttribute('data-phone', '');
  await button(page.getByRole('navigation', { name: 'Rooms' }), 'Markets').tap({ timeout: 30_000 });
  await button(page.getByRole('region', { name: 'Markets', exact: true }), /^(Bitcoin|BTC)\b/).tap({ timeout: 30_000 });
};

async function allow(sheet, until, asked, browserWallet) {
  const names = ['Open your wallet', 'Allow trading', 'Agree to the fee', 'Allow stops'];
  const next = async () => {
    if ((await until.isVisible()) && (await until.isEnabled())) return 'ready';
    for (const name of names) {
      const step = button(sheet, name);
      if (!asked.has(name) && (await step.isVisible()) && (await step.isEnabled())) return name;
    }
    return null;
  };
  for (let i = 0; i <= names.length; i++) {
    let choice = null;
    await expect
      .poll(async () => (choice = await next()), {
        timeout: 30_000,
        message: 'Only a new permission or the final action can follow a grant',
      })
      .not.toBeNull();
    if (choice === 'ready') return;
    const grant = button(sheet, choice);
    // A late reply may replace the prompt as it scrolls into view. Only count a tap that was delivered.
    const before = browserWallet?.requests.length;
    try {
      // The action bar changes in place as the sheet scrolls. Check actionability without sending a touch.
      await grant.tap({ trial: true, timeout: 5000 });
      await grant.tap({ timeout: 5000 });
      asked.add(choice);
    } catch (e) {
      if ((await grant.isVisible()) || (await next()) === null) throw e;
      continue;
    }
    if (choice === 'Agree to the fee' && browserWallet) {
      await expect
        .poll(() => browserWallet.requests.length, { timeout: 30_000, message: 'The fee prompt reaches the wallet exactly once' })
        .toBe(before + 1);
    }
  }
  throw new Error('trading permission did not settle');
}
// Catches: the phone authorising the wrong side, losing protection or charging again on a hold. The desk never opens the phone sheets.
test('on the phone a short keeps its stop and target until closed and the three totals agree', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  const { chainId } = await venueInfo();
  const browserWallet = await installTestWallet(page, { privateKey, chainId });
  const { listed } = run.read();
  await signIn(page, listed, '/verification');
  await page.goto('/home');
  await expectFront(page, 'next');
  await expect(namedAccount(page, listed.handle)).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(namedAccount(page, listed.handle)).toBeVisible({ timeout: 30_000 });
  await coin(page);
  await button(page, 'Short').tap({ timeout: 30_000 });
  const field = (name) => page.getByRole('textbox', { name });
  await field(/^Worth/).fill('600');
  await field('Stop, a price').fill('62000');
  await field('Target, a price').fill('57000');
  await field('Target, a price').blur();
  const asked = new Set();
  const review = button(page, 'Review');
  await allow(page.getByRole('dialog', { name: 'Short Bitcoin', exact: true }), review, asked, browserWallet);
  await review.tap();
  const hold = button(page, /^Hold to short BTC$/i);
  await allow(page.getByRole('dialog', { name: 'Short BTC', exact: true }), hold, asked, browserWallet);
  const sheet = page.getByRole('dialog').filter({ has: hold });
  await expect(sheet.getByText(/^Stop at 62,000/)).toBeVisible();
  await expect(sheet.getByText(/^Target at 57,000/)).toBeVisible();
  const size = (await sheet.getByText('Size', { exact: true }).locator('..').locator('b').innerText()).split(' ')[0];
  expect(toUnits(size)).toBeGreaterThan(0n);
  const record = async (path) => (await venueRecord(owner, path)).value;
  const entries = async () => (await record('/order-history')).filter(({ order }) => !order.reduceOnly && !order.trigger).length;
  expect(await entries()).toBe(0);
  // A tap is not consent. Only a sustained press may start the submission.
  await hold.tap();
  await expect(hold).toBeEnabled();
  expect(await entries()).toBe(0);
  await hold.click({ delay: 1200 });
  await expect
    .poll(async () => (await record('/positions')).map((p) => [p.symbol, p.side, toUnits(p.size)]), { timeout: 30_000 })
    .toEqual([['BTC-PERP', 'short', toUnits(size)]]);
  await expect
    .poll(
      async () =>
        (await record('/open-orders')).map((o) => [o.symbol, o.side, o.reduceOnly, o.trigger?.role, toUnits(o.trigger.price)]).sort(),
      { timeout: 30_000 },
    )
    .toEqual([
      ['BTC-PERP', 'buy', true, 'stop_loss', toUnits('62000')],
      ['BTC-PERP', 'buy', true, 'take_profit', toUnits('57000')],
    ]);
  await coin(page);
  await button(page, 'Close').tap({ timeout: 30_000 });
  const close = button(page, /^Hold to close BTC$/i);
  await allow(page.getByRole('dialog', { name: 'Close BTC', exact: true }), close, new Set());
  await expect(close).toBeEnabled();
  await close.click({ delay: 1200 });
  await expect.poll(() => record('/positions'), { timeout: 30_000 }).toEqual([]);
  await expect.poll(() => record('/open-orders'), { timeout: 30_000 }).toEqual([]);
  await afterClosing(page, owner, START, true);
  expect(await entries()).toBe(1);
});

async function openWallet(page) {
  await page.goto('/home');
  await expectFront(page, 'next');
  await page.getByRole('button', { name: /^Open your wallet/ }).tap();
  await expect(page.getByRole('region', { name: 'What you own' }).getByText('Dollars in trading', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
}

// Catches a phone sale reducing a future or selling the whole coin balance instead of the quantity in the sheet.
test('on the phone a coin stays in trading and only the part reviewed is sold', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  const browserWallet = await installTestWallet(page, { privateKey, chainId: (await venueInfo()).chainId });
  const { listed } = run.read();
  restartWithSetting('identity', FRONT, 'everyone');
  // First visit records the new front. Keep that preference and expire just the session.
  await signIn(page, listed, '/verification');
  await page.goto('/home');
  await expectFront(page, 'next');
  await signOutBrowser(page.context());
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  await signInThere(page, listed);
  await expect(namedAccount(page, listed.handle)).toBeVisible({ timeout: 30_000 });
  await openWallet(page);
  await coinsOnRecord(
    page,
    owner,
    async (buy, typed) => {
      await coin(page);
      const side = buy ? 'Buy' : 'Sell';
      await button(page.getByRole('dialog', { name: 'Bitcoin', exact: true }), side).tap();
      const form = page.getByRole('dialog', { name: side + ' Bitcoin', exact: true });
      const amount = form.getByRole('textbox', { name: buy ? /^You pay/ : /^You sell/ });
      await amount.fill(typed);
      await amount.blur();
      const asked = new Set();
      const review = button(form, 'Review');
      await allow(form, review, asked, browserWallet);
      await review.tap();
      const sheet = page.getByRole('dialog', { name: buy ? 'Buy BTC' : 'Sell part of your BTC', exact: true });
      const hold = button(sheet, buy ? /^Hold to buy BTC$/i : /^Hold to sell part of your BTC$/i);
      await allow(sheet, hold, asked, browserWallet);
      return { hold, size: sheet.getByText('Size', { exact: true }).locator('..').locator('b') };
    },
    async () => {
      await page.goto('/home');
      return (owned, shown) => owned.getByText(shown + ' BTC', { exact: true });
    },
    '0.000001',
  );
});

// Catches a phone review hiding the withdrawal fee, or a deposit leaving the wallet twice while waiting for its receipt.
test('the phone adds dollars to trading and withdraws to the same wallet once with both fees included', async ({ page }) => {
  test.setTimeout(360_000);
  page.setDefaultTimeout(30_000);
  const { other } = run.read();
  restartWithSetting('identity', FRONT, (await api(other)).userId);
  const { privateKey, owner } = await wallet('BTC-PERP');
  fundOnTestChain(owner, 'venue');
  const browserWallet = await installTestWallet(page, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
  await signIn(page, other, '/verification');
  const auth = await addAuthenticator(page, totp);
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
    await allow(page, review, new Set());
    await review.tap();
    const hold = button(page, inbound ? /^Hold to move \$25\.00$/ : /^Hold to move \$11\.00$/);
    const reviewSheet = page.getByRole('dialog').filter({ has: hold });
    await expect(fact(reviewSheet, 'Leaves')).toContainText(inbound ? '$25.00' : '$11.00');
    await expect(fact(reviewSheet, 'Fee')).toContainText(inbound ? 'None' : '$1.25');
    await expect(fact(reviewSheet, 'Arrives')).toContainText(inbound ? '$25.00' : '$9.75');
    for (const risk of await reviewSheet.getByRole('checkbox').all()) await risk.check();
    await expect(hold).toBeEnabled();
    await hold.click({ delay: 1200 });
  };
  const received = async (amount) => {
    const sheet = page.getByRole('dialog').filter({ has: page.getByText('It arrived', { exact: true }) });
    await expect(fact(sheet, 'Arrived').getByText(amount, { exact: true })).toHaveText(amount, wait);
  };
  await openWallet(page);
  await money('$1,000.00');
  await choose(true);
  await expect.poll(() => browserWallet.sends[0]?.hash, wait).toBeTruthy();
  await mineBlocks(2);
  await expect.poll(free, wait).toBe('1025');
  expect(await read('/deposits')).toMatchObject([{ asset: 'USDC', amount: '25', status: 'credited', txHash: browserWallet.sends[0].hash }]);
  expect(await chainUsd(owner)).toBe(before - 25_000_000n);
  await received('$25.00');
  await money('$1,025.00');
  await choose(false);
  const code = page.getByRole('textbox', { name: /^Code/ });
  await expect(code).toBeVisible(wait);
  await code.fill((await nextCode(totp, auth.secret, auth.step)).code);
  await button(page, /^Confirm the code/).tap();
  await expect.poll(free, wait).toBe('1014');
  await expect.poll(() => chainUsd(owner), wait).toBe(before - 25_000_000n + 9_750_000n);
  await received('$9.75');
  await money('$1,014.00');
  expect(browserWallet.sends).toHaveLength(1);
  expect(await read('/deposits')).toHaveLength(1);
});

// Catches a reviewed recipient or a fractional dollar changing between the address check and the signed transfer.
test('on the phone send dollars to the checked address once and reconcile both wallets on the chain', async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(30_000);
  const { listed: sender } = run.read();
  restartWithSetting('identity', FRONT, sender.userId);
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
  await page.getByRole('button', { name: /^Open your wallet/ }).tap(wait);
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
  await expect(page.getByText(/^\$100\.00 can go, from your wallet/)).toBeVisible(wait);
  await button(page, 'Review').tap(wait);
  const hold = button(page, /^Hold to send \$4\.27$/);
  const sheet = page.getByRole('dialog').filter({ has: hold });
  await sheet.getByText(new RegExp('^' + friend + '$', 'i')).evaluate((el) => {
    const t = el.textContent;
    el.textContent = t.slice(0, 12) + (t[12] === '0' ? '1' : '0') + t.slice(13);
  });
  await expect(sheet.getByText(new RegExp('^' + friend + '$', 'i'))).toBeVisible(wait);
  await expect(sheet.getByText('Dollars in your wallet', { exact: true }).locator('..').locator('b')).toHaveText('$100.00 → $95.73');
  const four = sheet.getByRole('textbox', { name: /last four|last 4/i });
  await expect(four).toBeVisible(wait);
  for (const risk of await sheet.getByRole('checkbox').all()) await risk.check();
  await four.fill(friend.slice(-3));
  await expect(hold).toBeDisabled();
  // A complete answer is checked when held. A wrong one must stop before the wallet is asked.
  const signatures = browserWallet.requests.length;
  await four.fill(friend.endsWith('0000') ? 'ffff' : '0000');
  await four.blur();
  await expect(hold).toBeEnabled(wait);
  await hold.click({ delay: 1200 });
  await expect(sheet.getByText(/aren.t the last four characters.*Nothing was sent/i)).toBeVisible(wait);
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
  const receipt = page.getByRole('dialog').filter({ has: page.getByText('It arrived', { exact: true }) });
  await expect(receipt.getByText('Arrived', { exact: true }).locator('..')).toContainText('$4.27', { timeout: 60_000 });
  await page.reload();
  await expectFront(page, 'next');
  expect(await balance(owner)).toBe(before - 4_270_000n);
  expect(await balance(friend)).toBe(4_270_000n);
  expect(await other(owner)).toBe(25_000_000n);
  expect(await other(friend)).toBe(0n);
  expect(browserWallet.sends).toHaveLength(1);
});

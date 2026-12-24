// World: book, restart
import { enrolOnAccount } from './next-authenticator.mjs';
import { nextCode } from './identity-factors.mjs';
import { totp } from './person-door.mjs';
import { CHAIN_ID, fundOnTestChain, testChain } from './dex.mjs';
import { chainUsd, mineBlocks } from './chain-node.mjs';
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { api, restartWithSetting, signOutBrowser, toUnits } from './stack.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { venueInfo, venueRecord } from './venue.mjs';
import { CHOOSE, chooseWallet, expectFront, openWallet, signInThere } from './next-front.mjs';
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

/**
 * Whether a button can be pressed, asked in one question. `isEnabled()` waits for its element: when the button changed its words after
 * `isVisible()` had seen the old ones, the walk stood still for its whole 30 seconds with the new prompt in plain sight (#17574).
 */
const ready = (one) => one.and(one.page().getByRole('button', { disabled: false })).isVisible();

async function allow(sheet, until, asked, browserWallet) {
  const names = ['Open your wallet', CHOOSE, 'Allow trading', 'Agree to the fee', 'Allow stops'];
  const next = async () => {
    if (await ready(until)) return 'ready';
    for (const name of names) if (!asked.has(name) && (await ready(button(sheet, name)))) return name;
    return null;
  };
  let looks = 0;
  for (let i = 0; i <= names.length; i++) {
    let choice = null;
    await expect
      .poll(async () => (choice = await next()), {
        timeout: 30_000,
        message: `Only a new permission or the final action can follow a grant. Pressed so far: ${[...asked].join(', ') || 'nothing'}`,
      })
      .not.toBeNull();
    if (choice === 'ready') return;
    const grant = button(sheet, choice);
    // A late reply may replace the prompt as it scrolls into view. Only count a tap that was delivered.
    const before = browserWallet?.requests.length;
    let sent = false;
    try {
      // The action bar changes in place as the sheet scrolls. Check actionability without sending a touch.
      await grant.tap({ trial: true, timeout: 5000 });
      sent = true;
      await grant.tap({ timeout: 5000 });
      asked.add(choice);
    } catch (e) {
      // On a slow machine the sheet can take longer than one look to come to rest. While the prompt stands there and no touch was sent,
      // it is looked at again, six times in all (#17667).
      if (!/performing tap action/.test(e.message) && (await ready(grant)) && ++looks < 6) {
        i--;
        continue;
      }
      // On a slow machine what follows a prompt that is gone comes after more than one look: the page still reads. It has to come, or
      // this is the failure of the tap.
      const follows = async () => !(await grant.isVisible()) && (await next()) !== null;
      await expect
        .poll(follows, { timeout: 30_000 })
        .toBe(true)
        .catch(() => {
          throw e;
        });
      // Only a tap that was performed counts: then a second prompt for the same permission fails.
      if (!sent || !/performing tap action/.test(e.message)) continue;
      asked.add(choice);
    }
    if (choice === CHOOSE) await chooseWallet(until.page(), 'tap');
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

async function openAtHome(page) {
  await page.goto('/home');
  await expectFront(page, 'next');
  await openWallet(page, 'tap');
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
  // The first visit, in a browser that was never here. Keep what it remembers and expire just the session.
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  await signInThere(page, listed);
  await expect(namedAccount(page, listed.handle)).toBeVisible({ timeout: 30_000 });
  await signOutBrowser(page.context());
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  await signInThere(page, listed);
  await expect(namedAccount(page, listed.handle)).toBeVisible({ timeout: 30_000 });
  await openAtHome(page);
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

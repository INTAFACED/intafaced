// World: book, restart
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as viem from 'viem';
import * as accounts from 'viem/accounts';
import { standInHost, standInOwnerProvider, standInService } from '../../../../tooling/scripts/stand-in-owner-provider.mjs';
import { test, expect, devices } from './journey.mjs';
import { mailedLines, nextMailedCode, restartService, signUpInBrowser } from './stack.mjs';
import { device, recorded } from './embedded-wallet.mjs';
import { PASSKEY_ORIGIN } from './identity-factors.mjs';
import { chainRpc, chainUsd, whileNothingIsMined } from './chain-node.mjs';
import { fundOnTestChain } from './dex.mjs';
import { emptyIfThere, expectFront, expectSignedIn, fillTicket, readyToTrade, review, send, theTrade } from './next-front.mjs';
import { asHyperliquid, START } from './next-venue.mjs';
import { testDeposit, testVenueMinuteHasRoom, venueForThisFile, venueRecord } from './venue.mjs';
import { signedOnVenue, venueNow } from './venue-door.mjs';

// The wallet here is one of the provider that we pay, which opens with a passkey and nothing else. What stands for that provider is as strict as its
// documentation: it runs in this walk, our service asks it by the stack's own key, and the page is led to it where it would go to the provider.
const wait = { timeout: 30_000 };
test.describe.configure({ mode: 'default' });
test.use({ baseURL: PASSKEY_ORIGIN });
const provider = standInOwnerProvider({ viem, accounts, origins: [PASSKEY_ORIGIN], service: standInService() });
/** External: the two signers of the provider's own sealed machines, which the page knows by heart. Read there, so that they stand in one place. */
const [GIVES, TAKES] = readFileSync(new URL('../../src/features/protocol/embedded-wallet/owner-sealed.ts', import.meta.url), 'utf8').match(
  /\b04[0-9a-f]{128}\b/g,
);
let host;
test.beforeAll(async () => {
  test.setTimeout(300_000);
  host = await standInHost(provider);
  await restartService(['identity', 'protocol'], {
    LOCAL_STACK_USER_VENUE: 'on',
    LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: 'turnkey',
    LOCAL_STACK_TEST_OWNER_PROVIDER: host.url,
    LOCAL_STACK_PAID_SIGNATURES_PER_MONTH: '400',
  });
});
// After the restart above, which begins the exchange anew: it would have forgotten how it takes orders.
venueForThisFile(test, 'on', { ready: asHyperliquid });
test.afterAll(async () => {
  test.setTimeout(180_000);
  await restartService(['identity', 'protocol'], { LOCAL_STACK_USER_VENUE: 'on' });
  await host?.close();
});

/** Somebody's device: a browser of its own with a place for passkeys that is its alone. `isNew`: nobody has signed in on it before. */
async function someDevice(browser, more = {}, isNew = true) {
  const context = await browser.newContext({ baseURL: PASSKEY_ORIGIN, ...more });
  if (isNew) await context.clearCookies();
  await context.route('https://api.turnkey.com/**', async (route) => {
    const asked = route.request();
    const answer = await route.fetch({ url: asked.url().replace('https://api.turnkey.com', host.url) });
    await route.fulfill({ response: answer });
  });
  await context.route(/\/assets\/.+\.js$/, async (route) => {
    const answer = await route.fetch();
    const code = await answer.text();
    await route.fulfill({
      response: answer,
      body: code.replaceAll(GIVES, provider.signers.givesKeys).replaceAll(TAKES, provider.signers.takesCodes),
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  // A page may still be loading when its device goes: what the two routes above were reading for it is lost with it, and that is no fault.
  const gone = async () => {
    await context.unrouteAll({ behavior: 'ignoreErrors' });
    await context.close();
  };
  return { page, passkeys: await device(page), gone };
}
const phone = () => {
  const { defaultBrowserType: _, ...it } = devices['iPhone 15'];
  return { ...it, viewport: { width: 393, height: 852 } };
};
const button = (within, name) => within.getByRole('button', { name, exact: true });
const card = (page) => page.getByRole('dialog', { name: /^(Set up your wallet|Your wallet)$/ });
const picture = async (page, name) => {
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path });
  await test.info().attach(name, { path, contentType: 'image/png' });
};
/** Signs in with the password, and a mailed code where this browser is new. */
async function comeIn(page, who) {
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  await button(page, 'Password').click(wait);
  await page.getByLabel('Email, phone or handle', { exact: true }).fill(who.handle);
  await page.getByLabel('Password', { exact: true }).fill(who.password);
  const seen = mailedLines(who.email, 'new-device-code').length;
  await button(page, 'Sign in').click();
  await expect(page.getByRole('heading', { name: 'Verify this browser' })).toBeVisible(wait);
  const code = page.getByLabel('6-digit code', { exact: true });
  await code.fill(await nextMailedCode(who.email, seen, 20_000, 'new-device-code'));
  await expect(page).not.toHaveURL(/\/login/, wait);
  await emptyIfThere(code);
  await expectFront(page, 'next');
}
async function openCard(page) {
  await page.goto('/uc/account');
  await expectFront(page, 'next');
  await page
    .getByRole('button', { name: /^Your wallet/ })
    .first()
    .click(wait);
  await expect(card(page)).toBeVisible(wait);
  return card(page);
}
const ASKED = 'Someone asked for a new passkey to your wallet';
// The one that can still be stopped is written as its own notice, with the moment it can be stopped until.
const notices = (who, change) =>
  mailedLines(who.email, 'factor-changed').filter((line) => line.includes(` change=${change}`) || line.includes(` notice=${change}`))
    .length;

// Catches: a wallet that is gone with its only phone, one that somebody with the mailbox opens without its owner hearing of it, and a new wallet handed
// out as the old one.
test('a phone with the only passkey is lost, and a laptop trades on with the same wallet; whoever only has the mail is stopped', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const handle = 'wl' + randomBytes(7).toString('hex');
  const who = { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(12).toString('hex')}-9a` };

  const first = await someDevice(browser, phone(), false);
  await signUpInBrowser(first.page, who);
  await expectFront(first.page, 'next');
  let box = await openCard(first.page);
  await button(box, 'Create wallet').click(wait);
  const address = (await box.getByText(/^0x[0-9a-f]{40}$/i).innerText(wait)).toLowerCase();
  const wallet = (await recorded(who)).wallet;
  expect(wallet).toMatchObject({ provider: 'turnkey', test: false });
  expect(wallet.address.toLowerCase()).toBe(address);
  const atProvider = provider.personAt(wallet.providerWalletId);
  expect(await first.passkeys.held()).toHaveLength(1);
  await expect(box.getByText('If you lose this device:')).toBeVisible(wait);

  // Money in it, and the page says by itself what would be lost with the phone.
  const venue = await venueNow();
  expect(await testDeposit(address, 'USDC', START, `${venue.chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  await signedOnVenue(venue, accounts.privateKeyToAccount(atProvider.privateKey), {
    kind: 'update_leverage',
    symbol: 'BTC-PERP',
    leverageBps: 50_000,
    marginMode: 'isolated',
  });
  await first.page.goto('/home');
  await expectFront(first.page, 'next');
  const warns = first.page.getByRole('button', { name: /^If you lose this device, your wallet is gone/ });
  await expect(warns).toBeVisible({ timeout: 60_000 });
  await picture(first.page, 'phone-1-home-says-it');
  await warns.click();
  box = card(first.page);
  const on = box.getByRole('button', { name: /^Let an email code back in/ });
  await expect(on, 'the whole address stands there before the passkey says yes').toContainText(who.email, wait);
  await on.click();
  await expect(box.getByText('A code by email lets you back in after a wait.')).toBeVisible(wait);
  expect(atProvider.email).toBe(who.email);
  await picture(first.page, 'phone-2-mail-is-on');

  // Somebody who reads their mail and knows their password: the page lets them ask, and the owner hears of it everywhere.
  const thief = await someDevice(browser);
  await comeIn(thief.page, who);
  const theirs = await openCard(thief.page);
  await theirs.getByRole('button', { name: /^Get a new passkey by email/ }).click(wait);
  await expect(theirs.getByText(ASKED)).toBeVisible(wait);
  await expect(button(theirs, 'Email me the code'), 'not before the wait is over').toHaveCount(0);
  await expect.poll(() => notices(who, 'wallet_recovery_started'), wait).toBe(1);
  await first.page.goto('/home');
  await expectFront(first.page, 'next');
  const heard = first.page.getByRole('button', { name: new RegExp(`^${ASKED}`) });
  await expect(heard).toBeVisible({ timeout: 60_000 });
  await picture(first.page, 'phone-3-the-owner-sees-it');
  await heard.click();
  await button(card(first.page), 'Stop it').click(wait);
  await expect(card(first.page).getByText(/^Stopped\. No new passkey opens your wallet\./)).toBeVisible(wait);
  await picture(first.page, 'phone-4-stopped');
  await expect.poll(() => notices(who, 'wallet_recovery_stopped'), wait).toBe(1);
  await thief.page.reload();
  await expectFront(thief.page, 'next');
  const after = await openCard(thief.page);
  await expect(after.getByRole('button', { name: /^Get a new passkey by email/ })).toBeVisible(wait);
  await expect(after.getByText(ASKED)).toHaveCount(0);
  expect(atProvider.passkeys).toHaveLength(1);
  await thief.gone();

  // The phone is at the bottom of the sea, and its passkey with it.
  const lost = atProvider.passkeys[0].credentialId;
  await first.gone();
  const laptop = await someDevice(browser, { viewport: { width: 1710, height: 980 } });
  await comeIn(laptop.page, who);
  box = await openCard(laptop.page);
  await box.getByRole('button', { name: /^Get a new passkey by email/ }).click(wait);
  await expect(box.getByText(ASKED)).toBeVisible(wait);
  await picture(laptop.page, 'laptop-1-the-wait');
  const mails = button(box, 'Email me the code');
  await expect(mails).toBeVisible({ timeout: 60_000 });
  expect(provider.mailed, 'the wait that was stopped is over by now as well, and no code went out').toEqual([]);
  await mails.click();
  const code = box.getByLabel(/^Code from the email/);
  await expect(code).toBeVisible(wait);
  expect(provider.mailed.map((one) => one.to)).toEqual([who.email]);
  try {
    await code.fill('00000000');
    await button(box, 'Make a new passkey').click();
    await expect(box.getByRole('alert')).toContainText('That code didn’t match', wait);
    expect(atProvider.passkeys).toHaveLength(1);
    await code.fill(provider.mailed.at(-1).code);
    await button(box, 'Make a new passkey').click();
    await expect(box.getByText(/^Your wallet opens with your new passkey\. Earlier ones no longer open it\./)).toBeVisible(wait);
  } finally {
    await emptyIfThere(code);
  }
  await picture(laptop.page, 'laptop-2-open-again');
  const held = (await laptop.passkeys.held()).map((one) => Buffer.from(one.credentialId, 'base64').toString('base64url'));
  expect(atProvider.passkeys.map((one) => one.credentialId)).toEqual(held);
  expect(held).not.toContain(lost);
  await expect.poll(() => notices(who, 'wallet_recovery_done'), wait).toBe(1);
  expect((await recorded(who)).wallet.address.toLowerCase(), 'the same wallet, not a new one').toBe(address);

  await testVenueMinuteHasRoom(10_000);
  await laptop.page.goto('/trade/futures');
  await expectFront(laptop.page, 'next');
  await expectSignedIn(laptop.page, who);
  await readyToTrade(laptop.page);
  const trade = { market: 'BTC-PERP', side: 'long', size: '0.01', stop: '57000' };
  await fillTicket(laptop.page, trade);
  const order = theTrade(laptop.page);
  expect(await review(order)).toMatchObject({ sends: true });
  await send(order);
  const open = async () => (await venueRecord(address, '/positions')).value.map((one) => `${one.side} ${one.symbol}`);
  await expect.poll(open, { timeout: 60_000, message: 'the wallet of before holds the trade' }).toEqual(['long BTC-PERP']);
  await laptop.page.getByRole('button', { name: /^Done/ }).click(wait);
  await expect(laptop.page.locator('table.openPositions tbody tr').filter({ hasText: 'BTC' })).toBeVisible({ timeout: 60_000 });
  await picture(laptop.page, 'laptop-3-trades-on');
  await laptop.gone();
});

// Catches: a payment that hangs for good because its fee was too low, and a higher fee that pays somebody twice.
test('a payment that the network leaves waiting is offered more for, and arrives once', async ({ browser }) => {
  test.setTimeout(480_000);
  const handle = 'wr' + randomBytes(7).toString('hex');
  const who = { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(12).toString('hex')}-9a` };
  const { page, gone } = await someDevice(browser, phone(), false);
  await signUpInBrowser(page, who);
  await expectFront(page, 'next');
  const box = await openCard(page);
  await button(box, 'Create wallet').click(wait);
  const address = (await box.getByText(/^0x[0-9a-f]{40}$/i).innerText(wait)).toLowerCase();
  const friend = accounts.privateKeyToAccount(accounts.generatePrivateKey()).address.toLowerCase();
  fundOnTestChain(address, 'venue');
  const before = await chainUsd(address);
  const count = async (at) => Number(await chainRpc('eth_getTransactionCount', [address, at]));
  const handedIn = new Set();
  page.on('request', (one) => {
    const signed = one.method() === 'POST' && /embeddedWallet\.send\b/.test(one.url()) && /0x02[0-9a-f]{100,}/i.exec(one.postData() ?? '');
    if (signed) handedIn.add(signed[0].toLowerCase());
  });
  const sent = () => [...handedIn].map((raw) => viem.parseTransaction(raw));
  const most = async (words) => viem.parseEther(/([\d.]+)(?: ETH)?$/.exec(await words.innerText(wait))[1]);

  await page.goto('/home');
  await expectFront(page, 'next');
  await button(page, 'Send').tap(wait);
  const to = page.getByRole('textbox', { name: 'To', exact: true });
  await to.fill(friend);
  await to.press('Enter');
  const amount = page.getByRole('textbox', { name: /^Amount/ });
  await amount.fill('4.27');
  await amount.blur();
  await button(page, 'Review').tap(wait);
  const hold = button(page, /^Hold to send \$4\.27$/);
  const sheet = page.getByRole('dialog').filter({ has: hold });
  const ceiling = await most(sheet.getByText(/Network fee about .+, at most [\d.]+$/));
  await picture(page, 'raise-1-the-review-says-the-most');
  for (const risk of await sheet.getByRole('checkbox').all()) await risk.check();
  const four = sheet.getByRole('textbox', { name: /last four|last 4/i });
  await four.fill(friend.slice(-4));
  await four.blur();
  await expect(hold).toBeEnabled(wait);
  await whileNothingIsMined(async () => {
    await hold.click({ delay: 1200 });
    await expect.poll(() => count('pending'), wait).toBe(1);
    expect(await count('latest')).toBe(0);
    expect(sent()).toHaveLength(1);
    expect(sent()[0].gas * sent()[0].maxFeePerGas).toBeLessThanOrEqual(ceiling);
    await page.goto('/money');
    await expectFront(page, 'next');
    await page.getByRole('button', { name: /4\.27/ }).first().tap(wait);
    const raise = page.getByRole('button', { name: /^Raise the fee to at most [\d.]+ ETH/ });
    await expect(raise, 'two minutes later').toBeVisible({ timeout: 180_000 });
    await picture(page, 'raise-2-it-waits');
    const more = await most(raise);
    expect(more).toBeGreaterThan(ceiling);
    await raise.tap();
    await expect.poll(() => sent().length, wait).toBe(2);
    await expect(raise).toHaveCount(0, wait);
    await expect(page.getByText(/^You raised the network fee to at most /)).toBeVisible(wait);
    await picture(page, 'raise-3-raised');
    const [first, second] = sent();
    expect([second.nonce ?? 0, second.to, second.data, second.value ?? 0n]).toEqual([
      first.nonce ?? 0,
      first.to,
      first.data,
      first.value ?? 0n,
    ]);
    expect(second.maxFeePerGas).toBeGreaterThan(first.maxFeePerGas);
    expect(second.gas * second.maxFeePerGas).toBeLessThanOrEqual(more);
    expect(await count('pending')).toBe(1);
  });
  await expect.poll(() => chainUsd(friend), wait).toBe(4_270_000n);
  await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await picture(page, 'raise-4-arrived');
  expect([await count('latest'), await chainUsd(friend), await chainUsd(address)]).toEqual([1, 4_270_000n, before - 4_270_000n]);
  await gone();
});

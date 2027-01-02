// World: book, restart
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect, devices } from './journey.mjs';
import { CHAIN_ID, TOKEN_USD, fundOnTestChain, testChain } from './dex.mjs';
import { chainFee, chainRpc, chainTransfers, chainUsd, mineBlocks, whileNothingIsMined } from './chain-node.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { mailedCodes, nextMailedCode, restartService, toUnits } from './stack.mjs';
import { testVenue, testVenueMinuteHasRoom, venueRecord } from './venue.mjs';
import { ledgerView } from './venue-door.mjs';
import { button } from './next-phone.mjs';
import { namedAccount } from './next-phone-wallet.mjs';
import {
  answer,
  emptyIfThere,
  expectFront,
  fillTicket,
  openToTrade,
  openWallet,
  openWalletOnMoney,
  positionsShown,
  review,
  send,
  theTrade,
  windowsAway,
  STEP_WEIGHT,
} from './next-front.mjs';
import { nextVenue, wallet } from './next-venue.mjs';

// The one market whose funding periods the TEST exchange can settle ahead of the clock.
const market = 'XFND-PERP';
const run = nextVenue('next-day');
const wait = { timeout: 30_000 };
const slow = { timeout: 60_000 };
const DAY_MS = 24 * 3_600_000;
/** A walk that traded here before has emptied part of the book, and the whole size has to fill. */
const freshBook = async () => expect((await testVenue('/test/ladder-mid', { symbol: market, price: '100' })).status).toBe(200);
test.afterAll(freshBook);

// Catches: a payment sent again or forgotten when the wallet's answer is lost, and a payment, a restart, another device or a day of funding that
// changes the stop, the size or the money of a trade it has nothing to do with.
test('one customer keeps a protected trade and one payment through a lost answer, a restart, a new phone and the next day', async ({
  page,
  browser,
}) => {
  test.setTimeout(480_000);
  page.setDefaultTimeout(30_000);
  const who = run.read().listed;
  expect((await testVenue('/test/market-triggers', { symbol: market, sources: ['mark'] })).status).toBe(200);
  await freshBook();
  const { privateKey, owner } = await wallet(market);
  const friend = privateKeyToAccount(testWalletKey()).address.toLowerCase();
  fundOnTestChain(owner, 'venue');

  // What the exchange, the chain and our ledger hold, each read at its own source.
  const read = async (path, more) => (await venueRecord(owner, path, more)).value;
  const since = { since: new Date(0).toISOString() };
  const trade = async () => ({
    positions: (await read('/positions')).map((p) => [p.symbol, p.side, toUnits(p.size), toUnits(p.margin)]),
    exits: (await read('/open-orders')).map((o) => [
      o.venueOrderId,
      o.symbol,
      o.side,
      o.reduceOnly,
      o.trigger?.role,
      o.trigger?.state,
      toUnits(o.trigger?.price),
      toUnits(o.remaining),
    ]),
    balances: await read('/balances'),
    fills: await read('/fills', since),
    funding: await read('/funding-payments', since),
  });
  const ether = async (address) => BigInt(await chainRpc('eth_getBalance', [address, 'latest']));
  const sentEver = async () => Number(await chainRpc('eth_getTransactionCount', [owner, 'pending']));
  const ledger = await ledgerView(who);
  const dollars = await chainUsd(owner);
  const coins = await ether(owner);
  expect([dollars, await chainUsd(friend), await sentEver()]).toEqual([100_000_000n, 0n, 0]);

  const laptop = await openToTrade(page, who, privateKey, STEP_WEIGHT, { rpcUrl: testChain().gateUrl });
  await fillTicket(page, { market, side: 'long', size: '2', stop: '95.00' });
  const entry = theTrade(page);
  const ready = await review(entry);
  expect(ready.sends, ready.words).toBe(true);
  await send(entry);
  expect((await answer(entry)).result).toBe('accepted');
  await windowsAway(page);
  await expect.poll(async () => (await trade()).exits.length, wait).toBe(1);
  const opened = await trade();
  expect(opened.positions).toEqual([[market, 'long', toUnits('2'), expect.any(BigInt)]]);
  expect(opened.exits).toMatchObject([[expect.any(String), market, 'sell', true, 'stop_loss', 'waiting', toUnits('95'), toUnits('2')]]);
  await expect.poll(() => positionsShown(page), wait).toMatchObject([{ market, side: 'long', size: '2', stop: '95.00' }]);

  // From here on the wallet sends what it is asked to, and the page never hears that it did.
  let lost = 0;
  await page.exposeFunction('__answerLost', () => void lost++);
  await page.addInitScript(() => {
    const handsIn = window.__testWalletSend;
    window.__testWalletSend = async (...asked) => {
      const answered = await handsIn(...asked);
      if (!answered.result) return answered;
      await window.__answerLost();
      throw new Error('The connection to the wallet closed');
    };
  });
  await testVenueMinuteHasRoom();
  await page.goto('/money');
  await expectFront(page, 'next');
  await openWalletOnMoney(page);
  const canSpend = (on) => on.getByRole('region', { name: 'You can spend', exact: true });
  await expect(canSpend(page)).toContainText('$100.00', wait);
  await page.getByRole('tab', { name: 'Send', exact: true }).click(wait);
  const to = page.getByRole('textbox', { name: 'To', exact: true });
  await to.fill(friend);
  await expect(to).toBeHidden();
  await page.getByRole('textbox', { name: /^Amount/ }).fill('4.27');
  await page.getByRole('button', { name: /^Review\b/ }).click(wait);
  await expect(page.getByText(new RegExp('^' + friend + '$', 'i'))).toBeVisible(wait);
  await page.getByRole('textbox', { name: /last four|last 4/i }).fill(friend.slice(-4));
  for (const risk of await page.getByRole('checkbox').all()) await risk.check();
  const hold = page.getByRole('button', { name: /^Hold to send \$4\.27/ });
  await expect(hold).toBeEnabled(wait);
  expect(laptop.sends).toHaveLength(0);
  const panel = page.getByRole('region', { name: 'Move, send, add' });
  await whileNothingIsMined(async () => {
    await hold.click({ delay: 1200 });
    await expect.poll(() => lost, wait).toBe(1);
    await expect.poll(sentEver, wait).toBe(1);
    // Nobody is told that it arrived, or that nothing left, and the page that starts again still knows of it.
    await expect(panel.getByText('Paid', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/Nothing was sent/)).toHaveCount(0);
    await page.reload();
    await expectFront(page, 'next');
    await expect(page.getByText('No response yet. We are checking with the network and won’t send it again.')).toBeVisible(wait);
    expect(await chainUsd(friend)).toBe(0n);
  });
  const { hash } = laptop.sends[0];
  const name = `${friend.slice(0, 6)}…${friend.slice(-4)}`;
  const fee = await chainFee(owner, hash);
  const onePayment = async () => {
    expect(await chainTransfers(hash)).toEqual([{ token: TOKEN_USD.address, to: friend, value: 4_270_000n }]);
    expect([await chainUsd(owner), await chainUsd(friend), await sentEver()]).toEqual([dollars - 4_270_000n, 4_270_000n, 1]);
    expect(await ether(owner)).toBe(coins - toUnits(fee));
    expect(await ledgerView(who)).toEqual(ledger);
  };
  await mineBlocks(2);
  await onePayment();
  const listedOnce = async (on) => {
    const row = on.getByRole('button', { name: /4\.27/ }).filter({ hasText: new RegExp(name, 'i') });
    await expect(row).toHaveCount(1, slow);
    return row;
  };
  await expect(canSpend(page)).toContainText('$95.73', slow);
  await listedOnce(page);
  expect([laptop.sends.length, lost]).toEqual([1, 1]);
  expect(await trade()).toEqual(opened);
  await page.close();

  // What reads the chain, keeps its payments and watches the trade starts again.
  await restartService(['protocol', 'indexer', 'trade'], { LOCAL_STACK_USER_VENUE: 'on' });
  expect(await trade()).toEqual(opened);
  await onePayment();

  // A phone that nobody signed in on before. It knows nothing but the customer's password, mail and wallet.
  const { defaultBrowserType: _, ...iphone } = devices['iPhone 15'];
  const context = await browser.newContext({ ...iphone, viewport: { width: 393, height: 852 } });
  try {
    await context.clearCookies();
    const phone = await context.newPage();
    phone.setDefaultTimeout(30_000);
    const pocket = await installTestWallet(phone, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
    await testVenueMinuteHasRoom(STEP_WEIGHT);
    await phone.goto('/login?redirect=/home');
    await expectFront(phone, 'next');
    await button(phone, 'Password').tap(wait);
    await phone.getByLabel('Email, phone or handle', { exact: true }).fill(who.handle);
    await phone.getByLabel('Password', { exact: true }).fill(who.password);
    const seen = mailedCodes(who.email, 'new-device-code').length;
    await button(phone, 'Sign in').tap();
    const code = phone.getByLabel('6-digit code', { exact: true });
    await expect(code).toBeVisible(wait);
    await code.fill(await nextMailedCode(who.email, seen, 20_000, 'new-device-code'));
    await expect(phone).not.toHaveURL(/\/login/, wait);
    await emptyIfThere(code);
    await expectFront(phone, 'next');
    await expect(phone.locator('html')).toHaveAttribute('data-phone', '');
    await expect(namedAccount(phone, who.handle)).toBeVisible(wait);
    await openWallet(phone, 'tap');

    const looks = async () => {
      await phone.goto('/money');
      await expectFront(phone, 'next');
      await expect(phone.getByRole('banner').filter({ hasText: 'You can spend' }).getByText('$95.73', { exact: true })).toBeVisible(slow);
      await (await listedOnce(phone)).tap();
      const paid = phone.getByRole('dialog').filter({ hasText: new RegExp(name, 'i') });
      await expect(paid.getByText('Fee', { exact: true }).locator('..')).toContainText(`${fee} ETH`, slow);
      await phone.goto('/home');
      await expectFront(phone, 'next');
      await phone.getByRole('region', { name: 'Open positions', exact: true }).getByRole('button', { name: /XFND/ }).first().tap(wait);
      const held = phone.getByRole('dialog').filter({ has: phone.getByLabel('Move stop loss', { exact: true }) });
      await expect(held.getByText('Long', { exact: true })).toBeVisible(wait);
      await expect(held.getByText('Size · Value', { exact: true }).locator('..')).toContainText('2 XFND', wait);
      await expect(button(held, /^Stop loss, from now 95(\.0+)? /)).toBeVisible(wait);
    };
    await looks();
    expect(await trade()).toEqual(opened);

    // The exchange's own hours run on through the next day: each one is settled, and takes its funding from the trade and from nothing else.
    const hours = [];
    for (let hour = 0; hour < 25; hour++) {
      const period = await testVenue('/test/settle-funding', { symbol: market });
      expect(period.status).toBe(200);
      hours.push(Date.parse(period.body.periodAt));
    }
    expect(hours.at(-1)).toBeGreaterThan(Date.now() + DAY_MS);
    const later = await trade();
    const taken = later.funding.reduce((sum, one) => sum + toUnits(one.amount), 0n);
    expect(new Set(later.funding.map((one) => one.paymentId)).size).toBe(25);
    expect(later.funding.map((one) => Date.parse(one.periodAt)).sort((a, b) => a - b)).toEqual(hours);
    expect(taken).toBeLessThan(0n);
    const [[, , size, margin]] = opened.positions;
    expect(later.positions).toEqual([[market, 'long', size, margin + taken]]);
    expect([later.exits, later.fills]).toEqual([opened.exits, opened.fills]);
    await testVenueMinuteHasRoom(STEP_WEIGHT);
    await looks();
    await mineBlocks(2);
    await onePayment();
    expect([pocket.sends.length, laptop.sends.length, lost]).toEqual([0, 1, 1]);
  } finally {
    await context.close();
  }
});

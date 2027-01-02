// World: book, gates, restart, stack
import { privateKeyToAccount } from 'viem/accounts';
import { verify } from './desk.mjs';
import { test, expect } from './journey.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { exchangeReads } from './exchange-reads.mjs';
import { enrolOnAccount } from './next-authenticator.mjs';
import { reviewCoin } from './next-coins.mjs';
import { expectFront, openToTrade } from './next-front.mjs';
import { nextOnHyperliquid } from './next-hl.mjs';
import { COIN_PAYS } from './hl-daily-needs.mjs';
import { hlLiveKey, SOMEBODY } from './hl-file-run.mjs';
import { moneyOut } from './next-hl-money.mjs';
import { totp } from './person-door.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { hyperliquidForThisFile } from './venue.mjs';

// The new front's money on Hyperliquid's own test network, once a day: a coin that is bought and sold again, and dollars that leave for the
// person's own wallet and for somebody else. After each step the exchange itself is asked what it holds. The trades are in
// next-hl-venue.pw.mjs, which says how both run live and in a pull request. Every figure is TEST.
const { run, venue, exchange, pace, trader, quiet } = nextOnHyperliquid(
  'hl-money',
  () => hyperliquidForThisFile(test, 'next-hl-money-venue'),
  { buysCoins: true },
);
const chain = exchangeReads(venue.kind);
const SCALE = toUnits('1');
/** The one coin with buyers and sellers on that network every day, and the simulator's own. TEST: a little over the smallest order (10). */
const { COIN, PAYS, SELLS } = exchange.live ? { COIN: 'PURR', PAYS: COIN_PAYS, SELLS: '3' } : { COIN: 'BTC', PAYS: '200', SELLS: '0.001' };
/** TEST: all that leaves trading. What the way there costs is inside it, so less than that is signed. */
const WITHDRAWN = '1.5';
const { leavesTrading, arrives, toTheirWallet } = moneyOut({ run, exchange, chain });

/**
 * TEST setup: our service lets dollars go out of trading to somebody else only for a person it has verified. Before any walk, because
 * whoever verifies them signs in for them, and once they have an authenticator that takes a code.
 */
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  if (run.read().verified) return;
  const page = await browser.newPage();
  try {
    await verify(page, run.read().person, 'Basic');
    run.write({ verified: true });
  } finally {
    await page.close();
  }
});

// Catches: a purchase that buys the future instead of the coin, another size than the review named, a fee that nobody counted, a second
// order from one press, and a coin that the page shows other than the exchange holds it.
test('on Hyperliquid’s test network a coin is bought and sold again, and its balance and the dollars are what the fills say', async ({
  page,
}) => {
  test.setTimeout(900_000);
  page.setDefaultTimeout(30_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  await quiet();
  await openToTrade(page, run.read().person, privateKey);
  const granted = new Set();
  const seen = new Set();

  for (const buy of [true, false]) {
    await quiet();
    const before = await exchange.coins(owner, COIN);
    const began = Date.now() - 1_000;
    const freshFills = async () => (await exchange.coinFills(owner, COIN, began)).filter((one) => !seen.has(one.order));
    if (buy) await page.goto('/trade');
    else await page.getByRole('tab', { name: 'Markets', exact: true }).click();
    await expectFront(page, 'next');
    await page
      .getByRole('listbox', { name: 'Markets' })
      .getByRole('option', { name: new RegExp(`\\b${COIN}\\b`) })
      .click();
    const { hold, size } = await reviewCoin(page, { coin: COIN, buy, typed: buy ? PAYS : SELLS, granted });
    await expect(hold).toBeEnabled({ timeout: 60_000 });
    await expect(size).toHaveText(new RegExp(`^[0-9.,]+ ${COIN}$`));
    const reviewed = toUnits((await size.innerText()).split(' ')[0].replace(/,/g, ''));
    if (!buy) expect(fromUnits(reviewed)).toBe(SELLS);
    expect(await freshFills(), 'a review sends nothing').toEqual([]);
    expect(await exchange.coins(owner, COIN), 'a review moves nothing').toEqual(before);

    await hold.click({ delay: 1_200 });
    const sum = (fills, of) => fills.reduce((n, one) => n + of(one), 0n);
    const traded = async () => fromUnits(sum(await freshFills(), (one) => toUnits(one.size)));
    await expect.poll(traded, { timeout: 60_000, message: 'the size that was reviewed' }).toBe(fromUnits(reviewed));
    const fills = await freshFills();
    for (const one of fills) seen.add(one.order);
    expect(new Set(fills.map((one) => one.order)).size, 'one press is one order').toBe(1);
    expect(new Set(fills.map((one) => one.side))).toEqual(new Set([buy ? 'buy' : 'sell']));

    const cost = sum(fills, (one) => (toUnits(one.price) * toUnits(one.size)) / SCALE);
    const fee = (asset) => sum(fills, (one) => (one.feeAsset === asset ? toUnits(one.fee) : 0n));
    expect(fee(COIN) + fee('USDC') > 0n, 'the exchange took a fee').toBe(true);
    const way = buy ? 1n : -1n;
    const then = {
      coin: fromUnits(toUnits(before.coin) + way * reviewed - fee(COIN)),
      dollars: fromUnits(toUnits(before.dollars) - way * cost - fee('USDC')),
    };
    await expect.poll(() => exchange.coins(owner, COIN), { timeout: 60_000, message: 'the coin and the dollars after it' }).toEqual(then);
    if (buy) expect(cost, 'no more than the person said').toBeLessThanOrEqual(toUnits(PAYS));
    expect(await exchange.lies(owner), 'no future was bought, and nothing rests').toEqual({ positions: [], exits: [], orders: [] });

    await page.getByRole('tab', { name: 'Home', exact: true }).click();
    // Home cuts a coin to five places.
    const five = SCALE / 100_000n;
    const owned = page
      .getByRole('region', { name: 'What you own', exact: true })
      .locator('.have')
      .filter({ hasText: /PURR|Bitcoin|BTC/i });
    await expect(owned.locator('[data-own]').first()).toContainText(fromUnits((toUnits(then.coin) / five) * five), { timeout: 60_000 });
  }
});

/** Dollars from trading to an address that isn't theirs. */
async function toSomebody(page, owner) {
  // TEST: live one address of the daily run's own, so that these test dollars can come back. Else one that nobody has used.
  const key = exchange.live ? hlLiveKey({ ...process.env, HL_DAILY_WALLET: SOMEBODY }) : testWalletKey();
  const friend = privateKeyToAccount(key).address.toLowerCase();
  const had = exchange.live ? await chain.inWallet(friend) : '0';
  const own = await chain.inWallet(owner);
  await page.goto('/money');
  await expectFront(page, 'next');
  // The receipt of the move before stays open, also after a reload.
  const back = page.getByRole('region', { name: 'Move, send, add' }).getByRole('button', { name: 'Back', exact: true });
  const send = page.getByRole('tab', { name: 'Send', exact: true });
  await expect(back.or(send).first()).toBeVisible({ timeout: 60_000 });
  if (await back.isVisible()) await back.click();
  await send.click();
  const to = page.getByRole('textbox', { name: 'To', exact: true });
  // Whoever has paid somebody before chooses between them and a new address first.
  const fresh = page
    .getByRole('region', { name: 'Move, send, add', exact: true })
    .getByRole('button', { name: 'New address', exact: true });
  await expect(to.or(fresh).first()).toBeVisible();
  if (await fresh.isVisible()) await fresh.click();
  await to.fill(friend);
  await expect(to).toBeHidden();
  const amount = page.getByRole('textbox', { name: /^Amount/ });
  await expect(amount).toBeFocused();
  await amount.fill(WITHDRAWN);
  // A wallet that holds dollars pays first, and earlier days left some in this one. It is read a moment after trading.
  // Only in the form: until the page knows who keeps the money, the card of the trading account has the same name, and opens that place instead.
  const fromTrading = page
    .getByRole('region', { name: 'Move, send, add', exact: true })
    .getByRole('button', { name: 'Trading', exact: true });
  const asksFrom =
    exchange.live &&
    (await fromTrading.waitFor({ timeout: 45_000 }).then(
      () => true,
      () => false,
    ));
  if (asksFrom) await fromTrading.click();
  await page.getByRole('button', { name: /^Review\b/ }).click({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Send to this address' })).toBeVisible();
  await expect(page.getByText(/^Send .+ from trading to /)).toBeVisible();
  await expect(page.getByText(new RegExp(`^${friend}$`, 'i'))).toBeVisible();
  const hold = page.getByRole('button', { name: /^Hold to send \$1\.50/ });
  const four = page.getByRole('textbox', { name: /last four|last 4/i });
  await expect(four).toBeVisible();
  await expect(hold, 'an address that nobody has looked at gets nothing').toBeDisabled();
  await four.fill(friend.slice(-4));
  for (const risk of await page.getByRole('checkbox').all()) await risk.check();
  await expect(hold).toBeEnabled({ timeout: 60_000 });
  const { nonce, signed, destination } = await leavesTrading(page, { owner, hold, amount: WITHDRAWN });
  expect(destination.toLowerCase(), 'it is signed for the address that was checked').toBe(friend);
  await arrives(page, {
    heading: `${friend.slice(0, 6)}…${friend.slice(-4)} received`,
    holds: () => (exchange.live ? chain.inWallet(friend) : chain.inWallet(owner, nonce)),
    before: had,
    signed,
    says: 'Paid',
  });
  if (exchange.live) expect(await chain.inWallet(owner), 'their own wallet got nothing').toBe(own);
}

// Catches: a withdrawal that takes the slow way, leaves twice, or arrives as another amount than the page says; money that goes to another
// address than the one that was checked, and a receipt that names the wrong wallet.
test('on Hyperliquid’s test network dollars leave trading for the person’s own wallet and for somebody else, once each, and the page says what arrived', async ({
  page,
}) => {
  test.setTimeout(1_200_000);
  page.setDefaultTimeout(30_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  await quiet();
  await openToTrade(page, run.read().person, privateKey);
  run.write({ codes: await enrolOnAccount(page, totp) });
  await quiet();
  await toTheirWallet(page, owner, WITHDRAWN);
  await quiet();
  await toSomebody(page, owner);
});

// World: book, gates, restart, stack
import { privateKeyToAccount } from 'viem/accounts';
import { verify } from './desk.mjs';
import { test, expect } from './journey.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { exchangeReads } from './exchange-reads.mjs';
import { nextCode } from './identity-factors.mjs';
import { enrolOnAccount } from './next-authenticator.mjs';
import { reviewCoin } from './next-coins.mjs';
import { expectFront, openToTrade } from './next-front.mjs';
import { nextOnHyperliquid } from './next-hl.mjs';
import { totp } from './person-door.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { hyperliquidForThisFile, sameDecimal, testVenue } from './venue.mjs';

// The new front's money on Hyperliquid's own test network, once a day: a coin that is bought and sold again, and dollars that leave for the
// person's own wallet and for somebody else. After each step the exchange itself is asked what it holds. The trades are in
// next-hl-venue.pw.mjs, which says how both run live and in a pull request. Every figure is TEST.
const { run, venue, exchange, pace, trader, quiet } = nextOnHyperliquid('hl-money', () =>
  hyperliquidForThisFile(test, 'next-hl-money-venue'),
);
const chain = exchangeReads(venue.kind);
const SCALE = toUnits('1');
const CENT = SCALE / 100n;
/** The one coin with buyers and sellers on that network every day, and the simulator's own. TEST: a little over the smallest order (10). */
const { COIN, PAYS, SELLS } = exchange.live ? { COIN: 'PURR', PAYS: '16', SELLS: '3' } : { COIN: 'BTC', PAYS: '200', SELLS: '0.001' };
/** TEST: all that leaves trading. What the way there costs is inside it, so less than that is signed. */
const WITHDRAWN = '1.5';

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

/** The next code of the person's authenticator: the server takes each one only once. */
async function nextOfTheirs() {
  const { codes } = run.read();
  const { code, step } = await nextCode(totp, codes.secret, codes.step);
  run.write({ codes: { ...codes, step } });
  return code;
}

/**
 * Holds the button, gives the authenticator's code, and sees at the exchange that WITHDRAWN left trading, once. The answer: what was
 * signed and for whom, and the nonce by which the exchange lists it.
 */
async function leavesTrading(page, { owner, hold }) {
  const inTrading = await exchange.dollars(owner);
  // The first question is answered with "the code first", so only an answer that carries the withdrawal counts.
  const prepared = [];
  page.on('response', (one) => {
    if (new URL(one.url()).pathname !== '/api/v1/venue/prepare' || one.request().method() !== 'POST' || !one.ok()) return;
    if (one.request().postDataJSON().intent?.kind === 'withdraw') prepared.push(one);
  });
  await hold.click({ delay: 1_200 });
  const asks = page.getByRole('textbox', { name: 'The six digits from your authenticator' });
  await expect(asks).toBeVisible({ timeout: 60_000 });
  await asks.fill(await nextOfTheirs());
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();

  await expect.poll(() => prepared.length, { timeout: 60_000, message: 'the withdrawal was prepared, once' }).toBe(1);
  const { nonce } = (await prepared[0].json()).prepared;
  const { amount: signed, destination } = prepared[0].request().postDataJSON().intent;
  const left = async () => sameDecimal((await chain.left(owner, nonce)) ?? '0', signed);
  await expect.poll(left, { timeout: 120_000, intervals: [2_000, 5_000], message: `${signed} left the exchange` }).toBe(true);
  // Beside the amount the exchange takes its own fee. Live it is known only afterwards, so the page keeps up to a cent aside for it.
  const gone = exchange.live ? fromUnits(toUnits(signed) + toUnits(await chain.feeOf(owner, nonce))) : WITHDRAWN;
  expect(toUnits(gone), 'never more than was typed').toBeLessThanOrEqual(toUnits(WITHDRAWN));
  expect(toUnits(WITHDRAWN) - toUnits(gone), 'and less than a cent under it').toBeLessThan(CENT);
  const less = async () => fromUnits(toUnits(inTrading) - toUnits(await exchange.dollars(owner)));
  await expect.poll(less, { timeout: 60_000, message: 'trading holds that much less, once and with every cost' }).toBe(gone);
  if (!exchange.live) expect((await testVenue('/test/settle-withdrawals', {})).body.settled).toBeGreaterThan(0);
  return { nonce, signed, destination };
}

/** The receipt says that it arrived, and how much to the cent. `holds`: what the wallet it went to has, by its own chain. */
async function arrives(page, { heading, holds, before, signed }) {
  const arrived = async () => toUnits(await holds()) - toUnits(before);
  await expect
    .poll(async () => (await arrived()) > 0n, { timeout: 300_000, intervals: [5_000], message: 'the withdrawal is in the wallet' })
    .toBe(true);
  const got = await arrived();
  expect(got, 'no more arrived than left').toBeLessThanOrEqual(toUnits(signed));
  const receipt = page.getByRole('region', { name: 'Move, send, add' });
  await expect(receipt.getByRole('heading', { name: heading, exact: true })).toBeVisible({ timeout: 120_000 });
  const [whole, cents = ''] = fromUnits((got / CENT) * CENT).split('.');
  const says = receipt.getByText('Arrived', { exact: true }).locator('..').locator('b, strong').first();
  await expect(says).toHaveText(`$${whole}.${cents.padEnd(2, '0')}`);
}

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

/** Dollars from trading to the wallet this person signs with. */
async function toTheirWallet(page, owner) {
  const before = await chain.inWallet(owner);
  await page.goto('/money');
  await expectFront(page, 'next');
  const pick = (name, where) =>
    page.getByRole('radiogroup', { name, exact: true }).getByRole('radio', { name: where, exact: true }).click({ timeout: 60_000 });
  // With nothing in the wallet yet the page turns to "Add money" once it knows that, so the move is chosen until it stays.
  const from = page.getByRole('radiogroup', { name: 'From', exact: true }).getByRole('radio', { name: 'Trading', exact: true });
  await expect(async () => {
    await page.getByRole('tab', { name: /^(Move|Withdraw)$/ }).click({ timeout: 10_000 });
    await from.click({ timeout: 5_000 });
    await expect(from).toBeChecked({ timeout: 3_000 });
  }, 'the money can be moved from trading').toPass({ timeout: 90_000 });
  await pick('To', 'Your wallet');
  await page.getByRole('textbox', { name: /^Amount/ }).fill(WITHDRAWN);
  await page.getByRole('button', { name: /^Review\b/ }).click();
  await expect(page.getByRole('heading', { name: 'Withdraw to your wallet' })).toBeVisible();
  for (const risk of await page.getByRole('checkbox').all()) await risk.check();
  const hold = page.getByRole('button', { name: /^Hold to withdraw \$1\.50/ });
  await expect(hold).toBeEnabled();
  const { nonce, signed } = await leavesTrading(page, { owner, hold });
  await arrives(page, { heading: 'Arrived in your wallet', holds: () => chain.inWallet(owner, nonce), before, signed });
}

/** Dollars from trading to an address that isn't theirs. */
async function toSomebody(page, owner) {
  // TEST: an address nobody has used. Its key is dropped here, so these test dollars stay where they are.
  const friend = privateKeyToAccount(testWalletKey()).address.toLowerCase();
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
  const { nonce, signed, destination } = await leavesTrading(page, { owner, hold });
  expect(destination.toLowerCase(), 'it is signed for the address that was checked').toBe(friend);
  await arrives(page, {
    heading: `${friend.slice(0, 6)}…${friend.slice(-4)} received`,
    holds: () => (exchange.live ? chain.inWallet(friend) : chain.inWallet(owner, nonce)),
    before: '0',
    signed,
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
  await toTheirWallet(page, owner);
  await quiet();
  await toSomebody(page, owner);
});

// World: book, gates, restart, stack
import { test, expect } from './journey.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { exchangeReads } from './exchange-reads.mjs';
import { nextCode } from './identity-factors.mjs';
import { enrolOnAccount } from './next-authenticator.mjs';
import { reviewCoin } from './next-coins.mjs';
import { expectFront, openToTrade } from './next-front.mjs';
import { nextOnHyperliquid } from './next-hl.mjs';
import { totp } from './person-door.mjs';
import { hyperliquidForThisFile, sameDecimal, testVenue } from './venue.mjs';

// The new front's money on Hyperliquid's own test network, once a day: a coin that is bought and sold again, and dollars that leave for the
// person's own wallet. After each step the exchange itself is asked what it holds. The trades are in next-hl-venue.pw.mjs, which says how
// both run live and in a pull request. Every figure is TEST.
const { run, venue, exchange, pace, trader, quiet } = nextOnHyperliquid('hl-money', () =>
  hyperliquidForThisFile(test, 'next-hl-money-venue'),
);
const SCALE = toUnits('1');
/** The one coin with buyers and sellers on that network every day, and the simulator's own. TEST: a little over the smallest order (10). */
const { COIN, PAYS, SELLS } = exchange.live ? { COIN: 'PURR', PAYS: '16', SELLS: '3' } : { COIN: 'BTC', PAYS: '200', SELLS: '0.001' };
/** TEST: all that leaves trading. What the way there costs is inside it, so less than that is signed. */
const WITHDRAWN = '1.5';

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

  for (const buy of [true, false]) {
    await quiet();
    const before = await exchange.coins(owner, COIN);
    const began = Date.now() - 1_000;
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
    expect(await exchange.coinFills(owner, COIN, began), 'a review sends nothing').toEqual([]);

    await hold.click({ delay: 1_200 });
    const sum = (fills, of) => fills.reduce((n, one) => n + of(one), 0n);
    const traded = async () => fromUnits(sum(await exchange.coinFills(owner, COIN, began), (one) => toUnits(one.size)));
    await expect.poll(traded, { timeout: 60_000, message: 'the size that was reviewed' }).toBe(fromUnits(reviewed));
    const fills = await exchange.coinFills(owner, COIN, began);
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

// Catches: a withdrawal that takes the slow way, leaves twice, or arrives as another amount than the page says.
test('on Hyperliquid’s test network dollars leave trading for the person’s own wallet once, and the page says what arrived', async ({
  page,
}) => {
  test.setTimeout(900_000);
  page.setDefaultTimeout(30_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  const chain = exchangeReads(venue.kind);
  await quiet();
  await openToTrade(page, run.read().person, privateKey);
  const { secret, step } = await enrolOnAccount(page, totp);
  const [inWallet, inTrading] = [await chain.inWallet(owner), await exchange.dollars(owner)];

  await quiet();
  await page.goto('/money');
  await expectFront(page, 'next');
  const pick = (name, where) =>
    page.getByRole('radiogroup', { name, exact: true }).getByRole('radio', { name: where, exact: true }).click({ timeout: 60_000 });
  // With nothing in the wallet yet the page turns to "Add money" once it knows that, so the move is chosen until it stays.
  const from = page.getByRole('radiogroup', { name: 'From', exact: true }).getByRole('radio', { name: 'Trading', exact: true });
  await expect(async () => {
    await page.getByRole('tab', { name: 'Move', exact: true }).click({ timeout: 10_000 });
    await from.click({ timeout: 5_000 });
    await expect(from).toBeChecked({ timeout: 3_000 });
  }, 'the money can be moved from trading').toPass({ timeout: 90_000 });
  await pick('To', 'Your wallet');
  await page.getByRole('textbox', { name: /^Amount/ }).fill(WITHDRAWN);
  await page.getByRole('button', { name: /^Review\b/ }).click();
  await expect(page.getByRole('heading', { name: 'Withdraw to your wallet' })).toBeVisible();
  for (const risk of await page.getByRole('checkbox').all()) await risk.check();
  const hold = page.getByRole('button', { name: /^Hold to move \$1\.50/ });
  await expect(hold).toBeEnabled();
  // The first question is answered with "the code first", so only an answer that carries the withdrawal counts.
  const prepared = [];
  page.on('response', (one) => {
    if (new URL(one.url()).pathname !== '/api/v1/venue/prepare' || one.request().method() !== 'POST' || !one.ok()) return;
    if (one.request().postDataJSON().intent?.kind === 'withdraw') prepared.push(one);
  });
  await hold.click({ delay: 1_200 });
  await page
    .getByRole('textbox', { name: 'The six digits from your authenticator' })
    .fill((await nextCode(totp, secret, step)).code, { timeout: 60_000 });
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();

  await expect.poll(() => prepared.length, { timeout: 60_000, message: 'the withdrawal was prepared, once' }).toBe(1);
  const { nonce } = (await prepared[0].json()).prepared;
  const signed = prepared[0].request().postDataJSON().intent.amount;
  const left = async () => sameDecimal((await chain.left(owner, nonce)) ?? '0', signed);
  await expect.poll(left, { timeout: 120_000, intervals: [2_000, 5_000], message: `${signed} left the exchange` }).toBe(true);
  // Beside the amount the exchange takes its own fee. Live it is known only afterwards, so the page keeps up to a cent aside for it.
  const gone = exchange.live ? fromUnits(toUnits(signed) + toUnits(await chain.feeOf(owner, nonce))) : WITHDRAWN;
  expect(toUnits(gone), 'never more than was typed').toBeLessThanOrEqual(toUnits(WITHDRAWN));
  expect(toUnits(WITHDRAWN) - toUnits(gone), 'and less than a cent under it').toBeLessThan(SCALE / 100n);
  const less = async () => fromUnits(toUnits(inTrading) - toUnits(await exchange.dollars(owner)));
  await expect.poll(less, { timeout: 60_000, message: 'trading holds that much less, once and with every cost' }).toBe(gone);
  if (!exchange.live) expect((await testVenue('/test/settle-withdrawals', {})).body.settled).toBeGreaterThan(0);
  const arrived = async () => toUnits(await chain.inWallet(owner, nonce)) - toUnits(inWallet);
  await expect
    .poll(async () => (await arrived()) > 0n, { timeout: 300_000, intervals: [5_000], message: 'the withdrawal is in the wallet' })
    .toBe(true);
  const got = await arrived();
  expect(got, 'no more arrived than left').toBeLessThanOrEqual(toUnits(signed));
  const receipt = page.getByRole('region', { name: 'Move, send, add' });
  await expect(receipt.getByRole('heading', { name: 'Arrived in your wallet', exact: true })).toBeVisible({ timeout: 120_000 });
  const cent = SCALE / 100n;
  const [whole, cents = ''] = fromUnits((got / cent) * cent).split('.');
  await expect(receipt.getByText('Arrived', { exact: true }).locator('..').locator('b')).toHaveText(`$${whole}.${cents.padEnd(2, '0')}`);
});

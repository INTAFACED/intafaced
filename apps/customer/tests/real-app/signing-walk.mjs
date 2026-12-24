import { expect } from './journey.mjs';
import { fromUnits, restartService, toUnits } from './stack.mjs';
import { confirmDrop } from './venue-exits.mjs';
import { addAuthenticator, nextCode } from './identity-factors.mjs';
import { totp } from './person-door.mjs';
import { continueInWallet, pressInList, sameDecimal, testVenue, venueMinutePassed, venueRecord } from './venue.mjs';

// The one walk a wallet takes in the daily run on Hyperliquid's own test network (intafaced#16632; J-wallet-01-hl-venue). A person presses the app; after each press the exchange
// is asked, never the app (exchange-reads.mjs). Every figure is TEST.
export const SYMBOL = 'ETH-PERP';
export const DESK = `/trade/futures?symbol=${SYMBOL}`;
/** TEST: what each order is worth in USDC, enough above the exchange's smallest order (10) for a price a tenth lower. */
const ORDER_VALUE = '12';
const SCALE = toUnits('1');
const SHOWS = 60_000;
/** The network a withdrawal arrives on, as the app names it, by how the file runs (hl-file-run.mjs). */
const PAYS_ON = { on: 'TEST chain', 'hl-testnet': 'Arbitrum Sepolia' };

/** `units` on the exchange's price rule: a multiple of the tick with at most 5 significant figures, rounded up or down. */
export function onPriceRule(units, tick, up) {
  const digits = (units / SCALE).toString().length;
  const five = digits >= 5 ? SCALE * 10n ** BigInt(digits - 5) : SCALE / 10n ** BigInt(5 - digits);
  const step = five > toUnits(tick) ? five : toUnits(tick);
  const down = (units / step) * step;
  return fromUnits(up && down < units ? down + step : down);
}
export const upToLot = (units, lot) => {
  const step = toUnits(lot);
  return fromUnits(((units + step - 1n) / step) * step);
};

/**
 * On the simulator only: for this file it signs trades with a session key, takes exits with their entry and pays withdrawals out
 * the fast way, as Hyperliquid does, so a pull request walks the same screens as the live run. False on the live network.
 */
export function onSimulator(test, venue) {
  if (venue.kind !== 'on') return false;
  const likeHyperliquid = async (body) => {
    expect((await testVenue('/test/switches', body)).status).toBe(200);
    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
  };
  test.beforeAll(async () => {
    const { chainId, token, tokenDecimals } = (await testVenue('/venue')).body.deposit;
    const way = { chainId, network: PAYS_ON.on, token, tokenDecimals, arrivalSeconds: 10 };
    await likeHyperliquid({
      tradesSignedBy: 'session_key',
      exitsWithEntry: true,
      fastWithdrawals: [{ ...way, networkFee: '0.2', openingFee: '0', sendFee: '0.01' }],
    });
  });
  test.afterAll(async () => {
    expect((await testVenue('/test/switches', { tradesSignedBy: null, exitsWithEntry: false, fastWithdrawals: null })).status).toBe(200);
  });
  return true;
}

/** What the exchange must come to say, asked until it does: the step fails with what it said last. */
const exchangeSays = (read, message, timeout = SHOWS) => expect.poll(read, { message, timeout, intervals: [1_000, 2_000, 4_000] });

/** Opens the review of what the ticket holds and sends it, with our fee approved by the wallet the first time. */
async function sendTicket(page, start) {
  const review = page.getByTestId('venue-review');
  await page.getByTestId('venue-ticket').getByRole('button', { name: 'Review long', exact: true }).click();
  await start?.();
  await expect(review).toBeVisible({ timeout: 30_000 });
  const approval = review.locator('[data-line="builder-approval"]');
  if ((await approval.count()) > 0 && !/Signed, up to/.test(await approval.innerText())) {
    await review.getByRole('button', { name: 'Approve our builder fee in your wallet', exact: true }).click();
    await continueInWallet(page);
    await expect(approval).toHaveText(/Signed, up to/, { timeout: 30_000 });
  }
  await review.getByRole('button', { name: /^(Open|Place|Add to) long/ }).click();
  return review;
}

const blotterTab = (page, name) => page.getByTestId('venue-blotter').getByRole('button', { name, exact: true }).click();
const orderRow = (page, cloid) => page.getByTestId('venue-open-orders').locator(`tr[data-client-order-id="${cloid}"]`);

/**
 * Every order the exchange still holds on the market, cancelled from the desk's Open orders until the exchange holds none. An exit
 * that the exchange drops by itself once its position is closed loses its row first, so its Cancel can't be pressed any more.
 */
export async function cancelWhatIsLeft(page, { exchange, owner }) {
  const left = () => exchange.openOrders(owner, SYMBOL);
  if ((await left()).length > 0) await blotterTab(page, 'Open orders');
  for (const { cloid, trigger } of await left()) {
    const open = async () => (await left()).some((o) => o.cloid === cloid);
    const cancel = orderRow(page, cloid).getByRole('button', { name: 'Cancel', exact: true });
    const pressed = await pressInList(page, cancel, { timeout: 20_000 }).then(
      () => true,
      async (err) => {
        if (await open()) throw err;
        return false;
      },
    );
    if (pressed && trigger) await confirmDrop(page);
    await exchangeSays(open, `the exchange holds the order ${cloid}`).toBe(false);
  }
}

/**
 * The trading half, each action signed by the trading session's own key: a limit order placed, its price changed and the order
 * cancelled, then a small long opened with its stop and its target in one go, and closed. `keysBefore` are the keys the
 * exchange listed before the session; `start` starts it at the first order, for a wallet that hasn't started it yet.
 */
export async function tradingWalk(page, { exchange, owner, keysBefore, start }) {
  const market = (await venueRecord(owner, '/markets')).value.find((m) => m.symbol === SYMBOL);
  const { bid, ask } = (await venueRecord(owner, '/best-prices', { symbol: SYMBOL })).value;
  expect(bid !== null && ask !== null, `the exchange has a two-sided book on ${SYMBOL}`).toBe(true);
  const at = (from, bps, up = false) => onPriceRule((toUnits(from) * BigInt(bps)) / 10_000n, market.tickSize, up);
  const sizeAt = (price) => upToLot((toUnits(ORDER_VALUE) * SCALE) / toUnits(price), market.lotSize);
  const orders = () => exchange.openOrders(owner, SYMBOL);
  const position = () => exchange.position(owner, SYMBOL);
  const statusOf = async (cloid) => (await exchange.order(owner, cloid))?.status ?? null;
  expect(await orders(), `nothing of this wallet's rests on ${SYMBOL} before the walk`).toEqual([]);
  expect(await position(), `this wallet holds no ${SYMBOL} before the walk`).toBeNull();

  const ticket = page.getByTestId('venue-ticket');
  const fill = (name, value) => ticket.getByRole('textbox', { name, exact: true }).fill(value);
  const orderType = async (name) => {
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await ticket.getByRole('option', { name, exact: true }).click();
  };

  // Placed: half the best bid, so it rests. The exchange lists it, and a trading key it did not list before.
  const price = at(bid, 5_000);
  const size = sizeAt(price);
  await ticket.getByRole('button', { name: 'Long', exact: true }).click();
  await orderType('Limit');
  await fill('Size (ETH)', size);
  await fill('Price', price);
  const review = await sendTicket(page, start);
  await expect(review.getByTestId('venue-outcome').last()).toContainText('Open on the venue.', { timeout: 30_000 });
  await review.getByRole('button', { name: 'Back', exact: true }).click();
  await exchangeSays(async () => (await orders()).length, 'the exchange lists the order').toBe(1);
  const [placed] = await orders();
  expect(placed).toMatchObject({ side: 'buy', reduceOnly: false, trigger: null });
  expect([sameDecimal(placed.price, price), sameDecimal(placed.size, size)], JSON.stringify(placed)).toEqual([true, true]);
  expect(
    (await exchange.tradingKeys(owner)).filter((key) => !keysBefore.includes(key)),
    'the exchange lists the new session key',
  ).toHaveLength(1);

  // Changed: a tenth lower. The exchange cancelled the old order and holds one at the new price.
  const lower = at(price, 9_000);
  await blotterTab(page, 'Open orders');
  await orderRow(page, placed.cloid)
    .getByRole('button', { name: `Edit order ${placed.cloid}`, exact: true })
    .click({ timeout: 30_000 });
  const edit = page.getByTestId('venue-edit');
  await edit.getByRole('textbox', { name: 'Price', exact: true }).fill(lower);
  await edit.getByRole('button', { name: 'Review new price', exact: true }).click();
  await edit.getByRole('button', { name: 'Cancel and replace', exact: true }).click({ timeout: 30_000 });
  await expect(edit.getByTestId('venue-edit-note')).toContainText('The replacement', { timeout: SHOWS });
  await edit.getByRole('button', { name: 'Close', exact: true }).click();
  await exchangeSays(() => statusOf(placed.cloid), 'the exchange cancelled the order that was changed').toBe('canceled');
  await exchangeSays(async () => (await orders()).length, 'the exchange lists the changed order alone').toBe(1);
  const [changed] = await orders();
  expect(changed.cloid).not.toBe(placed.cloid);
  expect([sameDecimal(changed.price, lower), sameDecimal(changed.size, size)], JSON.stringify(changed)).toEqual([true, true]);

  // Cancelled.
  await cancelWhatIsLeft(page, { exchange, owner });
  await exchangeSays(() => statusOf(changed.cloid), 'the exchange cancelled the order').toBe('canceled');
  expect(await orders()).toEqual([]);

  // Opening the desk and the order's three steps spend almost all of what the box may ask the exchange in a minute. Without this
  // wait the next Review sometimes gets no answer to open on. A run on the simulator has no such minute.
  if (exchange.live) await venueMinutePassed(Date.now());

  // An entry with its stop and its target, sent together: the exchange holds the position and both exits, each for all of it.
  const entry = sizeAt(bid);
  const target = at(ask, 12_000, true);
  const stop = at(bid, 9_000);
  await orderType('Market');
  await fill('Size (ETH)', entry);
  await fill('Worst price (slippage limit)', at(ask, 10_300, true));
  await fill('Take profit (optional)', target);
  await fill('Stop loss (optional)', stop);
  await sendTicket(page);
  await expect(review.getByTestId('venue-outcome').last()).toContainText('Filled on the venue.', { timeout: 30_000 });
  await exchangeSays(async () => sameDecimal((await position()) ?? '0', entry), `the exchange holds the long of ${entry}`).toBe(true);
  await exchangeSays(async () => (await orders()).length, 'the exchange holds the stop and the target').toBe(2);
  const exits = await orders();
  for (const [role, trigger] of [
    ['stop_loss', stop],
    ['take_profit', target],
  ]) {
    const exit = exits.find((o) => o.trigger?.role === role);
    expect(exit, `the exchange holds the ${role}: ${JSON.stringify(exits)}`).toMatchObject({ side: 'sell', reduceOnly: true });
    expect([sameDecimal(exit.trigger.price, trigger), sameDecimal(exit.size, entry)], JSON.stringify(exit)).toEqual([true, true]);
  }
  await review.getByRole('button', { name: 'Back', exact: true }).click();

  // Closed: the exchange holds no position, and no exit of it is left behind.
  await blotterTab(page, 'Positions');
  const close = page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`).getByTestId('venue-close');
  await close.getByRole('textbox').fill('100');
  await close.getByRole('button', { name: 'Close 100%', exact: true }).click();
  await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true }).click();
  await exchangeSays(position, 'the exchange holds no position after the close').toBeNull();
  await cancelWhatIsLeft(page, { exchange, owner });
  expect(await orders()).toEqual([]);
}

/**
 * The withdrawal: from Money, over the fast way to the wallet's own network, confirmed with the person's authenticator and signed by
 * their wallet. It left when the exchange lists it under the nonce the wallet signed, and arrived when that network shows it
 * in the wallet. `connect` opens Money with this wallet connected.
 */
export async function withdrawalWalk(page, { kind, exchange, owner, amount, connect }) {
  const { secret, step } = await addAuthenticator(page, totp);
  if (kind === 'hl-testnet') await venueMinutePassed(Date.now()); // the desk's reads leave the box's minute
  const inWallet = await exchange.inWallet(owner);
  await page.goto('/money');
  await connect(page);
  await page.getByTestId('assets-actions').getByRole('button', { name: 'Withdraw', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Move money', exact: true });
  await expect(sheet.getByTestId('move-way')).toContainText(PAYS_ON[kind], { timeout: 60_000 });
  await page.keyboard.type(amount);
  await sheet.getByRole('button', { name: new RegExp(`^Withdraw ${amount.replace('.', '\\.')}0* USDC$`) }).click({ timeout: 30_000 });
  const joins = page.getByTestId('move-connect');
  const confirm = page.getByTestId('step-up-confirm');
  await expect(joins.or(confirm)).toBeVisible({ timeout: 30_000 });
  if (await joins.isVisible()) {
    await joins.getByRole('button', { name: 'Connect to my account', exact: true }).click();
    await continueInWallet(page);
  }
  const prepared = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/venue/prepare' && r.request().method() === 'POST');
  await confirm.getByLabel('Code from your authenticator app', { exact: true }).fill((await nextCode(totp, secret, step)).code);
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
  const asked = await prepared;
  // Before anything is signed: the slow way pays out too, but the exchange lists it minutes later, and it costs most of the amount.
  expect(asked.request().postDataJSON().intent, 'the app takes the fast way out, as on the beta').toHaveProperty('route.chainId');
  const { nonce } = (await asked.json()).prepared;
  await continueInWallet(page);
  const receipt = page.getByTestId('move-receipt');
  await expect(receipt).toContainText(PAYS_ON[kind], { timeout: SHOWS });
  await exchangeSays(async () => sameDecimal((await exchange.left(owner, nonce)) ?? '0', amount), `${amount} left the exchange`).toBe(true);
  if (kind === 'on') expect((await testVenue('/test/settle-withdrawals', {})).body.settled).toBeGreaterThan(0);
  const arrived = async () => toUnits(await exchange.inWallet(owner, nonce)) - toUnits(inWallet);
  await exchangeSays(async () => (await arrived()) > 0n, 'the withdrawal arrived in the wallet', 300_000).toBe(true);
  expect(await arrived(), 'no more arrived than left').toBeLessThanOrEqual(toUnits(amount));
  await expect(receipt).toHaveAttribute('data-status', 'done', { timeout: 120_000 });
}

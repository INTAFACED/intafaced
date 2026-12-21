// World: book, gates, restart, stack
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { api, fromUnits, journeyState, toUnits } from './stack.mjs';
import { confirm, reviewSheet, signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import {
  connectVenueWallet,
  expectVenuePrice,
  continueInWallet,
  hyperliquidForThisFile,
  expectPositionsAsOf,
  openPositionsRoom,
  openVenueDesk,
  positionsReadTimes,
  recordPerpDesk,
  sameDecimal,
  signedByWhatSigns,
  startVenueSession,
  testDeposit,
  venueInfo,
  venueMinutePassed,
  venuePace,
  venueRecord,
} from './venue.mjs';
import { moreOrderOptions } from './ticket-more.mjs';
import { ledgerRead } from './ledger-door.mjs';
import { grouped } from './home-steps.mjs';

// J-derivatives-01 #6 and #8 to #11 on Hyperliquid's own test network: the steps that sign and trade. The trader sets
// an isolated leverage, reviews a small TEST long on BTC-PERP, opens it, reads it in the positions room, closes 40
// percent and then the rest, and reads the closed position in History. The file's teardown closes whatever position a
// run cut short left, so the funded account holds nothing into the next day's run.
//
// The daily run on main (.github/workflows/hl-venue-daily.yml) runs this file live, signing with the funded TEST wallet,
// whose perp account already holds TEST USDC margin, and writes its recording. Every other run replays that recording
// strictly. Until the first recording lands, the file runs on the TEST venue simulator (hyperliquidForThisFile), where
// the journey's start is the simulator's TEST deposit. Every price comes from the venue's own best bid and ask, and every
// size from its own lot and the open's TEST value. On the venue the trading session key signs orders, leverage and
// closes, so no wallet sheet opens for them; the wallet signs the session and our builder fee. On the simulator the
// wallet signs each one, after its "Check before you sign" sheet.
//
// #4, #5 and #7 (no signature, no funding): J-derivatives-01-hl-venue.pw.mjs. Simulator-only, in
// J-derivatives-01-venue.pw.mjs: #1 (its "no contract listed" and "venue down" branches are the simulator's TEST
// switches) and #2 (the venue's halt is the simulator's TEST control). Every figure is TEST.
const J = 'J-derivatives-01';
const SYMBOL = 'BTC-PERP';
const DESK = `/trade/futures?symbol=${SYMBOL}`;
const LEVERAGE = '5';
/** TEST: the open's value in USDC, so that its 40 percent close is still above the venue's smallest order value (10). */
const OPEN_VALUE = '30';
/** The size is a whole number of this many lots, so its 40 percent is a whole number of lots too. */
const LOTS_PER_STEP = 5n;
const run = journeyState(`${J}-hl-orders-venue-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });
/**
 * TEST teardown: a position a run cut short left on BTC-PERP closed in full, reduce-only, confirmed on the venue's own
 * record. Declared before the venue's own switch, so it runs while the door is still on (Playwright runs a file's
 * afterAll hooks in the order they are declared).
 */
test.afterAll(async ({ browser }) => {
  test.setTimeout(360_000);
  await closeLeftover(browser);
});

/**
 * A BTC-PERP position on the run's account closed in full, reduce-only, confirmed on the venue's own record; false when
 * there was none. The funded TEST wallet is the same every day, so a position an earlier run's teardown could not close
 * is still open when the next run starts.
 */
async function closeLeftover(browser) {
  const { account, walletKey } = run.read();
  if (!account) return false;
  const key = venue.key ?? walletKey;
  if (key && (await positionOf(privateKeyToAccount(key).address.toLowerCase())) === null) return false;
  const page = await browser.newPage();
  try {
    const { owner, account: who, walletKey: signer } = await desk(page);
    if ((await positionOf(owner)) === null) return false;
    if (sessionVenue) await startVenueSession(page);
    // The 60 s TEST venue-wallet connection desk() made can run out while a slow desk loads and the session starts.
    await connectVenueWallet(who, signer);
    const close = row(page).getByTestId('venue-close');
    await close.getByRole('textbox').fill('100');
    await close.getByRole('button', { name: 'Close 100%', exact: true }).click();
    await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true }).click();
    await signed(page);
    await expect.poll(async () => positionOf(owner), { timeout: pace.within(30_000), message: 'the position closed' }).toBeNull();
    return true;
  } finally {
    await page.close();
  }
}

const venue = hyperliquidForThisFile(test, 'J-derivatives-01-hl-orders-venue');
/** On Hyperliquid (live or replayed) the trading session key signs every order: the wallet signs only the session. */
const sessionVenue = venue.kind !== 'on';
const pace = venuePace(test, venue);

/**
 * TEST setup, not a journey step: a verified account and the wallet it signs with, the trader's own key on Hyperliquid
 * (live or replayed, never written to the run's state file) and a fresh TEST key on the simulator. The journey's start
 * on the simulator: TEST 1000 USDC in the venue account, and a little TEST BTC for #6's margin-asset refusal. On the
 * test network the trader's own account already holds TEST USDC.
 */
test.beforeAll(async ({ browser }) => {
  if (process.env.JOURNEY_RUN_ID && run.read().account) return;
  test.setTimeout(300_000);
  const page = await browser.newPage();
  try {
    const account = await signUp(page, 'h01');
    await verify(page, account);
    const walletKey = venue.key ? null : testWalletKey();
    run.reset({ account, walletKey });
    if (walletKey) {
      const owner = privateKeyToAccount(walletKey).address;
      if (!(await testDeposit(owner, 'USDC', '1000', `84532:0x${randomBytes(32).toString('hex')}:0`)))
        throw new Error(`${J}: the TEST venue credited no TEST USDC`);
      if (!(await testDeposit(owner, 'BTC', '0.01', `84532:0x${randomBytes(32).toString('hex')}:1`)))
        throw new Error(`${J}: the TEST venue credited no TEST BTC`);
    }
  } finally {
    await page.close();
  }
});

// A worker started again after a failed step finds the desk on the layout #9 left, which has no market list to record from,
// and the desk's reads are already in the recording: it only waits out the weight the failed step spent.
if (venue.kind === 'hl-testnet' && process.env.JOURNEY_RUN_ID && run.read().openedAt)
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await venueMinutePassed(Date.now());
  });
else recordPerpDesk(test, venue, run, `/trade/perps?symbol=${SYMBOL}`);

/**
 * TEST setup, not a journey step: on Hyperliquid (live or replayed) the account holds an asset besides the contract's
 * settle asset, so #6 has one to choose and see refused. The ticket never offers the perp account's own USDC as a second
 * choice, so when the funded TEST wallet holds nothing besides USDC this buys the smallest TEST spot order of PURR, the
 * one spot token the test network trades every day, from the spot desk itself: a limit 2 percent over the venue's ask,
 * so it fills at once. The PURR is kept, so a later day's run buys nothing.
 * The simulator's start already credits TEST BTC (setup above).
 */
const SECOND_ASSET_PAIR = 'PURR-USDC';
test.beforeAll(async ({ browser }) => {
  if (!sessionVenue) return;
  test.setTimeout(300_000);
  const page = await browser.newPage();
  try {
    const owner = venue.trader.toLowerCase();
    const market = (await venueRecord(owner, '/markets')).value.find((m) => m.symbol === SYMBOL);
    expect(market, `${SYMBOL} is on the venue's own market list`).toBeTruthy();
    const besides = async () =>
      (await venueRecord(owner, '/balances')).value
        .filter((b) => b.asset !== market.quoteAsset && b.asset !== market.marginBalance)
        .map((b) => b.asset);
    if ((await besides()).length > 0) return;
    const spot = (await venueRecord(owner, '/markets')).value.find((m) => m.symbol === SECOND_ASSET_PAIR);
    expect(spot, `${SECOND_ASSET_PAIR} is on the venue's own market list`).toBeTruthy();
    expect(spot.minOrderNotional, `${SECOND_ASSET_PAIR}'s smallest order value, as the venue publishes it`).toBeTruthy();
    const { ask } = (await venueRecord(owner, '/best-prices', { symbol: SECOND_ASSET_PAIR })).value;
    expect(ask, `the venue has an ask on ${SECOND_ASSET_PAIR}`).not.toBeNull();
    const price = upOnPriceRule((toUnits(ask) * 10_200n) / 10_000n, spot.tickSize);
    const value = (toUnits(spot.minOrderNotional) * 11n) / 10n;
    const lot = toUnits(spot.lotSize);
    // The smallest size on the venue's lot worth at least that value at that price.
    const amount = fromUnits((((value * SCALE) / toUnits(price) + lot - 1n) / lot) * lot);
    const { account } = run.read();
    const began = Date.now();
    // Connected first, as desk() is: otherwise the session start asks the wallet to connect too, and the one
    // "Continue in wallet" startVenueSession answers goes to that, leaving the session's own signature unasked.
    await connectVenueWallet(account, venue.key);
    await openVenueDesk(page, account, `/trade/spot/${SECOND_ASSET_PAIR}`, venue.key);
    await startVenueSession(page);
    await page.locator('[role=tab]', { hasText: /^Limit$/ }).click();
    await page
      .getByTestId('dk-order')
      .getByRole('group', { name: 'Buy or sell', exact: true })
      .getByRole('button', { name: 'Buy', exact: true })
      .click();
    const form = page.locator('form[data-testid="dk-form"][data-side="buy"]');
    await form.getByRole('textbox', { name: 'Price', exact: true }).fill(price);
    const preview = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/venue/preview' && r.request().method() === 'POST');
    await form.getByRole('textbox', { name: 'Amount', exact: true }).fill(amount);
    expect((await preview).status()).toBe(200);
    await form.getByRole('button', { name: `Buy ${spot.baseAsset}`, exact: true }).click();
    await expect(reviewSheet(page)).toBeVisible();
    const placed = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/venue/submit' && r.request().method() === 'POST');
    await confirm(page, 'buy');
    const submitted = await placed;
    expect(submitted.status(), await submitted.text()).toBe(200);
    expect((await submitted.json()).outcome, `the venue took the TEST ${SECOND_ASSET_PAIR} buy`).toMatchObject({
      definite: true,
      accepted: true,
    });
    await expect
      .poll(besides, { timeout: 30_000, message: `the account holds ${spot.baseAsset} besides ${market.quoteAsset}` })
      .toContain(spot.baseAsset);
    await page.close();
    await venueMinutePassed(began);
  } finally {
    await page.close();
  }
});

/**
 * TEST setup, not a journey step: the journey starts with no BTC-PERP position, so one an earlier day's run left open is
 * closed first, as the teardown would have closed it. Live, the box's venue weight window is then waited out, so #6's
 * desk is not refused its reads.
 */
test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const began = Date.now();
  if ((await closeLeftover(browser)) && sessionVenue) await venueMinutePassed(began);
});

/**
 * The desk on BTC-PERP with the wallet connected, and the contract as the venue's own record lists it. Live, the last
 * step's weight window is waited out first.
 */
async function desk(page) {
  await pace.ready();
  const read = run.read();
  const s = { ...read, walletKey: venue.key ?? read.walletKey };
  if (!s.account || !s.walletKey) throw new Error(`${J} setup made no account and wallet, so this step has no one to act as`);
  await connectVenueWallet(s.account, s.walletKey);
  const wallet = await openVenueDesk(page, s.account, DESK, s.walletKey);
  await expect(page.getByTestId('venue-contract-strip').getByRole('heading')).toContainText(SYMBOL, { timeout: 30_000 });
  const owner = wallet.address.toLowerCase();
  const market = (await venueRecord(owner, '/markets')).value.find((m) => m.symbol === SYMBOL);
  expect(market, `${SYMBOL} is on the venue's own market list`).toBeTruthy();
  return { ...s, wallet, owner, market };
}

/** An action signed: on the simulator the wallet's sheet is passed; on Hyperliquid the session key signed it already. */
const signed = (page) => signedByWhatSigns(page, sessionVenue);

const positionOf = async (owner) => (await venueRecord(owner, '/positions')).value.find((p) => p.symbol === SYMBOL) ?? null;
const row = (page) => page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`);
const line = (sheet, name) => sheet.locator(`[data-line="${name}"]`);
/**
 * The person's fills on SYMBOL since #8 opened this run's position, as the venue records them. Never a sliding window: the
 * funded TEST wallet is the same every run, and a window reaching back before the open counts a leftover position's close
 * (closed by the setup above minutes earlier) as one of #10's closes, and its result in #11's.
 */
const symbolFills = async (owner) => {
  const { openedAt } = run.read();
  if (!openedAt) throw new Error(`${J}: #8 recorded no open time, so this step cannot tell this run's fills from earlier ones`);
  return (await venueRecord(owner, '/fills', { since: new Date(openedAt).toISOString() })).value.filter((f) => f.symbol === SYMBOL);
};

const SCALE = toUnits('1');
/**
 * `units` (scaled) put on the venue's price rule: a multiple of the tick and at most 5 significant figures, as
 * Hyperliquid takes a price (and the simulator's ticks already are), rounded up.
 */
function upOnPriceRule(units, tick) {
  const digits = (units / SCALE).toString().length;
  const sig = digits >= 5 ? SCALE * 10n ** BigInt(digits - 5) : SCALE / 10n ** BigInt(5 - digits);
  const step = sig > toUnits(tick) ? sig : toUnits(tick);
  return fromUnits(((units + step - 1n) / step) * step);
}

/**
 * The TEST open from the venue's own book and terms: a size worth at least OPEN_VALUE at the bid, a whole number of
 * LOTS_PER_STEP lots, and a worst price 3 percent over the ask on the price rule.
 */
async function openTerms(owner, market) {
  const { bid, ask } = (await venueRecord(owner, '/best-prices', { symbol: SYMBOL })).value;
  expect(bid !== null && ask !== null, `the venue has a two-sided book on ${SYMBOL}`).toBe(true);
  const step = toUnits(market.lotSize) * LOTS_PER_STEP;
  const wanted = (toUnits(OPEN_VALUE) * SCALE) / toUnits(bid);
  const size = ((wanted + step - 1n) / step) * step;
  return { size: fromUnits(size), worst: upOnPriceRule((toUnits(ask) * 10_300n) / 10_000n, market.tickSize) };
}

/**
 * #6's TEST order: the open's size as a limit long resting 2 percent under the venue's bid (inside a 5 percent price
 * band), on the price rule. A resting order's fees and liquidation price are the venue's figures on the typed price, so
 * the review and the venue's own preview read a moment later agree; a market order's are a walk of the live book, which
 * moves between the two reads.
 */
async function restingTerms(owner, market) {
  const { size } = await openTerms(owner, market);
  const { bid } = (await venueRecord(owner, '/best-prices', { symbol: SYMBOL })).value;
  return { size, price: upOnPriceRule((toUnits(bid) * 9_800n) / 10_000n, market.tickSize) };
}

/**
 * The History row of the position this run closed: the row whose close time is its last closing fill's. The TEST wallet
 * keeps every earlier day's closed positions on the same market, so the market alone matches more than one row.
 */
async function closedRow(page, closing) {
  const at = Math.max(...closing.map((f) => Date.parse(f.filledAt)));
  const rows = page.getByTestId('venue-history').locator(`tr[data-closed="${SYMBOL}"]`);
  let mark = null;
  await expect
    .poll(
      async () => {
        const marks = await rows.evaluateAll((list) => list.map((r) => r.getAttribute('data-closed-at')));
        mark = marks.find((x) => x !== null && Date.parse(x) === at) ?? null;
        return mark;
      },
      { timeout: 20_000, message: `History shows the ${SYMBOL} position closed at ${new Date(at).toISOString()}` },
    )
    .not.toBeNull();
  return page.getByTestId('venue-history').locator(`tr[data-closed="${SYMBOL}"][data-closed-at="${mark}"]`);
}

/** Isolated margin at LEVERAGE times, signed by what signs the venue's actions, and accepted by the venue. */
async function setLeverage(page) {
  await page.getByTestId('venue-ticket-leverage-change').click();
  const margin = page.getByTestId('venue-margin');
  await margin.locator('[data-mode="isolated"] input').check();
  await margin.getByRole('textbox', { name: 'Leverage (times)', exact: true }).fill(LEVERAGE);
  await margin.getByRole('button', { name: 'Sign this leverage setting', exact: true }).click();
  await signed(page);
  await expect(margin.getByTestId('venue-outcome')).toContainText('The venue accepted it.', { timeout: 30_000 });
}

/** The ticket filled for a market long of `terms` in the settle asset, and Review pressed; returns the review sheet. */
async function reviewLong(page, market, terms) {
  const ticket = page.getByTestId('venue-ticket');
  await ticket.getByRole('button', { name: 'Long', exact: true }).click();
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Market', exact: true }).click();
  await ticket.getByRole('textbox', { name: `Size (${market.baseAsset})`, exact: true }).fill(terms.size);
  await ticket.getByRole('textbox', { name: 'Worst price (slippage limit)', exact: true }).fill(terms.worst);
  await moreOrderOptions(ticket);
  await ticket.getByRole('combobox', { name: 'Margin asset', exact: true }).selectOption(market.quoteAsset);
  await ticket.getByRole('button', { name: 'Review long', exact: true }).click();
  const sheet = page.getByTestId('venue-review');
  await expect(sheet).toBeVisible();
  return sheet;
}

test(`${J} #6 types a TEST size and leverage and presses Review: initial margin, the venue's fee, our builder fee, liquidation price and the total to commit, from the venue's figures; a margin-currency mismatch is refused with both assets named, on Hyperliquid's test network`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, wallet, market } = await desk(page);
  const terms = await restingTerms(owner, market);
  if (sessionVenue) await startVenueSession(page);
  await setLeverage(page);
  const signedBefore = wallet.requests.length;

  // A margin asset that is not the contract's settle asset is refused, both assets named, before anything is sent.
  const ticket = page.getByTestId('venue-ticket');
  const writes = [];
  const onWrite = (r) => r.method() === 'POST' && /\/api\/v1\/venue\/(prepare|submit)$/.test(r.url()) && writes.push(r.url());
  page.on('request', onWrite);
  await ticket.getByRole('button', { name: 'Long', exact: true }).click();
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
  await ticket.getByRole('textbox', { name: `Size (${market.baseAsset})`, exact: true }).fill(terms.size);
  await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill(terms.price);
  await moreOrderOptions(ticket);
  const assetSelect = ticket.getByRole('combobox', { name: 'Margin asset', exact: true });
  const other = (await assetSelect.locator('option').allTextContents()).map((x) => x.trim()).find((x) => x !== market.quoteAsset);
  expect(other, `the ticket offers a margin asset besides ${market.quoteAsset}`).toBeTruthy();
  await assetSelect.selectOption(other);
  await ticket.getByRole('button', { name: 'Review long', exact: true }).click();
  await expect(ticket.getByRole('alert')).toHaveText(
    `Margin on ${SYMBOL} is posted in ${market.quoteAsset}; ${other} cannot be used as its margin. Nothing was sent.`,
  );
  await expect(page.getByTestId('venue-review')).toHaveCount(0);
  expect(writes).toEqual([]);
  page.off('request', onWrite);

  // The review: every figure is the venue's own preview of this order, a limit resting at the price typed, at the first
  // time in force the venue offers for the contract (the ticket's default).
  await assetSelect.selectOption(market.quoteAsset);
  await ticket.getByRole('button', { name: 'Review long', exact: true }).click();
  const sheet = page.getByTestId('venue-review');
  await expect(sheet).toBeVisible();
  const clientId = await line(sheet, 'client-id').getAttribute('data-order-key');
  const p = (
    await venueRecord(owner, '/preview', {
      intent: {
        kind: 'place_order',
        symbol: SYMBOL,
        side: 'buy',
        type: 'limit',
        amount: terms.size,
        price: terms.price,
        timeInForce: market.timeInForce[0],
        reduceOnly: false,
        clientOrderKey: clientId,
        builderFee: { builder: '0x116d8f7751e72306d499dd61ae826e46a726c632', feeBps: '0.5' },
      },
    })
  ).value;
  const text = async (name) => (await line(sheet, name).innerText()).replace(/,/g, '').trim();
  expect(sameDecimal(await text('initial-margin'), p.perpetual.initialMargin.value)).toBe(true);
  expect(await text('venue-fee')).toBe(`${p.venueFee.value.amount} ${p.venueFee.value.asset}`);
  expect(await text('builder-fee')).toBe(`${p.builderFee.value.amount} ${p.builderFee.value.asset}`);
  expect(await text('liquidation')).toBe(p.perpetual.liquidationPrice.known ? p.perpetual.liquidationPrice.value : 'not known');
  expect(await text('lock')).toBe(`${p.lock.amount} ${p.lock.asset}`);
  const marginAndFees = toUnits(p.perpetual.initialMargin.value) + toUnits(p.venueFee.value.amount) + toUnits(p.builderFee.value.amount);
  const lock = toUnits(p.lock.amount);
  const total = lock > marginAndFees ? lock : marginAndFees;
  const [shownTotal, settle] = (await text('total')).split(' ');
  expect(sameDecimal(shownTotal, fromUnits(total)), `total ${shownTotal}, from the venue ${fromUnits(total)}`).toBe(true);
  // The total is named in the asset the venue locks for it, as the lock line above (on Hyperliquid `USDC-PERP`, its
  // perpetual account's USDC; on the simulator the contract's settle asset).
  expect(settle).toBe(p.lock.asset);
  await expect(line(sheet, 'leverage')).toHaveText(`${LEVERAGE}x, Isolated`);
  await expect(sheet.getByTestId('venue-test')).toHaveCount(0);
  await stepPicture();

  // Our builder fee is approved by the wallet itself, once, so the open in #8 asks for no other signature; asked for only
  // while not yet signed (on the test network the funded account may have approved it on an earlier day).
  const approval = line(sheet, 'builder-approval');
  if (!/Signed, up to/.test(await approval.innerText())) {
    await sheet.getByRole('button', { name: 'Approve our builder fee in your wallet', exact: true }).click();
    await continueInWallet(page);
  }
  await expect(approval).toHaveText('Signed, up to 0.5 bps', { timeout: 30_000 });
  // Reviewing opened nothing and sent no order: the only wallet signature since the leverage is our builder fee's.
  expect(wallet.requests.length - signedBefore).toBeLessThanOrEqual(1);
  expect(await positionOf(owner)).toBeNull();
});

test(`${J} #8 confirms Open long and signs: the venue opens one position; a double press asks for one signature and sends one order, on Hyperliquid's test network`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, wallet, market } = await desk(page);
  const terms = await openTerms(owner, market);
  if (sessionVenue) await startVenueSession(page);
  const sheet = await reviewLong(page, market, terms);
  await expect(line(sheet, 'builder-approval')).toHaveText('Signed, up to 0.5 bps');
  const prepares = [];
  const submits = [];
  page.on('request', (r) => {
    if (r.method() !== 'POST') return;
    if (r.url().endsWith('/api/v1/venue/prepare')) prepares.push(r.url());
    if (r.url().endsWith('/api/v1/venue/submit')) submits.push(r.url());
  });
  const signedBefore = wallet.requests.length;
  // This run's fills start here; a second under now allows for the clocks of the box and the venue.
  run.write({ openedAt: Date.now() - 1_000 });
  // Two presses in the same moment.
  await sheet.getByRole('button', { name: 'Open long', exact: true }).evaluate((b) => {
    b.click();
    b.click();
  });
  await signed(page);
  await expect(sheet.getByTestId('venue-outcome').last()).toContainText('Filled on the venue.', { timeout: 30_000 });
  // One order prepared, signed once and sent once (by the wallet on the simulator, by the session key on the venue), and
  // the venue holds one order's size: a second order sent by the second press would have doubled it.
  expect(prepares).toHaveLength(1);
  expect(submits).toHaveLength(1);
  expect(wallet.requests.length - signedBefore).toBe(sessionVenue ? 0 : 1);
  await expect.poll(async () => (await positionOf(owner))?.side ?? null, { timeout: pace.within(20_000) }).toBe('long');
  const positions = (await venueRecord(owner, '/positions')).value.filter((x) => x.symbol === SYMBOL);
  expect(positions).toHaveLength(1);
  expect(positions[0]).toMatchObject({ symbol: SYMBOL, side: 'long', marginMode: 'isolated', leverageBps: Number(LEVERAGE) * 10_000 });
  expect(sameDecimal(positions[0].size, terms.size)).toBe(true);
  await sheet.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(row(page)).toBeVisible({ timeout: 20_000 });
  await stepPicture();
});

test(`${J} #9 opens the positions room: entry, mark, unrealised result, margin, leverage and liquidation price as the venue reports them, each price at its market's own digits with the exact figure on hover, with an as-of time, on Hyperliquid's test network`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const from = Date.now();
  const reads = positionsReadTimes(page);
  const { owner, market } = await desk(page);
  const room = page.getByTestId('venue-positions');
  await expect(row(page)).toBeVisible({ timeout: 20_000 });
  // The mark moves between two reads: read the venue and the room together until one poll agrees.
  await expect(async () => {
    const p = await positionOf(owner);
    expect(p, `the ${SYMBOL} position #8 opened`).not.toBeNull();
    await expect(row(page).locator('[data-cell="size"]')).toHaveText(p.size, { timeout: 2_000 });
    await expectVenuePrice(row(page).locator('[data-cell="entry"]'), p.entryPrice, market.tickSize, { timeout: 2_000 });
    await expectVenuePrice(row(page).locator('[data-cell="mark"]'), p.markPrice, market.tickSize, { timeout: 2_000 });
    await expect(row(page).locator('[data-cell="unrealised"]')).toHaveText(p.unrealisedPnl, { timeout: 2_000 });
    await expect(row(page).locator('[data-cell="margin"]')).toHaveText(grouped(p.margin), { timeout: 2_000 });
    if (p.liquidationPrice.known)
      await expectVenuePrice(row(page).locator('[data-cell="liquidation"]'), p.liquidationPrice.value, market.tickSize, { timeout: 2_000 });
    else await expect(row(page).locator('[data-cell="liquidation"]')).toHaveText('not known', { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  // The leverage and margin mode as the venue reports them: isolated at LEVERAGE times, set in #6.
  const p = await positionOf(owner);
  expect(p.leverageBps).toBe(Number(LEVERAGE) * 10_000);
  expect(p.marginMode).toBe('isolated');
  await expect(row(page).locator('[data-cell="leverage"]')).toHaveText(`${LEVERAGE}x Isolated`);
  // The as-of line names the venue's own time: the asOf of a positions read the desk made in this step, written to the
  // second as the app writes an event's time (VenueKit useAsOfText).
  await expectPositionsAsOf(page, room, reads, from);
  await expect(room.getByTestId('venue-test')).toHaveCount(0);
  // The step's picture is of the positions room, every figure the step names whole in it.
  await openPositionsRoom(page, row(page), ['size', 'entry', 'mark', 'unrealised', 'margin', 'leverage', 'liquidation']);
  await stepPicture();
});

test(`${J} #10 closes 40 percent, then the rest: the venue's split results sum to the full close; a repeated close id is sent and answered once; our ledger posts only our builder fee, on Hyperliquid's test network`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, account, walletKey, wallet, market } = await desk(page);
  const position = await positionOf(owner);
  expect(position, `the ${SYMBOL} position #8 opened`).not.toBeNull();
  const size = position.size;
  const part = fromUnits((toUnits(size) * 40n) / 100n);
  const rest = fromUnits(toUnits(size) - toUnits(part));
  const person = await api(account);
  const ledgerBefore = await person.balances();
  const { id: venueId } = await venueInfo();
  if (sessionVenue) await startVenueSession(page);

  await expect(row(page)).toBeVisible({ timeout: 20_000 });
  const close = row(page).getByTestId('venue-close');
  const submits = [];
  page.on('response', (res) => {
    const req = res.request();
    if (req.method() === 'POST' && req.url().endsWith('/api/v1/venue/submit'))
      submits.push(res.json().then((answer) => ({ body: req.postDataJSON(), answer })));
  });
  // Every write the desk makes to the venue door: none may leave before the close's review is confirmed.
  const writes = [];
  const onWrite = (req) => req.method() === 'POST' && /\/api\/v1\/venue\/(prepare|submit)$/.test(req.url()) && writes.push(req.url());
  page.on('request', onWrite);
  const signedBefore = wallet.requests.length;
  await close.getByRole('textbox').fill('40');
  await close.getByRole('button', { name: 'Close 40%', exact: true }).click();
  // The review names the size, the side, the worst price and the fees, and nothing is prepared, signed or sent.
  const review = page.getByTestId('venue-close-review');
  await expect(review).toBeVisible({ timeout: 20_000 });
  await expect(line(review, 'close-size')).toHaveAttribute('data-value', part);
  await expect(line(review, 'close-size')).toContainText(`${part} ${market.baseAsset}`);
  await expect(line(review, 'close-side')).toHaveAttribute('data-value', 'sell');
  await expect(line(review, 'close-side')).toContainText('Sell, reduce-only, at the market');
  expect(writes).toEqual([]);
  page.off('request', onWrite);
  // Confirm pressed twice in the same moment: one close id, one order.
  await review.getByRole('button', { name: 'Confirm close', exact: true }).evaluate((b) => {
    b.click();
    b.click();
  });
  await signed(page);
  await expect(close.getByTestId('venue-close-outcome')).toContainText(`Close of ${part} ${market.baseAsset}: Filled on the venue.`, {
    timeout: 30_000,
  });
  expect(submits).toHaveLength(1);
  expect(wallet.requests.length - signedBefore).toBe(sessionVenue ? 0 : 1);
  const first = await submits[0];
  await expect
    .poll(async () => sameDecimal((await positionOf(owner))?.size ?? '0', rest), {
      timeout: pace.within(20_000),
      message: `${rest} left open`,
    })
    .toBe(true);

  // The first close's signed submit sent again, as a lost answer's retry would send it: the door answers the first close's
  // own answer, marked as the stored one, and the venue closes nothing more.
  expect(first.answer.outcome, JSON.stringify(first.answer).slice(0, 400)).toMatchObject({ definite: true, accepted: true });
  expect(first.answer.replayed).toBe(false);
  const fillsBefore = (await symbolFills(owner)).length;
  const replay = await person.post('/api/v1/venue/submit', first.body);
  expect(replay.status, JSON.stringify(replay.body).slice(0, 400)).toBe(200);
  expect(replay.body.replayed).toBe(true);
  expect(replay.body.outcome).toEqual(first.answer.outcome);
  expect(sameDecimal((await positionOf(owner))?.size ?? '0', rest)).toBe(true);
  expect((await venueRecord(owner, '/open-orders')).value.filter((o) => o.symbol === SYMBOL)).toEqual([]);
  expect(await symbolFills(owner)).toHaveLength(fillsBefore);

  // The rest. The first close, its fill and its replay take longer than the 60 s TEST venue-wallet connection desk()
  // made, so it is refreshed first, as a trader's wallet connects again; otherwise the close asks the wallet to connect.
  await connectVenueWallet(account, walletKey);
  await close.getByRole('textbox').fill('100');
  await close.getByRole('button', { name: 'Close 100%', exact: true }).click();
  await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true }).click();
  await signed(page);
  await expect.poll(async () => positionOf(owner), { timeout: pace.within(30_000), message: 'the position closed' }).toBeNull();
  await expect(row(page)).toHaveCount(0, { timeout: 20_000 });

  // Two closes, each its own order with its own close id: 40 percent, then the rest, together the whole position. The
  // desk shows each closing fill with the venue's own result, and the closed position's result as their sum.
  const closing = (await symbolFills(owner)).filter((f) => f.realisedPnl !== null);
  const byClose = Map.groupBy(closing, (f) => f.venueClientOrderId);
  expect(byClose.size).toBe(2);
  const sizes = [...byClose.values()].map((list) => list.reduce((t, f) => t + toUnits(f.amount), 0n));
  expect(sizes.map(fromUnits).sort()).toEqual([part, rest].sort());
  expect(fromUnits(sizes.reduce((t, x) => t + x, 0n))).toBe(fromUnits(toUnits(size)));
  const realised = closing.reduce((t, f) => t + toUnits(f.realisedPnl), 0n);
  await page.getByTestId('venue-blotter').getByRole('button', { name: 'History', exact: true }).click();
  for (const f of closing) {
    const shown = page.getByTestId('venue-fills').locator(`tr[data-fill="${f.fillId}"]`);
    await expect(shown).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => sameDecimal(await shown.locator('[data-cell="realised"]').innerText(), f.realisedPnl)).toBe(true);
  }
  const closed = await closedRow(page, closing);
  await expect.poll(async () => sameDecimal(await closed.locator('[data-cell="realised"]').innerText(), fromUnits(realised))).toBe(true);

  // Our ledger posts only our builder fee: for every fill of this position that carries it (both closes do) one transaction
  // under the fill's own key, our fee exactly as the venue charged it, in two postings; a fill without it posts nothing;
  // the person's own balances on our ledger never move.
  for (const f of closing) expect(toUnits(f.builderFee), `our builder fee on close fill ${f.fillId}`).toBeGreaterThan(0n);
  for (const f of await symbolFills(owner)) {
    const businessKey = `builder-fee:${venueId}:${owner}:${f.fillId}`;
    const trace = () => ledgerRead(`/operator/trace?businessKey=${encodeURIComponent(businessKey)}`);
    if (toUnits(f.builderFee) === 0n) {
      expect(await trace()).toEqual({ found: false, businessKey });
      continue;
    }
    await expect.poll(async () => (await trace()).found, { timeout: 30_000, message: `${businessKey} posted` }).toBe(true);
    const tx = await trace();
    expect(tx).toMatchObject({ businessKey, module: 'trade', reason: 'trade.builder_fee.earned' });
    expect(tx.postings).toHaveLength(2);
    for (const posting of tx.postings) {
      expect(posting.assetId).toBe(f.feeAsset);
      expect(sameDecimal(posting.amount, f.builderFee)).toBe(true);
    }
  }
  expect(await person.balances()).toEqual(ledgerBefore);
  // The picture is of the full close's result and the two closes' own results that sum to it: the closed position's row at
  // the top of the panel (under its headings where the panel is tall enough for them too), its closing fills under it,
  // each whole inside the panel.
  const whole = async (line) =>
    line.evaluate((el) => {
      let box = el.parentElement;
      while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      const r = el.getBoundingClientRect();
      const edge = box ? box.getBoundingClientRect() : { top: 0, bottom: innerHeight };
      return r.top >= edge.top - 0.5 && r.bottom <= edge.bottom + 0.5 && r.bottom <= innerHeight + 0.5;
    });
  const closingRows = closing.map((f) => page.getByTestId('venue-fills').locator(`tr[data-fill="${f.fillId}"]`));
  await page.getByTestId('venue-history').evaluate((history) => history.scrollIntoView({ block: 'start' }));
  const all = async () => (await Promise.all([closed, ...closingRows].map(whole))).every(Boolean);
  if (!(await all())) await closed.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await expect.poll(() => whole(closed), { message: 'the closed position whole in the panel' }).toBe(true);
  for (const [i, line] of closingRows.entries())
    await expect.poll(() => whole(line), { message: `closing fill ${closing[i].fillId} whole in the panel` }).toBe(true);
  await stepPicture();
});

test(`${J} #11 opens History: the closed position with its realised result, the venue's fee and our builder fee, from the venue, on Hyperliquid's test network`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { owner } = await desk(page);
  // #10 closed the position.
  expect(await positionOf(owner)).toBeNull();
  await page.getByTestId('venue-blotter').getByRole('button', { name: 'History', exact: true }).click();
  const fills = await symbolFills(owner);
  expect(fills.filter((f) => f.realisedPnl !== null).length, `#10's closing fills on ${SYMBOL}`).toBeGreaterThan(0);
  const realised = fromUnits(fills.filter((f) => f.realisedPnl !== null).reduce((t, f) => t + toUnits(f.realisedPnl), 0n));
  const venueFees = fromUnits(fills.reduce((t, f) => t + toUnits(f.venueFee), 0n));
  const builderFees = fromUnits(fills.reduce((t, f) => t + toUnits(f.builderFee), 0n));
  const closed = await closedRow(
    page,
    fills.filter((f) => f.realisedPnl !== null),
  );
  await expect(closed).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => sameDecimal(await closed.locator('[data-cell="realised"]').innerText(), realised)).toBe(true);
  await expect.poll(async () => sameDecimal(await closed.locator('[data-cell="venue-fees"]').innerText(), venueFees)).toBe(true);
  await expect.poll(async () => sameDecimal(await closed.locator('[data-cell="builder-fees"]').innerText(), builderFees)).toBe(true);
  expect(toUnits(builderFees) > 0n).toBe(true);
  for (const f of fills) await expect(page.getByTestId('venue-fills').locator(`tr[data-fill="${f.fillId}"]`)).toBeVisible();
  await closed.scrollIntoViewIfNeeded();
  await stepPicture();
});

// World: book, restart
import { randomBytes, randomUUID } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { fromUnits, journeyState, toUnits } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { addAuthenticator } from './identity-factors.mjs';
import { personDoor, totp } from './person-door.mjs';
import { CHAIN_ID, connectWhenAsked, fundOnTestChain, mineTestBlock, testChain } from './dex.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import {
  continueInWallet,
  otherTraderKey,
  sameDecimal,
  testDeposit,
  testVenue,
  venueBalance,
  venueForThisFile,
  venueInfo,
  venueRecord,
} from './venue.mjs';
import { doorCalls, signedOnVenue, venueAt, venueNow } from './venue-door.mjs';
import { MINUTE, minuteStart, utcDay } from './clock.mjs';
import { STACK_PORTS } from '../../../../tooling/scripts/local-test-facts.mjs';

// J-derivatives-25, in the running app (docs/roadmap/journeys.json): I trade spot and perps from one trading account with
// cross margin. One test per step, titled "J-derivatives-25 #<n>", run in order on one TEST account, on the launch money
// model: the venue holds the trading money, the stack's TEST partner bank holds the spending money
// (`testPartner.set({ custody: 'off' })`), the app shows each as its source reports it, and the ledger posts nothing.
//
// TEST setup in the journey's start (the "starts:" test): one verified TEST person with a TEST browser wallet holding
// TEST ETH for gas on the stack's TEST chain and an empty account on the TEST venue, TEST 1000 USDC in their TEST partner
// account and a TEST card in USDC. Every figure is read from its own source and compared: the venue's record
// (`/balances`, `/fills`), the partner's own book on loopback (`/test-partner`), which the TEST card spends from, and the
// TEST chain. #4 rests the TEST
// BTC-USDC ladder at a TEST price the trading account can pay for, and puts it back after the step.
//
// #5: the TEST venue's switch `crossTiersUnpublished` withholds its cross maintenance tiers for the step, and is put back
// after it. #6 switches the account to cross by the person's own signed venue action, once per market the venue offers in
// cross. #7 reads the venue's collateral: the USDC left after #4 and its BTC, at the TEST venue's haircuts. #8 opens a
// TEST cross long of 2 XCRS-PERP (the TEST venue's cross-only perpetual) at 100, bought from a TEST other trader's ask, and
// a TEST cross short of 1 XCRB-PERP (its second) into the TEST ladder's bids, each through our door, signed by the
// person's own key. #9 closes that long (and opens it as its TEST setup, the same way, only where #8 left none); the TEST mark and the TEST ladder (`/test/set-mark`, `/test/ladder-mid`) then move to 110,
// where the close sells into the ladder's bids. Both are put back after the step. The TEST venue pays a withdrawal from its TEST deposit address,
// so #11 funds that address with TEST USD first; the TEST partner credits the wallet's send to the person's TEST pay-in
// address after its confirmations, which #11 mines on the TEST chain. #13's second TEST venue account is a second TEST
// wallet of the person's, funded on the TEST venue (its TEST deposit control) with the account value the venue's own
// portfolio-margin rule asks for, read from the venue first, and holding no position, order or TWAP.
const J = 'J-derivatives-25';
const PARTNER_USDC = '1000';
const MOVE_IN = '600';
const PARTNER_BANK = 'TEST partner bank';
const PARTNER_RECORD = `http://127.0.0.1:${STACK_PORTS.bank}/test-partner`;
const SPOT = 'BTC-USDC';
const SPOT_MID = '20000';
const XCRS = 'XCRS-PERP';
const XCRB = 'XCRB-PERP';
const SHORT = '1';
const LONG = '2';
const runId = process.env.JOURNEY_RUN_ID ?? 'local';
const run = journeyState(`${J}-${runId}`);

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

const { state, codeFor, signInNow, door, resetSession, bankGet, bankPost, signAndSend } = personDoor(J, run, test);

/** The partner's own figure for the person's main USDC balance, from its book on loopback (never through our doors). */
async function partnerMain(userId) {
  const rows = (await venueRecord(userId, '/balances', {}, PARTNER_RECORD, null)).value;
  return rows.find((r) => r.asset === 'USDC')?.total ?? '0';
}
/** Every move on the person's record at the TEST partner, as its own book lists it. */
const partnerMoves = async (userId) => (await venueRecord(userId, '/moves', {}, PARTNER_RECORD, null)).value;

/** The TEST chain's own figure: `token`'s balance of `address`, in its smallest unit. */
async function chainBalance(token, address) {
  const data = `0x70a08231${address.replace(/^0x/, '').toLowerCase().padStart(64, '0')}`;
  const res = await fetch(testChain().gateUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: token, data }, 'latest'] }),
  });
  return BigInt((await res.json()).result);
}
/**
 * The TEST chain's receipt of `hash`, once mined. The chain mines a block a second, so a hash the wallet has just sent can
 * still be pending, with no receipt yet. Still unmined after 30 s fails, naming the hash.
 */
async function receipt(hash) {
  const read = async () => {
    const res = await fetch(testChain().gateUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [hash] }),
    });
    return (await res.json()).result;
  };
  let mined = null;
  await expect.poll(async () => (mined = await read()), { message: `the TEST chain mines ${hash}`, timeout: 30_000 }).not.toBeNull();
  return mined;
}

// ---- the room ----

async function openAccount(page, { signedIn = false, walletKey = state().walletKey } = {}) {
  const { who } = state();
  const wallet = await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  if (!signedIn) await signInNow(page, who);
  await page.goto('/trade/account');
  const address = page.getByTestId('venue-wallet-address');
  await connectWhenAsked(page, address);
  await expect(address).toHaveText(wallet.address.toLowerCase());
  return wallet;
}
const trading = (page) => page.getByTestId('group-trading');
const spending = (page) => page.getByTestId('group-spending');
const tradingRow = (page, asset) => trading(page).locator(`tr[data-asset="${asset}"]`);
const mainRow = (page) => spending(page).locator('tr[data-space="main:USDC"]');
const cellAmount = async (locator) =>
  (await locator.innerText())
    .replace(/,/g, '')
    .replace(/ USDC$/, '')
    .trim();
const ledgerOf = async () => (await door()).balances();

const LAPTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** The desk's own Deposit, in the account panel (a phone keeps that panel under Positions); the move it opens. */
async function deskDeposit(page, size) {
  if (size === PHONE) await page.getByTestId('perps-phone-tabs').getByRole('button', { name: 'Positions', exact: true }).click();
  const panel = page.locator('section, div').filter({ has: page.getByRole('heading', { name: 'Perp account', exact: true }) });
  await panel.last().getByRole('link', { name: 'Deposit', exact: true }).click();
  return page.getByRole('dialog', { name: 'Trading account', exact: true }).getByTestId('move-in');
}

/** Money's Deposit, and the move its "Move from your spending account" opens. This wallet holds TEST USD of its own, so Deposit opens on the wallet. */
async function moneyDeposit(page) {
  await page.getByTestId('assets-actions').getByRole('button', { name: 'Deposit', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Move money', exact: true });
  const spendingDoor = sheet.getByRole('button', { name: 'Move from your spending account', exact: true });
  await expect(spendingDoor).toBeInViewport({ ratio: 1, timeout: 30_000 });
  await spendingDoor.click();
  return sheet.getByTestId('move-in');
}

/** Before the second factor is asked, the review names each fee, the arrival and the least the venue credits, whole on the screen. */
async function reviewNamesItsTerms(move) {
  const { minimum } = (await testVenue('/venue')).body.deposit;
  const { partnerFee } = await bankGet('payYourself.summary');
  const terms = move.getByTestId('move-terms');
  const term = (name) => terms.locator(`[data-term="${name}"] dd`);
  await expect(term('partner-fee')).toHaveText(partnerFee === null ? `Not published by ${PARTNER_BANK}` : `${partnerFee} USDC`, {
    timeout: 30_000,
  });
  await expect(term('network-fee')).toContainText('ETH');
  await expect(term('arrives')).toHaveText('About a minute after your wallet deposits it');
  await expect(term('minimum')).toHaveText(`${minimum} USDC`);
  await expect(terms).toBeInViewport({ ratio: 1 });
  const above = await terms.boundingBox();
  const asked = await move.getByTestId('step-up-confirm').boundingBox();
  expect(above.y + above.height, 'the terms stand above the second factor').toBeLessThanOrEqual(asked.y);
}

/**
 * With money in spending and none in trading, the desk's Deposit and Money's Deposit each show the move from spending to
 * trading at once: its amount and its Review whole on the screen, at laptop and phone size, with nothing scrolled.
 */
async function moveInShownAtOnce(page) {
  for (const [room, open] of [
    ['/trade/futures', deskDeposit],
    ['/money', moneyDeposit],
  ]) {
    await page.setViewportSize(LAPTOP);
    await page.goto(room);
    await connectWhenAsked(page, page.getByTestId(room === '/money' ? 'assets-total' : 'venue-wallet-address').first());
    for (const size of [LAPTOP, PHONE]) {
      await page.setViewportSize(size);
      const move = await open(page, size);
      await expect(move.getByLabel('Amount (USDC)', { exact: true })).toBeInViewport({ ratio: 1, timeout: 30_000 });
      await expect(move.getByRole('button', { name: 'Review move', exact: true })).toBeInViewport({ ratio: 1 });
      await test.info().attach(`move in from ${room} at ${size.width}`, { body: await page.screenshot(), contentType: 'image/png' });
      await move.getByLabel('Amount (USDC)', { exact: true }).fill('100');
      await move.getByRole('button', { name: 'Review move', exact: true }).click();
      await reviewNamesItsTerms(move);
      await test.info().attach(`move in review from ${room} at ${size.width}`, { body: await page.screenshot(), contentType: 'image/png' });
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /^Close/ })
        .first()
        .click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  }
  await page.setViewportSize(LAPTOP);
  await page.goto('/trade/futures');
  await connectWhenAsked(page, page.getByTestId('venue-wallet-address').first());
  await deskDeposit(page, LAPTOP);
}

/** Each of the trading group's rows equals the venue's own record for the account, cell by cell. */
async function tradingEqualsVenue(page, owner) {
  const record = (await venueRecord(owner, '/balances')).value;
  for (const b of record) {
    const row = tradingRow(page, b.asset);
    for (const cell of ['free', 'locked', 'total'])
      await expect
        .poll(async () => sameDecimal(await cellAmount(row.locator(`[data-cell="${cell}"]`)), b[cell]), { timeout: 20_000 })
        .toBe(true);
  }
  return record;
}

test(`${J} starts: a verified TEST person with a TEST wallet holding TEST ETH for gas and an empty account on the TEST venue, TEST 1000 USDC in their TEST partner account and a TEST card in USDC`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  run.reset({});
  const who = await signUp(page, 'jd25');
  await verify(page, who);
  const walletKey = testWalletKey();
  const owner = privateKeyToAccount(walletKey).address.toLowerCase();
  run.write({ who, walletKey });
  // TEST ETH for the wallet's own gas (and TEST USD of its own, which no group counts).
  fundOnTestChain(owner, 'venue');

  // The partner holds the person's spending money: TEST 1000 USDC, and a TEST card in USDC.
  await bankPost('testPartner.set', { custody: 'off' });
  await bankPost('currencies.add', { assetId: 'USDC' }).catch(() => undefined);
  await bankPost('testPartner.fund', { fundId: `${J}-${who.email}`.slice(0, 64), assetId: 'USDC', amount: PARTNER_USDC });
  const card = await bankPost('cards.issue', { cardId: randomUUID(), assetId: 'USDC', perAuthorizationLimit: '50' });
  const held = await bankGet('cards.partnerHeld', { cardId: card.id, limit: 1 });
  expect(held.heldBy).toBe('partner');
  run.write({ cardId: card.id, panTail: card.panTail, ledger: await ledgerOf(), userId: (await door()).userId });
});

test(`${J} #1 opens /trade/account: two named groups, each with an as-of time: trading (the venue account, free and locked, from the venue; empty) and spending (the partner account and card, from the partner; 1000.00 USDC); the line "Liquidation only ever uses your trading account. Your spending balances are never used."`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, userId, ledger, panTail } = state();
  await openAccount(page);
  const venueName = (await venueInfo()).displayName;

  // Trading: the venue account as the venue's own record holds it: empty, every asset it lists at 0 (the TEST venue lists
  // USDC at 0.00), each row free, locked and total equal to the record, with the venue named and an as-of time.
  const venueRows = (await venueRecord(owner, '/balances')).value;
  expect(venueRows.filter((b) => toUnits(b.total) !== 0n)).toEqual([]);
  const venueBlock = trading(page).getByTestId('trading-venue');
  await expect(trading(page).getByRole('heading', { name: /^Trading\b/, level: 2 })).toBeVisible({ timeout: 20_000 });
  await expect(venueBlock.locator('tr[data-asset]')).toHaveCount(venueRows.length, { timeout: 20_000 });
  await tradingEqualsVenue(page, owner);
  await expect(venueBlock.getByTestId('trading-source')).toContainText(`From ${venueName} · As of `);
  await expect(venueBlock.getByTestId('trading-source').locator('[data-as-of]')).not.toHaveAttribute('data-as-of', '');

  // Spending: the partner account and the card, each as the partner reports it: TEST 1000.00 USDC, with an as-of time.
  const partnerFigure = await partnerMain(userId);
  expect(sameDecimal(partnerFigure, PARTNER_USDC)).toBe(true);
  await expect(spending(page).getByRole('heading', { name: 'Spending', level: 2, exact: true })).toBeVisible();
  await expect(spending(page).getByTestId('spending-source')).toContainText(`From ${PARTNER_BANK} · As of `);
  await expect(spending(page).getByTestId('spending-source').locator('[data-as-of]')).not.toHaveAttribute('data-as-of', '');
  await expect(mainRow(page).locator('td').first()).toHaveText('USDC account');
  await expect
    .poll(async () => sameDecimal(await cellAmount(mainRow(page).locator('[data-cell="balance"]')), partnerFigure), { timeout: 20_000 })
    .toBe(true);
  // The card's available figure: the TEST partner card spends from the person's partner account (svc-bank
  // cards/partner-card-holds.ts, `drawn`), so its source is the partner's own book, read above.
  const cardFigure = partnerFigure;
  const cardLine = spending(page).getByTestId('spending-card');
  await expect(cardLine).toHaveCount(1);
  await expect(cardLine).toContainText(`Card ending ${panTail}: `);
  await expect(cardLine).toContainText(` USDC available, from ${PARTNER_BANK}`);
  const shown = (await cardLine.innerText()).match(/: ([\d,.]+) USDC available/)?.[1]?.replace(/,/g, '');
  expect(shown, await cardLine.innerText()).toBe('1000.00');
  expect(sameDecimal(shown, cardFigure)).toBe(true);

  // The line on liquidation, and the ledger posts nothing.
  await expect(page.getByTestId('liquidation-line')).toHaveText(
    'Liquidation only ever uses your trading account. Your spending balances are never used.',
  );
  await stepPicture();
  expect(await ledgerOf()).toEqual(ledger);
});

test(`${J} #2 moves TEST 600 USDC from spending into trading, with step-up: the partner's transfer to the wallet, then the wallet's deposit, each with its fee or "not known"; the same move again sends nothing; the ledger posts nothing`, async ({
  page,
}) => {
  test.setTimeout(420_000);
  const { owner, userId, ledger } = state();
  await signInNow(page, state().who);
  // A retry of this step finds the authenticator its first try added (signInNow then took a code from it): set up once.
  if (!state().secret) {
    const { secret, step } = await addAuthenticator(page, totp);
    run.write({ secret, step });
  }
  resetSession();
  const wallet = await openAccount(page, { signedIn: true });
  await moveInShownAtOnce(page);
  const route = (await testVenue('/venue')).body.deposit;
  expect(route?.token, 'the TEST venue publishes its TEST deposit route').toBeTruthy();
  const walletBefore = await chainBalance(route.token, owner);
  const movesBefore = (await partnerMoves(userId)).length;

  const move = page.getByTestId('move-in');
  await move.getByLabel('Amount (USDC)', { exact: true }).fill(MOVE_IN);
  await move.getByRole('button', { name: 'Review move', exact: true }).click();
  const reviewed = move.getByTestId('move-review');
  await expect(reviewed.locator('[data-leg="partner"]')).toHaveText(`${PARTNER_BANK} sends 600.00 USDC to your wallet ${owner}`);
  await expect(reviewed.locator('[data-leg="deposit"]')).toHaveText(
    `Your wallet deposits 600.00 USDC to ${(await venueInfo()).displayName}`,
  );
  // With step-up: a fresh authenticator code for exactly this move.
  const confirm = page.getByTestId('step-up-confirm');
  await expect(confirm.getByLabel('Authenticator code', { exact: true })).toBeEnabled({ timeout: 15_000 });
  await confirm.getByLabel('Authenticator code', { exact: true }).fill(await codeFor());
  const asked = wallet.requests.length;
  const sent = wallet.sends.length;
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
  // The wallet proves it is the person's (one message), then signs its own deposit (one transaction).
  await continueInWallet(page);
  await continueInWallet(page);
  const result = move.getByTestId('move-result');
  await expect(result).toBeVisible({ timeout: 120_000 });
  expect(wallet.requests.length - asked, 'the wallet signs one proof that it is the person’s').toBe(1);
  expect(wallet.sends.length - sent, 'then sends its own deposit, once').toBe(1);

  const kept = (await bankGet('ownMoves.list', { limit: 10 }))[0];
  expect(kept).toMatchObject({ amount: MOVE_IN, assetId: 'USDC', wallet: owner, status: 'sent', partner: PARTNER_BANK });
  // Leg one: the partner's own move out of the main balance, once, and its transfer on the TEST chain to the wallet.
  const moves = await partnerMoves(userId);
  const mine = moves.filter((m) => m.key === `bank.transfer.own-move:${kept.id}:1`);
  expect(mine).toHaveLength(1);
  expect(sameDecimal(mine[0].amount, MOVE_IN)).toBe(true);
  expect(moves.length - movesBefore).toBe(1);
  const delivered = await receipt(kept.deliveryTx);
  expect(delivered.status).toBe('0x1');
  expect(delivered.from.toLowerCase()).not.toBe(owner);
  // Leg two: the wallet's own transfer to the venue's deposit address, mined, from the wallet.
  const deposited = await receipt(kept.depositTx);
  expect(deposited.status).toBe('0x1');
  expect(deposited.from.toLowerCase()).toBe(owner);
  expect(deposited.to.toLowerCase()).toBe(route.token.toLowerCase());
  // Through the wallet and on: it holds what it held before, the move passed through it.
  expect(await chainBalance(route.token, owner)).toBe(walletBefore);
  // Each leg with its fee or "not known", never 0 invented.
  await expect(result.locator('[data-leg="partner"] [data-fee]')).toHaveText(
    kept.partnerFee === null ? 'Fee: not known' : `Fee: ${Number(kept.partnerFee).toFixed(2)} USDC`,
  );
  await expect(result.locator('[data-leg="deposit"] [data-fee]')).toHaveText('Fee: not known');
  // Spending reads 400.00 less any fee, trading 600.00 less any fee, each from its own source.
  const fee = kept.partnerFee === null ? 0n : toUnits(kept.partnerFee);
  const spendingNow = fromUnits(toUnits(PARTNER_USDC) - toUnits(MOVE_IN) - fee);
  await expect.poll(async () => sameDecimal(await partnerMain(userId), spendingNow), { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => sameDecimal((await venueBalance(owner, 'USDC')).total, MOVE_IN), { timeout: 60_000 }).toBe(true);
  // The same move again, from the room: the bank answers the first move, the wallet is not asked, and nothing more moves.
  const askedBefore = wallet.requests.length;
  const sentBefore = wallet.sends.length;
  await result.getByRole('button', { name: 'Send this move again', exact: true }).click();
  await expect(result.getByTestId('move-again-note')).toHaveText('Already sent: nothing more was sent. This is the first result.');
  await expect(result.locator('[data-leg="partner"] [data-tx]')).toHaveAttribute('data-tx', kept.deliveryTx);
  await expect(result.locator('[data-leg="deposit"] [data-tx]')).toHaveAttribute('data-tx', kept.depositTx);
  expect(wallet.requests.length).toBe(askedBefore);
  expect(wallet.sends.length).toBe(sentBefore);
  expect(await bankGet('ownMoves.list', { limit: 10 })).toEqual([kept]);
  expect((await partnerMoves(userId)).length - movesBefore).toBe(1);
  expect(sameDecimal(await partnerMain(userId), spendingNow)).toBe(true);
  expect(sameDecimal((await venueBalance(owner, 'USDC')).total, MOVE_IN)).toBe(true);
  // The groups read their sources again after a reload.
  await page.reload();
  await connectWhenAsked(page, page.getByTestId('venue-wallet-address'));
  await expect
    .poll(async () => sameDecimal(await cellAmount(mainRow(page).locator('[data-cell="balance"]')), spendingNow), { timeout: 30_000 })
    .toBe(true);
  await tradingEqualsVenue(page, owner);
  // And the desk's own "Free to trade" shows what arrived, so a first order can be placed.
  await page.goto('/trade/futures');
  await connectWhenAsked(page, page.getByTestId('venue-wallet-address').first());
  const free = page.locator('div').filter({ has: page.getByText('Free to trade', { exact: true }) });
  await expect(free.last()).toContainText('600.00 USDC', { timeout: 30_000 });
  // The ledger posts nothing for the moves.
  expect(await ledgerOf()).toEqual(ledger);
  run.write({ spendingNow, moveId: kept.id });
});

test(`${J} #3 tries to move more than the partner reports free: refused naming the partner's free figure; nothing sent; both groups unchanged`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, userId, ledger } = state();
  const wallet = await openAccount(page);
  const free = await partnerMain(userId);
  const venueBefore = (await venueRecord(owner, '/balances')).value;
  const movesBefore = (await partnerMoves(userId)).length;
  const listedBefore = await bankGet('ownMoves.list', { limit: 10 });
  const over = fromUnits(toUnits(free) + toUnits('0.01'));

  // The spending group has read the partner's figure the move is checked against.
  await expect
    .poll(async () => sameDecimal(await cellAmount(mainRow(page).locator('[data-cell="balance"]')), free), { timeout: 30_000 })
    .toBe(true);
  const move = page.getByTestId('move-in');
  await move.getByLabel('Amount (USDC)', { exact: true }).fill(over);
  const askedBefore = wallet.requests.length;
  await move.getByRole('button', { name: 'Review move', exact: true }).click();
  // Refused at Review with the partner's own figure: no second factor and no wallet signature is asked first.
  const refusal = move.getByTestId('move-refusal');
  await expect(refusal.locator('[data-refusal-body]')).toHaveText(
    `${PARTNER_BANK} reports ${free} USDC free in your account, so ${over} USDC cannot move. Nothing was sent.`,
    { timeout: 30_000 },
  );
  await expect(refusal.locator('code')).toHaveText('bank.own_move_above_free');
  await expect(move.getByTestId('move-review')).toHaveCount(0);
  await expect(page.getByTestId('step-up-confirm')).toHaveCount(0);
  expect(wallet.requests.length, 'the wallet is not asked').toBe(askedBefore);
  // Nothing sent: no partner move, no move kept, no deposit asked of the wallet; both groups as their sources still say.
  expect(wallet.sends, 'the wallet sends nothing').toHaveLength(0);
  expect((await partnerMoves(userId)).length).toBe(movesBefore);
  expect(await bankGet('ownMoves.list', { limit: 10 })).toEqual(listedBefore);
  expect(sameDecimal(await partnerMain(userId), free)).toBe(true);
  expect((await venueRecord(owner, '/balances')).value).toEqual(venueBefore);
  await expect
    .poll(async () => sameDecimal(await cellAmount(mainRow(page).locator('[data-cell="balance"]')), free), { timeout: 20_000 })
    .toBe(true);
  await tradingEqualsVenue(page, owner);
  // The picture shows the refusal under the amount: the sheet scrolls inside itself, so the refusal is brought to its middle.
  await refusal.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect(refusal).toBeInViewport();
  await stepPicture();
  expect(await ledgerOf()).toEqual(ledger);
});

test(`${J} #4 buys TEST 0.01 BTC on the venue's spot market (BTC-USDC, on this file's own TEST venue) from the trading account: the fill shows in the trading group only, USDC down by the cost, BTC up 0.01 less the venue's fee in BTC, from the venue; spending unchanged`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, userId, ledger } = state();
  const book = (await testVenue('/book', { symbol: SPOT, depth: 1 })).body.value;
  const mid = fromUnits((toUnits(book.bids[0].price) + toUnits(book.asks[0].price)) / 2n);
  // TEST: the BTC-USDC ladder rests around a TEST price the 600 USDC trading account can pay 0.01 BTC and its fee at.
  expect((await testVenue('/test/ladder-mid', { symbol: SPOT, price: SPOT_MID })).status).toBe(200);
  try {
    const before = Object.fromEntries((await venueRecord(owner, '/balances')).value.map((b) => [b.asset, b]));
    const spendingBefore = await partnerMain(userId);
    const since = new Date(Date.now() - 1_000).toISOString();
    const ask = (await testVenue('/book', { symbol: SPOT, depth: 1 })).body.value.asks[0];
    // The person's own key signs the buy through our venue door: a TEST market buy of 0.01 BTC, IOC, a whole USDC price (a multiple of the market's tick) inside 0.4% of the ask (the venue door's price protection is 50 bps).
    await signAndSend(
      {
        kind: 'place_order',
        symbol: SPOT,
        side: 'buy',
        type: 'market',
        amount: '0.01',
        price: fromUnits(((toUnits(ask.price) * 1004n) / 1000n / toUnits('1')) * toUnits('1')),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:${J}:spot-buy`,
      },
      `order:${owner}:${J}:spot-buy`,
    );
    const fillsOf = async () => (await venueRecord(owner, '/fills', { since })).value.filter((f) => f.symbol === SPOT);
    await expect.poll(async () => (await fillsOf()).reduce((s, f) => s + toUnits(f.amount), 0n), { timeout: 20_000 }).toBe(toUnits('0.01'));
    const fills = await fillsOf();
    const cost = fills.reduce((s, f) => s + (toUnits(f.amount) * toUnits(f.price)) / toUnits('1'), 0n);
    // The venue charged every fill's fee in BTC, the asset bought, and the fee is a real one.
    expect(
      fills.map((f) => f.feeAsset),
      JSON.stringify(fills),
    ).toEqual(fills.map(() => 'BTC'));
    const feeBtc = fills.reduce((s, f) => s + toUnits(f.venueFee) + toUnits(f.builderFee ?? '0'), 0n);
    expect(feeBtc > 0n, JSON.stringify(fills)).toBe(true);
    const after = Object.fromEntries((await venueRecord(owner, '/balances')).value.map((b) => [b.asset, b]));
    // The venue's own record: USDC down by the cost exactly, BTC up 0.01 less the venue's fee in BTC.
    expect(toUnits(before.USDC.total) - toUnits(after.USDC.total)).toBe(cost);
    expect(toUnits(after.BTC.total) - toUnits(before.BTC?.total ?? '0')).toBe(toUnits('0.01') - feeBtc);

    await openAccount(page);
    // The trading group shows exactly the venue's record, BTC included.
    await expect(tradingRow(page, 'BTC')).toBeVisible({ timeout: 20_000 });
    await tradingEqualsVenue(page, owner);
    // Spending unchanged, as the partner reports it, and no fill line anywhere in it.
    expect(sameDecimal(await partnerMain(userId), spendingBefore)).toBe(true);
    await expect.poll(async () => sameDecimal(await cellAmount(mainRow(page).locator('[data-cell="balance"]')), spendingBefore)).toBe(true);
    await expect(spending(page).locator('tr[data-space*="BTC"]')).toHaveCount(0);
    await expect(spending(page)).not.toContainText('BTC');
    expect(await ledgerOf()).toEqual(ledger);
    await stepPicture();
  } finally {
    await testVenue('/test/ladder-mid', { symbol: SPOT, price: mid });
  }
});

// ---- #5: the switch to cross, refused while the venue publishes no cross tiers ----

test(`${J} #5 with the venue's cross tiers unpublished (TEST venue simulator switch), opens Switch margin mode on the venue account and picks Cross: refused naming the venue and "not published by this venue"; the account stays Isolated`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, ledger } = state();
  const venueName = (await venueInfo()).displayName;
  // TEST: the venue withholds its cross maintenance tiers; put back after the step.
  expect((await testVenue('/test/switches', { crossTiersUnpublished: true })).body.crossTiersUnpublished).toBe(true);
  try {
    // The venue's own record: the account is isolated and the venue publishes no cross tiers.
    const before = (await venueRecord(owner, '/account-summary')).value;
    expect(before.marginMode).toBe('isolated');
    expect(before.crossTiers).toEqual({ known: false });
    const balancesBefore = (await venueRecord(owner, '/balances')).value;

    const wallet = await openAccount(page);
    const panel = page.getByTestId('margin-mode');
    await expect(panel.getByTestId('margin-mode-line')).toHaveText('Margin mode: Isolated', { timeout: 20_000 });
    await expect(panel.getByTestId('margin-mode-line')).toHaveAttribute('data-value', before.marginMode);
    await expect(panel).toContainText(`From ${venueName}`);
    await panel.getByRole('button', { name: 'Switch margin mode', exact: true }).click();
    const asked = wallet.requests.length;
    const sent = wallet.sends.length;
    await panel.getByRole('button', { name: 'Cross', exact: true }).click();

    // Refused before anything is signed, naming the venue and "not published by this venue".
    const refused = panel.getByTestId('margin-mode-refused');
    await expect(refused).toHaveAttribute('data-code', 'tiers_unpublished');
    await expect(refused).toHaveText(
      `Refused: cross maintenance tiers are not published by this venue (${venueName}), so this account can’t be switched to cross. Nothing was signed. The account stays Isolated.`,
    );
    await expect(panel.getByTestId('margin-mode-precheck')).toHaveCount(0);
    // The wallet was asked to sign nothing for the switch.
    expect(wallet.requests.slice(asked)).toEqual([]);
    expect(wallet.sends.slice(sent)).toEqual([]);

    // The account stays Isolated, as the venue reports it and as the room shows it; nothing moved at the venue or in our ledger.
    const after = (await venueRecord(owner, '/account-summary')).value;
    expect(after.marginMode).toBe('isolated');
    expect((await venueRecord(owner, '/balances')).value).toEqual(balancesBefore);
    await expect(panel.getByTestId('margin-mode-line')).toHaveText('Margin mode: Isolated');
    await stepPicture();
    expect(await ledgerOf()).toEqual(ledger);
  } finally {
    await testVenue('/test/switches', { crossTiersUnpublished: false });
  }
});

// ---- #6: the switch to cross, signed by the person once the venue publishes its tiers ----

test(`${J} #6 with the TEST tiers back, picks Cross: the precheck lists nothing blocking; the account reads Cross with equity, maintenance requirement, margin ratio and free margin as exact decimals as the venue reports them, with an as-of time`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, ledger } = state();
  const venueName = (await venueInfo()).displayName;
  // The TEST tiers are back (#5 put its switch back): the venue publishes them, and the account is still isolated.
  expect((await testVenue('/test/switches', { crossTiersUnpublished: false })).body.crossTiersUnpublished).toBe(false);
  const before = (await venueRecord(owner, '/account-summary')).value;
  expect(before.marginMode).toBe('isolated');
  expect(before.crossTiers.known).toBe(true);
  const tiers = before.crossTiers.value;
  expect(tiers.length).toBeGreaterThan(0);
  // The markets the switch sets, from the venue's own record: each perpetual it offers in cross, at the person's own
  // leverage there, or 1x where the venue holds none for them.
  const offered = (await venueRecord(owner, '/markets')).value.filter((m) => m.kind === 'perpetual' && m.marginModes.includes('cross'));
  expect(offered.length).toBeGreaterThan(0);
  const targets = [];
  for (const m of offered) {
    const setting = (await venueRecord(owner, '/leverage', { symbol: m.symbol })).value;
    if (setting?.marginMode !== 'cross') targets.push({ symbol: m.symbol, leverageBps: setting?.leverageBps ?? 10_000 });
  }
  expect(targets.length).toBeGreaterThan(0);
  const balancesBefore = (await venueRecord(owner, '/balances')).value;

  const wallet = await openAccount(page);
  const panel = page.getByTestId('margin-mode');
  await expect(panel.getByTestId('margin-mode-line')).toHaveText('Margin mode: Isolated', { timeout: 20_000 });
  await panel.getByRole('button', { name: 'Switch margin mode', exact: true }).click();
  await panel.getByRole('button', { name: 'Cross', exact: true }).click();

  // The precheck: nothing blocking, the venue's own tiers, and each market the switch sets; nothing signed yet.
  const precheck = panel.getByTestId('margin-mode-precheck');
  await expect(precheck).toContainText(`Precheck: nothing blocking. ${venueName} publishes its cross maintenance tiers:`);
  await expect(panel.getByTestId('margin-mode-refused')).toHaveCount(0);
  const tierRows = precheck.locator('li[data-from]');
  await expect(tierRows).toHaveCount(tiers.length);
  for (const [i, tier] of tiers.entries()) {
    await expect(tierRows.nth(i)).toHaveAttribute('data-from', tier.fromNotional);
    await expect(tierRows.nth(i)).toHaveAttribute('data-rate', tier.maintenanceRate);
  }
  const targetRows = panel.getByTestId('margin-mode-targets').locator('li');
  await expect(targetRows).toHaveCount(targets.length, { timeout: 20_000 });
  for (const [i, target] of targets.entries()) {
    await expect(targetRows.nth(i)).toHaveAttribute('data-symbol', target.symbol);
    await expect(targetRows.nth(i)).toHaveText(`${target.symbol} to cross at ${target.leverageBps / 10_000}× leverage`);
  }
  expect((await venueRecord(owner, '/account-summary')).value.marginMode).toBe('isolated');

  // The person signs: one venue action per market, each in their own wallet.
  const asked = wallet.requests.length;
  await panel.getByTestId('margin-mode-sign').click();
  for (let i = 0; i < targets.length; i += 1) await continueInWallet(page);
  await expect(panel.getByTestId('margin-mode-result')).toHaveAttribute('data-accepted', 'true', { timeout: 60_000 });
  await expect(panel.getByTestId('margin-mode-result')).toHaveText(
    `${venueName} now holds this account in cross (${targets.map((x) => x.symbol).join(', ')}), by your signed action.`,
  );
  expect(wallet.requests.length - asked, 'the wallet signs one venue action per market').toBe(targets.length);

  // The venue's own record: the account is cross, each market set at the leverage the precheck named; no money moved.
  const after = (await venueRecord(owner, '/account-summary')).value;
  expect(after.marginMode).toBe('cross');
  for (const target of targets)
    expect((await venueRecord(owner, '/leverage', { symbol: target.symbol })).value).toMatchObject({
      symbol: target.symbol,
      marginMode: 'cross',
      leverageBps: target.leverageBps,
    });
  expect((await venueRecord(owner, '/balances')).value).toEqual(balancesBefore);

  // The room reads Cross, with each figure exactly as the venue reports it, and the venue's time.
  await expect(panel.getByTestId('margin-mode-line')).toHaveText('Margin mode: Cross', { timeout: 30_000 });
  await expect(panel.getByTestId('margin-mode-line')).toHaveAttribute('data-value', 'cross');
  const figures = panel.getByTestId('margin-mode-figures');
  const now = (await venueRecord(owner, '/account-summary')).value;
  await expect(figures.locator('[data-line="equity"]')).toHaveAttribute('data-value', now.equity);
  await expect(figures.locator('[data-line="equity"] dd')).toHaveText(`${now.equity} ${now.asset}`);
  await expect(figures.locator('[data-line="maintenance"]')).toHaveAttribute('data-value', now.maintenanceMargin);
  await expect(figures.locator('[data-line="maintenance"] dd')).toHaveText(`${now.maintenanceMargin} ${now.asset}`);
  // The account holds equity above zero, so the venue reports its ratio.
  expect(now.marginRatio.known, JSON.stringify(now.marginRatio)).toBe(true);
  await expect(figures.locator('[data-line="ratio"]')).toHaveAttribute('data-value', now.marginRatio.value);
  // The venue's fraction is shown as a percent, exact to its last digit, as the cross panel and /trade/positions show it.
  await expect(figures.locator('[data-line="ratio"] dd')).toHaveText(`${fromUnits(toUnits(now.marginRatio.value) * 100n)}%`);
  await expect(figures.locator('[data-line="free"]')).toHaveAttribute('data-value', now.free);
  await expect(figures.locator('[data-line="free"] dd')).toHaveText(`${now.free} ${now.asset}`);
  const asOf = await figures.locator('[data-line="as-of"] dd').getAttribute('data-as-of');
  expect(Number.isNaN(Date.parse(asOf ?? '')), `as-of ${asOf}`).toBe(false);
  await stepPicture();
  expect(await ledgerOf()).toEqual(ledger);
});

// ---- #7 #8: the collateral, and a long and a short in cross ----

/** A limit order of the TEST cross long's size on XCRS-PERP, under this run's key. */
const xcrsOrder = (tag, side, price, key) => ({
  kind: 'place_order',
  symbol: XCRS,
  side,
  type: 'limit',
  amount: LONG,
  price,
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: `order:${J}:${tag}:${key}`,
  builderFee: null,
});

/**
 * The person's TEST cross long of 2 XCRS-PERP at 100, through our door, signed by their own key: a TEST other trader,
 * cross on XCRS-PERP, rests an ask of 2 at 100; the person's setting is cross at 20x, and our builder fee is approved first.
 */
async function openLong(owner, tag) {
  const venue = await venueNow();
  const other = otherTraderKey(`${J}-${runId}-${tag}`);
  await testDeposit(other.address.toLowerCase(), 'USDC', '100000', `${venue.chainId}:0x${randomBytes(32).toString('hex')}:0`);
  const cross = { kind: 'update_leverage', symbol: XCRS, leverageBps: 200_000, marginMode: 'cross' };
  await signedOnVenue(venue, other, cross);
  await signedOnVenue(venue, other, xcrsOrder(tag, 'sell', '100', 'ask'));
  // A market listed a moment ago may not be in the door's list yet: the same action, under the same key, until it takes it.
  // Its last refusal is named if it never takes it (toPass alone reports only its timeout).
  // The door is opened first, outside that budget: the person's sign-in waits for an unused authenticator step, up to
  // 30 s when the last step's sign-in spent the one ahead, which inside the budget leaves no try at all.
  await door();
  let lastTry = null;
  await expect(async () => {
    try {
      await signAndSend(cross, `leverage:${owner}:${XCRS}:cross`);
    } catch (err) {
      lastTry = err;
      throw err;
    }
  })
    .toPass({ timeout: 30_000, intervals: [2_000] })
    .catch((err) => {
      throw new Error(`${err.message}; the door's last answer: ${String(lastTry?.message ?? lastTry).slice(0, 600)}`);
    });
  const builder = (await (await door()).get('/api/v1/venue/status')).body.builder;
  if (builder)
    await signAndSend(
      { kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: builder.feeBps },
      `builder-approval:${owner}:${venue.id}:${builder.address}:${builder.feeBps}`,
    );
  const openKey = `order:${owner}:${J}:${tag}:open`;
  await signAndSend({ ...xcrsOrder(tag, 'buy', '100', 'open'), timeInForce: 'IOC', clientOrderKey: openKey }, openKey);
}

test(`${J} #7 opens Collateral: USDC and BTC with the venue's haircuts and each one's credit value, as the venue reports them; buying power equals USDC plus BTC value times (1 minus the venue's haircut)`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, ledger } = state();
  const venueName = (await venueInfo()).displayName;
  // The venue's own record: USDC and BTC, each with its haircut and credit value; BTC's haircut above zero.
  const record = (await venueRecord(owner, '/account-summary')).value;
  expect(record.collateral.known).toBe(true);
  const rows = record.collateral.value;
  expect(rows.map((r) => r.asset)).toEqual(['USDC', 'BTC']);
  const [usdc, btc] = rows;
  expect(toUnits(btc.haircut) > 0n, `BTC haircut ${btc.haircut}`).toBe(true);
  // Each credit value is its value times (1 minus its haircut), at the venue's figures; USDC is valued at its amount.
  const ONE = toUnits('1');
  for (const r of rows) expect(toUnits(r.creditValue)).toBe((toUnits(r.value) * (ONE - toUnits(r.haircut))) / ONE);
  expect(toUnits(usdc.value)).toBe(toUnits(usdc.amount));
  // Buying power: USDC plus BTC value times (1 minus the venue's haircut).
  expect(toUnits(record.buyingPower)).toBe(toUnits(usdc.amount) + (toUnits(btc.value) * (ONE - toUnits(btc.haircut))) / ONE);

  await openAccount(page);
  const panel = trading(page).getByTestId('cross-collateral');
  await panel.getByRole('button', { name: 'Collateral', exact: true }).click();
  await expect(panel.getByRole('heading', { name: 'Collateral', exact: true })).toBeVisible();
  await expect(panel).toContainText(`What ${venueName} counts as this account’s collateral, at its own haircuts`);
  // The room's rows equal the venue's, cell by cell, as it reports them now.
  await expect
    .poll(
      async () => {
        const now = (await venueRecord(owner, '/account-summary')).value;
        for (const r of now.collateral.value) {
          const row = panel.locator(`tr[data-asset="${r.asset}"]`);
          for (const [cell, want] of [
            ['amount', r.amount],
            ['value', r.value],
            ['haircut', r.haircut],
            ['credit', r.creditValue],
          ])
            if ((await row.locator(`[data-cell="${cell}"]`).getAttribute('data-value')) !== want) return `${r.asset} ${cell}`;
        }
        const bp = panel.getByTestId('buying-power');
        if ((await bp.getAttribute('data-value')) !== now.buyingPower) return 'buying power';
        return (await panel.locator('tr[data-asset]').count()) === now.collateral.value.length ? 'same' : 'rows';
      },
      { timeout: 30_000 },
    )
    .toBe('same');
  const shown = (await venueRecord(owner, '/account-summary')).value;
  await expect(panel.getByTestId('buying-power')).toHaveText(`Buying power: ${shown.buyingPower} USDC, from ${venueName}`);
  await stepPicture();
  expect(await ledgerOf()).toEqual(ledger);
});

test(`${J} #8 opens a TEST long on one perp and a TEST short on another, in cross: both positions show under the venue's one account margin ratio and one account liquidation level; no margin is locked per position`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, ledger } = state();
  const venueName = (await venueInfo()).displayName;
  const tag = randomBytes(4).toString('hex');
  // The person's long: 2 XCRS-PERP at 100, through our door, signed by their own key.
  await setMark('100');
  await openLong(owner, tag);
  // The person's short: 1 XCRB-PERP, cross at 20x, sold into the TEST ladder's bids, signed by their own key.
  await signAndSend(
    { kind: 'update_leverage', symbol: XCRB, leverageBps: 200_000, marginMode: 'cross' },
    `leverage:${owner}:${XCRB}:cross:20`,
  );
  const shortKey = `order:${owner}:${J}:${tag}:short`;
  await signAndSend(
    {
      kind: 'place_order',
      symbol: XCRB,
      side: 'sell',
      type: 'limit',
      amount: SHORT,
      price: '99',
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: shortKey,
      builderFee: null,
    },
    shortKey,
  );

  // The venue's own record: a cross long and a cross short, neither with a liquidation price of its own; one account
  // margin ratio and one account liquidation level over both.
  const positions = (await venueRecord(owner, '/positions')).value.filter((p) => p.marginMode === 'cross');
  const long = positions.find((p) => p.symbol === XCRS);
  const short = positions.find((p) => p.symbol === XCRB);
  expect(long).toMatchObject({ side: 'long', marginMode: 'cross', liquidationPrice: { known: false } });
  expect(sameDecimal(long.size, LONG)).toBe(true);
  expect(short).toMatchObject({ side: 'short', marginMode: 'cross', liquidationPrice: { known: false } });
  expect(sameDecimal(short.size, SHORT)).toBe(true);
  const summary = (await venueRecord(owner, '/account-summary')).value;
  expect(summary.cross).not.toBeNull();
  expect(summary.cross.marginRatio.known).toBe(true);
  // No margin locked per position: neither holds margin apart from the account. Each one's margin is counted in the
  // account's one cross equity, its free collateral plus both positions' margin and result, which backs them both.
  const usdc = await usdcOf(owner);
  expect(toUnits(summary.cross.equity)).toBe(
    toUnits(usdc.free) + [long, short].reduce((sum, p) => sum + toUnits(p.margin) + toUnits(p.unrealisedPnl), 0n),
  );

  await openAccount(page);
  const crossPanel = trading(page).getByTestId('cross-margin');
  const now = (await venueRecord(owner, '/account-summary')).value.cross;
  await expect(crossPanel.locator('[data-line="ratio"]')).toHaveAttribute('data-value', now.marginRatio.value, { timeout: 30_000 });
  // The venue's fraction is shown as a percent, exact to its last digit, as /trade/positions shows it.
  await expect(crossPanel.locator('[data-line="ratio"] dd')).toHaveText(`${fromUnits(toUnits(now.marginRatio.value) * 100n)}%`);
  await expect(crossPanel.locator('[data-line="liquidation"] dd')).toHaveText(`${now.liquidationEquity} USDC`);
  await expect(crossPanel.locator('[data-line="ratio"]')).toHaveCount(1);
  await expect(crossPanel.locator('[data-line="liquidation"]')).toHaveCount(1);
  const list = crossPanel.getByTestId('cross-positions');
  await expect(list).toContainText(
    `Each one draws on this account’s one equity: ${venueName} locks no margin to any one position apart from the account, and gives none a liquidation price of its own.`,
  );
  await expect(list.locator('tr[data-symbol]')).toHaveCount(2, { timeout: 30_000 });
  for (const p of [long, short]) {
    const row = list.locator(`tr[data-symbol="${p.symbol}"]`);
    await expect(row).toHaveAttribute('data-side', p.side);
    await expect(row.locator('[data-cell="size"]')).toHaveAttribute('data-value', p.size);
    await expect(row.locator('[data-cell="entry"]')).toHaveAttribute('data-value', p.entryPrice);
    await expect(row.locator('[data-cell="margin"]')).toHaveText(`${p.margin} USDC, used from the account’s equity`);
    await expect(row.locator('[data-cell="liquidation"]')).toHaveText('At the account’s level');
  }
  await stepPicture();
  expect(await ledgerOf()).toEqual(ledger);
});

// ---- #9 to #12: profit, and the move back out to spending ----

const setMark = (price) => venueAt('/test/set-mark', { symbol: XCRS, price });
const summaryOf = async (owner) => (await venueRecord(owner, '/account-summary')).value;
const usdcOf = async (owner) =>
  (await venueRecord(owner, '/balances')).value.find((b) => b.asset === 'USDC') ?? { free: '0', locked: '0', total: '0' };
const payIns = (moves) => moves.filter((m) => m.key.startsWith('bank.pay-in:'));

test(`${J} #9 closes the long at a TEST profit: the venue credits the realised profit to the trading account once; free margin rises by what the venue reports`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, userId, ledger } = state();
  const venue = await venueNow();
  const tag = randomBytes(4).toString('hex');
  const spendingBefore = await partnerMain(userId);
  let ladderMid = null;
  // TEST setup, not this step, where #8 left no long: the person's cross long of 2 XCRS-PERP at 100 (openLong).
  await setMark('100');
  try {
    const position0 = (await venueRecord(owner, '/positions')).value.find((p) => p.symbol === XCRS && p.side === 'long');
    if (!position0) await openLong(owner, tag);
    const position = (await venueRecord(owner, '/positions')).value.find((p) => p.symbol === XCRS);
    expect(position).toMatchObject({ side: 'long', marginMode: 'cross' });
    expect(sameDecimal(position.size, LONG)).toBe(true);
    // The TEST market moves to 110: its mark, and the TEST ladder's bids and asks around it.
    const book = (await testVenue('/book', { symbol: XCRS, depth: 1 })).body.value;
    ladderMid = fromUnits((toUnits(book.bids[0].price) + toUnits(book.asks[0].price)) / 2n);
    await setMark('110');
    expect((await testVenue('/test/ladder-mid', { symbol: XCRS, price: '110' })).status).toBe(200);
    const before = await summaryOf(owner);
    const usdcBefore = await usdcOf(owner);
    const since = new Date(Date.now() - 1_000).toISOString();

    // The step: the person closes the long, signed by their own key through our door.
    const closeKey = `order:${owner}:${J}:${tag}:close`;
    await signAndSend(
      { ...xcrsOrder(tag, 'sell', '109', 'close'), timeInForce: 'IOC', reduceOnly: true, clientOrderKey: closeKey },
      closeKey,
    );
    await expect.poll(async () => (await venueRecord(owner, '/positions')).value.find((p) => p.symbol === XCRS) ?? null).toBeNull();
    // The close's own fills: the ones the venue reports a realised result on (the open's has none).
    const closing = (await venueRecord(owner, '/fills', { since })).value.filter((f) => f.symbol === XCRS && f.realisedPnl !== null);
    expect(closing.length).toBeGreaterThan(0);
    const realised = closing.reduce((sum, f) => sum + toUnits(f.realisedPnl ?? '0'), 0n);
    const fees = closing.reduce((sum, f) => sum + toUnits(f.venueFee) + toUnits(f.builderFee ?? '0'), 0n);
    // The venue's realised profit is each close fill's price above the entry of 100, times its size: a TEST profit.
    const expected = closing.reduce((sum, f) => sum + ((toUnits(f.price) - toUnits('100')) * toUnits(f.amount)) / toUnits('1'), 0n);
    expect(fromUnits(realised)).toBe(fromUnits(expected));
    expect(realised > 0n).toBe(true);
    // Credited once: the trading account's USDC rose by the profit less the close's fees, as the venue reports it, and a
    // later read holds the same.
    const usdcAfter = await usdcOf(owner);
    expect(toUnits(usdcAfter.total) - toUnits(usdcBefore.total)).toBe(realised - fees);
    const after = await summaryOf(owner);
    expect(toUnits(after.free) > toUnits(before.free), `free ${before.free} → ${after.free}`).toBe(true);

    // The room: the trading group and the free margin equal the venue's own figures; spending is unchanged.
    await openAccount(page);
    await tradingEqualsVenue(page, owner);
    const free = trading(page).getByTestId('free-margin');
    await expect(free).toHaveAttribute('data-value', after.free, { timeout: 30_000 });
    await expect(free).toContainText(`Free margin: ${after.free} USDC, from ${venue.name} · As of `);
    await expect(free.locator('[data-as-of]')).not.toHaveAttribute('data-as-of', '');
    expect(await usdcOf(owner)).toEqual(usdcAfter);
    expect(sameDecimal(await partnerMain(userId), spendingBefore)).toBe(true);
    await expect
      .poll(async () => sameDecimal(await cellAmount(mainRow(page).locator('[data-cell="balance"]')), spendingBefore), { timeout: 20_000 })
      .toBe(true);
    await stepPicture();
    expect(await ledgerOf()).toEqual(ledger);
    run.write({ closeFills: closing.map((f) => f.fillId) });
  } finally {
    if (ladderMid) await testVenue('/test/ladder-mid', { symbol: XCRS, price: ladderMid });
    await setMark('100');
  }
});

test(`${J} #10 tries to move out more than the venue lets leave: refused naming the venue's withdrawable figure; nothing sent`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  const { owner, userId, ledger } = state();
  const venueName = (await venueInfo()).displayName;
  const wallet = await openAccount(page);
  const { withdrawable } = await summaryOf(owner);
  expect(toUnits(withdrawable) > 0n, `the venue reports ${withdrawable} withdrawable`).toBe(true);
  const balancesBefore = (await venueRecord(owner, '/balances')).value;
  const spendingBefore = await partnerMain(userId);
  const movesBefore = (await partnerMoves(userId)).length;
  const out = page.getByTestId('move-out');
  await expect(out.getByTestId('move-out-withdrawable')).toHaveAttribute('data-value', withdrawable, { timeout: 30_000 });
  await expect(out.getByTestId('move-out-withdrawable')).toHaveText(
    `${venueName} lets ${withdrawable} USDC leave your trading account now, as it reports it.`,
  );

  const over = fromUnits(toUnits(withdrawable) + toUnits('0.01'));
  await out.getByLabel('Amount to move out (USDC)', { exact: true }).fill(over);
  await out.getByRole('button', { name: 'Review move out', exact: true }).click();
  const refusal = out.getByTestId('move-out-refusal');
  await expect(refusal.locator('[data-refusal-body]')).toHaveText(
    `${venueName} lets at most ${withdrawable} USDC leave your trading account now. Nothing was sent.`,
  );
  await expect(refusal.locator('code')).toHaveText('trade.move_out_above_withdrawable');
  // Nothing sent: no step-up asked, nothing signed or sent by the wallet, the venue and the partner as they were.
  await expect(page.getByTestId('step-up-confirm')).toHaveCount(0);
  expect(wallet.requests, 'the wallet is asked nothing').toHaveLength(0);
  expect(wallet.sends, 'the wallet sends nothing').toHaveLength(0);
  expect((await venueRecord(owner, '/balances')).value).toEqual(balancesBefore);
  expect((await summaryOf(owner)).withdrawable).toBe(withdrawable);
  expect((await partnerMoves(userId)).length).toBe(movesBefore);
  expect(sameDecimal(await partnerMain(userId), spendingBefore)).toBe(true);
  expect(await ledgerOf()).toEqual(ledger);
});

test(`${J} #11 moves exactly that to spending: a signed venue withdrawal to the wallet, then a signed send to the partner account, each leg shown once with its fee or "not known"; the partner account and the card show the money available to spend, from the partner`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(420_000);
  const { owner, userId, ledger, cardId, panTail } = state();
  const venueName = (await venueInfo()).displayName;
  // TEST setup, not this step: the TEST venue pays withdrawals from its TEST deposit address, funded with TEST USD.
  const route = (await testVenue('/venue')).body.deposit;
  expect(route?.address, 'the TEST venue publishes its TEST deposit address').toBeTruthy();
  for (let i = 0; i < 4; i += 1) fundOnTestChain(route.address, 'venue');
  await signInNow(page, state().who);
  resetSession();
  const wallet = await openAccount(page, { signedIn: true });
  const { withdrawable } = await summaryOf(owner);
  const usdcBefore = await usdcOf(owner);
  const spendingBefore = await partnerMain(userId);
  const payInsBefore = payIns(await partnerMoves(userId)).length;
  const summary = await bankGet('payYourself.summary');
  expect(summary.payIn).toMatchObject({ label: 'TEST', token: expect.any(String), address: expect.any(String) });
  const walletBefore = await chainBalance(summary.payIn.token, owner);

  const out = page.getByTestId('move-out');
  await expect(out.getByTestId('move-out-withdrawable')).toHaveAttribute('data-value', withdrawable, { timeout: 30_000 });
  await out.getByLabel('Amount to move out (USDC)', { exact: true }).fill(withdrawable);
  await out.getByRole('button', { name: 'Review move out', exact: true }).click();
  const reviewed = out.getByTestId('move-out-review');
  await expect(reviewed.locator('[data-leg="withdrawal"]')).toContainText(`${venueName} withdraws `);
  await expect(reviewed.locator('[data-leg="withdrawal"]')).toContainText(` USDC to your wallet ${owner}`);
  await expect(reviewed.locator('[data-leg="send"]')).toHaveText(
    `Your wallet sends what arrives, in USDC, to your account at ${PARTNER_BANK}`,
  );
  const confirm = page.getByTestId('step-up-confirm');
  await expect(confirm.getByLabel('Authenticator code', { exact: true })).toBeEnabled({ timeout: 15_000 });
  await confirm.getByLabel('Authenticator code', { exact: true }).fill(await codeFor());
  const asked = wallet.requests.length;
  const sent = wallet.sends.length;
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
  // Leg one: the wallet signs the venue withdrawal to itself.
  await continueInWallet(page);
  // Leg two, once the venue paid: the wallet sends what arrived to the partner.
  await expect(out.getByText(`Confirm the send to ${PARTNER_BANK} in your wallet.`, { exact: true })).toBeVisible({ timeout: 120_000 });
  await continueInWallet(page);
  await expect(out.getByText(`Waiting for ${PARTNER_BANK} to credit it…`, { exact: true })).toBeVisible({ timeout: 60_000 });
  for (let i = 0; i < summary.payIn.confirmations; i += 1) await mineTestBlock();
  await expect(out.getByTestId('move-out-done')).toHaveText(
    `Done: ${PARTNER_BANK} reports the money in your account, available to spend.`,
    { timeout: 120_000 },
  );
  expect(wallet.requests.length - asked, 'the wallet signs the withdrawal once').toBe(1);
  expect(wallet.sends.length - sent, 'and sends on to the partner once').toBe(1);

  // Leg one, as the venue reports it: one withdrawal of exactly the withdrawable figure to the wallet, done, with its fee.
  const legs = out.getByTestId('move-out-legs');
  const nonce = await legs.locator('[data-leg="withdrawal"]').getAttribute('data-nonce');
  const w = (await venueRecord(owner, '/withdrawal', { nonce })).value;
  expect(w).toMatchObject({ status: 'done', asset: 'USDC', destination: owner });
  expect(sameDecimal(w.amount, withdrawable)).toBe(true);
  expect(w.txHash).toMatch(/^0x[0-9a-f]{64}$/);
  await expect(legs.locator('[data-leg="withdrawal"] [data-tx]')).toHaveAttribute('data-tx', w.txHash);
  await expect(legs.locator('[data-leg="withdrawal"] [data-fee]')).toHaveText(
    w.fee.known ? `Fee: ${Number(w.fee.value).toFixed(2)} USDC` : 'Fee: not known',
  );
  await expect(legs.locator('[data-leg="withdrawal"] [data-network-fee]')).toHaveText(
    w.networkFee.known ? `Network fee: ${Number(w.networkFee.value).toFixed(2)} USDC` : 'Network fee: not known',
  );
  // The venue took the amount and its fee from the trading account, once.
  const fee = w.fee.known ? toUnits(w.fee.value) : 0n;
  expect(toUnits(usdcBefore.total) - toUnits((await usdcOf(owner)).total)).toBe(toUnits(withdrawable) + fee);
  // Leg two: the wallet's own transfer of what arrived to its pay-in address at the partner, mined, from the wallet.
  expect(w.networkFee.known).toBe(true);
  const arrives = fromUnits(toUnits(w.amount) - toUnits(w.networkFee.value));
  const tx = await legs.locator('[data-leg="send"] [data-tx]').getAttribute('data-tx');
  const forwarded = await receipt(tx);
  expect(forwarded.status).toBe('0x1');
  expect(forwarded.from.toLowerCase()).toBe(owner);
  expect(forwarded.to.toLowerCase()).toBe(summary.payIn.token.toLowerCase());
  // Through the wallet and on: it holds what it held before.
  expect(await chainBalance(summary.payIn.token, owner)).toBe(walletBefore);
  const partnerFee = (await bankGet('payYourself.summary')).partnerFee;
  const sendLine = legs.locator('[data-leg="send"]');
  await expect(sendLine).toContainText(` USDC to your account at ${PARTNER_BANK}`);
  await expect
    .poll(async () =>
      sameDecimal((await sendLine.innerText()).match(/^Your wallet sends ([\d,.]+) USDC/)?.[1]?.replace(/,/g, '') ?? '', arrives),
    )
    .toBe(true);
  await expect(legs.locator('[data-leg="send"] [data-fee]')).toHaveText(
    partnerFee === null ? 'Fee: not known' : `Fee: ${Number(partnerFee).toFixed(2)} USDC`,
  );
  // The partner credited it once, by the transfer's own key, on its own book, and reports it available.
  const credited = payIns(await partnerMoves(userId));
  expect(credited.length - payInsBefore).toBe(1);
  const credit = credited.find((m) => m.key === `bank.pay-in:usdc:${CHAIN_ID}:${tx}:0`);
  expect(credit, JSON.stringify(credited)).toBeTruthy();
  expect(sameDecimal(credit.amount, arrives)).toBe(true);
  const spendingNow = fromUnits(toUnits(spendingBefore) + toUnits(arrives));
  expect(sameDecimal(await partnerMain(userId), spendingNow)).toBe(true);
  // The room: the partner account and the card show the money, from the partner.
  await expect
    .poll(async () => sameDecimal(await cellAmount(mainRow(page).locator('[data-cell="balance"]')), spendingNow), { timeout: 30_000 })
    .toBe(true);
  const card = await bankGet('cards.partnerHeld', { cardId, limit: 1 });
  expect(sameDecimal(card.figures.available, spendingNow)).toBe(true);
  const cardLine = spending(page).getByTestId('spending-card');
  await expect(cardLine).toContainText(`Card ending ${panTail}: `);
  await expect
    .poll(
      async () => sameDecimal((await cardLine.innerText()).match(/: ([\d,.]+) USDC available/)?.[1]?.replace(/,/g, '') ?? '', spendingNow),
      {
        timeout: 30_000,
      },
    )
    .toBe(true);
  await expect(cardLine).toContainText(` USDC available, from ${PARTNER_BANK}`);
  await stepPicture();
  // The ledger posts nothing for the move.
  expect(await ledgerOf()).toEqual(ledger);
  run.write({ outNonce: nonce, outWithdrawalTx: w.txHash, outSendTx: tx, outCreditKey: credit.key, outAt: Date.now() });
});

test(`${J} #12 opens the trading account statement: every move, fill and fee with its venue, chain or partner reference; nothing labelled as an INTAFACED balance`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, ledger, moveId, closeFills, outNonce, outWithdrawalTx, outSendTx, outCreditKey, outAt } = state();
  const venueName = (await venueInfo()).displayName;
  // Trading statements require a venue that reports `/arrivals` (strict real-venue mode refuses arrivals `not_offered`
  // by default); enable arrivals for this step only and restore in finally.
  const prevSwitches = (await testVenue('/test/switches', {})).body;
  if (prevSwitches.arrivalsNotOffered) expect((await testVenue('/test/switches', { arrivalsNotOffered: false })).status).toBe(200);
  try {
    // A statement that ends today ends at the last whole minute that has been over for a minute: wait until that end is
    // past #11's move, so every move is inside the range.
    await expect.poll(() => minuteStart(Date.now() - MINUTE), { timeout: 130_000, intervals: [1000] }).toBeGreaterThan(outAt);
    const moveIn = (await bankGet('ownMoves.list', { limit: 10 })).find((m) => m.id === moveId);
    expect(moveIn).toBeTruthy();
    const from = utcDay(Date.parse(moveIn.createdAt));
    const today = utcDay(Date.now());
    const fills = (await venueRecord(owner, '/fills', { since: `${from}T00:00:00.000Z` })).value;
    expect(fills.map((f) => f.fillId)).toEqual(expect.arrayContaining(closeFills));

    await openAccount(page);
    const statement = page.getByTestId('trading-statement');
    await statement.getByLabel('From', { exact: true }).fill(from);
    await statement.getByLabel('To (included)', { exact: true }).fill(today);
    const asked = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/venue/statements' && r.request().method() === 'POST');
    await statement.getByRole('button', { name: 'Make statement', exact: true }).click();
    const job = await (await asked).json();
    expect(job).toMatchObject({ status: 'finished', owner });
    const entries = statement.getByTestId('statement-entries');
    await expect(entries).toBeVisible({ timeout: 30_000 });
    const row = (record, ref) => entries.locator(`li[data-record="${record}"][data-ref="${ref}"]`);

    // Every fill, with the venue's fill id and its fee, from the venue.
    for (const f of fills) {
      const r = row('trade', f.fillId);
      await expect(r).toHaveCount(1);
      await expect(r.locator('[data-cell="source"]')).toHaveText(venueName);
      await expect(r.locator('[data-cell="fee"]')).toHaveText(new RegExp(` ${f.feeAsset}$`));
      await expect
        .poll(async () =>
          sameDecimal(
            (await r.locator('[data-cell="fee"]').innerText()).split(' ')[0],
            fromUnits(toUnits(f.venueFee) + toUnits(f.builderFee ?? '0')),
          ),
        )
        .toBe(true);
    }
    // The move in: the partner's send to the wallet with the partner's reference and its chain transaction, and the
    // venue's credit of the wallet's deposit with the venue's reference.
    const partnerLeg = entries.locator(`li[data-record="partner_to_wallet"]`);
    await expect(partnerLeg).toHaveCount(1);
    await expect(partnerLeg).toHaveAttribute('data-ref', moveIn.partnerRef ?? moveIn.id);
    await expect(partnerLeg.locator('[data-cell="chain"]')).toHaveAttribute('data-tx', moveIn.deliveryTx);
    await expect(partnerLeg.locator('[data-cell="source"]')).toHaveText(PARTNER_BANK);
    await expect(partnerLeg.locator('[data-cell="fee"]')).toHaveText(
      moveIn.partnerFee === null ? 'not known' : `${moveIn.partnerFee} USDC`,
    );
    const deposits = entries.locator('li[data-record="deposit"]');
    await expect(deposits).toHaveCount(1);
    await expect
      .poll(async () => sameDecimal((await deposits.locator('[data-cell="amount"]').innerText()).split(' ')[0], MOVE_IN))
      .toBe(true);
    await expect(deposits.locator('[data-cell="source"]')).toHaveText(venueName);
    // The venue's own reference for its credit of the move in's deposit, from its arrivals record.
    const arrivals = (await venueRecord(owner, '/arrivals')).value.filter((a) => a.kind === 'deposit');
    expect(arrivals).toHaveLength(1);
    expect(sameDecimal(arrivals[0].amount, MOVE_IN)).toBe(true);
    await expect(deposits).toHaveAttribute('data-ref', arrivals[0].arrivalId);
    // The venue reports no fee on a deposit it credited: "not known", never 0.
    await expect(deposits.locator('[data-cell="fee"]')).toHaveText('not known');
    // The move out: the venue's withdrawal by the chain transaction that paid it, with its fee or "not known", and the
    // wallet's send to the partner with the partner's credit key and its chain transaction.
    const out = row('withdrawal', outWithdrawalTx);
    await expect(out).toHaveCount(1);
    await expect(out.locator('[data-cell="chain"]')).toHaveAttribute('data-tx', outWithdrawalTx);
    await expect(out.locator('[data-cell="source"]')).toHaveText(venueName);
    // Its fee as the venue's own withdrawal record reports it: the TEST venue publishes its TEST fee.
    const w = (await venueRecord(owner, '/withdrawal', { nonce: outNonce })).value;
    expect(w.fee.known).toBe(true);
    await expect(out.locator('[data-cell="fee"]')).toHaveText(/ USDC$/);
    await expect.poll(async () => sameDecimal((await out.locator('[data-cell="fee"]').innerText()).split(' ')[0], w.fee.value)).toBe(true);
    const payIn = row('wallet_to_partner', outCreditKey);
    await expect(payIn).toHaveCount(1);
    await expect(payIn.locator('[data-cell="chain"]')).toHaveAttribute('data-tx', outSendTx);
    await expect(payIn.locator('[data-cell="source"]')).toHaveText(PARTNER_BANK);
    // Its fee as the partner reports it, or "not known".
    const partnerFee = (await bankGet('payYourself.summary')).partnerFee;
    await expect(payIn.locator('[data-cell="fee"]')).toHaveText(partnerFee === null ? 'not known' : `${partnerFee} USDC`);
    // Nothing labelled as an INTAFACED balance.
    await expect(statement).not.toContainText('INTAFACED');
    await expect(statement).not.toContainText(/balance/i);
    await stepPicture();
    // The file the job fingerprinted lists the venue's side the same: each fill and the withdrawal by their references.
    expect(sameDecimal(String(job.rows.trades), String(fills.length))).toBe(true);
    expect(await (await door()).balances()).toEqual(ledger);
  } finally {
    if (prevSwitches.arrivalsNotOffered) await testVenue('/test/switches', { arrivalsNotOffered: true });
  }
});

// ---- #13: portfolio margin, offered by the venue's own rule on a second account and switched by one signed action ----

test(`${J} #13 opens the margin mode on a second TEST venue account with no open position, open order or TWAP and the account value the venue's portfolio-margin rule asks for, and switches it: the venue's portfolio-margin mode is offered with the venue's own figures and switched by one signed venue action`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, ledger } = state();
  const venue = await venueNow();
  const venueName = (await venueInfo()).displayName;
  const firstBefore = (await venueRecord(owner, '/account-mode')).value;
  // The second TEST venue account: a second TEST wallet of the person's, kept for the run.
  let { secondKey } = state();
  if (!secondKey) {
    secondKey = testWalletKey();
    run.write({ secondKey });
  }
  const second = privateKeyToAccount(secondKey).address.toLowerCase();
  expect(second).not.toBe(owner);
  // TEST funding: more than the account value the venue's own rule asks for, read from the venue, never a figure of ours.
  const rule = (await venueRecord(second, '/account-mode')).value.portfolioMargin;
  expect(rule, `${venueName} reports its portfolio-margin rule`).toBeTruthy();
  expect(rule.minAccountValue).not.toBeNull();
  const needed = toUnits(rule.minAccountValue) - toUnits(rule.accountValue ?? '0');
  if (needed >= 0n)
    await testDeposit(second, rule.asset, fromUnits(needed + toUnits('1000')), `${venue.chainId}:0x${randomBytes(32).toString('hex')}:0`);
  // The venue's own record: no open position or order, and the account eligible by its rule.
  expect((await venueRecord(second, '/positions')).value.filter((p) => toUnits(p.size) !== 0n)).toEqual([]);
  expect((await venueRecord(second, '/open-orders')).value).toEqual([]);
  const before = (await venueRecord(second, '/account-mode')).value;
  expect(before.mode).not.toBe('portfolio_margin');
  expect(before.portfolioMargin).toMatchObject({ blocking: [], eligible: true });
  const pm = before.portfolioMargin;

  const wallet = await openAccount(page, { walletKey: secondKey });
  expect(wallet.address.toLowerCase()).toBe(second);
  const panel = page.getByTestId('account-mode');
  await expect(panel.getByTestId('account-mode-line')).toHaveAttribute('data-value', before.mode, { timeout: 30_000 });
  // Offered, with the venue's own rule in its words and its own figures.
  const offer = panel.getByTestId('portfolio-margin');
  await expect(offer).toHaveAttribute('data-state', 'offered', { timeout: 20_000 });
  await expect(offer.getByTestId('pm-rule')).toHaveText(`${venueName}’s rule: ${pm.rule}`);
  const figures = offer.getByTestId('pm-figures');
  await expect.poll(async () => sameDecimal(await figures.getAttribute('data-account-value'), pm.accountValue)).toBe(true);
  await expect.poll(async () => sameDecimal(await figures.getAttribute('data-min'), pm.minAccountValue)).toBe(true);
  await expect(figures).toHaveText(
    `${venueName} counts this account’s value at ${pm.accountValue} ${pm.asset}; its rule asks for more than ${pm.minAccountValue} ${pm.asset}.`,
  );
  await expect(offer.getByTestId('pm-verdict')).toHaveText(
    `${venueName} offers portfolio margin on this account now. Switching is one venue action your wallet signs.`,
  );

  // Switched by one signed venue action: the person's own wallet signs once.
  const signs = () => wallet.requests.filter((r) => r.method === 'eth_signTypedData_v4').length;
  const asked = signs();
  const calls = doorCalls(page);
  const sw = panel.getByTestId('mode-switch');
  await sw.getByTestId('mode-switch-portfolio_margin').click();
  await expect(sw.getByTestId('mode-switch-review').locator('p')).toHaveText(
    `Your wallet signs one venue action to switch this account at ${venueName} to portfolio margin.`,
  );
  await sw.getByTestId('mode-switch-sign').click();
  await continueInWallet(page);
  const result = sw.getByTestId('mode-switch-result');
  await expect(result).toHaveText(`${venueName} now holds this account in portfolio margin mode.`, { timeout: 30_000 });
  await expect(result).toHaveAttribute('data-accepted', 'true');
  expect(signs()).toBe(asked + 1);
  expect(calls.of('prepare').map((c) => c.body.intent)).toEqual([
    expect.objectContaining({ kind: 'set_account_mode', mode: 'portfolio_margin' }),
  ]);
  expect(calls.of('submit')).toHaveLength(1);
  // The venue holds the second account in portfolio margin; the first account is as it was.
  expect((await venueRecord(second, '/account-mode')).value.mode).toBe('portfolio_margin');
  expect((await venueRecord(owner, '/account-mode')).value.mode).toBe(firstBefore.mode);
  await expect(panel.getByTestId('account-mode-line')).toHaveText('Account mode: portfolio margin', { timeout: 20_000 });
  await expect(offer).toHaveAttribute('data-state', 'current');
  await stepPicture();
  expect(await ledgerOf()).toEqual(ledger);
});

// ---- #14: portfolio margin, not available on the first account, by the venue's own rule ----

test(`${J} #14 opens the margin mode on the first account, which still holds the short from step 8: shown as not available, with the venue's rule as the venue states it (no open positions, orders or TWAPs; the account value it asks for), never a figure of ours`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner, ledger } = state();
  const venueName = (await venueInfo()).displayName;
  // The venue's own record: the first account still holds #8's short, and its rule holds the account back.
  const open = (await venueRecord(owner, '/positions')).value.filter((p) => toUnits(p.size) !== 0n);
  const short = open.find((p) => p.symbol === XCRB);
  expect(short, `${venueName} still holds #8's short on ${XCRB}`).toMatchObject({ side: 'short' });
  expect(sameDecimal(short.size, SHORT)).toBe(true);
  const before = (await venueRecord(owner, '/account-mode')).value;
  expect(before.mode).not.toBe('portfolio_margin');
  const pm = before.portfolioMargin;
  expect(pm, `${venueName} reports its portfolio-margin rule`).toBeTruthy();
  expect(pm.eligible).toBe(false);
  expect(pm.accountValue, `${venueName} counts the account's value`).not.toBeNull();
  expect(pm.blocking).toContain(`${open.length} open position${open.length === 1 ? '' : 's'}`);

  const calls = doorCalls(page);
  await openAccount(page);
  const panel = page.getByTestId('account-mode');
  await expect(panel.getByTestId('account-mode-line')).toHaveAttribute('data-value', before.mode, { timeout: 30_000 });
  // Not available, with the venue's rule in its words, its two figures and what it says holds the account back.
  const offer = panel.getByTestId('portfolio-margin');
  await expect(offer).toHaveAttribute('data-state', 'not-available', { timeout: 20_000 });
  await expect(offer.getByTestId('pm-rule')).toHaveText(`${venueName}’s rule: ${pm.rule}`);
  const figures = offer.getByTestId('pm-figures');
  await expect.poll(async () => sameDecimal(await figures.getAttribute('data-min'), pm.minAccountValue)).toBe(true);
  await expect.poll(async () => sameDecimal(await figures.getAttribute('data-account-value'), pm.accountValue)).toBe(true);
  await expect(figures).toHaveText(
    `${venueName} counts this account’s value at ${pm.accountValue} ${pm.asset}; its rule asks for more than ${pm.minAccountValue} ${pm.asset}.`,
  );
  const verdict = offer.getByTestId('pm-verdict');
  await expect(verdict).toHaveAttribute('role', 'alert');
  await expect(verdict).toHaveText(
    `Portfolio margin is not available on this account now: ${pm.blocking.join('; ')}, as ${venueName} states it.`,
  );
  // Opening it signs and sends nothing; the venue holds the account as it was.
  expect(calls.of('prepare')).toEqual([]);
  expect(calls.of('submit')).toEqual([]);
  expect((await venueRecord(owner, '/account-mode')).value.mode).toBe(before.mode);
  await stepPicture();
  expect(await ledgerOf()).toEqual(ledger);
});

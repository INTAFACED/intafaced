// World: book, gates, restart, stack
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { api, journeyState, restartService, signUpUnchecked, testPerson, toUnits, fromUnits } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import {
  continueInWallet,
  expectVenuePrice,
  marketTick,
  expectPositionsAsOf,
  openPositionsRoom,
  openVenueDesk,
  positionsReadTimes,
  sameDecimal,
  sameSigned,
  signedLook,
  shownBalance,
  testDeposit,
  testVenue,
  venueBalance,
  venueForThisFile,
  venueInfo,
  venueRecord,
} from './venue.mjs';
import { setVenueRouting } from './venue-routing.mjs';
import { moreOrderOptions } from './ticket-more.mjs';
import { ledgerRead } from './ledger-door.mjs';
import { grouped } from './home-steps.mjs';

// J-derivatives-01's steps on the user's own venue account (B1, project-state #1789), in the running app against the
// stack's TEST venue simulator (BTC-PERP, isolated margin only). One test per step, titled "J-derivatives-01 #<n>" as
// today's files title them; a step in two files must pass in both. #1 makes the verified account and its TEST 1000 USDC
// (the journey's start). #2 reads the gated list as svc-trade answers it; #3 (deferred to launch prep) proves nothing asks for a risk agreement, a knowledge check or a notice before an open; #4 reads the strip's
// contract size, mark and funding from the venue's own market read. #10 closes the position and reads our builder fee on
// svc-ledger's own operator door; #11 reads what #10 closed. Every figure is TEST. The door is on for this file only.
const J = 'J-derivatives-01';
const DESK = '/trade/futures';
const EXIT_TYPES = ['Stop market', 'Stop limit', 'Take profit', 'Take profit limit', 'Trailing stop'];
const ENTRY_TYPES = ['Breakout entry', 'Touch entry'];
const SYMBOL = 'BTC-PERP';
const run = journeyState(`${J}-venue-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
/** The TEST open of #6 and #8: a market long of TEST 0.1 BTC, at most TEST 60100 (the TEST ladder's asks start at 60010). */
const OPEN = { size: '0.1', worst: '60100' };
/** The TEST leverage #6 types and signs: 10x isolated, which #8 opens at and #9 reads back. */
const LEVERAGE = '10';

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

function state() {
  const s = run.read();
  if (!s.account || !s.walletKey) throw new Error(`${J} #1 made no account and wallet, so this step has no one to act as`);
  return s;
}
const desk = async (page) => {
  const s = state();
  const wallet = await openVenueDesk(page, s.account, DESK, s.walletKey);
  return { ...s, wallet, owner: wallet.address };
};
/** The desk's contracts: each is a button named `<symbol> · <venue>`, beside whatever else the list holds (its sort). */
const contracts = (page) => page.getByTestId('venue-contract-list').getByRole('button', { name: / · / });
const line = (sheet, name) => sheet.locator(`[data-line="${name}"]`);
const since = () => new Date(Date.now() - 3_600_000).toISOString();

/** The ticket filled for a market long and Review pressed; returns the review sheet. */
async function reviewLong(page, { size = OPEN.size, worst = OPEN.worst } = {}) {
  const ticket = page.getByTestId('venue-ticket');
  await ticket.getByRole('button', { name: 'Long', exact: true }).click();
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Market', exact: true }).click();
  await ticket.getByRole('textbox', { name: 'Size (BTC)' }).fill(size);
  await ticket.getByRole('textbox', { name: 'Worst price (slippage limit)' }).fill(worst);
  await moreOrderOptions(ticket);
  await ticket.getByRole('combobox', { name: 'Margin asset' }).selectOption('USDC');
  await ticket.getByRole('button', { name: 'Review long' }).click();
  const sheet = page.getByTestId('venue-review');
  await expect(sheet).toBeVisible();
  return sheet;
}

test(`${J} #1 opens /trade/futures: the full desk with the contracts the venue lists, each with its venue named; a venue that is down is named and its controls refuse`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  const account = await signUp(page, 'vfut');
  await verify(page, account);
  run.reset({ account, walletKey: testWalletKey() });
  const { owner } = await desk(page);
  // The journey's start: TEST 1000 USDC in the venue account (and a little TEST BTC, for #6's margin-asset refusal).
  expect(await testDeposit(owner, 'USDC', '1000', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  expect(await testDeposit(owner, 'BTC', '0.01', `84532:0x${randomBytes(32).toString('hex')}:1`)).toBe(true);

  const { displayName } = await venueInfo();
  const markets = (await testVenue('/markets', {})).body.value.filter((m) => m.kind === 'perpetual');
  // The desk lists exactly the perpetuals the running TEST venue reports (one file each in
  // packages/venue-sim/src/instruments/, each naming the journey that trades it): BTC-PERP among them, each contract once,
  // nothing dropped, each with its venue named. Which contracts beyond BTC-PERP the venue serves is each owning journey's.
  const symbols = markets.map((m) => m.symbol);
  expect(symbols).toContain('BTC-PERP');
  expect(new Set(symbols).size).toBe(symbols.length);
  const list = page.getByTestId('venue-contract-list');
  await expect(contracts(page)).toHaveCount(markets.length);
  for (const m of markets) await expect(list.getByRole('button', { name: `${m.symbol} · ${displayName}` })).toBeVisible();
  await expect(list.getByTestId('venue-test')).toHaveCount(0);
  for (const part of ['venue-contract-strip', 'venue-wallet', 'venue-balances', 'venue-margin', 'venue-ticket', 'venue-blotter'])
    await expect(page.getByTestId(part)).toBeVisible();

  // Where the venue lists no contract for this account: "No futures contract is listed", with the reason naming the venue.
  try {
    expect((await testVenue('/test/switches', { unlistPerpetuals: true })).status).toBe(200);
    const none = page.getByTestId('venue-no-contract');
    await expect(none).toContainText('No futures contract is listed', { timeout: 20_000 });
    await expect(none).toContainText(`${displayName} lists no perpetual contract for this account.`);
    await expect(list.getByRole('button', { name: `${SYMBOL} · ${displayName}` })).toHaveCount(0);
  } finally {
    await testVenue('/test/switches', { unlistPerpetuals: false });
  }
  await expect(list.getByRole('button', { name: `${SYMBOL} · ${displayName}` })).toBeVisible({ timeout: 20_000 });

  // The venue goes down: the desk names it, and a control answers with the venue's typed refusal; nothing is sent.
  try {
    expect((await testVenue('/test/switches', { venueDown: true })).status).toBe(200);
    // Named once for the whole desk, in plain words with a way to read it again; the adapter's raw words stay in the log.
    await expect(page.getByTestId('venue-read-problem')).toContainText(`${displayName} isn’t answering`, { timeout: 20_000 });
    await expect(page.getByTestId('venue-read-problem')).toHaveCount(1);
    await expect(page.getByTestId('venue-read-problem').getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    const ticket = page.getByTestId('venue-ticket');
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await ticket.getByRole('option', { name: 'Market', exact: true }).click();
    await ticket.getByRole('textbox', { name: 'Size (BTC)' }).fill(OPEN.size);
    await ticket.getByRole('textbox', { name: 'Worst price (slippage limit)' }).fill(OPEN.worst);
    // The control's refusal is typed: the door answers the venue's own code, and the desk shows its words.
    const refusal = page.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.startsWith('/api/v1/venue/') && r.status() >= 400,
    );
    await ticket.getByRole('button', { name: 'Review long' }).click();
    const refused = await refusal;
    expect(refused.status()).toBe(503);
    expect(await refused.json()).toMatchObject({ code: 'ExchangeNotAvailable', intafacedCode: 'trade.venue.venue_down' });
    await expect(ticket.getByRole('alert')).toContainText('is down (TEST switch)');
    await expect(page.getByTestId('venue-review')).toHaveCount(0);
  } finally {
    await testVenue('/test/switches', { venueDown: false });
  }
  expect((await venueRecord(owner, '/open-orders')).value).toEqual([]);
});

// The legal and suitability reasons the list used to carry. None of them is a reason (owner decision 2026-10-27).
const LEGAL_CODES = ['trade.derivatives_eligibility_unset', 'trade.agreement_required', 'trade.adl_disclosure_required'];
/** Each reason exactly as svc-trade words it (services/svc-trade/src/venue/venue-gated-list.ts, venue-eligibility.ts). */
const FEE_UNPUBLISHED = {
  code: 'trade.venue.builder_fee_not_published',
  message: 'Our builder fee is not published, so no order is prepared',
};
/** The TEST region AA's block (packages/config jurisdiction.ts TEST_BUSINESS_BLOCK_REASON). */
const REGION_BLOCKED = { code: 'denied.region_blocked', message: 'TEST region, not served at launch' };
/** The TEST eligibility level for the venue's perpetuals is basic (tooling/profiles/test-owner-values/trade.json). */
const LEVEL_BELOW = {
  code: 'trade.venue_eligibility_level_insufficient',
  message: 'Perpetuals here need the basic verification level; your account is below it',
};
const GOLD = 'XAU-PERP';

test(`${J} #2 opens the gated list: each contract marked open or blocked for this account with each reason it has, as the venue (its halt), our listing and builder fee, and the account's region and trading level give it`, async ({
  page,
  browser,
  founders,
  stepPicture,
}) => {
  test.setTimeout(900_000);
  const { account } = state();
  await desk(page);
  const { displayName } = await venueInfo();
  const me = await api(account);
  const gatedList = async (client = me) => {
    const { status, body } = await client.get('/api/v1/venue/gated-list');
    expect(status, JSON.stringify(body)).toBe(200);
    return body;
  };
  const panelOf = (p) => p.getByTestId('venue-gated-list');
  const panel = panelOf(page);
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('venue-test')).toHaveCount(0);

  /** The screen matches the service, contract by contract: open or blocked, and each reason by its code, no other. */
  async function shownAsService(body, { on = page, symbols } = {}) {
    const p = panelOf(on);
    const listed =
      symbols ??
      (await contracts(on).evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))).map((name) => name.split(' · ')[0]);
    expect(body.value.map((c) => c.symbol).sort(), 'the gated list names every contract the desk offers, and no other').toEqual(
      [...listed].sort(),
    );
    await expect(p.locator('[data-testid="venue-gate"]')).toHaveCount(body.value.length);
    for (const c of body.value) {
      const row = p.locator(`[data-testid="venue-gate"][data-symbol="${c.symbol}"]`);
      await expect(row, c.symbol).toHaveAttribute('data-open', c.open ? 'true' : 'false');
      await expect(row.getByTestId('venue-gate-state')).toHaveText(c.open ? 'Open for your account' : 'Blocked for your account');
      await expect(row.locator('[data-code]')).toHaveCount(c.blockers.length);
      for (const b of c.blockers) await expect(row.locator(`[data-code="${b.code}"]`)).toHaveText(b.message);
      for (const code of LEGAL_CODES) expect(c.blockers.map((x) => x.code)).not.toContain(code);
    }
  }
  /** Every contract blocked with exactly `reasons`, the first one named as the list's code. */
  const everyBlockedWith = (body, reasons) => {
    for (const c of body.value)
      expect(c, c.symbol).toMatchObject({ open: false, code: reasons[0].code, message: reasons[0].message, blockers: reasons });
  };

  // This verified account, with our TEST builder fee published: every contract the venue lists is open, with no reason.
  const before = await gatedList();
  const symbols = before.value.map((c) => c.symbol);
  expect(symbols).toEqual(expect.arrayContaining([SYMBOL, GOLD]));
  for (const c of before.value) expect(c, c.symbol).toMatchObject({ open: true, code: null, blockers: [] });
  await shownAsService(before);
  await expect(panel.getByTestId('venue-gated-as-of')).toContainText('As of');

  // The venue halts one contract, and our listing stops routing to it: that one reads blocked with both reasons, ours
  // first and the venue's halt named; the others stay open.
  const gold = panel.locator(`[data-testid="venue-gate"][data-symbol="${GOLD}"]`);
  try {
    expect((await testVenue('/test/market-status', { symbol: GOLD, status: 'halted' })).status).toBe(200);
    await expect(gold).toHaveAttribute('data-open', 'false', { timeout: 20_000 });
    const halted = (await gatedList()).value.find((c) => c.symbol === GOLD);
    expect(halted).toMatchObject({ open: false, code: 'trade.venue.market_halted' });
    expect(halted.blockers).toEqual([{ code: 'trade.venue.market_halted', message: `${displayName} reports ${GOLD} halted` }]);

    await setVenueRouting(founders.ops(), GOLD, 'stop', `LOCAL TEST ${J} #2: stop routing ${GOLD}`);
    const stopped = { code: 'trade.venue_routing_stopped', message: `INTAFACED stopped routing new orders to ${GOLD}` };
    await expect(gold.locator(`[data-code="${stopped.code}"]`)).toHaveText(stopped.message, { timeout: 20_000 });
    const both = await gatedList();
    expect(both.value.find((c) => c.symbol === GOLD)).toEqual({
      symbol: GOLD,
      open: false,
      code: stopped.code,
      message: stopped.message,
      blockers: [stopped, { code: 'trade.venue.market_halted', message: `${displayName} reports ${GOLD} halted` }],
    });
    for (const c of both.value.filter((x) => x.symbol !== GOLD)) expect(c, c.symbol).toMatchObject({ open: true, blockers: [] });
    await shownAsService(both);
    // The step's picture: one contract blocked with each of its reasons beside the open ones.
    await stepPicture();
  } finally {
    await testVenue('/test/market-status', { symbol: GOLD, status: 'trading' });
    await setVenueRouting(founders.ops(), GOLD, 'show', `LOCAL TEST ${J} #2: route ${GOLD} again`);
  }
  await expect(gold).toHaveAttribute('data-open', 'true', { timeout: 20_000 });

  // Our builder fee not published: every contract reads blocked naming it. Then from the TEST region AA, which we do not
  // serve: every contract carries the region's reason first, beside the fee's.
  const venueOn = { LOCAL_STACK_USER_VENUE: 'on' };
  try {
    await restartService('trade', { ...venueOn, LOCAL_STACK_USER_VENUE_BUILDER_FEE: 'off' });
    await expect(gold).toHaveAttribute('data-open', 'false', { timeout: 60_000 });
    const unpublished = await gatedList();
    everyBlockedWith(unpublished, [FEE_UNPUBLISHED]);
    await shownAsService(unpublished);

    await restartService('trade', { ...venueOn, LOCAL_STACK_USER_VENUE_BUILDER_FEE: 'off', LOCAL_STACK_TEST_REGION_SERVED: 'off' });
    await restartService('edge', { LOCAL_STACK_TEST_REGION_SERVED: 'off' });
    await page.reload();
    await expect(gold.locator(`[data-code="${REGION_BLOCKED.code}"]`)).toHaveText(REGION_BLOCKED.message, { timeout: 60_000 });
    const fromAA = await gatedList(await api(account));
    everyBlockedWith(fromAA, [REGION_BLOCKED, FEE_UNPUBLISHED]);
    // The region gate blocks the desk's own reads too, so its contract list is gone; the gated list still names each one.
    await shownAsService(fromAA, { symbols });
  } finally {
    await restartService('edge', { LOCAL_STACK_TEST_REGION_SERVED: undefined });
    await restartService('trade', { ...venueOn, LOCAL_STACK_USER_VENUE_BUILDER_FEE: undefined, LOCAL_STACK_TEST_REGION_SERVED: undefined });
  }
  await page.reload();
  await expect(gold).toHaveAttribute('data-open', 'true', { timeout: 60_000 });
  const restored = await gatedList(await api(account));
  for (const c of restored.value) expect(c, c.symbol).toMatchObject({ open: true, blockers: [] });

  // A person signed up but not past the trading checks: below the trading level the venue door asks, so every contract
  // reads blocked naming the level, and below the eligibility level for perpetuals.
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    const newcomer = testPerson('jd01lvl');
    await signUpUnchecked(other, newcomer);
    await signIn(other, newcomer);
    await other.goto(DESK);
    await expect(other.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
    const theirs = await gatedList(await api(newcomer));
    const level = theirs.value[0].blockers[0];
    expect(level.code).toBe('denied.kyc_required');
    expect(level.message).toMatch(/^Verification tier "basic" required for trade in \S+$/);
    everyBlockedWith(theirs, [level, LEVEL_BELOW]);
    await shownAsService(theirs, { on: other, symbols });
  } finally {
    await context.close();
  }
  // The verified person's desk again, every contract open.
  await shownAsService(restored);
});

// Step 3 was "reads and accepts the risk agreement and margin terms". Deferred until launch prep (owner decision
// 2026-10-27): this step proves nothing asks for an agreement, a knowledge check or the auto-deleveraging notice before
// an open on the person's own venue account, as J-derivatives-01-custodial.pw.mjs checks it on our own ledger.
test(`${J} #3 nothing asks for a risk agreement, a knowledge check or a notice before an open`, async ({ page, stepPicture }) => {
  const { account, owner } = await desk(page);
  const me = await api(account);
  const ticket = page.getByTestId('venue-ticket');
  await expect(ticket.getByRole('button', { name: 'Review long', exact: true })).toBeVisible();
  await expect(page.getByTestId('agreement-derivatives_risk')).toHaveCount(0);
  await expect(page.getByTestId('agreement-margin_terms')).toHaveCount(0);
  await expect(page.getByTestId('futures-quiz')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'I have read this', exact: true })).toHaveCount(0);
  // The customer doors for them are gone.
  expect((await me.get('/api/v1/account/agreements')).status).toBe(404);
  expect((await me.get('/api/v1/account/derivatives-eligibility')).status).toBe(404);
  await stepPicture();
  expect((await venueRecord(owner, '/positions')).value).toEqual([]);
});

test(`${J} #4 picks the contract and reads its strip: family, settle asset, contract size, mark price and funding, each as the venue publishes it`, async ({
  page,
}) => {
  await desk(page);
  const list = page.getByTestId('venue-contract-list');
  const strip = page.getByTestId('venue-contract-strip');
  const { displayName } = await venueInfo();
  const venueMarket = async (symbol) => (await testVenue('/markets', {})).body.value.find((m) => m.symbol === symbol);
  // Picking another contract redraws the strip for it; a figure the venue does not publish says so, never a zero.
  await list.getByRole('button', { name: `XAU-PERP · ${displayName}` }).click();
  await expect(strip.getByRole('heading')).toContainText('XAU-PERP');
  const gold = await venueMarket('XAU-PERP');
  expect(gold.funding).toEqual({ known: false });
  await expect(strip.getByTestId('venue-funding')).toHaveText('not published by this venue');
  await expect(strip.getByTestId('venue-contract-size')).toHaveText(`${gold.contractSize.value} XAU per contract`);

  // The person picks BTC-PERP: the strip is the venue's own figures for it.
  const pick = list.getByRole('button', { name: `${SYMBOL} · ${displayName}` });
  await pick.click();
  await expect(pick).toHaveAttribute('aria-pressed', 'true');
  await expect(strip.getByRole('heading')).toContainText(SYMBOL);
  await expect(strip.getByTestId('venue-test')).toHaveCount(0);
  const m = await venueMarket(SYMBOL);
  expect(m.kind).toBe('perpetual');
  await expect(strip.getByTestId('venue-family')).toHaveText('Perpetual');
  await expect(strip.getByTestId('venue-settle-asset')).toHaveText(m.quoteAsset);
  expect(m.contractSize.known).toBe(true);
  await expect(strip.getByTestId('venue-contract-size')).toHaveText(`${m.contractSize.value} BTC per contract`);
  // The mark is the venue's now, digit for digit; read the venue and the strip together until one poll agrees, since
  // another file's fill on the shared TEST book may move it between two reads.
  expect(m.mark.known).toBe(true);
  await expect(async () => {
    const now = await venueMarket(SYMBOL);
    const shown = await strip.getByTestId('venue-mark').innerText();
    expect(sameDecimal(shown, now.mark.value), `strip ${shown}, venue ${now.mark.value}`).toBe(true);
  }).toPass({ timeout: 20_000 });
  // Funding: the venue's published rate, shown as a percent with its interval, and its next settlement time; read with
  // the strip in one poll, so an hour turning between two reads can't part them.
  expect(m.funding.known).toBe(true);
  const funding = strip.getByTestId('venue-funding');
  await expect(async () => {
    const { rate, intervalSeconds, nextFundingAt } = (await venueMarket(SYMBOL)).funding.value;
    expect(await funding.getAttribute('data-rate')).toBe(rate);
    const shown = (await strip.getByTestId('venue-funding-rate').innerText()).match(/^(-?[\d.]+)% every (\d+)h$/);
    expect(shown, 'the rate reads "<percent>% every <hours>h"').not.toBeNull();
    expect(sameDecimal(shown[1], fromUnits(toUnits(rate) * 100n)), `${shown[1]}% is ${rate} as a percent`).toBe(true);
    expect(Number(shown[2]) * 3600).toBe(intervalSeconds);
    expect(await strip.getByTestId('venue-funding-next').getAttribute('dateTime')).toBe(nextFundingAt);
    expect(new Date(nextFundingAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
  }).toPass({ timeout: 20_000 });
  // The step's picture is of the strip, which the desk draws below the positions.
  await strip.scrollIntoViewIfNeeded();
});

test(`${J} #5 chooses the margin mode: the modes the venue offers for the contract, the others listed as not offered by this venue; nothing changes`, async ({
  page,
}) => {
  const { owner, wallet } = await desk(page);
  const before = await venueRecord(owner, '/balances');
  const margin = page.getByTestId('venue-margin');
  const market = (await testVenue('/markets', {})).body.value.find((m) => m.symbol === SYMBOL);
  expect(market.marginModes).toEqual(['isolated']);
  await expect(margin.locator('[data-mode="isolated"] input')).toBeEnabled();
  await expect(margin.locator('[data-mode="cross"]')).toContainText('Cross · not offered by this venue');
  await expect(margin.locator('[data-mode="cross"] input')).toBeDisabled();
  await margin.locator('[data-mode="isolated"] input').check();
  // Choosing changes nothing on the venue: no signature, and the balances are the same.
  expect(wallet.requests).toHaveLength(0);
  expect((await venueRecord(owner, '/balances')).value).toEqual(before.value);
  // No leverage is set by choosing a mode: #6 types its own.
  await expect(margin.getByTestId('venue-leverage-current')).toHaveText('None set on the venue: sign a setting before your first order.');
});

test(`${J} #6 types a TEST size and leverage and presses Review: initial margin, the venue's fee, our builder fee, liquidation price and the total to commit, from the venue's figures; a margin-currency mismatch is refused with both assets named`, async ({
  page,
  stepPicture,
}) => {
  const { owner, wallet } = await desk(page);
  const before = await venueRecord(owner, '/balances');
  // The person types the TEST leverage here: the contract's leverage is a signed setting on the venue (an order uses it),
  // 10x isolated, and the review below is the venue's preview at that leverage.
  const margin = page.getByTestId('venue-margin');
  await margin.locator('[data-mode="isolated"] input').check();
  await expect(margin.getByTestId('venue-leverage-current')).toHaveText('None set on the venue: sign a setting before your first order.');
  await margin.getByRole('textbox', { name: 'Leverage (times)' }).fill(LEVERAGE);
  await margin.getByRole('button', { name: 'Sign this leverage setting' }).click();
  await continueInWallet(page);
  await expect(margin.getByTestId('venue-outcome')).toContainText('The venue accepted it.');
  await expect(margin.getByTestId('venue-leverage-current')).toHaveText(`Set on the venue: ${LEVERAGE}x, Isolated`, { timeout: 15_000 });
  const lev = await venueRecord(owner, '/leverage', { symbol: SYMBOL });
  expect(lev.value).toEqual({ symbol: SYMBOL, leverageBps: Number(LEVERAGE) * 10_000, marginMode: 'isolated' });
  expect((await venueRecord(owner, '/balances')).value).toEqual(before.value);
  const signedBefore = wallet.requests.length;

  // A margin asset that is not the contract's settle asset is refused, both assets named, before anything is sent: no
  // review opens, and nothing is prepared for or submitted to the venue.
  const ticket = page.getByTestId('venue-ticket');
  const writes = [];
  const onWrite = (r) => r.method() === 'POST' && /\/api\/v1\/venue\/(prepare|submit)$/.test(r.url()) && writes.push(r.url());
  page.on('request', onWrite);
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Market', exact: true }).click();
  await ticket.getByRole('textbox', { name: 'Size (BTC)' }).fill(OPEN.size);
  await ticket.getByRole('textbox', { name: 'Worst price (slippage limit)' }).fill(OPEN.worst);
  await moreOrderOptions(ticket);
  await ticket.getByRole('combobox', { name: 'Margin asset' }).selectOption('BTC');
  await ticket.getByRole('button', { name: 'Review long' }).click();
  await expect(ticket.getByRole('alert')).toHaveText(
    'Margin on BTC-PERP is posted in USDC; BTC cannot be used as its margin. Nothing was sent.',
  );
  await expect(page.getByTestId('venue-review')).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(wallet.requests.length - signedBefore).toBe(0);
  expect((await venueRecord(owner, '/open-orders')).value).toEqual([]);
  expect((await venueRecord(owner, '/positions')).value).toEqual([]);
  page.off('request', onWrite);

  const sheet = await reviewLong(page);
  const clientId = await line(sheet, 'client-id').getAttribute('data-order-key');
  const p = (
    await venueRecord(owner, '/preview', {
      intent: {
        kind: 'place_order',
        symbol: SYMBOL,
        side: 'buy',
        type: 'market',
        amount: OPEN.size,
        price: OPEN.worst,
        timeInForce: 'IOC',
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
  expect(sameDecimal(shownTotal, fromUnits(total)) && settle === 'USDC').toBe(true);
  await expect(line(sheet, 'leverage')).toHaveText(`${LEVERAGE}x, Isolated`);
  await expect(sheet.getByTestId('venue-test')).toHaveCount(0);
  await stepPicture();

  // Our builder fee is approved here, once, so the open in #8 asks for one signature.
  await sheet.getByRole('button', { name: 'Approve our builder fee in your wallet' }).click();
  await continueInWallet(page);
  await expect(line(sheet, 'builder-approval')).toHaveText('Signed, up to 0.5 bps', { timeout: 15_000 });
  expect((await venueRecord(owner, '/positions')).value).toEqual([]);
});

test(`${J} #7 looks at the order types: market and limit as offered; resting types that are not live are listed with the honest refusal and no network write`, async ({
  page,
}) => {
  const { owner } = await desk(page);
  const market = (await testVenue('/markets', {})).body.value.find((m) => m.symbol === SYMBOL);
  expect(market.orderTypes).toEqual(['limit', 'market']);
  const types = page.getByTestId('venue-order-types');
  const list = types.getByRole('combobox', { name: 'Order type', exact: true });
  await list.click();
  await expect(types.getByRole('option', { name: 'Market', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
  await expect(types.getByRole('option', { name: 'Limit', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
  const writes = [];
  page.on('request', (r) => r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/api/') && writes.push(r.url()));
  // A stop or target is not a plain order type of the venue: it is a reduce-only trigger that closes a position held on
  // the contract. With none held, choosing one gives that honest refusal in the ticket, keeps the type it had, opens
  // nothing and sends nothing; it is never called not offered, because the venue does rest it.
  for (const name of EXIT_TYPES) {
    if ((await list.getAttribute('aria-expanded')) !== 'true') await list.click();
    // Each is listed with its refusal: it closes a position, and none is held.
    const option = types.getByRole('option', { name: `${name}: closes a position, none held on ${SYMBOL}`, exact: true });
    await expect(option).not.toHaveAttribute('aria-disabled', 'true');
    await option.click();
    await expect(page.getByTestId('venue-exit-type-needs-position')).toHaveText(
      `${name} closes a position you hold on ${SYMBOL}, and you hold none. Open one with Market or Limit, then choose ${name} again.`,
    );
    await expect(page.getByTestId('protect-dialog')).toHaveCount(0);
    await expect(types).toHaveAttribute('data-value', 'limit');
  }
  // An entry that waits for its price is an order type this venue doesn't take: listed with that refusal, and choosing it
  // keeps the type it had and sends nothing.
  for (const name of ENTRY_TYPES) {
    if ((await list.getAttribute('aria-expanded')) !== 'true') await list.click();
    await types.getByRole('option', { name: `${name}: not offered by this venue`, exact: true }).click();
    await expect(page.getByTestId('venue-ticket')).toContainText(`${name}: not offered by this venue (`);
    await expect(types).toHaveAttribute('data-value', 'limit');
  }
  if ((await list.getAttribute('aria-expanded')) !== 'true') await list.click();
  await expect(types.getByRole('option', { name: /not offered/ })).toHaveCount(ENTRY_TYPES.length);
  await expect(types.getByRole('option', { name: 'Market', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
  await types.getByRole('option', { name: 'Limit', exact: true }).click();
  await expect(types).toHaveAttribute('data-value', 'limit');
  await page.waitForTimeout(1_000);
  expect(writes).toEqual([]);
  expect((await venueRecord(owner, '/open-orders')).value).toEqual([]);
});

test(`${J} #8 confirms Open long and signs: the venue opens one position; a double press asks for one signature and sends one order`, async ({
  page,
}) => {
  const { owner, wallet } = await desk(page);
  const sheet = await reviewLong(page);
  await expect(line(sheet, 'builder-approval')).toHaveText('Signed, up to 0.5 bps');
  const submits = [];
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/api/v1/venue/submit') && submits.push(r.url()));
  // Two presses in the same moment.
  const openLong = sheet.getByRole('button', { name: 'Open long' });
  await expect(openLong).toBeEnabled();
  await openLong.evaluate((b) => {
    b.click();
    b.click();
  });
  await continueInWallet(page);
  await expect(sheet.getByTestId('venue-outcome').last()).toContainText('Filled on the venue.', { timeout: 15_000 });
  await page.waitForTimeout(1_500);
  expect(wallet.requests).toHaveLength(1);
  expect(submits).toHaveLength(1);
  const positions = (await venueRecord(owner, '/positions')).value;
  expect(positions).toHaveLength(1);
  expect(positions[0]).toMatchObject({ symbol: SYMBOL, side: 'long', marginMode: 'isolated', leverageBps: 100000 });
  expect(sameDecimal(positions[0].size, OPEN.size)).toBe(true);
});

test(`${J} #9 opens the positions room: entry, mark, unrealised result, margin, leverage and liquidation price as the venue reports them, each price at its market's own digits with the exact figure on hover, with an as-of time`, async ({
  page,
}) => {
  const from = Date.now();
  const reads = positionsReadTimes(page);
  const { owner } = await desk(page);
  const room = page.getByTestId('venue-positions');
  const row = room.locator(`tr[data-symbol="${SYMBOL}"]`);
  await expect(row).toBeVisible({ timeout: 15_000 });
  const [p] = (await venueRecord(owner, '/positions')).value;
  await expect(row.locator('[data-cell="size"]')).toHaveText(p.size);
  const tick = await marketTick(owner, SYMBOL);
  await expectVenuePrice(row.locator('[data-cell="entry"]'), p.entryPrice, tick);
  await expectVenuePrice(row.locator('[data-cell="mark"]'), p.markPrice, tick);
  await expect(row.locator('[data-cell="unrealised"]')).toHaveText(signedLook(p.unrealisedPnl, { cents: true }));
  await expect(row.locator('[data-cell="margin"]')).toHaveText(grouped(p.margin));
  // The leverage and margin mode as the venue reports them: 10x isolated, set in #5 and #6.
  expect(p.leverageBps).toBe(100_000);
  expect(p.marginMode).toBe('isolated');
  await expect(row.locator('[data-cell="leverage"]')).toHaveText(`${p.leverageBps / 10_000}x Isolated`);
  if (p.liquidationPrice.known) await expectVenuePrice(row.locator('[data-cell="liquidation"]'), p.liquidationPrice.value, tick);
  else await expect(row.locator('[data-cell="liquidation"]')).toHaveText('not known');
  // The as-of line names the venue's own time: the asOf of a positions read the desk made in this step, written to the
  // second as the app writes an event's time ("As of Today, 12:20:33"; VenueKit useAsOfText).
  await expectPositionsAsOf(page, room, reads, from);
  await expect(room.getByTestId('venue-test')).toHaveCount(0);
  // The step's picture is of the positions room, every figure the step names whole in it.
  await openPositionsRoom(page, row, ['size', 'entry', 'mark', 'unrealised', 'margin', 'leverage', 'liquidation']);
});

/** The person's fills on SYMBOL, as the venue records them. */
const symbolFills = async (owner) => (await venueRecord(owner, '/fills', { since: since() })).value.filter((f) => f.symbol === SYMBOL);

/**
 * Closes the position: 40 percent pressed twice in the same moment (one close id, one signature, one order), then the
 * rest. Answers the first close's submit (the bytes the desk sent and the door's answer) and the venue's closing fills.
 */
async function closeAll(page, { owner, wallet }, afterFirst = async () => {}) {
  const row = page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`);
  await expect(row).toBeVisible({ timeout: 15_000 });
  const close = row.getByTestId('venue-close');
  const submits = [];
  page.on('response', (res) => {
    const req = res.request();
    if (req.method() === 'POST' && req.url().endsWith('/api/v1/venue/submit'))
      submits.push(res.json().then((answer) => ({ body: req.postDataJSON(), answer })));
  });
  // Every write the desk makes to the venue door: none may leave before the close's review is confirmed.
  const writes = [];
  const onWrite = (req) => {
    if (req.method() === 'POST' && /\/api\/v1\/venue\/(prepare|submit)$/.test(req.url())) writes.push(req.url());
  };
  page.on('request', onWrite);
  const signed = wallet.requests.length;
  await close.getByRole('textbox').fill('40');
  await close.getByRole('button', { name: 'Close 40%' }).click();
  // The review names the size, the side, the worst price and the fees, and nothing is prepared, signed or sent.
  const review = page.getByTestId('venue-close-review');
  await expect(review).toBeVisible({ timeout: 15_000 });
  await expect(line(review, 'close-size')).toHaveAttribute('data-value', '0.04');
  await expect(line(review, 'close-size')).toContainText('0.04 BTC');
  await expect(line(review, 'close-side')).toHaveAttribute('data-value', 'sell');
  await expect(line(review, 'close-side')).toContainText('Sell, reduce-only, at the market');
  const worst = await line(review, 'worst-price').getAttribute('data-value');
  expect(worst).toMatch(/^\d+(\.\d+)?$/);
  await expect(line(review, 'worst-price')).toContainText('USDC');
  await expect(line(review, 'venue-fee')).toContainText(/^\d[\d,]*(\.\d+)? USDC$/);
  await expect(line(review, 'builder-fee')).toContainText(/^\d[\d,]*(\.\d+)? USDC$/);
  expect(writes).toEqual([]);
  expect(wallet.requests.length - signed).toBe(0);
  page.off('request', onWrite);
  // Confirm pressed twice in the same moment: one close id, one signature, one order.
  const confirmClose = review.getByRole('button', { name: 'Confirm close', exact: true });
  await expect(confirmClose).toBeEnabled();
  await confirmClose.evaluate((b) => {
    b.click();
    b.click();
  });
  await continueInWallet(page);
  await expect(close.getByTestId('venue-close-outcome')).toContainText('Close of 0.04 BTC: Filled on the venue.', { timeout: 15_000 });
  await page.waitForTimeout(1_500);
  expect(wallet.requests.length - signed).toBe(1);
  expect(submits).toHaveLength(1);
  const first = await submits[0];
  await expect.poll(async () => (await venueRecord(owner, '/positions')).value[0]?.size, { timeout: 15_000 }).toBe('0.06');
  await afterFirst(first);
  await close.getByRole('textbox').fill('100');
  await close.getByRole('button', { name: 'Close 100%' }).click();
  await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true }).click();
  await continueInWallet(page);
  await expect(close).toHaveCount(0, { timeout: 15_000 });
  expect((await venueRecord(owner, '/positions')).value).toEqual([]);
  const closing = (await symbolFills(owner)).filter((f) => f.realisedPnl !== null);
  expect(fromUnits(closing.reduce((t, f) => t + toUnits(f.amount), 0n))).toBe(OPEN.size);
  await expect.poll(async () => toUnits((await shownBalance(page, 'USDC')).used), { timeout: 15_000 }).toBe(0n);
  expect(sameDecimal((await venueBalance(owner, 'USDC')).locked, '0')).toBe(true);
  return { first, closing };
}

test(`${J} #10 closes 40 percent, then the rest: the venue's split results sum to the full close; a repeated close id is sent and answered once; our ledger posts only our builder fee`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const opened = await desk(page);
  const { owner, account } = opened;
  const person = await api(account);
  const ledgerBefore = await person.balances();
  const { id: venueId } = await venueInfo();

  // The first close's signed submit sent again, as a lost answer's retry would send it: the door answers the first close's
  // own answer, marked as the stored one, and the venue closes nothing more.
  const { closing } = await closeAll(page, opened, async (sent) => {
    expect(sent.answer.outcome, JSON.stringify(sent.answer).slice(0, 400)).toMatchObject({ definite: true, accepted: true });
    expect(sent.answer.replayed).toBe(false);
    const fillsBefore = (await symbolFills(owner)).length;
    const replay = await person.post('/api/v1/venue/submit', sent.body);
    expect(replay.status, JSON.stringify(replay.body).slice(0, 400)).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.outcome).toEqual(sent.answer.outcome);
    await page.waitForTimeout(2_000);
    expect((await venueRecord(owner, '/positions')).value[0]?.size).toBe('0.06');
    expect((await venueRecord(owner, '/open-orders')).value).toEqual([]);
    expect(await symbolFills(owner)).toHaveLength(fillsBefore);
  });

  // Two closes, each its own order with its own close id: 40 percent, then the rest, together the whole position. The
  // desk shows each closing fill with the venue's own result, and the closed position's result as their sum.
  const byClose = Map.groupBy(closing, (f) => f.venueClientOrderId);
  expect(byClose.size).toBe(2);
  const sizes = [...byClose.values()].map((list) => fromUnits(list.reduce((t, f) => t + toUnits(f.amount), 0n)));
  expect(sizes.sort()).toEqual(['0.04', '0.06']);
  const realised = closing.reduce((t, f) => t + toUnits(f.realisedPnl), 0n);
  await page.getByTestId('venue-blotter').getByRole('button', { name: 'History' }).click();
  for (const f of closing) {
    const shown = page.getByTestId('venue-fills').locator(`tr[data-fill="${f.fillId}"]`);
    await expect(shown).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => sameSigned(await shown.locator('[data-cell="realised"]').innerText(), f.realisedPnl)).toBe(true);
  }
  const closed = page.getByTestId('venue-history').locator(`tr[data-closed="${SYMBOL}"]`);
  await expect.poll(async () => sameSigned(await closed.locator('[data-cell="realised"]').innerText(), fromUnits(realised))).toBe(true);

  // Our ledger posts only our builder fee: for every fill of this position that carries it (both closes do) one transaction
  // under the fill's own key, our fee exactly as the venue charged it, in two postings; a fill without it posts nothing;
  // the person's own balances on our ledger never move.
  for (const f of closing) expect(toUnits(f.builderFee), `our builder fee on close fill ${f.fillId}`).toBeGreaterThan(0n);
  for (const f of await symbolFills(owner)) {
    const businessKey = `builder-fee:${venueId}:${owner.toLowerCase()}:${f.fillId}`;
    const trace = () => ledgerRead(`/operator/trace?businessKey=${encodeURIComponent(businessKey)}`);
    if (toUnits(f.builderFee) === 0n) {
      expect(await trace()).toEqual({ found: false, businessKey });
      continue;
    }
    await expect.poll(async () => (await trace()).found, { timeout: 30_000, message: `${businessKey} posted` }).toBe(true);
    const tx = await trace();
    expect(tx).toMatchObject({ businessKey, module: 'trade', reason: 'trade.builder_fee.earned' });
    expect(tx.postings).toHaveLength(2);
    for (const p of tx.postings) {
      expect(p.assetId).toBe(f.feeAsset);
      expect(sameDecimal(p.amount, f.builderFee)).toBe(true);
    }
  }
  expect(await person.balances()).toEqual(ledgerBefore);
});

test(`${J} #11 opens History: the closed position with its realised result, the venue's fee and our builder fee, from the venue`, async ({
  page,
}) => {
  const opened = await desk(page);
  const { owner } = opened;
  // #10 closed the position; when it did not get that far, this step closes it itself first.
  if ((await venueRecord(owner, '/positions')).value.length > 0) await closeAll(page, opened);
  await page.getByTestId('venue-blotter').getByRole('button', { name: 'History' }).click();
  const fills = (await venueRecord(owner, '/fills', { since: since() })).value.filter((f) => f.symbol === SYMBOL);
  const realised = fromUnits(fills.filter((f) => f.realisedPnl !== null).reduce((t, f) => t + toUnits(f.realisedPnl), 0n));
  const venueFees = fromUnits(fills.reduce((t, f) => t + toUnits(f.venueFee), 0n));
  const builderFees = fromUnits(fills.reduce((t, f) => t + toUnits(f.builderFee), 0n));
  const closed = page.getByTestId('venue-history').locator(`tr[data-closed="${SYMBOL}"]`);
  await expect(closed).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => sameSigned(await closed.locator('[data-cell="realised"]').innerText(), realised)).toBe(true);
  await expect.poll(async () => sameDecimal(await closed.locator('[data-cell="venue-fees"]').innerText(), venueFees)).toBe(true);
  await expect.poll(async () => sameDecimal(await closed.locator('[data-cell="builder-fees"]').innerText(), builderFees)).toBe(true);
  expect(toUnits(builderFees) > 0n).toBe(true);
  for (const f of fills) await expect(page.getByTestId('venue-fills').locator(`tr[data-fill="${f.fillId}"]`)).toBeVisible();
});

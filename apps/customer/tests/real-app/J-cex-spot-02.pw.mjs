// World: book, gates, restart, stack
import { randomBytes } from 'node:crypto';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { api, fromUnits, journeyState, toUnits } from './stack.mjs';
import { reviewSheet, signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { connectWhenAsked } from './dex.mjs';
import { ownSpotMarket, venueListingWrite } from './own-market.mjs';
import {
  continueInWallet,
  openVenueDesk,
  otherTraderKey,
  otherTraderRun,
  sameDecimal,
  testDeposit,
  testVenue,
  venueAccount,
  venueBalance,
  venueForThisFile,
  venueInfo,
  venueRecord,
} from './venue.mjs';
import { confirmDrop } from './venue-exits.mjs';

// J-cex-spot-02, in the running app (docs/roadmap/journeys.json; project-state operation-zero/modules/cex-spot/acceptance/
// journeys.md): a retry, a lost answer or a double press never makes a second venue order or asks for a second signature.
// One test per step, titled "J-cex-spot-02 #<n>", on one TEST account: verified, its TEST wallet connected, TEST 1,000 USDC
// in its own venue account, on the venue spot desk. Every figure is TEST, and the person's orders are read from the
// stack's TEST venue itself (packages/venue-sim), never our ledger or engine; the ledger is read only to show it posts
// nothing. Lost answers are the browser losing the door's reply (the order still reaches the venue) or a read; nothing
// else is stood in for. The user-venue door is on for this file only.
const J = 'J-cex-spot-02';
const DESK = '/trade/spot/BTC-USDC';
const SYMBOL = 'BTC-USDC';
/** A TEST buy of 0.001 BTC rests far under the venue's bid, so it locks about 54 TEST USDC and never fills. */
const AMOUNT = '0.001';
const START_USDC = '1000';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

function state() {
  const s = run.read();
  if (!s.account || !s.walletKey) throw new Error(`${J}'s TEST setup made no account and wallet, so this step has no one to act as`);
  return s;
}
const ownerOf = (s) => privateKeyToAccount(s.walletKey).address.toLowerCase();

/** The person's open orders and one order by its venue client id, from the TEST venue's own record. */
const venueOpen = async (owner) => (await venueRecord(owner, '/open-orders')).value;
const venueByClientId = async (owner, venueClientOrderId) =>
  (await venueRecord(owner, '/order-by-client-id', { venueClientOrderId })).value;

/** The wallet's signature prompts so far (typed data is the only thing an order is signed as). */
const signatures = (wallet) => wallet.requests.filter((r) => r.method === 'eth_signTypedData_v4').length;

/** Every door call this page makes, by its path (`prepare`, `submit`, `preview`). */
function doorCalls(page) {
  const calls = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (r.method() === 'POST' && path.startsWith('/api/v1/venue/'))
      calls.push({ path: path.slice('/api/v1/venue/'.length), body: r.postDataJSON() });
  });
  return { all: calls, of: (name) => calls.filter((c) => c.path === name) };
}

/** A TEST price `percent` of the venue's own best bid on `symbol`, on its tick: a buy there rests and never fills. */
async function awayBid(percent, symbol = SYMBOL) {
  const { body } = await testVenue('/markets', {});
  const market = body.value.find((m) => m.symbol === symbol);
  expect(market, JSON.stringify(body).slice(0, 300)).toBeTruthy();
  const bids = [];
  const { id } = await venueInfo();
  // The TEST venue's own bid maker (venue-reads.mjs venueBook): the bid is read from the venue, never our engine.
  const bidder = privateKeyToAccount(keccak256(toHex('intafaced TEST venue maker bid'))).address.toLowerCase();
  const read = await testVenue('/open-orders', { account: { venueId: id, owner: bidder, subAccount: null } });
  expect(read.status, JSON.stringify(read.body).slice(0, 300)).toBe(200);
  for (const o of read.body.value) if (o.symbol === symbol && o.side === 'buy') bids.push(toUnits(o.price));
  expect(bids.length, `the TEST venue has bids on ${symbol}`).toBeGreaterThan(0);
  const best = bids.reduce((a, b) => (b > a ? b : a));
  const tick = toUnits(market.tickSize);
  return fromUnits(((best * BigInt(percent)) / 100n / tick) * tick);
}

/** Fills the buy ticket (the first form) as a limit order and waits for the venue's own preview of it. */
async function typeLimitBuy(page, price, amount) {
  await page.locator('[role=tab]', { hasText: /^Limit$/ }).click();
  const form = page.locator('form[data-testid="dk-form"][data-side="buy"]');
  await form.getByRole('textbox', { name: 'Price' }).fill(price);
  const answer = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/venue/preview' && r.request().method() === 'POST');
  await form.getByRole('textbox', { name: 'Amount' }).fill(amount);
  return { form, preview: await answer };
}

/** Types a limit buy and opens its review once the venue's preview answers; returns the review and the client id shown. */
async function reviewLimitBuy(page, price, amount = AMOUNT) {
  const { form, preview } = await typeLimitBuy(page, price, amount);
  expect(preview.status()).toBe(200);
  await page.getByRole('button', { name: 'Buy BTC' }).click();
  const review = reviewSheet(page);
  await expect(review).toBeVisible();
  const id = await review.getByTestId('client-order-id').getAttribute('data-order-key');
  expect(id).toMatch(/^\S+$/);
  return { form, review, id };
}

/** Our ledger's view of this account: the venue journeys' ledger posts nothing. */
async function ledgerView(who) {
  return (await api(who)).balances();
}

/**
 * TEST setup, not a step (the Starts line), made at the start of #1: a verified account, this run's TEST wallet key, and
 * TEST 1,000 USDC in its own venue account by the TEST venue's deposit control (keyed by a chain-transfer-shaped
 * reference). Made in #1, never in a beforeAll: a worker that restarts after a failed step would run a beforeAll again and
 * replace the account the later steps act as.
 */
async function startsLine(browser) {
  const page = await browser.newPage();
  try {
    const account = await signUp(page, 'js2v');
    await verify(page, account);
    const walletKey = testWalletKey();
    run.reset({ account, walletKey });
    const owner = privateKeyToAccount(walletKey).address.toLowerCase();
    expect(await testDeposit(owner, 'USDC', START_USDC, `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
    expect(sameDecimal((await venueBalance(owner, 'USDC')).free, START_USDC)).toBe(true);
  } finally {
    await page.close();
  }
}

test(`${J} #1 reviews and places a limit buy: one open venue order carrying the client order id the desk minted for that reviewed draft`, async ({
  page,
  browser,
}) => {
  test.setTimeout(420_000);
  await startsLine(browser);
  const s = state();
  const wallet = await openVenueDesk(page, s.account, DESK, s.walletKey);
  const owner = ownerOf(s);
  const door = doorCalls(page);
  const ledgerBefore = await ledgerView(s.account);
  const price = await awayBid(90);
  const { id } = await reviewLimitBuy(page, price);
  const asked = signatures(wallet);
  const prepareAnswer = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/v1/venue/prepare' && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Confirm buy' }).click();
  await continueInWallet(page);
  const prepared = (await (await prepareAnswer).json()).prepared;
  await expect(page.getByTestId('venue-bottom').getByTestId('venue-outcome')).toContainText('Open on the venue.', { timeout: 20_000 });
  // One signature, one prepare and one submit, under the business key whose end the review showed as the client id.
  expect(signatures(wallet)).toBe(asked + 1);
  expect(door.of('prepare')).toHaveLength(1);
  expect(door.of('submit')).toHaveLength(1);
  const key = door.of('prepare')[0].body.intent.clientOrderKey;
  expect(key.endsWith(id), `${key} is the draft the review named (${id})`).toBe(true);
  expect(door.of('submit')[0].body.actionKey).toBe(key);
  // The venue holds one open order of this person's: this one, at its price and amount, under that client id.
  const open = await venueOpen(owner);
  expect(open).toHaveLength(1);
  const [order] = open;
  expect(order).toMatchObject({ symbol: SYMBOL, side: 'buy', type: 'limit', status: 'open' });
  expect(sameDecimal(order.price, price)).toBe(true);
  expect(sameDecimal(order.amount, AMOUNT)).toBe(true);
  // The venue's order carries the client order id prepared for that reviewed draft's key, and the wallet signed that draft.
  expect(prepared.intent.clientOrderKey).toBe(key);
  expect(prepared.venueClientOrderId).toMatch(/^\S+$/);
  expect(order.venueClientOrderId).toBe(prepared.venueClientOrderId);
  const signedOrder = JSON.parse(
    JSON.parse(wallet.requests.filter((r) => r.method === 'eth_signTypedData_v4').at(-1).params[1]).message.payload,
  );
  expect(signedOrder.clientOrderKey, 'the wallet signed the reviewed draft').toBe(key);
  const placed = await venueByClientId(owner, prepared.venueClientOrderId);
  expect(placed.venueOrderId).toBe(order.venueOrderId);
  // The Open orders tab shows it, Open.
  await page.locator('[role=tab]', { hasText: 'Open orders' }).click();
  await expect(page.getByTestId('venue-bottom').locator('tr', { hasText: 'Open' })).toHaveCount(1);
  // The ledger posts nothing.
  expect(await ledgerView(s.account)).toEqual(ledgerBefore);
  run.write({
    first: { key, price, venueClientOrderId: order.venueClientOrderId, venueOrderId: order.venueOrderId },
    firstSubmit: door.of('submit')[0].body,
  });
});

test(`${J} #2 presses Confirm twice, and the connection retries the same draft: the venue answers with the same order, one Open row, one signature`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const s = state();
  const { first, firstSubmit } = s;
  expect(first, '#1 placed an order').toBeTruthy();
  const wallet = await openVenueDesk(page, s.account, DESK, s.walletKey);
  const owner = ownerOf(s);
  const door = doorCalls(page);
  const before = await venueOpen(owner);
  const price = await awayBid(89);
  await reviewLimitBuy(page, price);
  const asked = signatures(wallet);
  // Confirm pressed twice in a row.
  await page.getByRole('button', { name: 'Confirm buy' }).dblclick();
  await continueInWallet(page);
  await expect(page.getByTestId('venue-bottom').getByTestId('venue-outcome')).toContainText('Open on the venue.', { timeout: 20_000 });
  // One signature asked; every send of the draft named one key.
  expect(signatures(wallet)).toBe(asked + 1);
  expect(new Set(door.of('prepare').map((c) => c.body.intent.clientOrderKey)).size).toBe(1);
  expect(door.of('submit')).toHaveLength(1);
  const after = await venueOpen(owner);
  expect(after).toHaveLength(before.length + 1);
  const mine = after.filter((o) => sameDecimal(o.price, price));
  expect(mine, 'one venue order for the double press').toHaveLength(1);
  await page.locator('[role=tab]', { hasText: 'Open orders' }).click();
  await expect(page.getByTestId('venue-bottom').locator('tr', { hasText: Number(price).toLocaleString('en-US') })).toHaveCount(1);
  // The connection retries #1's draft: the same signed submit, sent again. The venue answers with the order it holds.
  const client = await api(s.account);
  const again = await client.post('/api/v1/venue/submit', firstSubmit);
  expect(again.status, JSON.stringify(again.body).slice(0, 300)).toBe(200);
  expect(again.body.outcome).toMatchObject({ definite: true, accepted: true });
  expect(again.body.outcome.order.venueOrderId).toBe(first.venueOrderId);
  // So does preparing the same draft again: the stored, signed action and its first answer, nothing new to sign.
  const prepared = await client.post('/api/v1/venue/prepare', door.of('prepare')[0].body);
  expect(prepared.status, JSON.stringify(prepared.body).slice(0, 300)).toBe(200);
  expect(prepared.body).toMatchObject({ reused: true, signed: true });
  expect(prepared.body.lastOutcome).toMatchObject({ definite: true, accepted: true });
  expect(await venueOpen(owner)).toHaveLength(after.length);
  expect(signatures(wallet)).toBe(asked + 1);
});

test(`${J} #3 loses the answer after pressing Confirm: the desk says it is checking, looks the order up on the venue by client id, finds it, and offers no second placement`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const s = state();
  const wallet = await openVenueDesk(page, s.account, DESK, s.walletKey);
  const owner = ownerOf(s);
  const door = doorCalls(page);
  const before = await venueOpen(owner);
  // The order reaches the door and the venue; its answer never reaches the browser. The look-up is held for a moment
  // so the checking state can be read before the venue's answer arrives.
  await page.route('**/api/v1/venue/submit', async (route) => {
    await route.fetch();
    await route.abort('connectionreset');
  });
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route('**/api/v1/venue/orders/by-client-id**', async (route) => {
    await held;
    await route.continue();
  });
  const price = await awayBid(88);
  await reviewLimitBuy(page, price);
  const asked = signatures(wallet);
  await page.getByRole('button', { name: 'Confirm buy' }).click();
  await continueInWallet(page);
  const pending = page.getByTestId('venue-pending');
  await expect(pending).toContainText('Checking your earlier order with the venue');
  const cloid = await pending.locator('[data-pending]').getAttribute('data-pending');
  await expect(pending).toContainText(`by its client id ${cloid}`);
  // While it checks, no second placement is offered: the ticket's Buy is off and says why, and nothing is sent again.
  await expect(page.getByRole('button', { name: 'Buy BTC' })).toBeDisabled();
  await expect(pending).toContainText('New orders wait until the venue has answered about this order.');
  await expect(pending.getByRole('button', { name: 'Send the same order again' })).toHaveCount(0);
  release();
  // Found on the venue by its client id.
  await expect(page.getByTestId('venue-pending-found')).toHaveText(
    `Checked with the venue: your order ${cloid} is Open. Nothing was sent again.`,
    { timeout: 20_000 },
  );
  await expect(pending).toHaveCount(0);
  await page.unrouteAll({ behavior: 'wait' });
  expect(door.of('submit')).toHaveLength(1);
  expect(door.of('prepare')).toHaveLength(1);
  expect(signatures(wallet)).toBe(asked + 1);
  const placed = await venueByClientId(owner, cloid);
  expect(placed).toMatchObject({ status: 'open', symbol: SYMBOL });
  expect(sameDecimal(placed.price, price)).toBe(true);
  expect(await venueOpen(owner)).toHaveLength(before.length + 1);
  // The draft was let go once the venue named the order: the ticket is free for a new order.
  await expect(page.getByRole('button', { name: 'Buy BTC' })).toBeEnabled();
  expect(await page.evaluate((o) => sessionStorage.getItem(`if.venue.pending.${o}`), owner)).toBe('[]');
});

test(`${J} #4 reloads the page while an answer is still unknown, then tries a new order: new orders wait until the venue has answered, in words`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const s = state();
  const wallet = await openVenueDesk(page, s.account, DESK, s.walletKey);
  const owner = ownerOf(s);
  const before = await venueOpen(owner);
  // The signed order is lost on the way (the connection drops before it reaches us), so no one has answered it: the venue
  // holds nothing under its client id, and the desk's own look-up says so.
  const sent = [];
  await page.route('**/api/v1/venue/submit', async (route) => {
    sent.push(route.request().postDataJSON());
    await route.abort('connectionreset');
  });
  const price = await awayBid(87);
  await reviewLimitBuy(page, price);
  const asked = signatures(wallet);
  await page.getByRole('button', { name: 'Confirm buy' }).click();
  await continueInWallet(page);
  const pending = page.getByTestId('venue-pending');
  await expect(pending).toContainText('Checking your earlier order with the venue');
  const cloid = await pending.locator('[data-pending]').getAttribute('data-pending');
  expect(signatures(wallet)).toBe(asked + 1);
  expect(sent).toHaveLength(1);
  await page.unrouteAll({ behavior: 'wait' });
  expect(await venueByClientId(owner, cloid)).toBeNull();
  await page.reload();
  await expect(page.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
  // The reloaded desk still knows the order has no answer: the venue, asked by client id, holds none yet, and the desk
  // says new orders wait.
  const row = pending.locator(`[data-pending="${cloid}"]`);
  await expect(row).toContainText(`The venue has no order under client id ${cloid} so far.`, { timeout: 20_000 });
  await expect(pending).toContainText('New orders wait until the venue has answered about this order.');
  // A new order is typed: it waits. Buy is off, and nothing is prepared or signed.
  const door = doorCalls(page);
  await typeLimitBuy(page, await awayBid(86), AMOUNT);
  await expect(page.getByRole('button', { name: 'Buy BTC' })).toBeDisabled();
  await page.getByRole('button', { name: 'Buy BTC' }).click({ force: true });
  await expect(reviewSheet(page)).toHaveCount(0);
  expect(door.of('prepare')).toHaveLength(0);
  expect(signatures(wallet)).toBe(asked + 1);
  expect(await venueOpen(owner)).toEqual(before);
  // The person sends the same order again: the same signed bytes under the same key, with no second signature. The venue
  // answers, the desk names the order, and new orders may go again.
  await row.getByRole('button', { name: 'Send the same order again' }).click();
  await expect(page.getByTestId('venue-pending-found')).toHaveText(
    `Checked with the venue: your order ${cloid} is Open. Nothing was sent again.`,
    { timeout: 20_000 },
  );
  expect(signatures(wallet)).toBe(asked + 1);
  expect(door.of('submit')).toHaveLength(1);
  expect(door.of('submit')[0].body.actionKey).toBe(sent[0].actionKey);
  expect(door.of('submit')[0].body.signature).toEqual(sent[0].signature);
  await expect(page.getByRole('button', { name: 'Buy BTC' })).toBeEnabled();
  // One venue order for that draft, and none for the one that waited.
  const after = await venueOpen(owner);
  expect(after).toHaveLength(before.length + 1);
  expect(after.filter((o) => o.venueClientOrderId === cloid)).toHaveLength(1);
  expect(after.filter((o) => sameDecimal(o.price, price))).toHaveLength(1);
});

test(`${J} #5 sends the same client id with a different price: refused with a typed reason before signing; the first order is untouched`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const s = state();
  const owner = ownerOf(s);
  // A book this step owns (as #7's): a fresh TEST market no other file trades, so its empty book makes both buys rest.
  const market = await freshListedMarket('C');
  // Our door lists a market it has just been told of once it re-reads the venue's list: wait for that once, then act once.
  const client = await api(s.account);
  await expect
    .poll(async () => (await client.get('/api/v1/venue/markets')).body?.value?.some((m) => m.symbol === market.symbol), { timeout: 30_000 })
    .toBe(true);
  const wallet = await openVenueDesk(page, s.account, `/trade/spot/${market.symbol}`, s.walletKey);
  const door = doorCalls(page);
  const ledgerBefore = await ledgerView(s.account);
  const amount = '1';
  await page.locator('[role=tab]', { hasText: /^Limit$/ }).click();
  const form = page.locator('form[data-testid="dk-form"][data-side="buy"]');
  const amountBox = form.getByRole('textbox', { name: 'Amount', exact: true });
  const confirm = page.getByRole('button', { name: 'Confirm buy', exact: true });
  /** Types a limit buy at `price` and opens its review once the venue's preview of it answers. */
  const review = async (price) => {
    const answer = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/v1/venue/preview' &&
        r.request().method() === 'POST' &&
        r.request().postDataJSON()?.intent?.price === price,
    );
    await form.getByRole('textbox', { name: 'Price', exact: true }).fill(price);
    await amountBox.fill(amount);
    const res = await answer;
    expect(res.status(), (await res.text()).slice(0, 300)).toBe(200);
    await page.getByRole('button', { name: `Buy ${market.base}`, exact: true }).click();
    const sheet = reviewSheet(page);
    await expect(sheet).toBeVisible();
    return await sheet.getByTestId('client-order-id').getAttribute('data-order-key');
  };
  // The person names the order themselves, in the ticket's client order id field (cex-spot-order-entry-023).
  const ownId = `js2-${randomBytes(4).toString('hex')}`;
  await form.getByRole('button', { name: /^More order options/ }).click();
  const ownField = form.getByRole('textbox', { name: 'Your client order id (optional)', exact: true });
  await ownField.fill(ownId);
  // The first order under that id: placed, signed once, open on the venue.
  const price = '10';
  const id = await review(price);
  expect(id.endsWith(`own-${ownId}`), `${id} is the key of the id the person typed`).toBe(true);
  const prepareAnswer = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/v1/venue/prepare' && r.request().method() === 'POST',
  );
  await confirm.click();
  await continueInWallet(page);
  const prepared = (await (await prepareAnswer).json()).prepared;
  const outcome = page.getByTestId('venue-bottom').getByTestId('venue-outcome');
  await expect(outcome).toContainText('Open on the venue.', { timeout: 20_000 });
  const asked = signatures(wallet);
  const before = await venueByClientId(owner, prepared.venueClientOrderId);
  expect(before).toMatchObject({ status: 'open', symbol: market.symbol, side: 'buy' });
  expect(sameDecimal(before.price, price)).toBe(true);
  const open = await venueOpen(owner);
  // The same client id with a different price.
  const other = '9';
  await expect(ownField).toHaveValue(ownId);
  const refusedAnswer = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/v1/venue/prepare' && r.request().method() === 'POST',
  );
  expect(await review(other)).toBe(id);
  await confirm.click();
  const refused = await refusedAnswer;
  // Refused at prepare, so there is nothing to sign: a typed reason, no typed data, and no wallet sheet.
  expect(refused.status()).toBe(409);
  const body = await refused.json();
  expect(body.intafacedCode).toBe('idempotency.conflict');
  expect(body.prepared).toBeUndefined();
  expect(door.of('prepare').at(-1).body.intent).toMatchObject({ clientOrderKey: id, price: other });
  await expect(outcome).toHaveText(
    'Refused before your wallet was asked: this client order id was already used for a different order. That order is untouched; nothing was signed or sent.',
    { timeout: 20_000 },
  );
  await expect(outcome).toHaveAttribute('data-code', 'idempotency.conflict');
  await expect(page.getByRole('dialog', { name: 'Check before you sign', exact: true })).toHaveCount(0);
  await stepPicture();
  expect(signatures(wallet)).toBe(asked);
  expect(door.of('submit')).toHaveLength(1);
  // The first order is untouched on the venue, and nothing new rests.
  const after = await venueByClientId(owner, prepared.venueClientOrderId);
  expect(after).toEqual(before);
  const now = await venueOpen(owner);
  expect(now).toEqual(open);
  expect(now.filter((o) => o.symbol === market.symbol)).toHaveLength(1);
  // The ledger posts nothing.
  expect(await ledgerView(s.account)).toEqual(ledgerBefore);
});

test(`${J} #6 types an order bigger than the venue's free balance: refused in words before Confirm, no raw code; nothing signed`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  const s = state();
  const wallet = await openVenueDesk(page, s.account, DESK, s.walletKey);
  const owner = ownerOf(s);
  const open = await venueOpen(owner);
  const door = doorCalls(page);
  const asked = signatures(wallet);
  const free = (await venueBalance(owner, 'USDC')).free;
  // One whole TEST BTC at 90% of the bid locks far more than the account has free.
  const price = await awayBid(90);
  expect(toUnits(price) > toUnits(free)).toBe(true);
  const { form, preview } = await typeLimitBuy(page, price, '1');
  expect(preview.status()).toBe(200);
  const lock = (await preview.json()).value.lock;
  const short = form.getByTestId('venue-ticket-short');
  await expect(short).toHaveText(
    `Not enough USDC free on your venue account: this order locks ${Number(lock.amount).toLocaleString('en-US', { maximumFractionDigits: 8 })} USDC and ${Number(free).toLocaleString('en-US', { maximumFractionDigits: 8 })} USDC is free.`,
  );
  await expect(page.getByRole('button', { name: 'Buy BTC' })).toBeDisabled();
  await expect(form).not.toContainText(/[a-z_]+\.[a-z_]+/); // no raw code
  await page.getByRole('button', { name: 'Buy BTC' }).click({ force: true });
  await expect(reviewSheet(page)).toHaveCount(0);
  expect(door.of('prepare')).toHaveLength(0);
  expect(door.of('submit')).toHaveLength(0);
  expect(signatures(wallet)).toBe(asked);
  expect(await venueOpen(owner)).toEqual(open);
});

test(`${J} #7 the numbers change between Review and Confirm: the new numbers show and the person is asked again before anything is sent`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const s = state();
  const owner = ownerOf(s);
  // A book this step owns: a fresh TEST market no other file trades, so nothing another journey left resting on a shared
  // market (a buy above the venue maker's bid, or this person's own buy from an earlier attempt) can meet the second
  // trader's sell before Confirm (#8546: on BTC-USDC after J-agents-21 and J-bank-13, the sell filled at once and the
  // review saw nothing change). Its book is empty, so a limit buy at 10 rests as a maker.
  const market = await freshListedMarket('R');
  const wallet = await openVenueDesk(page, s.account, `/trade/spot/${market.symbol}`, s.walletKey);
  const open = await venueOpen(owner);
  const price = '10';
  const amount = '1';
  expect((await testVenue('/book', { symbol: market.symbol, depth: 5 })).body.value).toMatchObject({ bids: [], asks: [] });
  await page.locator('[role=tab]', { hasText: /^Limit$/ }).click();
  const form = page.locator('form[data-testid="dk-form"][data-side="buy"]');
  await form.getByRole('textbox', { name: 'Price' }).fill(price);
  // A market listed a moment ago may not be in our door's market list yet: it re-reads the venue's list on a miss, at
  // most every few seconds (user-venue-door.ts MARKET_MISS_REREAD_MS), so the preview is asked again until it answers.
  const amountBox = form.getByRole('textbox', { name: 'Amount' });
  const door = doorCalls(page);
  await expect(async () => {
    await amountBox.fill('');
    const answer = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/venue/preview' && r.request().method() === 'POST');
    await amountBox.fill(amount);
    const res = await answer;
    expect(res.status(), (await res.text()).slice(0, 300)).toBe(200);
  }).toPass({ timeout: 30_000, intervals: [2_000] });
  await page.getByRole('button', { name: `Buy ${market.base}` }).click();
  const review = reviewSheet(page);
  await expect(review).toBeVisible();
  await expect.poll(async () => await review.getByTestId('client-order-id').getAttribute('data-order-key')).toMatch(/^\S+$/);
  await expect(review.locator('dt', { hasText: 'Fee role' }).locator('xpath=..')).toContainText('Maker');
  // After the review opened, another TEST trader offers at that price on the venue, so this buy would now take it.
  const seller = `${J}-7-${market.symbol}-${owner.slice(2, 10)}`;
  const sellerOwner = otherTraderKey(seller).address.toLowerCase();
  await testVenue('/test/deposit', {
    account: await venueAccount(sellerOwner),
    asset: market.base,
    amount,
    depositRef: `seed:${seller}:${market.base}`,
  });
  const offerKey = `order:${seller}:js2-7-ask`;
  const offer = await otherTraderRun(seller, {
    kind: 'place_order',
    symbol: market.symbol,
    side: 'sell',
    type: 'limit',
    amount,
    price,
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: offerKey,
    builderFee: null,
  });
  expect(offer.definite && offer.accepted, JSON.stringify(offer)).toBe(true);
  try {
    // The sell really rests at the order's price before Confirm: the seller's own open order, unfilled, and the venue's
    // book holding it as the only ask, with no bid.
    const resting = (await venueRecord(sellerOwner, '/open-orders')).value.filter((o) => o.symbol === market.symbol);
    expect(resting, JSON.stringify(resting)).toHaveLength(1);
    expect(resting[0]).toMatchObject({ side: 'sell', status: 'open' });
    expect(sameDecimal(resting[0].price, price) && sameDecimal(resting[0].remaining, amount)).toBe(true);
    const book = (await testVenue('/book', { symbol: market.symbol, depth: 5 })).body.value;
    expect(book.bids, JSON.stringify(book)).toEqual([]);
    expect(
      book.asks.map((l) => [toUnits(l.price), toUnits(l.amount)]),
      JSON.stringify(book),
    ).toEqual([[toUnits(price), toUnits(amount)]]);
    const asked = signatures(wallet);
    const reviewed = door.of('preview').at(-1);
    const reviewedCount = door.of('preview').length;
    await review.getByRole('button', { name: 'Confirm buy' }).click();
    // The new numbers show, and the person is asked again: nothing is prepared, signed or sent.
    await expect(review.getByTestId('venue-review-moved')).toHaveText(
      'The venue’s numbers for this order changed since you reviewed it. Nothing was sent: check the new numbers and confirm again.',
    );
    await expect(review.locator('dt', { hasText: 'Fee role' }).locator('xpath=..')).toContainText('Taker');
    await expect(review.getByRole('button', { name: 'Confirm buy' })).toBeVisible();
    // Confirm asked the venue again, for the same reviewed draft (the same client order key).
    const previews = door.of('preview');
    expect(previews.length).toBeGreaterThan(reviewedCount);
    const shown = previews.at(-1);
    expect(shown.body.intent.clientOrderKey).toBe(reviewed.body.intent.clientOrderKey);
    expect(door.of('prepare')).toHaveLength(0);
    expect(door.of('submit')).toHaveLength(0);
    expect(signatures(wallet)).toBe(asked);
    await review.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(review).toHaveCount(0);
    expect(door.of('prepare')).toHaveLength(0);
    expect(await venueOpen(owner)).toEqual(open);
  } finally {
    await otherTraderRun(seller, { kind: 'cancel_order', symbol: market.symbol, clientOrderKey: offerKey });
  }
});

// ── #8: a halted market, by the venue or by our operators ──────────────────────────────────────────────────────────

/** Two operators change one venue market's listing through svc-trade's own two-person door (setup for #8). */
const operatorsWrite = (symbol, action, procedure, fields, expectedVersion) =>
  venueListingWrite(J, symbol, action, procedure, fields, expectedVersion);

/** A fresh TEST spot market on the TEST venue, listed by two operators and open: no other file trades it. */
const freshListedMarket = (tag) => ownSpotMarket(J, 'JS2', tag);

/** Another venue desk in the same signed-in page, its TEST wallet already installed (a page takes it once). */
async function deskAgain(page, wallet, path) {
  await page.goto(path);
  await expect(page.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
  const address = page.getByTestId('venue-wallet-address');
  await connectWhenAsked(page, address);
  await expect(address).toHaveText(wallet.address);
}

/** On the desk for `symbol`: a TEST limit buy at 10 placed and signed, resting on the venue; returns its venue record. */
async function restingBuy(page, wallet, owner, symbol, base) {
  await page.locator('[role=tab]', { hasText: /^Limit$/ }).click();
  const form = page.locator('form[data-testid="dk-form"][data-side="buy"]');
  await form.getByRole('textbox', { name: 'Price' }).fill('10');
  // A market listed a moment ago may not be in our door's market list yet: it re-reads the venue's list on a miss, at
  // most every few seconds (user-venue-door.ts MARKET_MISS_REREAD_MS), so the preview is asked again until it answers.
  const amount = form.getByRole('textbox', { name: 'Amount' });
  await expect(async () => {
    await amount.fill('');
    const answer = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/venue/preview' && r.request().method() === 'POST');
    await amount.fill('1');
    const res = await answer;
    expect(res.status(), (await res.text()).slice(0, 300)).toBe(200);
  }).toPass({ timeout: 30_000, intervals: [2_000] });
  await page.getByRole('button', { name: `Buy ${base}` }).click();
  await expect(reviewSheet(page)).toBeVisible();
  await page.getByRole('button', { name: 'Confirm buy' }).click();
  await continueInWallet(page);
  await expect(page.getByTestId('venue-bottom').getByTestId('venue-outcome')).toContainText('Open on the venue.', { timeout: 20_000 });
  const mine = (await venueOpen(owner)).filter((o) => o.symbol === symbol);
  expect(mine).toHaveLength(1);
  return mine[0];
}

/** A new order on the halted market: refused before Confirm, naming who halted it; nothing prepared, signed or resting. */
async function refusedNaming(page, wallet, owner, symbol, base, who) {
  const door = doorCalls(page);
  const asked = signatures(wallet);
  const open = await venueOpen(owner);
  const form = page.locator('form[data-testid="dk-form"][data-side="buy"]');
  await form.getByRole('textbox', { name: 'Price' }).fill('11');
  await form.getByRole('textbox', { name: 'Amount' }).fill('1');
  const refusal = form.getByTestId('venue-ticket-refused');
  await expect(refusal).toHaveText(who, { timeout: 20_000 });
  await expect(form).not.toContainText(/[a-z_]+\.[a-z_]+_[a-z_]+/); // no raw code
  await expect(page.getByRole('button', { name: `Buy ${base}` })).toBeDisabled();
  await page.getByRole('button', { name: `Buy ${base}` }).click({ force: true });
  await expect(reviewSheet(page)).toHaveCount(0);
  expect(door.of('prepare')).toHaveLength(0);
  expect(signatures(wallet)).toBe(asked);
  expect(await venueOpen(owner)).toEqual(open);
}

/** Cancel on the earlier order still works on the halted market: cancelled on the venue once, its lock released. */
async function cancelStillWorks(page, owner, earlier) {
  const usedBefore = toUnits((await venueBalance(owner, 'USDC')).locked);
  await page.locator('[role=tab]', { hasText: 'Open orders' }).click();
  const row = page.getByTestId('venue-bottom').locator('tr', { hasText: earlier.symbol }).filter({ hasText: 'Open' });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: /Cancel/ }).click();
  await confirmDrop(page);
  await continueInWallet(page);
  await expect(page.getByTestId('venue-bottom').getByTestId('venue-outcome')).toContainText('Cancelled on the venue', { timeout: 20_000 });
  await expect.poll(async () => (await venueByClientId(owner, earlier.venueClientOrderId))?.status, { timeout: 15_000 }).toBe('canceled');
  await expect.poll(async () => (await venueOpen(owner)).filter((o) => o.symbol === earlier.symbol), { timeout: 15_000 }).toHaveLength(0);
  expect(usedBefore - toUnits((await venueBalance(owner, 'USDC')).locked)).toBe(toUnits(earlier.locked));
}

test(`${J} #8 places a TEST order on a market the venue or our operator has halted: refused naming who halted it, nothing rests; Cancel on an earlier order still works`, async ({
  page,
}) => {
  test.setTimeout(480_000);
  const s = state();
  const owner = ownerOf(s);
  const { displayName } = await venueInfo();

  // Halted by the venue.
  const byVenue = await freshListedMarket('V');
  const wallet = await openVenueDesk(page, s.account, `/trade/spot/${byVenue.symbol}`, s.walletKey);
  const earlierV = await restingBuy(page, wallet, owner, byVenue.symbol, byVenue.base);
  expect((await testVenue('/test/market-status', { symbol: byVenue.symbol, status: 'halted' })).status).toBe(200);
  try {
    await page.reload();
    await expect(page.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
    await refusedNaming(
      page,
      wallet,
      owner,
      byVenue.symbol,
      byVenue.base,
      `This order can’t be placed: ${byVenue.symbol} is halted on ${displayName}.`,
    );
    // A halt leaves the earlier order resting until a cancel ends it, once.
    expect((await venueByClientId(owner, earlierV.venueClientOrderId)).status).toBe('open');
    await cancelStillWorks(page, owner, earlierV);
  } finally {
    await testVenue('/test/market-status', { symbol: byVenue.symbol, status: 'trading' });
  }

  // Halted by our operators: two of them stop routing new orders to the market.
  const byUs = await freshListedMarket('O');
  await deskAgain(page, wallet, `/trade/spot/${byUs.symbol}`);
  const earlierO = await restingBuy(page, wallet, owner, byUs.symbol, byUs.base);
  await operatorsWrite(byUs.symbol, 'trade.venue_routing_set', 'routingSet', { routing: 'stop' }, '1');
  await page.reload();
  await expect(page.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
  await refusedNaming(
    page,
    wallet,
    owner,
    byUs.symbol,
    byUs.base,
    `This order can’t be placed: INTAFACED stopped routing new orders to ${byUs.symbol}.`,
  );
  expect((await venueByClientId(owner, earlierO.venueClientOrderId)).status).toBe('open');
  await cancelStillWorks(page, owner, earlierO);
});

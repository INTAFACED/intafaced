// World: restart, freeze, gates
import { randomUUID } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { api, fromUnits, fund, journeyState, restartService, tool, toUnits } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { PASSKEY_ORIGIN } from './identity-factors.mjs';
import { agePast } from './test-age.mjs';
import {
  METHOD,
  RETIRING_METHOD,
  SLOW_METHOD,
  SLOW_WINDOW_SECONDS,
  TEST_IBAN,
  browserHoldsPasskey,
  confirmEmail,
  p2p,
  readyTaker,
  refusalCode,
  restorePasskey,
  registerRetiringMethod,
  sweepP2p,
  registerSlowMethod,
  retireRetiringMethod,
  holderOf,
  testInstrument,
  testPasskey,
  unconfirmedAccount,
} from './p2p.mjs';

/**
 * The seller's escrow pot for one trade as svc-ledger itself books it (`user:<seller>`, kind `escrow`, purpose
 * `trade:<tradeId>`), read by the stack's founder A as a treasury operator. Null when the ledger has no such account.
 * Kept in this file, not the shared P2P helpers, since only this journey reads it.
 */
let ledgerOperators;
async function ledgerTradeEscrow(sellerId, asset, tradeId) {
  if (!ledgerOperators) {
    const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
    const ctx = await gates.makeContext({ log: () => {} });
    ledgerOperators = { ctx, pair: await gates.approverSessions(ctx) };
  }
  const { ctx, pair } = ledgerOperators;
  const prefix = `user:${sellerId}`;
  const res = await fetch(`${ctx.url('ledger')}/operator/accounts?prefix=${encodeURIComponent(prefix)}`, {
    headers: { authorization: `Bearer ${await pair.a.treasuryToken()}` },
  });
  const text = await res.text();
  if (res.status !== 200) throw new Error(`ledger accounts under ${prefix} refused (${res.status}): ${text.slice(0, 300)}`);
  const page = JSON.parse(text);
  if (page.nextCursor !== null) throw new Error(`more than one page of ledger accounts under ${prefix}`);
  return page.accounts.find((row) => row.kind === 'escrow' && row.assetId === asset && row.purpose === `trade:${tradeId}`) ?? null;
}

// J-p2p-01, in the running app (docs/roadmap/journeys.json): I buy crypto from an ad, pay the seller outside, and
// receive the coins. One test per step, titled "J-p2p-01 #<n>", run in order on one verified TEST buyer. The other side
// is a verified TEST seller with a TEST USDT sell ad paid by the stack's TEST bank transfer (`local-test-gates.mjs
// p2p`). Fiat never moves; the coins move through the ledger's escrow. No risk notice gates a take (owner decision
// 2026-10-27, until launch prep).
const J = 'J-p2p-01';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const AD = { price: '0.92', min: '10', max: '50', total: '200' };
/** What the app calls METHOD: the label the stack registers it under. */
const METHOD_NAME = 'TEST bank transfer';

test.describe.configure({ mode: 'default' });

test.beforeAll(() => {
  tool('local-test-gates.mjs', 'p2p');
});

function journey() {
  const state = run.read();
  if (!state.buyer) throw new Error(`${J} #1 made no account, so this step has no one to act as`);
  return state;
}

/** Keeps how far the seller's TEST passkey counter went, as each confirmation signs, for the steps after. */
const keepSellerPasskey = (saved) => run.write({ sellerPasskey: saved });

/** The seller's user id, as the ad itself names its maker. */
const sellerId = async (client, offerId) => (await client.query('offers.get', { offerId })).makerId;

const eligibility = (page) => page.getByRole('region', { name: 'Before you trade' });
/** Trading access, as a trader reaches it: the board's Verification row, then its link. */
async function openTradingAccess(page) {
  await page.goto('/p2p');
  await page.getByTestId('p2p-verification').click();
  await page.getByRole('dialog').getByRole('link', { name: 'Trading access', exact: true }).click();
  await expect(page).toHaveURL(/\/p2p\/access$/);
}
const check = (page, id) => eligibility(page).locator(`li[data-check="${id}"]`);

test('J-p2p-01 #1 the P2P hub opens from More, lists every requirement, and a take without a confirmed email is refused', async ({
  page,
}) => {
  test.setTimeout(240_000);
  // The seller: verified, TEST USDT, a TEST bank account, a sell ad, and one completed order with someone else, so the
  // ad shows a real record (#3).
  const seller = await signUp(page, 'p2p01s');
  await verify(page, seller);
  expect(fund(seller.email, 'USDT', '500').tx).toBeTruthy();
  const sellerSession = await api(seller);
  // The seller confirms releases with a TEST passkey, as the person does (P-trade-orders-07).
  const sellerPasskey = await testPasskey(sellerSession);
  const s = p2p(sellerSession, sellerPasskey);
  await testInstrument(s, seller);
  const offer = await s.mutate('offers.create', {
    side: 'sell',
    asset: 'USDT',
    fiatCurrency: 'EUR',
    priceType: 'fixed',
    price: AD.price,
    minAmount: AD.min,
    maxAmount: AD.max,
    totalAmount: AD.total,
    methods: [METHOD],
    terms: 'TEST terms: pay from an account in your own name; no third-party payments.',
    idempotencyKey: `${J}:offer:${seller.handle}`,
  });
  const earlier = await signUp(page, 'p2p01e');
  await verify(page, earlier);
  const e = await readyTaker(await api(earlier), earlier);
  const first = await e.mutate('trades.take', { offerId: offer.id, tradeId: randomUUID(), amount: AD.min, method: METHOD });
  await e.mutate('trades.markFiatSent', { tradeId: first.id });
  expect((await s.mutate('trades.confirmReceived', { tradeId: first.id })).status).toBe('released');

  // The buyer: verified, with the email address never confirmed.
  const buyer = await unconfirmedAccount('p2p01b');
  await signIn(page, buyer);
  await verify(page, buyer);
  run.reset({ seller, buyer, offerId: offer.id, sellerPasskey: sellerPasskey.saved() });

  await signIn(page, buyer);
  await page.goto('/more');
  await page
    .getByRole('link', { name: /Person-to-person/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/p2p$/);
  // The board shows one Verification row; its sheet leads to Trading access, with every room and requirement.
  await page.getByTestId('p2p-verification').click();
  await page.getByRole('dialog').getByRole('link', { name: 'Trading access', exact: true }).click();
  await expect(page).toHaveURL(/\/p2p\/access$/);
  // Every room by a real path.
  const rooms = page.getByRole('navigation', { name: 'P2P rooms' });
  for (const [name, href] of [
    ['Offers', '/p2p'],
    ['Your orders', '/uc/order'],
    ['Your offers', '/uc/ad'],
    ['Payment methods', '/p2p/methods'],
    ['Trading access', '/p2p/access'],
  ])
    await expect(rooms.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);

  // Each requirement, met or not, with the fix where the app has one.
  await expect(eligibility(page)).toContainText('Taking an ad is refused until every requirement below is met.');
  await expect(check(page, 'verification')).toHaveAttribute('data-state', 'met');
  await expect(check(page, 'verification')).toContainText('Verified at the full level.');
  await expect(check(page, 'contact')).toHaveAttribute('data-state', 'not_met');
  await expect(check(page, 'contact').getByRole('link', { name: 'Confirm your email' })).toHaveAttribute('href', '/uc/account');
  await expect(check(page, 'jurisdiction')).toHaveAttribute('data-state', 'met');
  await expect(check(page, 'deposit')).toHaveAttribute('data-state', 'met');
  await expect(check(page, 'deposit')).toContainText('Takers post no deposit.');
  // No risk notice is a requirement (owner decision 2026-10-27).
  await expect(check(page, 'risk')).toHaveCount(0);

  // Take refuses p2p.contact_required, and nothing was reserved.
  const b = p2p(await api(buyer));
  const before = (await b.query('offers.get', { offerId: offer.id })).remainingAmount;
  const refused = await b.raw.mutate('trades.take', { offerId: offer.id, tradeId: randomUUID(), amount: AD.min, method: METHOD });
  expect(refused.status).toBe(403);
  expect(refusalCode(refused)).toBe('p2p.contact_required');
  expect((await b.query('offers.get', { offerId: offer.id })).remainingAmount).toBe(before);

  // The fix link leads to the confirmation; once confirmed the check is met.
  await check(page, 'contact').getByRole('link', { name: 'Confirm your email' }).click();
  await expect(page).toHaveURL(/\/uc\/account$/);
  await expect(page.getByRole('region', { name: 'Verify your email address' })).toBeVisible();
  await confirmEmail(await api(buyer), buyer);
  await openTradingAccess(page);
  await expect(check(page, 'contact')).toHaveAttribute('data-state', 'met');
  await expect(check(page, 'contact')).toContainText('Your email address is confirmed.');
  await expect(check(page, 'risk')).toHaveCount(0);
  await expect(eligibility(page)).toContainText('You meet every requirement to take an ad.');
});

test('J-p2p-01 #2 the ad board shows each ad’s price, limits, method and maker, searches by coin, fiat, method and amount, sorts and pages every row once, and a floating ad with no reference says it needs a market feed', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const state = journey();
  const s = p2p(await api(state.seller));
  // Two more TEST ads from the same seller, dearer and cheaper with a higher minimum.
  const adInput = (key, extra) => ({
    side: 'sell',
    asset: 'USDT',
    fiatCurrency: 'EUR',
    priceType: 'fixed',
    minAmount: '10',
    maxAmount: '50',
    totalAmount: '60',
    methods: [METHOD],
    terms: 'TEST terms',
    idempotencyKey: `${J}:${key}:${state.seller.handle}`,
    ...extra,
  });
  const ad = (key, extra) => s.mutate('offers.create', adInput(key, extra));
  const dear = (await ad('dear', { price: '0.95' })).id;
  const cheap = (await ad('cheap', { price: '0.90', minAmount: '30' })).id;
  const first = state.offerId;

  const buyer = p2p(await api(state.buyer));
  const maker = await sellerId(buyer, first);
  // Every page of the seller's ads, one row at a time: each ad once, in the board's order.
  const walk = async (sort) => {
    const seen = [];
    let cursor = null;
    do {
      const pageOf = await buyer.query('offers.page', { makerId: maker, limit: 1, sort, ...(cursor ? { cursor } : {}) });
      seen.push(...pageOf.offers.map((offer) => offer.id));
      cursor = pageOf.nextCursor;
    } while (cursor && seen.length < 10);
    return seen;
  };
  expect(await walk('price_asc')).toEqual([cheap, first, dear]);
  expect(await walk('price_desc')).toEqual([dear, first, cheap]);

  await signIn(page, state.buyer);
  await page.goto(`/p2p?makerId=${maker}`);
  const rows = page.getByTestId('p2p-offer-row');
  const rowOf = (id) => page.locator(`[data-testid="p2p-offer-row"][data-offer-id="${id}"]`);
  const order = () => rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-offer-id')));
  await expect(rows).toHaveCount(3);
  expect(await order()).toEqual([cheap, first, dear]);
  // Each row: its price, its limits in the money paid (the ad's coin limits at its price), its method and its maker.
  const { handle } = await buyer.query('reputation.get', { userId: maker });
  expect(handle, 'the seller has no public handle for the board to name').toBeTruthy();
  const exact = (row, where) => row.getByTestId(where).locator('[data-exact-amount]');
  const shown = async (row, where, n = 0) => toUnits(await exact(row, where).nth(n).getAttribute('data-exact-amount'));
  for (const [id, price, min, max] of [
    [cheap, '0.90', '27', '45'],
    [first, AD.price, '9.2', '46'],
    [dear, '0.95', '9.5', '47.5'],
  ]) {
    const row = rowOf(id);
    await expect(exact(row, 'p2p-offer-limits')).not.toHaveCount(0);
    expect(await shown(row, 'p2p-offer-price')).toBe(toUnits(price));
    expect(await shown(row, 'p2p-offer-limits', 0)).toBe(toUnits(min));
    expect(await shown(row, 'p2p-offer-limits', 1)).toBe(toUnits(max));
    await expect(row.getByTestId('p2p-offer-methods')).toHaveText(METHOD_NAME);
    await expect(row.getByTestId('p2p-offer-trader')).toHaveText(`@${handle}`);
  }

  // Coin, fiat, method and a 20 EUR amount, dearest first: the cheap ad (30 USDT minimum) drops out. Each pick opens its
  // list and applies at once.
  const pick = (name) => page.getByTestId('pay-filters').getByRole('button', { name });
  const list = page.getByRole('dialog');
  const choose = async (name, choice) => {
    await pick(name).click();
    await list.getByRole('button', { name: choice, exact: true }).click();
    await expect(list).toHaveCount(0);
  };
  const askAmount = async () => {
    await pick(/^Amount in fiat/).click();
    await list.getByRole('textbox', { name: /^Amount in fiat/ }).fill('20');
    await list.getByRole('button', { name: 'Show offers', exact: true }).click();
  };
  await choose(/^Asset/, 'USDT');
  await askAmount();
  await expect(list).toContainText('Choose a fiat currency to search by amount.');
  await list.getByRole('button', { name: 'Close', exact: true }).click();
  await pick(/^Fiat/).click();
  await list.getByRole('button', { name: /^EUR · / }).click();
  await choose(/^Payment method/, METHOD_NAME);
  await askAmount();
  await expect(list).toHaveCount(0);
  await choose(/^Sort/, 'Price: highest first');
  await expect(rows).toHaveCount(2);
  expect(await order()).toEqual([dear, first]);
  await expect(page.getByText('Floating-price ads are left out of an amount search')).toBeVisible();

  // A floating ad posts only while a reference prices its pair (P-ads-merchant-03), and this stack, like production,
  // publishes none. With the stack's labelled TEST reference switched on, the seller lists one; then the reference stops.
  await restartService('p2p', { LOCAL_STACK_P2P_REFERENCE_FEED: 'on' });
  let floating;
  try {
    floating = (await s.mutate('offers.create', adInput('float-listed', { priceType: 'float', price: '1.01' }))).id;
    const priced = (await buyer.query('offers.page', { makerId: maker, limit: 10 })).offers.find((o) => o.id === floating);
    expect(toUnits(priced?.referencePrice ?? '0')).toBe(toUnits('0.92'));
  } finally {
    await restartService('p2p', { LOCAL_STACK_P2P_REFERENCE_FEED: null });
  }
  try {
    // With no reference, the ad stays listed, last, and the service says it has no reference price.
    expect(await walk('price_asc')).toEqual([cheap, first, dear, floating]);
    const listed = (await buyer.query('offers.page', { makerId: maker, limit: 10 })).offers.find((o) => o.id === floating);
    expect(listed).toMatchObject({ priceType: 'float', referencePrice: null });
    expect(toUnits(listed.price)).toBe(toUnits('1.01'));
    // The board says it needs a market feed, on that ad's row only.
    await page.goto(`/p2p?makerId=${maker}`);
    await expect(rows).toHaveCount(4);
    expect(await order()).toEqual([cheap, first, dear, floating]);
    await expect(rowOf(floating).getByTestId('p2p-offer-needs-feed')).toHaveText('Needs a market feed');
    await expect(page.getByTestId('p2p-offer-needs-feed')).toHaveCount(1);
    // Opened, the ad says why in full.
    await rowOf(floating).click();
    await expect(page.getByRole('region', { name: 'Current offer', exact: true }).getByTestId('p2p-offer-needs-feed')).toHaveText(
      'Needs a market feed: no EUR / USDT reference price is published, so this ad cannot be priced or taken.',
    );
  } finally {
    if (floating) await s.mutate('offers.close', { offerId: floating });
  }
  expect(await walk('price_asc')).toEqual([cheap, first, dear]);
});

test('J-p2p-01 #3 an ad shows the seller’s record and terms, and its requirements are met with no risk notice to accept', async ({
  page,
}) => {
  const state = journey();
  const b = p2p(await api(state.buyer));
  await signIn(page, state.buyer);
  await page.goto(`/p2p?offerId=${state.offerId}`);

  const take = page.getByTestId('take-offer');
  // The seller's record, recomputed by the service from their one completed order, and the ad's terms.
  const record = await b.query('reputation.get', { userId: (await b.query('offers.get', { offerId: state.offerId })).makerId });
  expect(record.completed).toBe(1);
  const current = page.getByRole('region', { name: 'Current offer' });
  // The release time is the service's average for that order, in the app's own rounding (whole seconds, minutes, or
  // hours and minutes), never a bare prefix.
  expect(Number.isInteger(record.avgReleaseSecs) && record.avgReleaseSecs >= 0).toBe(true);
  const secs = record.avgReleaseSecs;
  const releases =
    secs < 60
      ? `${secs} s`
      : secs < 3600
        ? `${Math.floor(secs / 60)} min`
        : `${Math.floor(secs / 3600)} h ${Math.floor((secs % 3600) / 60)} min`;
  await expect(current).toContainText(new RegExp(`Orders\\s*1\\s*Completion\\s*100(\\.00)?%\\s*Average release\\s*${releases}`));
  await expect(current).toContainText('TEST terms: pay from an account in your own name; no third-party payments.');

  // Every requirement met with no risk notice to read or accept (owner decision 2026-10-27): the take panel lists none,
  // the service says the buyer can take, and the old accept door is gone.
  await expect(take).toBeVisible();
  await expect(take.getByRole('region', { name: 'Before you trade' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Read the risk and fraud notice' })).toHaveCount(0);
  const eligible = await b.query('access.eligibility');
  expect(eligible.canTake).toBe(true);
  expect(eligible.checks.map((c) => c.id)).toEqual(['verification', 'contact', 'jurisdiction', 'deposit']);
  expect(eligible.checks.map((c) => c.state)).toEqual(['met', 'met', 'met', 'met']);
  // The fraud-safety guidance stays, read-only, one tap away in the offer: nothing to tick or accept.
  await take.getByText('Stay safe', { exact: true }).click();
  const safe = take.getByTestId('p2p-stay-safe');
  await expect(safe).toBeVisible();
  await expect(safe).toContainText('It is not the other side of your trade.');
  await expect(safe).toContainText('Never cancel an order after you paid.');
  await expect(safe.getByRole('button')).toHaveCount(0);
  await expect(safe.getByRole('checkbox')).toHaveCount(0);
  // The take panel lists only what is unmet, so it is empty here; Trading access shows each requirement as met.
  await openTradingAccess(page);
  await expect(eligibility(page)).toContainText('You meet every requirement to take an ad.');
  for (const id of ['verification', 'contact', 'jurisdiction', 'deposit'])
    await expect(check(page, id)).toHaveAttribute('data-state', 'met');
  await expect(eligibility(page).locator('li[data-state]:not([data-state="met"])')).toHaveCount(0);
});

test('J-p2p-01 #4 a fiat amount becomes a quote held with a countdown, and a quote past its window refuses by name', async ({ page }) => {
  test.setTimeout(300_000);
  const state = journey();
  // The buyer's TEST passkey, saved on the account here: it confirms the service-side take below, and the browser
  // holds the same one in #5.
  const session = await api(state.buyer);
  const key = await testPasskey(session);
  const b = p2p(session, key);
  // A quote held for the service's own window (the stack's TEST escrow window, 120 s), placed after it ends.
  const asked = Date.now();
  const held = await b.mutate('trades.lockQuote', {
    quoteId: randomUUID(),
    offerId: state.offerId,
    fiatAmount: '20',
    method: METHOD,
  });
  // 20 EUR at 0.92 is 21.739130434782608695… USDT, rounded down: never more fiat than asked.
  expect(held.amount).toBe('21.739130434782608695');
  expect(held.fiatAmount).toBe('20');
  // The frozen fee: the quote holds the published rate and the fee it makes on this amount (rounded up, as the ledger's
  // release recipe takes it), and asking for the same quote again returns the same fee, not a fresh one.
  const schedule = await b.query('fees.schedule');
  expect(held.feeBps).toBe(schedule.feeBps);
  const heldFee = (toUnits(held.amount) * BigInt(schedule.feeBps) + 9_999n) / 10_000n;
  expect(held.fee).toBe(fromUnits(heldFee));
  expect(held.netAmount).toBe(fromUnits(toUnits(held.amount) - heldFee));
  const again = await b.mutate('trades.lockQuote', { quoteId: held.quoteId, offerId: state.offerId, fiatAmount: '20', method: METHOD });
  expect({ feeBps: again.feeBps, fee: again.fee, netAmount: again.netAmount, expiresAt: again.expiresAt }).toEqual({
    feeBps: held.feeBps,
    fee: held.fee,
    netAmount: held.netAmount,
    expiresAt: held.expiresAt,
  });
  const percent = String(schedule.feeBps / 100);

  // The browser's clock only, so the dialog's own countdown can be moved past its quote's end below. Until then it runs
  // at the real pace.
  await page.clock.install();
  await signIn(page, state.buyer);
  await page.goto(`/p2p?offerId=${state.offerId}`);
  const take = page.getByTestId('take-offer');
  await take.getByTestId('take-fiat-amount').fill('20');
  await take.locator('select').selectOption(METHOD);
  await expect(take.getByLabel('Quantity in USDT')).toHaveValue('21.739130434782608695');
  const quote = take.getByTestId('take-quote');
  await expect(quote).toContainText('20 EUR');
  await expect(quote).toContainText('0.92 EUR / USDT');
  const feeRow = (where) =>
    where.locator('dl[data-testid="pay-details"] > div').filter({ has: page.locator('dt', { hasText: /^Service fee$/ }) });
  await expect(feeRow(quote).locator('dd')).toHaveText(`${held.fee} USDT (${percent}%)`);
  await take.getByTestId('take-review').click();
  const dialog = page.getByTestId('take-review-dialog');
  const countdown = dialog.getByTestId('take-quote-countdown');
  await expect(countdown).toContainText(/Price, fee and amounts held for 1:[45]\d/);
  await expect(feeRow(dialog.getByTestId('take-quote')).locator('dd')).toHaveText(`${held.fee} USDT (${percent}%)`);
  // Placing is the fresh confirmation (#5): offered while the quote holds.
  const passkey = dialog.getByRole('button', { name: 'Use a passkey' });
  await expect(passkey).toBeEnabled();

  // Past the window: the service refuses the held quote by name and reserves nothing; the dialog turns placing off.
  const before = (await b.query('offers.get', { offerId: state.offerId })).remainingAmount;
  // The held quote is aged past its end through svc-p2p's TEST age door, as waiting out its window would have: its made
  // and end times move back together, and no other quote or clock moves.
  const aged = await agePast('p2p', 'take_quote', held.quoteId, held.expiresAt);
  expect(aged).toMatchObject({ subject: 'take_quote', id: held.quoteId });
  expect(Date.parse(aged.expiresAt)).toBeLessThan(Date.now());
  const refused = await b.raw.mutate('trades.take', {
    offerId: state.offerId,
    tradeId: randomUUID(),
    amount: held.amount,
    method: METHOD,
    quoteId: held.quoteId,
  });
  expect(refused.status).toBe(409);
  expect(refusalCode(refused)).toBe('p2p.quote_expired');
  expect((await b.query('offers.get', { offerId: state.offerId })).remainingAmount).toBe(before);
  // The dialog's quote was locked after `held`, for the same window: the browser's clock goes past its end (no window is
  // longer than `held`'s as measured from before it was asked), and the countdown turns placing off by itself.
  await page.clock.fastForward(Date.parse(held.expiresAt) - asked + 1_000);
  await expect(countdown).toHaveAttribute('data-ended', 'true');
  await expect(countdown).toContainText('This quote ended at');
  await expect(passkey).toBeDisabled();
  // Back to the real time, which the renewed quote's window is counted from.
  await page.clock.setSystemTime(new Date());
  await dialog.getByTestId('take-quote-renew').click();
  await expect(countdown).toContainText(/held for 1:[45]\d/);
  await expect(passkey).toBeEnabled();
  run.write({ passkey: key.saved() });
});

test('J-p2p-01 #4 a pair limit, the ongoing-order cap and the daily verification allowance each refuse in plain words with the end time', async ({
  page,
}) => {
  test.setTimeout(300_000);
  // Its own seller and two buyers, so the 450 EUR order and the 20 open orders stay out of the main buyer's day. The
  // limits are the labelled TEST profile values: USDT/EUR orders of 0.5 to 500 EUR, 600 EUR a day for every
  // verification level, 20 ongoing orders.
  const seller = await signUp(page, 'p2p01l');
  await verify(page, seller);
  expect(fund(seller.email, 'USDT', '1200').tx).toBeTruthy();
  const s = p2p(await api(seller));
  await testInstrument(s, seller);
  const offer = await s.mutate('offers.create', {
    side: 'sell',
    asset: 'USDT',
    fiatCurrency: 'EUR',
    priceType: 'fixed',
    price: AD.price,
    minAmount: '1',
    maxAmount: '1000',
    totalAmount: '1200',
    methods: [METHOD],
    terms: 'TEST terms: pay from an account in your own name.',
    idempotencyKey: `${J}:limits-offer:${seller.handle}`,
  });
  const takeFiat = async (fiat) => {
    const take = page.getByTestId('take-offer');
    await take.getByTestId('take-fiat-amount').fill(fiat);
    await take.locator('select').selectOption(METHOD);
    return take.getByTestId('take-failure');
  };

  // Over the pair's bounds: refused while typing, with the bounds and no end time.
  const daily = await signUp(page, 'p2p01d');
  await verify(page, daily);
  const d = await readyTaker(await api(daily), daily);
  await signIn(page, daily);
  await page.goto(`/p2p?offerId=${offer.id}`);
  let failure = await takeFiat('600');
  await expect(failure).toHaveAttribute('data-kind', 'pairLimit');
  await expect(failure).toContainText('Each order on this pair is between 0.5 and 500 EUR. This limit has no end time');
  const overPair = await d.raw.mutate('trades.lockQuote', { quoteId: randomUUID(), offerId: offer.id, fiatAmount: '600', method: METHOD });
  expect(overPair.status).toBe(400);
  expect(refusalCode(overPair)).toBe('p2p.pair_limit_exceeded');
  expect(overPair.body.error.data.p2pLimit).toEqual({ until: null, min: '0.5', max: '500', currency: 'EUR' });

  // 449.88 EUR bought today; 200 EUR more passes the 600 EUR day: what is left, and the next UTC day it starts again.
  expect((await d.mutate('trades.take', { offerId: offer.id, tradeId: randomUUID(), amount: '489', method: METHOD })).status).toBe(
    'escrowed',
  );
  const overDay = await d.raw.query('trades.quote', { offerId: offer.id, fiatAmount: '200', method: METHOD });
  expect(refusalCode(overDay)).toBe('p2p.verification_daily_limit');
  // The allowance starts again at the next UTC midnight, as the service's own clock has it.
  const dayLimit = overDay.body.error.data.p2pLimit;
  expect(dayLimit).toEqual({ until: expect.stringMatching(/T00:00:00\.000Z$/), remaining: '150.12', currency: 'EUR' });
  expect(Date.parse(dayLimit.until) - Date.now()).toBeGreaterThan(0);
  expect(Date.parse(dayLimit.until) - Date.now()).toBeLessThanOrEqual(86_400_000);
  await page.reload();
  failure = await takeFiat('200');
  await expect(failure).toHaveAttribute('data-kind', 'verificationLimit');
  await expect(failure).toContainText('150.12 EUR is left today, and the allowance starts again at');
  await expect(failure.getByRole('link', { name: 'Raise your verification level' })).toHaveAttribute('href', '/verification');

  // Twenty ongoing orders: the next is refused with each of them linked and the soonest deadline.
  const busy = await signUp(page, 'p2p01c');
  await verify(page, busy);
  const c = await readyTaker(await api(busy), busy);
  const open = [];
  for (let i = 0; i < 20; i++) {
    open.push((await c.mutate('trades.take', { offerId: offer.id, tradeId: randomUUID(), amount: '1', method: METHOD })).id);
  }
  const before = (await c.query('offers.get', { offerId: offer.id })).remainingAmount;
  const capped = await c.raw.mutate('trades.take', { offerId: offer.id, tradeId: randomUUID(), amount: '1', method: METHOD });
  expect(capped.status).toBe(409);
  expect(refusalCode(capped)).toBe('p2p.active_order_cap');
  const limit = capped.body.error.data.p2pLimit;
  expect(limit.cap).toBe('20');
  expect([...limit.openTradeIds].sort()).toEqual([...open].sort());
  expect(Date.parse(limit.until)).toBeGreaterThan(Date.now());
  expect((await c.query('offers.get', { offerId: offer.id })).remainingAmount).toBe(before);
  await signIn(page, busy);
  await page.goto(`/p2p?offerId=${offer.id}`);
  failure = await takeFiat('5');
  await expect(failure).toHaveAttribute('data-kind', 'orderCap');
  await expect(failure).toContainText('You already have 20 ongoing orders, the most you can hold at once.');
  await expect(failure).toContainText('The soonest of them reaches its deadline at');
  await expect(failure.getByTestId('take-open-order')).toHaveCount(20);
  await expect(failure.getByTestId('take-open-order').first()).toHaveAttribute('href', /^\/p2p\/orders\/[0-9a-f-]{36}$/);
});

test('J-p2p-01 #4 a payment method retired while the ad is open refuses in plain words with the reason and no end time', async ({
  page,
}) => {
  test.setTimeout(240_000);
  // Its own seller and buyer, and a second TEST method the founder pair retires; the shared TEST bank transfer stays.
  await registerRetiringMethod();
  const seller = await signUp(page, 'p2p01r');
  await verify(page, seller);
  expect(fund(seller.email, 'USDT', '100').tx).toBeTruthy();
  const s = p2p(await api(seller));
  await testInstrument(s, seller);
  await s.mutate('instruments.create', {
    instrumentId: randomUUID(),
    methodId: RETIRING_METHOD,
    country: 'DE',
    fiatCurrency: 'EUR',
    label: 'TEST second account',
    details: { account_holder: holderOf(seller), iban: TEST_IBAN },
  });
  const offer = await s.mutate('offers.create', {
    side: 'sell',
    asset: 'USDT',
    fiatCurrency: 'EUR',
    priceType: 'fixed',
    price: AD.price,
    minAmount: AD.min,
    maxAmount: AD.max,
    totalAmount: '100',
    methods: [METHOD, RETIRING_METHOD],
    terms: 'TEST terms: pay from an account in your own name.',
    idempotencyKey: `${J}:retired-offer:${seller.handle}`,
  });
  const buyer = await signUp(page, 'p2p01m');
  await verify(page, buyer);
  const b = await readyTaker(await api(buyer), buyer);

  // The buyer has the ad open with the second method chosen, and it quotes.
  await signIn(page, buyer);
  await page.goto(`/p2p?offerId=${offer.id}`);
  const take = page.getByTestId('take-offer');
  await take.locator('select').selectOption(RETIRING_METHOD);
  await take.getByTestId('take-fiat-amount').fill('20');
  await expect(take.getByTestId('take-quote')).toContainText('20 EUR');

  // The operators retire it: the payment provider withdrew it. The take names that, with no end time, and reserves nothing.
  const retired = await retireRetiringMethod('provider_withdrawn');
  expect(retired.enabled).toBe(false);
  const refused = await b.raw.mutate('trades.take', { offerId: offer.id, tradeId: randomUUID(), amount: '20', method: RETIRING_METHOD });
  expect(refused.status).toBe(400);
  expect(refusalCode(refused)).toBe('p2p.method_delisted');
  expect(refused.body.error.data.p2pLimit).toEqual({ until: null, reason: 'provider_withdrawn' });
  expect((await b.query('offers.get', { offerId: offer.id })).remainingAmount).toBe('100');
  await take.getByTestId('take-fiat-amount').fill('21');
  const failure = take.getByTestId('take-failure');
  await expect(failure).toHaveAttribute('data-kind', 'methodRetired');
  await expect(failure).toContainText(
    'This payment method has been retired because the payment provider withdrew it. This has no end time: choose another method on this ad, or another ad. Nothing was placed.',
  );
  // The ad still takes orders by the method that is not retired.
  await take.locator('select').selectOption(METHOD);
  await expect(take.getByTestId('take-quote')).toContainText('21 EUR');
});

test('J-p2p-01 #4 after three cancelled orders buying is paused, in plain words with the end time', async ({ page }) => {
  test.setTimeout(240_000);
  // Its own seller and buyer. The limit is the labelled TEST profile value: 3 cancelled orders within 24 hours.
  const seller = await signUp(page, 'p2p01x');
  await verify(page, seller);
  expect(fund(seller.email, 'USDT', '100').tx).toBeTruthy();
  const s = p2p(await api(seller));
  await testInstrument(s, seller);
  const offer = await s.mutate('offers.create', {
    side: 'sell',
    asset: 'USDT',
    fiatCurrency: 'EUR',
    priceType: 'fixed',
    price: AD.price,
    minAmount: AD.min,
    maxAmount: AD.max,
    totalAmount: '100',
    methods: [METHOD],
    terms: 'TEST terms: pay from an account in your own name.',
    idempotencyKey: `${J}:cancel-offer:${seller.handle}`,
  });
  const buyer = await signUp(page, 'p2p01k');
  await verify(page, buyer);
  const b = await readyTaker(await api(buyer), buyer);
  const cancelled = [];
  for (let i = 0; i < 3; i++) {
    const trade = await b.mutate('trades.take', { offerId: offer.id, tradeId: randomUUID(), amount: '10', method: METHOD });
    cancelled.push(await b.mutate('trades.cancel', { tradeId: trade.id, reason: 'TEST changed my mind' }));
  }

  // The fourth take refuses before anything is reserved, with when buying starts again: 24 hours after the first cancel.
  const refused = await b.raw.mutate('trades.take', { offerId: offer.id, tradeId: randomUUID(), amount: '10', method: METHOD });
  expect(refused.status).toBe(409);
  expect(refusalCode(refused)).toBe('p2p.buying_restricted');
  const pause = refused.body.error.data.p2pLimit;
  expect(pause).toEqual({ until: expect.any(String), cap: '3', windowHours: '24' });
  const firstCancel = Date.parse(cancelled[0].resolvedAt);
  expect(Date.parse(pause.until) - firstCancel).toBeGreaterThan(24 * 3_600_000 - 60_000);
  expect(Date.parse(pause.until) - firstCancel).toBeLessThan(24 * 3_600_000 + 60_000);
  expect((await b.query('offers.get', { offerId: offer.id })).remainingAmount).toBe('100');

  await signIn(page, buyer);
  await page.goto(`/p2p?offerId=${offer.id}`);
  const take = page.getByTestId('take-offer');
  await take.locator('select').selectOption(METHOD);
  await take.getByTestId('take-fiat-amount').fill('20');
  const failure = take.getByTestId('take-failure');
  await expect(failure).toHaveAttribute('data-kind', 'buyingPaused');
  await expect(failure).toContainText(
    'You cancelled 3 orders, or let their payment time run out, within 24 hours, so buying is paused until',
  );
  await expect(failure).toContainText('Selling is not paused. Nothing was placed.');
});

test('J-p2p-01 #5 the order is placed once, confirmed with a fresh passkey; a take without one is refused; the order keeps its terms', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const state = journey();
  // Passkeys belong to the stack's relying party, localhost, so the buyer uses the app there; the browser's (virtual)
  // authenticator holds the passkey saved on the account in #4.
  const context = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
  const page = await context.newPage();
  await browserHoldsPasskey(page, state.passkey);
  await signIn(page, state.buyer);

  const b = p2p(await api(state.buyer));
  const sellerSession = await api(state.seller);
  const s = p2p(sellerSession);
  const maker = await sellerId(b, state.offerId);
  const TEN = toUnits('10');
  // What the ad has left to sell, and the buyer's orders on it, as svc-p2p has them.
  const remaining = async () => toUnits((await b.query('offers.get', { offerId: state.offerId })).remainingAmount);
  const ordersOnAd = async () =>
    (await b.query('trades.page', { limit: 50 })).trades.filter((trade) => trade.offerId === state.offerId).map((trade) => trade.id);
  // The seller's TEST USDT as the ledger has it: free to use, and held in their escrow pots (every order together).
  const sellerUsdt = async () => {
    const { free, used } = (await sellerSession.balances()).USDT;
    return { free: toUnits(free), held: toUnits(used) };
  };
  // One lock for an order: svc-ledger's own escrow pot for it took the 10 USDT in with a single posting and has paid
  // nothing out, and the order itself reports that amount held.
  const lockedOnce = async (id) => {
    const pot = await ledgerTradeEscrow(maker, 'USDT', id);
    expect(pot, `svc-ledger books an escrow pot for order ${id}`).not.toBeNull();
    expect(pot.postings).toBe('1');
    expect(toUnits(pot.debits)).toBe(TEN);
    expect(toUnits(pot.credits)).toBe(0n);
    expect(toUnits(pot.balance)).toBe(TEN);
    expect(await b.query('trades.get', { tradeId: id })).toMatchObject({ status: 'escrowed', amount: '10', escrowHeld: '10' });
  };
  const before = await remaining();
  const funds = await sellerUsdt();
  expect(await ordersOnAd()).toEqual([]);

  // A take with no confirmation is refused by name: nothing is reserved, no order is made, and the ledger locks nothing.
  const unconfirmed = randomUUID();
  const refused = await b.bare.mutate('trades.take', { offerId: state.offerId, tradeId: unconfirmed, amount: '10', method: METHOD });
  expect(refused.status).toBe(403);
  expect(refusalCode(refused)).toBe('auth.step_up_required');
  expect(await remaining()).toBe(before);
  expect(await ordersOnAd()).toEqual([]);
  expect(await ledgerTradeEscrow(maker, 'USDT', unconfirmed)).toBeNull();
  expect(await sellerUsdt()).toEqual(funds);

  // Review, then confirm with the passkey: the order is placed and opens.
  const review = async (open = () => page.goto(`/p2p?offerId=${state.offerId}`)) => {
    await open();
    const take = page.getByTestId('take-offer');
    await take.getByTestId('take-fiat-amount').fill('9.2');
    await take.locator('select').selectOption(METHOD);
    await expect(take.getByLabel('Quantity in USDT')).toHaveValue('10');
    await take.getByTestId('take-review').click();
    return page.getByTestId('take-review-dialog');
  };
  let dialog = await review();
  await expect(dialog).toContainText('Placing an order holds the seller’s coins in escrow, so it needs a fresh check that it’s you.');
  await dialog.getByRole('button', { name: 'Use a passkey' }).click();
  await expect(page).toHaveURL(/\/uc\/order\?tradeId=/);
  const tradeId = new URL(page.url()).searchParams.get('tradeId');
  // Created once: one order on the ad, 10 USDT of the ad reserved, and one lock of 10 USDT out of the seller's free coins.
  expect(await ordersOnAd()).toEqual([tradeId]);
  expect(before - (await remaining())).toBe(TEN);
  expect(await b.query('trades.get', { tradeId })).toMatchObject({
    status: 'escrowed',
    amount: '10',
    price: '0.92',
    fiatAmount: '9.2',
    method: METHOD,
  });
  await lockedOnce(tradeId);
  expect(await sellerUsdt()).toEqual({ free: funds.free - TEN, held: funds.held + TEN });

  // Back to the ad in the app: the confirmation covers the next orders here for up to ten minutes, and says so; a
  // double press places one order.
  dialog = await review(() => page.goBack());
  await expect(dialog.getByTestId('take-step-up-covered')).toContainText(
    'You confirmed it’s you here, so this order needs no new check until',
  );
  await dialog.getByTestId('take-confirm').dblclick();
  await expect(page).toHaveURL(/\/uc\/order\?tradeId=/);
  const second = new URL(page.url()).searchParams.get('tradeId');
  expect(second).not.toBe(tradeId);
  // One trade: the double press added exactly one order to the buyer's orders on the ad, and reserved 10 USDT more.
  expect((await ordersOnAd()).sort()).toEqual([tradeId, second].sort());
  expect(before - (await remaining())).toBe(2n * TEN);
  // One lock: that order's pot holds 10 USDT from a single posting, the first order's pot is as it was, and the seller's
  // escrow, every order together, rose by exactly that one 10 USDT, taken once from their free coins.
  await lockedOnce(second);
  await lockedOnce(tradeId);
  expect(await sellerUsdt()).toEqual({ free: funds.free - 2n * TEN, held: funds.held + 2n * TEN });
  // The order the double press opened shows the 10 USDT in escrow.
  const placed = page.getByRole('main').getByTestId('p2p-order-quantities');
  await expect(placed).toContainText('Asset in escrow');
  await expect(placed.locator('[data-exact-amount]').first()).toHaveAttribute('data-exact-amount', '10');
  await page.goto(`/uc/order?tradeId=${tradeId}`);

  // The seller edits the ad: the order keeps the price, amount and method it was placed under.
  await s.mutate('offers.update', {
    offerId: state.offerId,
    idempotencyKey: `${J}:edit:${tradeId}`,
    price: '0.95',
    terms: 'TEST terms changed after the order was placed.',
  });
  expect((await s.query('offers.get', { offerId: state.offerId })).price).toBe('0.95');
  expect(await b.query('trades.get', { tradeId })).toMatchObject({ price: '0.92', amount: '10', fiatAmount: '9.2', method: METHOD });
  await page.reload();
  const order = page.getByRole('main');
  await expect(order).toContainText('0.92');
  await expect(order).toContainText('9.2 EUR');
  await expect(order).not.toContainText('0.95');
  // The amount, the payment and the method it was placed with.
  const quantities = order.getByTestId('p2p-order-quantities');
  await expect(quantities.locator('[data-exact-amount]').nth(0)).toHaveAttribute('data-exact-amount', '10');
  await expect(quantities.locator('[data-exact-amount]').nth(1)).toHaveAttribute('data-exact-amount', '9.2');
  await expect(quantities).toContainText(METHOD);
  // The ad's terms as they were when the order was placed, not the edit.
  await order.getByText('Order details').click();
  await expect(order.getByTestId('order-terms')).toHaveText('TEST terms: pay from an account in your own name; no third-party payments.');
  await expect(order).not.toContainText('TEST terms changed after the order was placed.');
  run.write({ tradeId });
  await context.close();
});

test('J-p2p-01 #6 the payment details name the seller’s account holder and number with the payee-name rule, and a changed payee shows a notice', async ({
  page,
}) => {
  const state = journey();
  // Changing a saved account is confirmed with the seller's TEST passkey (P-ads-merchant-18). A passkey's counter only
  // goes up: each confirmation keeps how far it went as it signs, so the release in #8 starts past it even when this
  // step fails after a change.
  const s = p2p(await api(state.seller), await restorePasskey(state.sellerPasskey, { keep: keepSellerPasskey }));
  await signIn(page, state.buyer);

  // While escrow is held: the account holder and IBAN under their labels, and the name the payment must carry.
  const reveal = async () => {
    await page.goto(`/uc/order?tradeId=${state.tradeId}`);
    const order = page.getByRole('main');
    await order.getByRole('button', { name: 'Reveal agreed payment details' }).click();
    const card = order.locator('section[data-testid="pay-section"]', {
      has: page.getByRole('heading', { name: 'External payment destination' }),
    });
    await expect(card).toContainText(TEST_IBAN);
    return card;
  };
  const card = await reveal();
  await expect(card).toContainText('Account holder');
  await expect(card).toContainText(state.seller.handle);
  await expect(card).toContainText('IBAN');
  await expect(card).not.toContainText('account_holder');
  await expect(card.getByTestId('order-payee-name-rule')).toContainText('Enter the payee’s name and account exactly as shown here');
  await expect(card.getByTestId('order-payee-changed')).toHaveCount(0);

  // The seller changes their saved account mid-order: the buyer is told, and the order still pays the agreed one.
  const saved = (await s.query('instruments.list', { limit: 10 })).find(
    (instrument) => instrument.methodId === METHOD && instrument.fiatCurrency === 'EUR',
  );
  expect(saved, 'the seller holds the TEST bank transfer account the order uses').toBeTruthy();
  const switched = 'DE00TESTPAYEECHANGED01';
  await s.mutate('instruments.update', {
    instrumentId: saved.id,
    details: { account_holder: holderOf(state.seller), iban: switched },
  });
  const after = await reveal();
  await expect(after.getByTestId('order-payee-changed')).toContainText(
    'The seller changed these payment details after this order was placed',
  );
  await expect(after).toContainText('Pay to the details shown here');
  await expect(after).not.toContainText(switched);

  // Put the seller's account back, so the later steps pay the account the ad was placed with.
  await s.mutate('instruments.update', {
    instrumentId: saved.id,
    details: { account_holder: holderOf(state.seller), iban: TEST_IBAN },
  });
});

test('J-p2p-01 #7 the buyer ticks the checklist and marks paid; the order moves to Paid with the release countdown, and the seller is told once', async ({
  page,
}) => {
  const state = journey();
  const seller = await api(state.seller);
  await signIn(page, state.buyer);
  await page.goto(`/uc/order?tradeId=${state.tradeId}`);
  const order = page.getByRole('main');

  // The fiat moves outside INTAFACED. The buyer then reports it, confirming what they did.
  await order.getByRole('button', { name: 'Mark payment sent' }).click();
  const review = page.getByRole('dialog');
  const checklist = review.getByTestId('order-paid-checklist');
  await expect(checklist).toContainText('the exact amount of this order');
  await expect(checklist).toContainText('I paid from an account in my own name');
  await expect(checklist).toContainText('I paid to the payment details shown on this order');
  const confirm = review.getByRole('button', { name: 'Mark payment sent' });
  await expect(confirm).toBeDisabled();
  await expect(review).toContainText('Tick each line to mark the payment sent.');
  for (const box of await checklist.getByRole('checkbox').all()) await box.check();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(review).toHaveCount(0);

  // Paid, and the clock now runs on the seller's release.
  await expect(order).toContainText('Payment marked sent');
  const path = order.getByTestId('escrow-path');
  await expect(path).toContainText('Waiting for the seller to release');
  await expect(path).toContainText(/\d+ h \d+ min left/);
  expect((await p2p(seller).query('trades.get', { tradeId: state.tradeId })).status).toBe('fiat_sent');

  // The seller gets exactly one "the buyer marked it paid" notice for this order.
  const notices = async () => {
    const res = await seller.get(`/api/notify/trpc/notify.list?input=${encodeURIComponent(JSON.stringify({ limit: 100 }))}`);
    expect(res.status).toBe(200);
    return res.body.result.data.items.filter((n) => n.kind === 'p2p.trade.fiat_sent' && n.params?.tradeId === state.tradeId);
  };
  await expect.poll(async () => (await notices()).length, { timeout: 30_000 }).toBe(1);
  // Still one after svc-p2p's next sweep has had its chance to hand it over again: a whole pass, run now, hands nothing
  // for this order.
  const pass = await sweepP2p();
  expect(pass.handed.fiatSentNotices).not.toContain(state.tradeId);
  expect(await notices()).toHaveLength(1);
});

test('J-p2p-01 #7 a method that is not instant shows its settlement window on the board, the ad, the take and the order; the seller must accept it, and a dispute waits for the window', async ({
  page,
}) => {
  test.setTimeout(240_000);
  // Its own seller and buyer, and a TEST method whose money takes up to two days; the shared TEST bank transfer stays instant.
  const registered = await registerSlowMethod();
  expect(registered.settlement).toEqual({ instant: false, windowSeconds: SLOW_WINDOW_SECONDS });
  const seller = await signUp(page, 'p2p01n');
  await verify(page, seller);
  expect(fund(seller.email, 'USDT', '100').tx).toBeTruthy();
  const s = p2p(await api(seller));
  await testInstrument(s, seller);
  await s.mutate('instruments.create', {
    instrumentId: randomUUID(),
    methodId: SLOW_METHOD,
    country: 'DE',
    fiatCurrency: 'EUR',
    label: 'TEST slow account',
    details: { account_holder: holderOf(seller), iban: TEST_IBAN },
  });
  const ad = {
    side: 'sell',
    asset: 'USDT',
    fiatCurrency: 'EUR',
    priceType: 'fixed',
    price: AD.price,
    minAmount: AD.min,
    maxAmount: AD.max,
    totalAmount: '100',
    methods: [METHOD, SLOW_METHOD],
    terms: 'TEST terms: pay from an account in your own name.',
  };

  // Listing a method that is not instant needs the seller's consent; with it, the ad goes up and says so.
  const unconsented = await s.raw.mutate('offers.create', { ...ad, idempotencyKey: `${J}:slow-offer-refused:${seller.handle}` });
  expect(unconsented.status).toBe(400);
  expect(refusalCode(unconsented)).toBe('p2p.non_instant_not_accepted');
  const offer = await s.mutate('offers.create', { ...ad, acceptsNonInstant: true, idempotencyKey: `${J}:slow-offer:${seller.handle}` });
  expect(offer.acceptsNonInstant).toBe(true);
  expect(offer.nonInstantMethods).toEqual([{ methodId: SLOW_METHOD, windowSeconds: SLOW_WINDOW_SECONDS }]);

  const buyer = await signUp(page, 'p2p01w');
  await verify(page, buyer);
  const b = await readyTaker(await api(buyer), buyer);
  await signIn(page, buyer);

  // The board names the slow method and its window on the ad's row.
  await page.goto(`/p2p?methodId=${SLOW_METHOD}&makerId=${offer.makerId}`);
  const row = page.locator(`[data-testid="p2p-offer-row"][data-offer-id="${offer.id}"]`);
  await expect(row.getByTestId('p2p-offer-methods')).toContainText(registered.label);
  await expect(row.getByTestId('offer-settlement')).toHaveText('Up to 2 days to arrive');

  // The ad says it too, with the seller's consent; the take tells the buyer the window when they choose that method.
  await page.goto(`/p2p?offerId=${offer.id}`);
  const settlement = page.getByRole('region', { name: 'Current offer', exact: true }).getByTestId('offer-settlement');
  await expect(settlement).toContainText(`${registered.label}: not instant, the money can take up to 2 days to arrive`);
  await expect(settlement).toContainText('The seller accepts payment methods that are not instant.');
  const take = page.getByTestId('take-offer');
  await take.locator('select').selectOption(SLOW_METHOD);
  await expect(take.getByTestId('take-settlement')).toHaveText(
    'This method is not instant: the money can take up to 2 days to arrive. Your order shows its own payment deadline, and on a method that is not instant a dispute opens only after that deadline.',
  );
  await take.locator('select').selectOption(METHOD);
  await expect(take.getByTestId('take-settlement')).toHaveCount(0);

  // The order copies the window: the buyer has two days to pay, not the published payment time.
  const placed = await b.mutate('trades.take', { offerId: offer.id, tradeId: randomUUID(), amount: AD.min, method: SLOW_METHOD });
  await expect.poll(async () => (await b.query('trades.get', { tradeId: placed.id })).status, { timeout: 30_000 }).toBe('escrowed');
  const trade = await b.query('trades.get', { tradeId: placed.id });
  expect(trade.settlement).toEqual({ instant: false, windowSeconds: SLOW_WINDOW_SECONDS });
  expect(Date.parse(trade.deadlineAt) - Date.parse(trade.escrowedAt)).toBe(SLOW_WINDOW_SECONDS * 1000);

  await page.goto(`/uc/order?tradeId=${placed.id}`);
  const order = page.getByRole('main');
  await expect(order.getByTestId('order-settlement')).toHaveText(
    'Not instant: the payment window is 2 days, and a dispute opens only after it ends',
  );
  await expect(order.getByTestId('escrow-path')).toContainText(/4[67] h \d+ min left/);

  // Marked paid, the money may still be on its way: neither side can open a dispute until the window ends.
  expect((await b.mutate('trades.markFiatSent', { tradeId: placed.id })).status).toBe('fiat_sent');
  for (const side of [b, s]) {
    const early = await side.raw.mutate('disputes.open', { tradeId: placed.id, reason: 'TEST not received yet' });
    expect(early.status).toBe(400);
    expect(refusalCode(early)).toBe('p2p.dispute_before_settlement');
  }
});

test('J-p2p-01 #8 the seller releases; the order says Completed with the coins after the fee, they are in the balance, and the list says Completed', async ({
  page,
}) => {
  const state = journey();
  const buyer = await api(state.buyer);
  const seller = await api(state.seller);
  const usdt = async () => (await buyer.balances()).USDT?.free ?? '0';
  const before = await usdt();

  // The seller saw the money in their own bank and releases the escrow once, confirmed with their passkey.
  const sellerPasskey = await restorePasskey(state.sellerPasskey, { keep: keepSellerPasskey });
  expect((await p2p(seller, sellerPasskey).mutate('trades.confirmReceived', { tradeId: state.tradeId })).status).toBe('released');
  const trade = await p2p(buyer).query('trades.get', { tradeId: state.tradeId });
  expect(trade).toMatchObject({ status: 'released', displayStatus: 'completed' });
  // Released once to the buyer minus the published fee: the order's rate is the published schedule's, its fee is that
  // rate of the released amount (rounded up, as the ledger's fee recipe does), and the buyer gets the rest.
  const schedule = await p2p(buyer).query('fees.schedule');
  expect(trade.feeBps).toBe(schedule.feeBps);
  const units = toUnits(trade.amount);
  const fee = (units * BigInt(schedule.feeBps) + 9_999n) / 10_000n;
  expect(trade.fee).toBe(fromUnits(fee));
  expect(trade.netAmount).toBe(fromUnits(units - fee));
  await expect
    .poll(async () => (await p2p(buyer).query('trades.get', { tradeId: state.tradeId })).settledAt, { timeout: 30_000 })
    .not.toBeNull();
  await expect.poll(usdt, { timeout: 30_000 }).toBe(fromUnits(toUnits(before) + units - fee));
  // The seller's escrow for this trade is empty: the order says nothing is held, and svc-ledger's own escrow pot for the
  // trade took the amount in once at take and paid it out once at release, leaving zero.
  expect((await p2p(seller).query('trades.get', { tradeId: state.tradeId })).escrowHeld).toBe('0');
  const pot = await ledgerTradeEscrow(await sellerId(p2p(buyer), state.offerId), 'USDT', state.tradeId);
  expect(pot, 'svc-ledger books an escrow pot for the trade').not.toBeNull();
  expect(toUnits(pot.balance)).toBe(0n);
  expect(toUnits(pot.debits)).toBe(units);
  expect(toUnits(pot.credits)).toBe(units);

  await signIn(page, state.buyer);
  await page.goto(`/uc/order?tradeId=${state.tradeId}`);
  const order = page.getByRole('main');
  await expect(order.getByTestId('p2p-order-identity')).toContainText('Completed');
  const result = order.getByTestId('order-result');
  // The page groups thousands; these amounts are whole decimal strings from the order read.
  const shown = (value) => value.replace(/^\d+/, (whole) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
  await expect(result).toContainText(`${shown(trade.netAmount)} USDT, after the service fee`);
  await expect(result).toContainText(`${shown(trade.fee)} USDT (`);
  await expect(order.getByTestId('order-escrow-held')).toContainText('0 USDT');

  // The order list puts it under Completed, in the same words.
  await page.goto('/uc/order');
  const row = page.locator(`tr[data-order="${state.tradeId}"]`);
  // The row's status: the Completed chip in the done tone, with the escrow settled under it.
  await expect(row.locator('[data-status]')).toHaveText('Completed');
  await expect(row.locator('[data-status]')).toHaveAttribute('data-status', 'done');
  await expect(row).toContainText('Escrow settled');
  await page
    .getByTestId('order-filters')
    .getByRole('button', { name: /^Completed \(\d+\)$/ })
    .click();
  await expect(row).toBeVisible();
});

test('J-p2p-01 #9 the completed order has a receipt and an open one none; each side reviews the other once', async ({ page }) => {
  const state = journey();
  const buyer = p2p(await api(state.buyer));
  const seller = p2p(await api(state.seller));
  await signIn(page, state.buyer);
  await page.goto(`/uc/order?tradeId=${state.tradeId}`);

  // A receipt for this completed order.
  await page.getByRole('button', { name: 'Get receipt' }).click();
  const receipt = page.getByTestId('order-receipt');
  await expect(receipt).toContainText(state.tradeId);
  await expect(receipt).toContainText('Buyer');

  // The buyer rates the seller, once.
  const panel = page.getByTestId('order-review');
  await expect(panel).toContainText('The other side has not reviewed you on this order.');
  const form = panel.getByRole('form', { name: 'Leave a review' });
  await form.getByRole('button', { name: 'Good' }).click();
  await form.getByLabel('Comment (optional)').fill('TEST released on time');
  await form.getByRole('button', { name: 'Leave review' }).click();
  const mine = panel.getByRole('region', { name: 'Your review' });
  await expect(mine).toContainText('Good');
  await expect(mine).toContainText('TEST released on time');
  await expect(panel.getByRole('form', { name: 'Leave a review' })).toHaveCount(0);
  const first = (await buyer.query('reviews.forTrade', { tradeId: state.tradeId })).mine;
  // A second leave returns the first, unchanged.
  const again = await buyer.mutate('reviews.leave', { tradeId: state.tradeId, rating: 'bad', explanation: 'TEST second try' });
  expect(again).toMatchObject({ id: first.id, rating: 'good', comment: 'TEST released on time' });

  // The seller's bad review needs an explanation; the buyer then sees it on the order.
  expect(refusalCode(await seller.raw.mutate('reviews.leave', { tradeId: state.tradeId, rating: 'bad' }))).toBe('p2p.explanation_required');
  await seller.mutate('reviews.leave', { tradeId: state.tradeId, rating: 'bad', explanation: 'TEST paid from another name' });
  await page.reload();
  const theirs = page.getByRole('region', { name: 'Their review of you' });
  await expect(theirs).toContainText('Bad');
  await expect(theirs).toContainText('TEST paid from another name');
  // The buyer answers it once, under the words it answers.
  const reply = page.getByTestId('order-review').getByRole('form', { name: 'Reply to their review' });
  await reply.getByLabel('Reply to their review').fill('TEST the account is in my own name');
  await reply.getByRole('button', { name: 'Reply' }).click();
  await expect(theirs).toContainText('Reply: TEST the account is in my own name');
  await expect(page.getByRole('form', { name: 'Reply to their review' })).toHaveCount(0);
  // One review per party: the seller's is about the buyer, the buyer's about the seller.
  const rows = await buyer.query('reviews.forTrade', { tradeId: state.tradeId });
  expect(rows.theirs).toMatchObject({ authorId: rows.mine.subjectId, subjectId: rows.mine.authorId, rating: 'bad' });

  // An order that has not completed has neither a receipt nor a review: a fresh one on the same ad, then cancelled.
  // The account's TEST passkey for this API take. The browser's copy moved its signature counter on in #5, so this copy
  // starts well past it, as a counter only ever rises.
  const taker = p2p(await api(state.buyer), await restorePasskey({ ...state.passkey, signCount: state.passkey.signCount + 1000 }));
  const open = await taker.mutate('trades.take', { offerId: state.offerId, tradeId: randomUUID(), amount: AD.min, method: METHOD });
  expect(open.status).toBe('escrowed');
  await page.goto(`/uc/order?tradeId=${open.id}`);
  await expect(page.getByText('A receipt is available once the order is completed.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Get receipt' })).toHaveCount(0);
  await expect(page.getByText('Only a completed order can be reviewed.')).toBeVisible();
  expect(refusalCode(await buyer.raw.mutate('reviews.leave', { tradeId: open.id, rating: 'good' }))).toBe('p2p.review_not_eligible');
  await taker.mutate('trades.cancel', { tradeId: open.id, reason: 'TEST journey order that never completes' });
});

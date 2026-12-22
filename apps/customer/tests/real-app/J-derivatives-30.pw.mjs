// World: book, gates, restart
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { api, journeyState, toUnits, fromUnits } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { openVenueDesk, TEST_VENUE, TEST_VENUE_B, testVenueInfoAt, venueOk, venueForThisFile, venueRecord } from './venue.mjs';
import { moreOrderOptions } from './ticket-more.mjs';

// J-derivatives-30, "I see the builder-fee approval I gave INTAFACED, revoke it, and know why an approval can fail", in
// the running app against the stack's two TEST venue simulators (LOCAL_STACK_USER_VENUE=two). One test per step, titled
// "J-derivatives-30 #<n>", run in order on one TEST person with two TEST wallets. The approvals are the venue's own
// record, read straight from each TEST venue here and never through our door; a revoke is the venue's approval of zero,
// signed by the person's main wallet. The ledger posts nothing. Every figure is TEST.
const J = 'J-derivatives-30';
const DESK = '/trade/futures';
const SYMBOL = 'BTC-PERP';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
/** TEST margin in each venue account, enough for every TEST order here at 10x. */
const FUNDS = '50000';
/** The most active builder approvals the TEST venue allows at a time, as the venue it stands for publishes. */
const LIMIT = 10;

test.describe.configure({ mode: 'default' });
venueForThisFile(test, 'two');

// ── the two TEST venues, read directly (what the app must equal) ──

const both = async () => ({ a: await testVenueInfoAt(TEST_VENUE), b: await testVenueInfoAt(TEST_VENUE_B) });
const account = (venue, owner) => ({ venueId: venue.id, owner: owner.toLowerCase(), subAccount: null });
const approvalOf = async (venue, owner, builder) => (await venueRecord(owner, '/builder-fee-approval', { builder }, venue.base)).value;
const openOrders = async (venue, owner) => (await venueRecord(owner, '/open-orders', {}, venue.base)).value;
const fillsOf = async (venue, owner, since) => (await venueRecord(owner, '/fills', { since }, venue.base)).value;
const switchDown = (venue, venueDown) => venueOk(venue.base, '/test/switches', { venueDown });

/** One action the key's owner signs on its own account at a TEST venue directly: the person's own venue action. */
async function ownAction(venue, key, intent) {
  const wallet = privateKeyToAccount(key);
  const owner = wallet.address.toLowerCase();
  const prepared = await venueOk(venue.base, '/prepare', {
    account: account(venue, owner),
    signer: { role: 'owner', address: owner },
    intent,
  });
  const t = prepared.typedData;
  const signature = await wallet.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  const sent = await venueOk(venue.base, '/submit', { prepared, signature: { digest: prepared.digest, signature, signedBy: owner } });
  expect(sent.accepted, JSON.stringify(sent).slice(0, 300)).toBe(true);
  return sent;
}

/** A venue account funded with TEST USDC and 10x isolated leverage on the market, signed by the owner's own key. */
async function readyToTrade(venue, key) {
  const owner = privateKeyToAccount(key).address.toLowerCase();
  await venueOk(venue.base, '/test/deposit', {
    account: account(venue, owner),
    asset: 'USDC',
    amount: FUNDS,
    depositRef: `84532:0x${randomBytes(32).toString('hex')}:0`,
  });
  await ownAction(venue, key, { kind: 'update_leverage', symbol: SYMBOL, leverageBps: 100_000, marginMode: 'isolated' });
}

function state() {
  const s = run.read();
  if (!s.account || !s.walletKey || !s.secondKey) throw new Error(`${J} #4 made no person and wallets, so this step has no one to act as`);
  return s;
}
const ownerOf = (key) => privateKeyToAccount(key).address.toLowerCase();
/** Our builder as the door publishes it: its address and fee. */
async function ours(client) {
  const status = (await client.get('/api/v1/venue/status')).body;
  expect(status.builder?.address, 'the stack publishes a TEST builder').toBeTruthy();
  return status.builder;
}

/** The journey's start: a TEST person who approved our builder at both venues and took it back at the first. */
async function approvedThenRevoked(page) {
  const person = await signUp(page, 'vperm');
  await verify(page, person);
  run.reset({ account: person, walletKey: testWalletKey(), secondKey: testWalletKey(), startedAt: new Date().toISOString() });
  const s = state();
  const v = await both();
  const builder = await ours(await api(s.account));
  const approve = (venue, maxFeeBps) => ownAction(venue, s.walletKey, { kind: 'approve_builder_fee', builder: builder.address, maxFeeBps });
  for (const venue of [v.a, v.b]) {
    await readyToTrade(venue, s.walletKey);
    await approve(venue, builder.feeBps);
  }
  await approve(v.a, '0');
  run.write({ revokedVenue: v.a.id });
}

/** Every POST the page makes to one door route, counted from now. */
function posts(page, route) {
  const seen = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith(`/api/v1/venue/${route}`)) seen.push(r.postDataJSON());
  });
  return seen;
}

test(`${J} #4 confirms an order on that venue: the approval signature of J-derivatives-28 #8 is asked for again before the order is signed; declining sends no order and says why`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  await approvedThenRevoked(page);
  const s = state();
  const v = await both();
  const owner = ownerOf(s.walletKey);
  const client = await api(s.account);
  const builder = await ours(client);
  expect(s.revokedVenue).toBe(v.a.id);
  expect(await approvalOf(v.a, owner, builder.address)).toBe('0');
  // With our approval revoked, no order carrying our builder code is sent there: the venue refuses it before signing.
  const direct = await client.post('/api/v1/venue/prepare', {
    venueId: v.a.id,
    owner,
    signer: { role: 'owner', address: owner },
    intent: {
      kind: 'place_order',
      symbol: SYMBOL,
      side: 'buy',
      type: 'limit',
      amount: '0.01',
      price: '1000',
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: `order:${owner}:${SYMBOL}:${J}-direct`,
      builderFee: null,
    },
  });
  expect(direct.status, JSON.stringify(direct.body).slice(0, 300)).toBe(422);
  expect(direct.body.refusal?.code).toBe('builder_fee_not_approved');

  // The other venue down, so the order routes to the one where the approval was revoked.
  await switchDown(v.b, true);
  try {
    const wallet = await openVenueDesk(page, s.account, DESK, s.walletKey);
    await expect(page.getByTestId('venue-routes')).toBeVisible({ timeout: 30_000 });
    const sheet = await reviewLong(page, await smallOrder(v.a));
    await expect(sheet.locator('[data-line="route-venue"]')).toHaveAttribute('data-venue', v.a.id);
    await sheet.getByRole('button', { name: 'Open long', exact: true }).click();
    const approval = sheet.getByTestId('venue-route-approval');
    await expect(approval).toBeVisible();
    const words = approval.locator('[data-line="approval-words"]');
    await expect(words).toContainText(`signs one approval that lets ${v.a.displayName} charge our builder fee`);
    await expect(words).toContainText(`at most ${builder.feeBps} bps of each order`);
    await approval.getByRole('button', { name: 'Decline', exact: true }).click();
    await expect(sheet.getByTestId('venue-route-declined')).toHaveText(
      `No order was sent: our builder fee on ${v.a.displayName} was not approved, and every order there carries it.`,
    );
    expect(wallet.requests).toHaveLength(0);
    expect(await openOrders(v.a, owner)).toEqual([]);
    expect(await fillsOf(v.a, owner, s.startedAt)).toEqual([]);
    expect(await approvalOf(v.a, owner, builder.address)).toBe('0');
  } finally {
    await switchDown(v.b, false);
  }
});

test(`${J} #5 with the second wallet, confirms an order on a venue where it never approved us: the venue refuses the approval because the wallet holds its maximum of active builder approvals, in the venue's reason and limit, and that revoking one of the others frees a place; no order is sent`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  const s = state();
  const v = await both();
  const second = ownerOf(s.secondKey);
  const builder = await ours(await api(s.account));
  // The journey's start: the second wallet holds the venue's maximum of active builder approvals, all for other builders.
  await readyToTrade(v.a, s.secondKey);
  for (let i = 0; i < LIMIT; i++)
    await ownAction(v.a, s.secondKey, {
      kind: 'approve_builder_fee',
      builder: `0x0be7${i.toString(16).padStart(36, '0')}`,
      maxFeeBps: '1',
    });
  expect(await approvalOf(v.a, second, builder.address)).toBe('0');

  await switchDown(v.b, true);
  try {
    const wallet = await openVenueDesk(page, s.account, DESK, s.secondKey);
    await expect(page.getByTestId('venue-routes')).toBeVisible({ timeout: 30_000 });
    const prepares = posts(page, 'prepare');
    const sheet = await reviewLong(page, await smallOrder(v.a));
    await expect(sheet.locator('[data-line="route-venue"]')).toHaveAttribute('data-venue', v.a.id);
    await sheet.getByRole('button', { name: 'Open long', exact: true }).click();
    const approval = sheet.getByTestId('venue-route-approval');
    await expect(approval).toBeVisible();
    await approval.getByRole('button', { name: 'Approve in wallet', exact: true }).click();
    const limit = sheet.getByTestId('venue-route-approval-limit');
    await expect(limit).toHaveText(
      `${v.a.displayName} refused the approval: this account already holds ${LIMIT} active builder fee approvals, the most ${v.a.displayName} allows at a time (${LIMIT}). Revoking one of the other builders you approved there frees a place. No order was sent.`,
    );
    // In words the person can read: on screen, not cut off below the review's fold.
    await expect(limit).toBeInViewport({ ratio: 1 });
    // The venue refused before the wallet was asked; no order was prepared or sent, and nothing was approved.
    expect(wallet.requests).toHaveLength(0);
    expect(prepares.map((p) => p.intent.kind)).toEqual(['approve_builder_fee']);
    expect(await approvalOf(v.a, second, builder.address)).toBe('0');
    expect(await openOrders(v.a, second)).toEqual([]);
    expect(await fillsOf(v.a, second, s.startedAt)).toEqual([]);
  } finally {
    await switchDown(v.b, false);
  }
});

// ── the futures desk's routed ticket (as J-derivatives-28 drives it) ──

/** A small long the first venue's book fills now: 0.01 BTC, with a worst price above its best ask. */
async function smallOrder(venue) {
  const ask = (await venueOk(venue.base, '/book', { symbol: SYMBOL, depth: 5 })).value.asks[0];
  expect(ask, 'the TEST venue shows an ask').toBeTruthy();
  return { size: '0.01', worst: fromUnits(toUnits(ask.price) + toUnits('200')) };
}

/** The ticket filled for a market long and Review pressed; returns the routed review. */
async function reviewLong(page, { size, worst }) {
  const ticket = page.getByTestId('venue-ticket');
  await ticket.getByRole('button', { name: 'Long', exact: true }).click();
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Market', exact: true }).click();
  await ticket.getByRole('textbox', { name: 'Size (BTC)', exact: true }).fill(size);
  await ticket.getByRole('textbox', { name: 'Worst price (slippage limit)', exact: true }).fill(worst);
  await moreOrderOptions(ticket);
  await ticket.getByRole('combobox', { name: 'Margin asset', exact: true }).selectOption('USDC');
  await ticket.getByRole('button', { name: 'Review long', exact: true }).click();
  const sheet = page.getByTestId('venue-route-review');
  await expect(sheet).toBeVisible();
  return sheet;
}

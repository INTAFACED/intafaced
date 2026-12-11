// World: book, restart
import { test, expect } from './journey.mjs';
import { EDGE, ORIGIN, api, journeyState, restartService, signedOutRead } from './stack.mjs';
import { signIn } from './desk.mjs';
import { ADMIN, assertAdminUp, founderSignIn } from './admin.mjs';
import { approvedSeller } from './market-listing.mjs';

// J-more-catalogue-04, in the running app (docs/roadmap/journeys.json): review and approve market listings. One test per
// step, titled "J-more-catalogue-04 #<n>", run in order. Founders A and B work the market desk's listing review in the
// admin app at /more-ops/market, each on their own console: A asks, B pastes the request packet and approves it at
// identity, A runs it, and svc-market decides it once (`ops.listingReview.decide`, `ops.takedownListing`).
//
// The listings waiting are labelled TEST applications: the seller's own submit screen waits for custody
// (J-more-catalogue-03), so two TEST sellers, each staked, applied and approved through the product's own doors
// (market-listing.mjs), submit one TEST strategy listing each through svc-market's `submitStrategyListing`. The review
// criteria are the stack's labelled TEST owner value (tooling/profiles/test-owner-values/market.json); #1 restarts market
// with them blank to show the queue waiting, then puts them back. Nothing here moves money.
const J = 'J-more-catalogue-04';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const TAG = Date.now().toString(36);
const CRITERIA = ['TEST the description says every figure is a historical simulation', 'TEST no claim of a guaranteed or ranked return'];
const APPROVE_REASON = 'TEST meets both review criteria: simulated figures, no return claim';
const REJECT_REASON = 'TEST the description claims a guaranteed monthly return';
const TAKEDOWN_REASON = 'TEST the seller changed the strategy after it was approved';

test.describe.configure({ mode: 'default' });

/** The run's saved start, or a named failure when the step that writes it did not run. */
function started(...keys) {
  const saved = run.read();
  for (const key of ['approveId', 'rejectId', 'approveTitle', 'rejectTitle', 'rejectSeller', ...keys])
    if (!saved[key]) throw new Error(`${J}: an earlier step left no ${key}, so this step has nothing to act on`);
  return saved;
}

const input = (value) => `?input=${encodeURIComponent(JSON.stringify(value))}`;

/** Every listing id on svc-market's public list, read signed out through Edge, as a shopper sees it. */
async function publicIds() {
  const res = await signedOutRead(`${EDGE}/api/market/trpc/listings${input({ limit: 100 })}`, { headers: { origin: ORIGIN } });
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data.map((row) => row.id);
}

/** A TEST seller's own listing as svc-market answers it to them (`myListings`). */
async function ownListing(who, listingId) {
  const client = await api(who);
  const res = await client.get(`/api/market/trpc/myListings${input({ limit: 50 })}`);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data.find((row) => row.id === listingId);
}

/** Founder `key` signed in to their own console, in their own browser context, on the market desk's listing review. */
async function deskOf(browser, key) {
  await assertAdminUp();
  const page = await (await browser.newContext()).newPage();
  const founder = await founderSignIn(page, key);
  await page.goto(`${ADMIN}/more-ops/market`, { waitUntil: 'load' });
  const room = page.getByTestId('listing-review-desk');
  await expect(room).toBeVisible();
  return { page, room, founder };
}

/** One listing's card in one state's list of the review desk. */
const entryOf = (room, state, listingId) =>
  room.getByTestId(`listing-review-${state}`).locator(`[data-testid="listing-review-entry"][data-listing="${listingId}"]`);

/** A click that must land after the page's script runs: retried until the button reads pressed. */
async function press(button) {
  await expect(async () => {
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true', { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

/** A asks on the card's two-founder desk: the reason, the typed phrase and the ask. Returns the request packet. */
async function ask(card, { reason, phrase, button }) {
  const desk = card.getByTestId('control-desk');
  await desk.getByLabel(/^Why/).fill(reason);
  await desk.getByLabel(/to confirm$/).fill(phrase);
  await desk.getByRole('button', { name: button }).click();
  await expect(desk.getByTestId('packet-made')).toBeVisible({ timeout: 60_000 });
  return (await desk.getByLabel('Request packet').inputValue()).trim();
}

/** B pastes A's packet on the same card, reads what it asks, and approves it at identity. */
async function approveAsB(card, { packet, phrase, listingId }) {
  const desk = card.getByTestId('control-desk');
  await desk.getByLabel('Request packet').fill(packet);
  await expect(desk.getByTestId('packet-summary')).toContainText(listingId);
  await desk.getByLabel(/to approve or run it$/).fill(phrase);
  await desk.getByRole('button', { name: 'Approve this request' }).click();
  await expect(desk.getByTestId('step-reply')).toContainText('Approved.', { timeout: 60_000 });
}

/** A runs the request on the card (pasting the packet when this page has not got it) and returns svc-market's reply. */
async function runAsA(card, { packet, phrase }) {
  const desk = card.getByTestId('control-desk');
  const box = desk.getByLabel('Request packet');
  if ((await box.inputValue()).trim() !== packet) await box.fill(packet);
  await desk.getByLabel(/to approve or run it$/).fill(phrase);
  await desk.getByRole('button', { name: 'Run the approved request' }).click();
  const reply = desk.getByTestId('step-reply');
  await expect(reply).toBeVisible({ timeout: 60_000 });
  return reply;
}

const approvePhrase = (id) => `APPROVE LISTING ${id.slice(0, 8)}`;
const rejectPhrase = (id) => `REJECT LISTING ${id.slice(0, 8)}`;
const takedownPhrase = (id) => `TAKE DOWN LISTING ${id.slice(0, 8)}`;

test(`${J} starts: signed in to the admin app at /more-ops/market; two TEST listings are waiting for review`, async ({ browser }) => {
  test.setTimeout(10 * 60_000);
  const listings = {};
  for (const [key, title] of [
    ['approve', `TEST grid to approve ${TAG}`],
    ['reject', `TEST grid to reject ${TAG}`],
  ]) {
    const context = await browser.newContext({ baseURL: ORIGIN });
    try {
      const { seller, client } = await approvedSeller(await context.newPage());
      const res = await client.post('/api/market/trpc/submitStrategyListing', {
        title,
        description: 'TEST strategy listing on the local test stack. Every figure is a historical simulation.',
        assetId: 'USDT',
        price: '10',
        periodSeconds: 30 * 86_400,
      });
      expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
      const listing = res.body.result.data;
      expect(listing).toMatchObject({ title, status: 'in_review', reviewState: 'in_review', reviewReason: null });
      // The seller's application as svc-market holds it: the queue names the seller by this account and vendor id.
      const mine = await client.get('/api/market/trpc/mine');
      expect(mine.status, JSON.stringify(mine.body).slice(0, 300)).toBe(200);
      const vendor = mine.body.result.data;
      expect(vendor).toMatchObject({ id: listing.vendorId, status: 'approved' });
      listings[key] = { id: listing.id, title, seller, vendorId: vendor.id, userId: vendor.userId };
    } finally {
      await context.close();
    }
  }
  run.reset({
    approveId: listings.approve.id,
    approveTitle: listings.approve.title,
    approveSeller: listings.approve.seller,
    approveVendor: { vendorId: listings.approve.vendorId, userId: listings.approve.userId },
    rejectId: listings.reject.id,
    rejectTitle: listings.reject.title,
    rejectSeller: listings.reject.seller,
  });
  // Waiting listings are on no public list.
  const shown = await publicIds();
  expect(shown).not.toContain(listings.approve.id);
  expect(shown).not.toContain(listings.reject.id);
  const { page, room } = await deskOf(browser, 'a');
  await expect(room.getByRole('heading', { name: 'Market desk: listing review' })).toBeVisible();
  await page.context().close();
});

test(`${J} #1 opens the review queue: applied listings with seller, terms and criteria; with the criteria blank the queue shows waiting`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(10 * 60_000);
  const { approveId, rejectId, approveTitle, approveSeller, approveVendor } = started('approveVendor');

  // The owner's criteria blank: the queue still lists both listings, says it waits, and offers no decision.
  await restartService('market', { LOCAL_STACK_MARKET_REVIEW_CRITERIA: 'off' });
  try {
    const blank = await deskOf(browser, 'a');
    const criteria = blank.room.getByTestId('listing-review-criteria');
    await expect(criteria).toHaveAttribute('data-set', 'false');
    await expect(blank.room.getByTestId('listing-review-waiting')).toContainText('The queue is waiting: the review criteria are not set');
    for (const id of [approveId, rejectId]) {
      const card = entryOf(blank.room, 'in_review', id);
      await expect(card).toBeVisible();
      await expect(card.getByTestId('listing-review-actions')).toHaveAttribute('data-waiting', 'true');
      await expect(card.getByTestId('control-blocked')).toContainText(
        'The owner has not set the listing review criteria, so no listing can be decided: the queue waits.',
      );
    }
    await blank.page.context().close();
  } finally {
    await restartService('market', { LOCAL_STACK_MARKET_REVIEW_CRITERIA: null });
  }

  // The TEST criteria set: listed beside the queue, and each card names its seller and terms.
  const { page, room } = await deskOf(browser, 'a');
  await expect(room.getByTestId('listing-review-criteria')).toHaveAttribute('data-set', 'true');
  await expect(room.getByTestId('listing-review-criteria-list').locator('li')).toHaveText(CRITERIA);
  await expect(room.getByTestId('listing-review-waiting')).toHaveCount(0);
  const card = entryOf(room, 'in_review', approveId);
  await expect(card.getByRole('heading', { name: approveTitle })).toBeVisible();
  await expect(card.getByTestId('listing-review-state')).toHaveText('Waiting for review');
  await expect(card.getByTestId('listing-review-seller')).toHaveText(`TEST seller ${approveSeller.handle}`);
  await expect(card.getByTestId('listing-review-facts')).toContainText(`Seller account${approveVendor.userId}`);
  await expect(card.getByTestId('listing-review-facts')).toContainText(`Vendor id${approveVendor.vendorId}`);
  await expect(card.getByTestId('listing-review-price')).toHaveText('10 USDT');
  await expect(card.getByTestId('listing-review-period')).toHaveText('Every 30 days');
  await expect(card.getByTestId('listing-review-actions')).toHaveAttribute('data-waiting', 'false');
  await expect(card.getByTestId('control-blocked')).toHaveCount(0);
  await expect(entryOf(room, 'in_review', rejectId)).toBeVisible();
  // The step's picture: the queue with its criteria and the waiting listings.
  await stepPicture(page);
  await page.context().close();
});

test(`${J} #2 approves alone: a typed refusal needing a second founder, and nothing changes`, async ({ browser, stepPicture }) => {
  test.setTimeout(5 * 60_000);
  const { approveId } = started();
  const { page, room } = await deskOf(browser, 'a');
  const card = entryOf(room, 'in_review', approveId);
  await press(card.getByRole('group', { name: 'Decision' }).getByRole('button', { name: 'Approve', exact: true }));
  const packet = await ask(card, {
    reason: APPROVE_REASON,
    phrase: approvePhrase(approveId),
    button: 'Ask a second founder to approve: approve this listing',
  });
  run.write({ approvePacket: packet });

  // A cannot approve their own request: the console offers no approval to the founder who asked.
  const desk = card.getByTestId('control-desk');
  await expect(desk.getByTestId('packet-summary')).toContainText(
    'You made this request. It runs only after a different founder approves it.',
  );
  await desk.getByLabel(/to approve or run it$/).fill(approvePhrase(approveId));
  await expect(desk.getByRole('button', { name: 'Approve this request' })).toBeDisabled();
  await expect(desk).toContainText('You made this request. A different founder has to approve it.');

  // Running it alone: identity releases no approval, so svc-market refuses by its typed code and decides nothing.
  const reply = await runAsA(card, { packet, phrase: approvePhrase(approveId) });
  await expect(reply).toHaveAttribute('role', 'alert');
  await expect(reply).toContainText('Identity refused to release the approval');
  await expect(reply).toContainText('Most often the second founder has not approved yet');
  await expect(reply).toContainText('Code: action_approval.consume_failed');
  // The step's picture: the refusal on the founder's own desk.
  await stepPicture(page);

  // Nothing changed: still waiting, no decision in its audit, not on the public list.
  await room.getByRole('button', { name: 'Refresh the listing review' }).click();
  const still = entryOf(room, 'in_review', approveId);
  await expect(still.getByTestId('listing-review-state')).toHaveText('Waiting for review');
  await expect(still.getByTestId('listing-review-audit')).toHaveCount(0);
  expect(await publicIds()).not.toContain(approveId);
  expect(await ownListing(started().approveSeller, approveId)).toMatchObject({ status: 'in_review', reviewState: 'in_review' });
  await page.context().close();
});

test(`${J} #3 a second founder approves: the listing is approved, appears in the public list, with an audit row`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(5 * 60_000);
  const { approveId, approveSeller, approvePacket } = started('approvePacket');
  const b = await deskOf(browser, 'b');
  await approveAsB(entryOf(b.room, 'in_review', approveId), {
    packet: approvePacket,
    phrase: approvePhrase(approveId),
    listingId: approveId,
  });
  await b.page.context().close();

  const { page, room, founder } = await deskOf(browser, 'a');
  const reply = await runAsA(entryOf(room, 'in_review', approveId), { packet: approvePacket, phrase: approvePhrase(approveId) });
  await expect(reply).toContainText('svc-market answered: the listing is approved and on sale in the public list.');
  await room.getByRole('button', { name: 'Refresh the listing review' }).click();
  const card = entryOf(room, 'approved', approveId);
  await expect(card.getByTestId('listing-review-state')).toHaveText('Approved');
  const audit = card.getByTestId('listing-review-audit').locator('li');
  await expect(audit).toHaveCount(1);
  await expect(audit.first()).toHaveAttribute('data-action', 'approved');
  await expect(audit.first()).toHaveAttribute('data-actor', founder.userId);
  await expect(audit.first()).toContainText(`Reason: ${APPROVE_REASON}`);
  await expect(audit.first()).toContainText('approved at identity by');
  await expect(entryOf(room, 'in_review', approveId)).toHaveCount(0);
  // It is on sale: on the public list a shopper reads, and its seller reads it approved.
  expect(await publicIds()).toContain(approveId);
  expect(await ownListing(approveSeller, approveId)).toMatchObject({ status: 'active', reviewState: 'approved', reviewReason: null });
  // The step's picture: the approved listing with its audit row.
  await card.scrollIntoViewIfNeeded();
  await stepPicture(page);
  await page.context().close();
});

test(`${J} #4 rejects another with a reason: the seller sees the reason`, async ({ browser, page, stepPicture }) => {
  test.setTimeout(5 * 60_000);
  const { rejectId, rejectTitle, rejectSeller } = started();
  const a = await deskOf(browser, 'a');
  const card = entryOf(a.room, 'in_review', rejectId);
  await press(card.getByRole('group', { name: 'Decision' }).getByRole('button', { name: 'Reject', exact: true }));
  const packet = await ask(card, {
    reason: REJECT_REASON,
    phrase: rejectPhrase(rejectId),
    button: 'Ask a second founder to approve: reject this listing',
  });
  const b = await deskOf(browser, 'b');
  await approveAsB(entryOf(b.room, 'in_review', rejectId), { packet, phrase: rejectPhrase(rejectId), listingId: rejectId });
  await b.page.context().close();
  const reply = await runAsA(card, { packet, phrase: rejectPhrase(rejectId) });
  await expect(reply).toContainText('svc-market answered: the listing is rejected; its seller reads the reason.');
  await a.room.getByRole('button', { name: 'Refresh the listing review' }).click();
  const rejected = entryOf(a.room, 'rejected', rejectId);
  await expect(rejected.getByTestId('listing-review-state')).toHaveText('Rejected');
  await expect(rejected.getByTestId('listing-review-audit').locator('li').first()).toContainText(`Reason: ${REJECT_REASON}`);
  await a.page.context().close();
  expect(await publicIds()).not.toContain(rejectId);

  // The seller, signed in to the app, reads the state and the founders' reason on their own listing.
  expect(await ownListing(rejectSeller, rejectId)).toMatchObject({
    status: 'rejected',
    reviewState: 'rejected',
    reviewReason: REJECT_REASON,
  });
  await signIn(page, rejectSeller);
  await page.goto('/market/mine');
  const own = page.locator('article').filter({ has: page.getByRole('heading', { name: rejectTitle }) });
  await expect(own.locator('[data-review-state]')).toHaveAttribute('data-review-state', 'rejected');
  await expect(own.locator('[data-review-state]')).toHaveText('Rejected by the Market’s operators');
  await expect(own.getByTestId('market-review-reason')).toHaveText(REJECT_REASON);
  // The step's picture: the seller's own listing with the reason.
  await own.scrollIntoViewIfNeeded();
  await stepPicture(page);
});

test(`${J} #5 takes down an approved listing: it leaves the public list and the reason shows in the audit`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(5 * 60_000);
  const { approveId, approveSeller } = started();
  expect(await publicIds()).toContain(approveId);
  const a = await deskOf(browser, 'a');
  const card = entryOf(a.room, 'approved', approveId);
  const packet = await ask(card.getByTestId('listing-review-takedown'), {
    reason: TAKEDOWN_REASON,
    phrase: takedownPhrase(approveId),
    button: 'Ask a second founder to approve the takedown',
  });
  const b = await deskOf(browser, 'b');
  await approveAsB(entryOf(b.room, 'approved', approveId), { packet, phrase: takedownPhrase(approveId), listingId: approveId });
  await b.page.context().close();
  const reply = await runAsA(card, { packet, phrase: takedownPhrase(approveId) });
  await expect(reply).toContainText('svc-market answered and its returned listing is taken down.');

  await a.room.getByRole('button', { name: 'Refresh the listing review' }).click();
  const down = entryOf(a.room, 'taken_down', approveId);
  await expect(down.getByTestId('listing-review-state')).toHaveText('Taken down');
  const audit = down.getByTestId('listing-review-audit').locator('li');
  await expect(audit).toHaveCount(2);
  await expect(audit.nth(0)).toHaveAttribute('data-action', 'approved');
  await expect(audit.nth(1)).toHaveAttribute('data-action', 'taken_down');
  await expect(audit.nth(1)).toHaveAttribute('data-actor', a.founder.userId);
  await expect(audit.nth(1)).toContainText(`Reason: ${TAKEDOWN_REASON}`);
  await expect(entryOf(a.room, 'approved', approveId)).toHaveCount(0);
  // It left the public list, and its seller reads it taken down with the reason.
  expect(await publicIds()).not.toContain(approveId);
  expect(await ownListing(approveSeller, approveId)).toMatchObject({
    status: 'taken_down',
    reviewState: 'taken_down',
    reviewReason: TAKEDOWN_REASON,
  });
  // The step's picture: the taken-down listing with the reason in its audit.
  await down.scrollIntoViewIfNeeded();
  await stepPicture(a.page);
  await a.page.context().close();
});

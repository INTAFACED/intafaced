// World: book, restart
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { EDGE, ORIGIN, api, journeyState, restartService, STACK_PORTS, times, toUnits } from './stack.mjs';
import { signIn } from './desk.mjs';
import { codeOf, keyHolder, makeKey, withKey } from './developer.mjs';
import { bodyRows, tableIn } from './tables.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { ledgerView } from './venue-door.mjs';
import { ownSpotMarket } from './own-market.mjs';
import { clearOfDayTurn, DAY, dayTurnWait, minuteStart, utcDay } from './clock.mjs';
import {
  openVenueDesk,
  openVenuePage,
  sameDecimal,
  shownBalance,
  testDeposit,
  testVenue,
  otherTraderKey,
  otherTraderRun,
  venueBalance,
  venueInfo,
  venueForThisFile,
  venueRecord,
} from './venue.mjs';

// J-cex-spot-15, the steps a developer's bot takes through our API on the venue (docs/roadmap/journeys.json): one test
// per step, titled "J-cex-spot-15 #<n>". The journey's start is made once, as TEST setup: a verified TEST account with
// a live Trade key made in the browser, its TEST wallet, and one agent permission the wallet signed for the bot's own
// agent key (an `approve_agent` on the person's venue account, through the person's signed-in session: an API key can
// never approve an agent). From then on the bot is a program holding only the API key and the agent key: every call
// goes straight to Edge with the key, and every order it sends is signed by the agent key. The venue is the record of
// every order; the ledger posts nothing. Every figure is TEST.
const J = 'J-cex-spot-15';
const RUN = process.env.JOURNEY_RUN_ID ?? 'local';
const run = journeyState(`${J}-api-${RUN}`);
const SYMBOL = 'BTC-USDC';
/** A TEST limit buy resting under the TEST ladder and inside the venue's price band, so it stays open on the venue. */
const BUY = { amount: '0.001', price: '59000' };

test.describe.configure({ mode: 'default' });
venueForThisFile(test);
// #9 proves deposit arrival attribution on the private balances stream; balance-watch builds its seen-arrivals cursor
// from the account's first reading on this file's fresh venue, so keep arrivals offered for this file's venue only.
let restoreArrivalsNotOffered = false;
test.beforeAll(async () => {
  const sw = (await testVenue('/test/switches', {})).body;
  if (sw.arrivalsNotOffered) {
    expect((await testVenue('/test/switches', { arrivalsNotOffered: false })).status).toBe(200);
    restoreArrivalsNotOffered = true;
  }
});
test.afterAll(async () => {
  if (restoreArrivalsNotOffered) await testVenue('/test/switches', { arrivalsNotOffered: true });
});

function state() {
  const s = run.read();
  if (!s.key || !s.walletKey || !s.agentKey)
    throw new Error(`${J}'s TEST setup made no key, wallet and agent permission, so there is no bot`);
  const owner = privateKeyToAccount(s.walletKey).address.toLowerCase();
  const agent = privateKeyToAccount(s.agentKey);
  return { ...s, owner, agent, agentAddress: agent.address.toLowerCase() };
}

/** The prepared payload, signed by one key: the bot's own signing, no SDK. */
async function signWith(account, prepared) {
  const t = prepared.typedData;
  const signature = await account.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: account.address.toLowerCase() };
}

/** Prepare, sign with `signerAccount` and submit one action through the API key, as the bot sends it. */
async function send(s, intent, signerAccount = s.agent) {
  const prepared = await withKey(s.key, {
    method: 'POST',
    path: '/api/v1/venue/prepare',
    body: { owner: s.owner, signer: { role: 'agent', address: signerAccount.address.toLowerCase() }, intent },
  });
  if (prepared.status !== 200) return { prepared, sent: null };
  const signature = await signWith(signerAccount, prepared.body.prepared);
  const sent = await withKey(s.key, {
    method: 'POST',
    path: '/api/v1/venue/submit',
    body: { actionKey: prepared.body.actionKey, signature },
  });
  return { prepared, signature, sent };
}

const buy = (clientOrderKey) => ({
  kind: 'place_order',
  symbol: SYMBOL,
  side: 'buy',
  type: 'limit',
  amount: BUY.amount,
  price: BUY.price,
  timeInForce: 'GTC',
  reduceOnly: false,
  builderFee: null,
  clientOrderKey,
});

/** The bot reads its order by its own client id: the venue's record of it. */
const lookUp = (s, clientOrderKey) =>
  withKey(s.key, {
    path: `/api/v1/venue/orders/by-client-id?owner=${s.owner}&clientOrderKey=${encodeURIComponent(clientOrderKey)}`,
  });

/** The order page's heading (side, market, status) and one of its labelled facts. */
const orderHeading = (page) => page.getByTestId('venue-order-heading');
const orderFact = (page, label) =>
  page
    .getByTestId('venue-order-facts')
    .getByTestId('venue-order-row')
    .filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) })
    .locator('dd');

/**
 * TEST setup, not a journey step (the journey's Starts): a verified passkey account, one live Trade key made through
 * /uc/safe/api-keys/new, this run's TEST wallet with TEST 1000 USDC on its own venue account (the TEST venue's deposit
 * control), and the agent permission: the wallet signs `approve_agent` for a fresh agent key the bot holds.
 */
test.beforeAll(async ({ browser }) => {
  if (process.env.JOURNEY_RUN_ID && run.read().agentKey) return;
  test.setTimeout(300_000);
  const { page, who } = await keyHolder(browser, 'cs15a');
  try {
    const key = await makeKey(page, { name: 'spot-bot' });
    expect(key).toBeTruthy();
    const walletKey = testWalletKey();
    const wallet = privateKeyToAccount(walletKey);
    const owner = wallet.address.toLowerCase();
    expect(await testDeposit(owner, 'USDC', '1000', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
    const agentKey = generatePrivateKey();
    const agentAddress = privateKeyToAccount(agentKey).address.toLowerCase();
    const person = await api(who);
    const actionKey = `bot-agent:${person.userId}:${J}:${RUN}`;
    const prepared = await person.post('/api/v1/venue/prepare', {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress, agentName: 'TEST spot bot', validUntil: null },
      actionKey,
    });
    expect(prepared.status, JSON.stringify(prepared.body)).toBe(200);
    const approved = await person.post('/api/v1/venue/submit', { actionKey, signature: await signWith(wallet, prepared.body.prepared) });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.outcome).toMatchObject({ definite: true, accepted: true });
    run.reset({ who, key, walletKey, agentKey });
  } finally {
    await page.close();
  }
});

test(`${J} #4 reads which order types the API accepts: the same list the ticket shows`, async ({ page, stepPicture }) => {
  test.setTimeout(240_000);
  const s = state();
  // The venue's own record of this spot market, read straight from the TEST venue.
  const venueMarket = (await venueRecord(s.owner, '/markets')).value.find((m) => m.symbol === SYMBOL);
  expect(venueMarket, `${SYMBOL} is listed on the TEST venue`).toBeTruthy();

  // What the API itself says it takes: GET /api/v1/order-types, through the edge, matching the venue's spot market.
  const answer = await page.request.get('/api/v1/order-types');
  expect(answer.status(), await answer.text()).toBe(200);
  const published = await answer.json();
  expect(published.source).toBe('venue');
  expect(published.symbol).toBe(SYMBOL);
  expect(published.accepted.map((row) => row.id)).toEqual(venueMarket.orderTypes.filter((x) => x === 'limit' || x === 'market'));
  for (const row of published.accepted) {
    for (const tif of row.timeInForce) expect(venueMarket.timeInForce).toContain(tif);
  }
  // Asking by explicit symbol returns the same list; an unlisted symbol refuses by name.
  const bySymbol = await page.request.get(`/api/v1/order-types?symbol=${encodeURIComponent(SYMBOL)}`);
  expect(bySymbol.status(), await bySymbol.text()).toBe(200);
  expect(await bySymbol.json()).toEqual(published);
  const unknown = await page.request.get('/api/v1/order-types?symbol=NO-SUCH-PAIR');
  expect(unknown.status(), await unknown.text()).toBe(400);
  expect((await unknown.json()).intafacedCode).toBe('trade.venue.unknown_market');

  // The portal's page names each accepted type and each refused type, in the API's order, with each example body whole.
  await page.goto('/developers');
  await page.getByRole('main').getByRole('link', { name: 'Order types', exact: true }).click();
  await expect(page).toHaveURL(/\/developers\/order-types$/);
  const accepted = page.getByTestId('order-types-accepted').locator('tbody tr');
  await expect(accepted).toHaveCount(published.accepted.length);
  expect(await accepted.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-type')))).toEqual(
    published.accepted.map((row) => row.id),
  );
  const docNames = (await accepted.locator('th').allInnerTexts()).map((name) => name.trim());
  const examples = await accepted.locator('pre').allInnerTexts();
  expect(examples.map((text) => JSON.parse(text))).toEqual(published.accepted.map((row) => row.send.example));
  const refused = page.getByTestId('order-types-refused').locator('tbody tr');
  await expect(refused).toHaveCount(published.refused.length);
  expect(await refused.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-type')))).toEqual(
    published.refused.map((row) => row.id),
  );
  const docRefused = (await refused.locator('th').allInnerTexts()).map((name) => name.trim());
  for (const row of published.refused) {
    await expect(page.locator(`[data-testid="order-types-refused"] tbody tr[data-type="${row.id}"]`)).toContainText(row.code);
  }

  // The launch venue spot ticket a person sees: its type tabs, in order, and the kinds it lists as not offered.
  await openVenueDesk(page, s.who, `/trade/spot/${SYMBOL}`, s.walletKey);
  const ticket = page.getByTestId('dk-order');
  const tabs = ticket.getByRole('tablist', { name: 'Order type', exact: true }).getByRole('tab');
  await expect(tabs.first()).toBeVisible();
  const ticketNames = (await tabs.allInnerTexts()).map((name) => name.trim());
  expect(ticketNames, 'the API lists exactly the venue ticket’s types, in the ticket’s order').toEqual(docNames);
  const notOffered = ticket.getByTestId('venue-order-types').getByRole('button');
  await expect(notOffered).toHaveCount(docRefused.length);
  for (const btn of await notOffered.all()) await expect(btn).toBeDisabled();
  expect(
    await notOffered.evaluateAll((btns) => btns.map((b) => b.getAttribute('data-not-offered'))),
    'the API refuses the exact types the venue ticket disables, in order',
  ).toEqual(published.refused.map((row) => row.id));
  await expect(notOffered).toHaveText(docRefused.map((name) => `${name}: not offered by this venue`));
  await ticket.scrollIntoViewIfNeeded();
  await stepPicture();
});

test(`${J} #5 places an order with a client id through our API, looks it up by client id, cancels by client id: the venue order, then its state, then its cancel; a repeat returns the first outcome; the API signs with the user's agent permission only`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const s = state();
  // The agent permission is on the venue's own record of the account: the bot's key, named, approved by the wallet.
  const agents = (await venueRecord(s.owner, '/agents')).value;
  expect(agents.map((a) => a.address)).toContain(s.agentAddress);
  const clientId = `bot:${RUN}:${test.info().retry}:${Date.now().toString(36)}`;

  // ── Place: one venue order, under the bot's client id, signed by the agent key ──────────────────────────────────
  const placed = await send(s, buy(clientId));
  expect(placed.prepared.status, JSON.stringify(placed.prepared.body)).toBe(200);
  expect(placed.prepared.body.prepared.intent.clientOrderKey).toBe(clientId);
  expect(placed.sent.status, JSON.stringify(placed.sent.body)).toBe(200);
  expect(placed.sent.body.outcome).toMatchObject({ definite: true, accepted: true });
  const venueOrderId = placed.sent.body.outcome.order.venueOrderId;
  expect(venueOrderId).toBeTruthy();
  expect(placed.signature.signedBy).toBe(s.agentAddress);
  const cloid = placed.prepared.body.prepared.venueClientOrderId;
  const onVenue = (await venueRecord(s.owner, '/open-orders')).value.filter((o) => o.venueClientOrderId === cloid);
  expect(onVenue).toHaveLength(1);
  expect(onVenue[0]).toMatchObject({ venueOrderId, status: 'open', symbol: SYMBOL, side: 'buy' });

  // ── Look up by client id: the venue's own state of that order ──────────────────────────────────────────────────
  const found = await lookUp(s, clientId);
  expect(found.status, JSON.stringify(found.body)).toBe(200);
  expect(found.body.value).toMatchObject({ venueOrderId, venueClientOrderId: cloid, status: 'open', symbol: SYMBOL, side: 'buy' });
  expect(Number(found.body.value.amount)).toBe(Number(BUY.amount));
  expect(Number(found.body.value.price)).toBe(Number(BUY.price));
  // The same order as the person sees it in the app: its own page, under the bot's venue client order id, open.
  await openVenuePage(page, s.who, `/trade/orders/${cloid}`, s.walletKey);
  await expect(orderHeading(page)).toContainText(`Buy ${SYMBOL}`);
  await expect(orderHeading(page).locator('[data-cell="status"]')).toHaveText('Open');
  await expect(orderFact(page, 'Venue client order ID')).toHaveText(cloid);

  // ── A repeat of the same client id returns the first outcome, and the venue still has one order ────────────────
  const again = await send(s, buy(clientId));
  expect(again.prepared.status, JSON.stringify(again.prepared.body)).toBe(200);
  expect(again.prepared.body).toMatchObject({ reused: true, signed: true });
  expect(again.sent.status, JSON.stringify(again.sent.body)).toBe(200);
  expect(again.sent.body.outcome).toEqual(placed.sent.body.outcome);
  expect((await venueRecord(s.owner, '/open-orders')).value.filter((o) => o.venueClientOrderId === cloid)).toHaveLength(1);

  // ── Cancel by client id, signed by the agent key: the venue's cancel, then the order's state reads cancelled ───
  const cancel = { kind: 'cancel_order', symbol: SYMBOL, clientOrderKey: clientId };
  const cancelled = await send(s, cancel);
  expect(cancelled.prepared.status, JSON.stringify(cancelled.prepared.body)).toBe(200);
  expect(cancelled.sent.status, JSON.stringify(cancelled.sent.body)).toBe(200);
  expect(cancelled.sent.body.outcome).toMatchObject({ definite: true, accepted: true });
  expect(cancelled.signature.signedBy).toBe(s.agentAddress);
  await expect
    .poll(
      async () => {
        const after = await lookUp(s, clientId);
        expect(after.status, JSON.stringify(after.body)).toBe(200);
        return after.body.value;
      },
      { timeout: 15_000 },
    )
    .toMatchObject({ venueOrderId, status: 'canceled' });
  await expect
    .poll(async () => (await venueRecord(s.owner, '/open-orders')).value.filter((o) => o.venueClientOrderId === cloid), {
      timeout: 15_000,
    })
    .toHaveLength(0);
  // Its page now reads the venue's cancel: Cancelled, nothing filled.
  await page.reload();
  await expect(orderHeading(page).locator('[data-cell="status"]')).toHaveText('Cancelled', { timeout: 30_000 });
  await expect(orderFact(page, 'Venue client order ID')).toHaveText(cloid);
  await expect(page.getByText('Nothing has filled.', { exact: true })).toBeVisible();
  // A repeat of the cancel returns the first cancel's outcome; nothing more is sent.
  const cancelAgain = await send(s, cancel);
  expect(cancelAgain.prepared.body).toMatchObject({ reused: true, signed: true });
  expect(cancelAgain.sent.body.outcome).toEqual(cancelled.sent.body.outcome);

  // ── The agent permission only: a key the wallet never approved can't place, and the agent key can't withdraw ──
  const stranger = privateKeyToAccount(generatePrivateKey());
  const unapproved = await send(s, buy(`${clientId}:stranger`), stranger);
  // Refused before anything is signed: the venue lists no such agent on the account.
  expect(unapproved.prepared.status, JSON.stringify(unapproved.prepared.body)).toBe(422);
  expect(unapproved.prepared.body.intafacedCode).toBe('trade.venue.signer_not_authorised');
  expect(unapproved.sent).toBeNull();
  // Nothing of it rests on the venue: the account has no open order at all after the bot's cancel.
  expect((await venueRecord(s.owner, '/open-orders')).value).toHaveLength(0);
  const usdcBefore = (await venueRecord(s.owner, '/balances')).value.find((b) => b.asset === 'USDC');
  const withdraw = await send(s, {
    kind: 'withdraw',
    asset: 'USDC',
    amount: '10',
    destination: s.owner,
    withdrawalKey: `withdraw:${RUN}:${clientId}`,
  });
  // A withdrawal is the wallet's alone: an API key can never even prepare one.
  expect(withdraw.prepared.status, JSON.stringify(withdraw.prepared.body)).toBe(403);
  expect(withdraw.prepared.body.intafacedCode).toBe('scope.interactive_only');
  expect(withdraw.sent).toBeNull();
  expect((await venueRecord(s.owner, '/balances')).value.find((b) => b.asset === 'USDC')).toEqual(usdcBefore);
  // The step ends on the bot's order as the person sees it: the venue's cancel of it.
  await expect(orderHeading(page).locator('[data-cell="status"]')).toHaveText('Cancelled');
  await stepPicture();
});

/** The demo trade: a TEST buy of this many TEST coins at this TEST price, against one other TEST trader's resting sell. */
const DEMO = { amount: '0.1', price: '100' };
const DEMO_MAKER = 'cs15-demo-maker';

test(`${J} #8 trades in the demo environment: demo/test-venue assets only with no visible TEST UI label; no ledger entry for real money`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const s = state();
  // ── The demo environment, as the bot reads it with its key: the stack's TEST venue, nothing in our ledger. `label` and
  // `test` are the API's machine fields a bot reads to know it is in the demo; no screen shows them (the step's "no visible
  // TEST UI label" is checked on the order page below). ──
  const venue = await venueInfo();
  const demo = await withKey(s.key, { path: '/api/v1/venue/demo' });
  expect(demo.status, JSON.stringify(demo.body)).toBe(200);
  expect(demo.body).toEqual({
    environment: 'demo',
    venueId: venue.id,
    displayName: venue.displayName,
    proofLevel: expect.any(String),
    label: 'TEST',
    ledger: 'none',
  });
  expect(demo.body.proofLevel).not.toBe('live');

  // TEST setup: a TEST market of this step's own (no other file trades it), and one other TEST trader resting a sell on it.
  const market = await ownSpotMarket(J, 'CSD', 'A');
  const makerOwner = otherTraderKey(DEMO_MAKER).address.toLowerCase();
  expect(await testDeposit(makerOwner, market.base, '1', depositRef())).toBe(true);
  const resting = await otherTraderRun(DEMO_MAKER, {
    kind: 'place_order',
    symbol: market.symbol,
    side: 'sell',
    type: 'limit',
    amount: DEMO.amount,
    price: DEMO.price,
    timeInForce: 'GTC',
    reduceOnly: false,
    builderFee: null,
    clientOrderKey: `order:${makerOwner}:cs15-demo-${RUN}-${test.info().retry}-${Date.now().toString(36)}`,
  });
  expect(resting.outcome ?? resting, JSON.stringify(resting).slice(0, 300)).toMatchObject({ definite: true, accepted: true });
  const ledgerBefore = await ledgerView(s.who);
  const baseBefore = await venueBalance(s.owner, market.base);
  const usdcBefore = await venueBalance(s.owner, 'USDC');

  // ── The bot's buy in the demo, immediate-or-cancel at the resting price, signed by the agent key ──
  const clientId = `demo:${RUN}:${test.info().retry}:${Date.now().toString(36)}`;
  const intent = {
    kind: 'place_order',
    symbol: market.symbol,
    side: 'buy',
    type: 'limit',
    amount: DEMO.amount,
    price: DEMO.price,
    timeInForce: 'IOC',
    reduceOnly: false,
    builderFee: null,
    clientOrderKey: clientId,
  };
  // The venue door reads its market list again at most once every 5 s (svc-trade user-venue-door.ts, MARKET_MISS_REREAD_MS),
  // so a market added just now can be refused `unknown_market` until that re-read: the same prepare (it sends nothing) until
  // the door lists it.
  let prepared;
  await expect(async () => {
    prepared = await withKey(s.key, {
      method: 'POST',
      path: '/api/v1/venue/prepare',
      body: { owner: s.owner, signer: { role: 'agent', address: s.agentAddress }, intent, venueId: demo.body.venueId },
    });
    expect(prepared.body?.intafacedCode, JSON.stringify(prepared.body)).not.toBe('trade.venue.unknown_market');
  }).toPass({ timeout: 20_000, intervals: [2_000] });
  expect(prepared.status, JSON.stringify(prepared.body)).toBe(200);
  // Every answer names the environment it was made in: the demo, TEST.
  expect(prepared.body).toMatchObject({ environment: 'demo', test: true });
  expect(prepared.body.prepared.venueId).toBe(demo.body.venueId);
  const signature = await signWith(s.agent, prepared.body.prepared);
  const sent = await withKey(s.key, {
    method: 'POST',
    path: '/api/v1/venue/submit',
    body: { actionKey: prepared.body.actionKey, signature },
  });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  expect(sent.body).toMatchObject({ environment: 'demo', test: true, outcome: { definite: true, accepted: true } });
  const cloid = prepared.body.prepared.venueClientOrderId;
  const found = await lookUp(s, clientId);
  expect(found.body.value).toMatchObject({ venueClientOrderId: cloid, status: 'filled', symbol: market.symbol, side: 'buy' });

  // ── TEST assets only: the trade moved the account's TEST balances on the TEST venue by exactly its fills ──
  const fills = (await venueRecord(s.owner, '/fills', { since: '2020-01-01T00:00:00.000Z' })).value.filter(
    (f) => f.venueClientOrderId === cloid,
  );
  expect(fills.length).toBeGreaterThan(0);
  const sum = (pick) => fills.reduce((n, f) => n + pick(f), 0n);
  const fee = (asset) => sum((f) => (f.feeAsset === asset ? toUnits(f.venueFee) + toUnits(f.builderFee) : 0n));
  expect(sum((f) => toUnits(f.amount))).toBe(toUnits(DEMO.amount));
  const baseAfter = await venueBalance(s.owner, market.base);
  const usdcAfter = await venueBalance(s.owner, 'USDC');
  expect(toUnits(baseAfter.total) - toUnits(baseBefore.total)).toBe(toUnits(DEMO.amount) - fee(market.base));
  expect(toUnits(usdcBefore.total) - toUnits(usdcAfter.total)).toBe(sum((f) => times(f.price, f.amount)) + fee('USDC'));
  // The bot reads the same TEST balances through our API on the demo venue: the venue's own figures.
  const read = await withKey(s.key, { path: `/api/v1/venue/balances?owner=${s.owner}&venueId=${demo.body.venueId}` });
  expect(read.status, JSON.stringify(read.body)).toBe(200);
  expect(read.body.value.find((b) => b.asset === market.base).total).toBe(baseAfter.total);
  expect(read.body.value.find((b) => b.asset === 'USDC').total).toBe(usdcAfter.total);

  // ── No ledger entry for real money: the person's balances in our ledger are as they were before the demo trade ──
  expect(await ledgerView(s.who)).toEqual(ledgerBefore);

  // ── The step ends on the demo trade as the person sees it: its order page, filled, with no visible TEST label anywhere
  // on the screen (the owner's rule: no visible TEST on customer screens; the demo stays marked on the backend: environment
  // demo, test true) ──
  await openVenuePage(page, s.who, `/trade/orders/${cloid}`, s.walletKey);
  await expect(orderHeading(page)).toContainText(`Buy ${market.symbol}`);
  await expect(orderHeading(page).locator('[data-cell="status"]')).toHaveText('Filled', { timeout: 30_000 });
  await expect(orderHeading(page).getByTestId('venue-test')).toHaveCount(0);
  // The only visible TEST words allowed are the venue's own name (the stack's simulator calls itself "TEST venue
  // simulator"; the beta's venue serves its own name): no TEST label, pill or badge of ours on any part of the screen.
  const shown = await page
    .getByText(/\bTEST\b/)
    .filter({ visible: true })
    .allInnerTexts();
  const labels = shown.filter((text) => /\bTEST\b/.test(text.replaceAll(demo.body.displayName, '')));
  expect(labels, 'no visible TEST UI label on the demo trade').toEqual([]);
  await expect(page.getByTestId('venue-order-fill')).toHaveCount(fills.length);
  await stepPicture();
});

/** A chain-transfer-shaped TEST deposit reference of its own (`<chainId>:<txHash>:<logIndex>`). */
const depositRef = () => `84532:0x${randomBytes(32).toString('hex')}:0`;

/**
 * The bot's own private stream: a stream token its API key asks identity for, then a WebSocket straight to the stream
 * service with `?channel=balances`. Keeps every frame, parsed.
 */
async function openBalances(key) {
  const minted = await withKey(key, { method: 'POST', path: '/api/v1/stream/token', body: {} });
  expect(minted.status, `the key gets a stream token: ${JSON.stringify(minted.body).slice(0, 300)}`).toBe(200);
  const url = `ws://127.0.0.1:${STACK_PORTS.ws}/private/stream?access_token=${encodeURIComponent(minted.body.token)}&channel=balances`;
  const socket = new WebSocket(url);
  const frames = [];
  socket.addEventListener('message', (event) => frames.push(JSON.parse(String(event.data))));
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('the private balances stream did not open')), { once: true });
  });
  return { frames, close: () => socket.close() };
}

/**
 * The person's newest venue balance change delivered to the stream once more: their newest trade.venue_balance.updated on
 * the stack's bus, published again with its payload unchanged (the same change id) under a new envelope key, so the bus
 * does not drop it as its own duplicate and the stream is what must ignore it. Returns the payload.
 */
function redeliverBalanceChange(userId) {
  const code = `
    import { connect } from 'nats';
    import { EVENT_CATALOG, JetStreamEventBus, decodeEnvelope, streamName } from '@intafaced/events';
    const { NATS_URL: servers, NATS_STREAM_PREFIX: prefix, USER_ID: userId } = process.env;
    const subject = EVENT_CATALOG.venueBalanceChanged.subject;
    const nc = await connect({ servers });
    const jsm = await nc.jetstreamManager();
    const stream = streamName(EVENT_CATALOG.venueBalanceChanged.service, prefix);
    const { state } = await jsm.streams.info(stream);
    let payload;
    for (let seq = state.last_seq; seq >= state.first_seq && !payload; seq -= 1) {
      const m = await jsm.streams.getMessage(stream, { seq }).catch(() => null);
      if (m?.subject !== subject) continue;
      const env = decodeEnvelope(m.data);
      if (env.payload.userId === userId) payload = env.payload;
    }
    await nc.close();
    if (!payload) throw new Error('no ' + subject + ' for ' + userId + ' in ' + stream);
    const bus = await JetStreamEventBus.connect({ servers, producer: 'svc-trade', streamPrefix: prefix });
    await bus.publish('venueBalanceChanged', payload, { idempotencyKey: payload.changeId + ':again:' + Date.now() });
    await bus.close();
    console.log(JSON.stringify(payload));`;
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: path.join(root, 'packages', 'events'),
    env: { ...process.env, NATS_URL: `nats://127.0.0.1:${STACK_PORTS.nats}`, NATS_STREAM_PREFIX: 'LOCAL_TEST', USER_ID: userId },
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (r.status !== 0) throw new Error(`delivering the balance change again failed: ${(r.stderr || r.stdout).slice(0, 500)}`);
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
}

test(`${J} #9 subscribes to the private balances stream: one event per change in the venue balance, with its source and the new total; a duplicate id is ignored`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const s = state();
  const person = await api(s.who);
  const stream = await openBalances(s.key);
  try {
    // The channel the bot named is the one it gets, with the stream's bus attached.
    await expect.poll(() => stream.frames.find((f) => f.channel === 'balances' && f.type === 'ready')?.bus, { timeout: 15_000 }).toBe(true);
    const changes = () => stream.frames.filter((f) => f.channel === 'balances' && f.type === 'balance');

    // ── One change: a TEST deposit to the person's venue account. One event, its source the deposit, its total the venue's
    const first = depositRef();
    expect(await testDeposit(s.owner, 'USDC', '25', first)).toBe(true);
    await expect.poll(() => changes().length, { timeout: 30_000, message: 'the deposit arrives on the stream' }).toBe(1);
    const afterFirst = await venueBalance(s.owner, 'USDC');
    const one = changes()[0];
    expect(one).toMatchObject({
      userId: person.userId,
      owner: s.owner,
      subAccount: null,
      asset: 'USDC',
      source: 'deposit',
      sourceId: first,
    });
    expect(sameDecimal(one.change, '25'), `change ${one.change}`).toBe(true);
    expect(sameDecimal(one.total, afterFirst.total), `the event's total ${one.total} is the venue's ${afterFirst.total}`).toBe(true);
    expect(one.changeId).toContain(first);

    // ── The same change delivered again on the bus, the same id: ignored ────────────────────────────────────────────
    const again = redeliverBalanceChange(person.userId);
    expect(again.changeId).toBe(one.changeId);

    // ── A second change: the next event is that change, never the repeat, with the venue's new total ───────────────
    const second = depositRef();
    expect(await testDeposit(s.owner, 'USDC', '5', second)).toBe(true);
    await expect
      .poll(() => changes().length, { timeout: 30_000, message: 'the second deposit arrives on the stream' })
      .toBeGreaterThanOrEqual(2);
    const afterSecond = await venueBalance(s.owner, 'USDC');
    expect(changes().map((c) => c.sourceId)).toEqual([first, second]);
    expect(new Set(changes().map((c) => c.changeId)).size).toBe(2);
    const two = changes()[1];
    expect(two).toMatchObject({ source: 'deposit', asset: 'USDC' });
    expect(sameDecimal(two.change, '5')).toBe(true);
    expect(sameDecimal(two.total, afterSecond.total), `the event's total ${two.total} is the venue's ${afterSecond.total}`).toBe(true);

    // ── What the person sees of it: their desk's venue balance reads the stream's last total ─────────────────────────
    await openVenueDesk(page, s.who, '/trade/futures', s.walletKey);
    await expect.poll(async () => sameDecimal((await shownBalance(page, 'USDC')).total, two.total), { timeout: 15_000 }).toBe(true);
    await stepPicture();
  } finally {
    stream.close();
  }
});

// ── #7: the per-user budget and a blank per-key budget ───────────────────────────────────────────────────────────────
// The route the bot reads (a read on the trade door); its cost comes from the edge's published cost table.
const BALANCE = '/api/v1/account/balance';
// Restarting identity with this LOCAL TEST switch leaves its TEST tiers blank (tooling/profiles/test-owner-values).
const TIERS_SWITCH = 'LOCAL_STACK_IDENTITY_RATE_LIMITS';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The published limits, read where a developer reads them: identity's tiers and the edge's cost for `BALANCE`. */
async function publishedLimits() {
  const tiers = await (await fetch(`${EDGE}/api/identity/trpc/apiRateTiers`, { headers: { origin: ORIGIN } })).json();
  const costs = await (await fetch(`${EDGE}/api/edge/rate-limits/costs`, { headers: { origin: ORIGIN } })).json();
  const tier = (id) => tiers.result.data.tiers.find((t) => t.id === id);
  const cost = costs.costs.find((row) => row.route === `GET ${BALANCE}`)?.cost;
  return { base: tier('base'), user: tier('user'), cost };
}

test(`${J} #7 goes over the per-user budget: edge.rate_limited with the reset time; a blank per-key budget refuses and no key is issued`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  // A developer of their own, with two live Trade keys: the per-user budget is what both spend together.
  const { page } = await keyHolder(browser, 'cs15r');
  try {
    const first = await makeKey(page, { name: 'bot-a' });
    const second = await makeKey(page, { name: 'bot-b' });
    const { base, user, cost } = await publishedLimits();
    expect(base, 'the base tier is published').toBeTruthy();
    expect(user, 'the per-user budget is published').toBeTruthy();
    expect(cost).toBeGreaterThan(0);

    // The published limits page lists the per-user budget with its own numbers.
    await page.goto('/developers/rate-limits');
    const row = bodyRows(tableIn(page, 'Rate-limit tiers')).filter({ hasText: /^Per user/ });
    await expect(row).toHaveCount(1);
    // The table prints each figure as identity publishes it (digits, no grouping).
    await expect(row.getByRole('cell').nth(0)).toHaveText(String(user.burst));
    await expect(row.getByRole('cell').nth(1)).toHaveText(String(user.refillPerMinute));

    // Each key sends fewer calls than its own burst, together a third more than the per-user budget, all at once. Each
    // key's own bucket holds every call it sends, so whatever is refused is refused by the per-user budget alone.
    const perKey = Math.floor((user.burst / cost) * (2 / 3));
    expect(perKey * cost, `each key's ${perKey} calls fit its own burst of ${base.burst}`).toBeLessThanOrEqual(base.burst);
    expect(2 * perKey * cost, 'together they are past the per-user budget').toBeGreaterThan(user.burst);
    // A fresh account: its keys and its per-user budget have spent nothing on the trade door, so every bucket is full.
    const started = Date.now();
    const replies = await Promise.all(
      [first, second].flatMap((key) => Array.from({ length: perKey }, () => withKey(key, { path: BALANCE }))),
    );
    const elapsedMs = Date.now() - started;
    const allowed = replies.filter((r) => r.status !== 429);
    const refused = replies.filter((r) => r.status === 429);
    for (const r of allowed) expect(r.status, JSON.stringify(r.body)).toBe(200);
    // Allowed up to the per-user budget (plus only what refilled while the calls were in flight), then refused.
    expect(allowed.length).toBeGreaterThanOrEqual(Math.floor(user.burst / cost));
    expect(allowed.length).toBeLessThanOrEqual(Math.floor((user.burst + (user.refillPerMinute / 60_000) * elapsedMs) / cost));
    expect(refused.length).toBeGreaterThan(0);
    for (const limited of refused) {
      expect(codeOf(limited.body), JSON.stringify(limited.body)).toBe('edge.rate_limited');
      // The reason: the per-user budget is spent, not the key's own bucket.
      expect(limited.body.reason).toBe('user');
      // The reset time: whole seconds until the budget holds one call's cost again, in the body and the header.
      expect(Number.isInteger(limited.body.retryAfterSeconds), JSON.stringify(limited.body)).toBe(true);
      expect(limited.body.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(limited.body.retryAfterSeconds).toBeLessThanOrEqual(Math.ceil(cost / (user.refillPerMinute / 60)));
      expect(limited.headers.get('retry-after')).toBe(String(limited.body.retryAfterSeconds));
      expect(limited.headers.get('x-ratelimit-reason')).toBe('user');
      expect(limited.body.requestId).toMatch(UUID);
    }
    // Once that time has passed, the refused key's next call goes through: its first try comes after the longest wait named.
    const waitMs = Math.max(...refused.map((r) => r.body.retryAfterSeconds)) * 1000;
    await expect
      .poll(async () => (await withKey(second, { path: BALANCE })).status, { intervals: [waitMs + 250, 1_000], timeout: waitMs + 5_000 })
      .toBe(200);

    // ── A blank per-key budget: identity with its TEST tiers blank refuses the key, and no key is issued ─────────────
    await page.goto('/uc/safe/api-keys');
    const keyRows = page.getByTestId('api-keys__table').locator('tbody tr');
    await expect(keyRows).toHaveCount(2);
    await restartService('identity', { [TIERS_SWITCH]: 'off' });
    try {
      await page.goto('/uc/safe/api-keys/new');
      await page.getByLabel('Key name', { exact: true }).fill('bot-c');
      await page.getByLabel('Trade', { exact: true }).check();
      await page.getByRole('button', { name: 'Create with a passkey', exact: true }).click();
      await expect(page.getByRole('alert')).toHaveText(
        'No rate budget is set for API keys yet, so a key could make no call. No key was issued.',
      );
      await expect(page.getByRole('heading', { name: 'Your new key', exact: true })).toHaveCount(0);
      await stepPicture(page);
      // No key was issued: the account still holds its two.
      await page.goto('/uc/safe/api-keys');
      await expect(keyRows).toHaveCount(2);
      await expect(page.getByTestId('api-keys__table').getByRole('link', { name: 'bot-c', exact: true })).toHaveCount(0);
    } finally {
      await restartService('identity', { [TIERS_SWITCH]: null });
    }
  } finally {
    await page.context().close();
  }
});

// ── #10: historical tick, book and trade data downloads with checksum ──────────────────────────────────────────────────
// On the launch desk our own book is off: the files are the venue's public prints and book on a market we list, as
// INTAFACED read them. #10's market is a fresh TEST spot market on the TEST venue, so its files hold only what this step
// puts there: an outside TEST buyer first rests a bid of REST.qty at REST.price, a seller rests 1 at PRINT, and the buyer
// crosses it, so the one print is a buy of 1 at PRINT. Every book capture after the bid holds the bid, and the ask until
// it traded; an empty book is never captured.
const HISTORY_BOOK_SWITCH = 'LOCAL_STACK_TRADE_HISTORY_BOOK_INTERVAL';
const VENUE_PROVENANCE = "the venue's public prints and book, as INTAFACED read them";
const PRINT = '42';
const REST = { price: '40', qty: '0.5' };

/** #10's market: a fresh TEST venue market with one print of 1 at PRINT and one resting bid. `{ symbol }`. */
async function printedMarket() {
  const { symbol, base } = await ownSpotMarket(J, 'HS', 'T');
  const { chainId } = await venueInfo();
  const ref = () => `${chainId}:0x${randomBytes(32).toString('hex')}:0`;
  const [seller, buyer] = ['seller', 'buyer'].map((role) => `j-cex-spot-15-10-${role}-${base}`);
  expect(await testDeposit(otherTraderKey(seller).address, base, '1', ref())).toBe(true);
  expect(await testDeposit(otherTraderKey(buyer).address, 'USDC', '100', ref())).toBe(true);
  const order = (name, side, amount, price, tag) =>
    otherTraderRun(name, {
      kind: 'place_order',
      symbol,
      side,
      type: 'limit',
      amount,
      price,
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: `order:${otherTraderKey(name).address.toLowerCase()}:${name}:${tag}`,
    });
  await order(buyer, 'buy', REST.qty, REST.price, 'rest');
  await order(seller, 'sell', '1', PRINT, 'print');
  await order(buyer, 'buy', '1', PRINT, 'print');
  return { symbol };
}

const same = (a, b) => toUnits(String(a)) === toUnits(String(b));

test(`${J} #10 downloads historical tick, book and trade data: a file for a published window with its checksum`, async ({
  page,
  stepPicture,
}) => {
  // Every file this step reads is for one UTC day, the print's: start only when the day has the whole step left, or a
  // print just before 00:00Z lands in the day before the one read after it, and book captures spill into the next.
  // The timeout asks a second more of the day than the wait does, so a wait computed a moment later is never longer.
  const oneDay = 300_000;
  test.setTimeout(oneDay + dayTurnWait(Date.now(), oneDay + 1_000));
  await clearOfDayTurn(page, oneDay);
  const s = state();

  // ── Documented schemas: the venue's prints and book, never an account or order of anyone's ──────────────────────────
  const schemasRes = await page.request.get('/api/v1/history/schemas');
  expect(schemasRes.status(), await schemasRes.text()).toBe(200);
  const schemasBody = await schemasRes.json();
  expect(schemasBody.provenance).toBe(VENUE_PROVENANCE);
  expect(schemasBody.schemas.map((entry) => entry.kind)).toEqual(['trades', 'candles', 'book_snapshots']);
  for (const entry of schemasBody.schemas) {
    expect(entry).toMatchObject({ format: 'ndjson', compression: 'gzip', checksumAlgorithm: 'sha256', provenance: VENUE_PROVENANCE });
    expect(entry.fields.some((f) => /user|account|orderId/i.test(f.name))).toBe(false);
  }

  // ── Published files for this market's UTC day: trades, candles and book snapshots ───────────────────────────────────
  const today = utcDay(Date.now());
  const { symbol } = await printedMarket();
  const list = `/api/v1/history/datasets?symbol=${encodeURIComponent(symbol)}`;
  let published = null;
  await expect
    .poll(
      async () => {
        const res = await page.request.get(list);
        if (res.status() !== 200) return [];
        published = await res.json();
        return [...new Set(published.datasets.map((d) => d.kind))].sort();
      },
      { timeout: 90_000, intervals: [1_000, 2_000], message: 'trades, candles and book_snapshots files for the market are published' },
    )
    .toEqual(['book_snapshots', 'candles', 'trades']);
  expect(published.bookSnapshotsStatus).toBe('configured');
  expect(published.bookIntervalMs).toBeGreaterThan(0);

  // The bot's API key reads the exact same file list through Edge's metered trade door.
  const viaKey = await withKey(s.key, { path: list });
  expect(viaKey.status, JSON.stringify(viaKey.body)).toBe(200);
  expect(viaKey.body.datasets.map((d) => d.id)).toEqual(published.datasets.map((d) => d.id));

  /** One file, downloaded: its bytes match its manifest's length and SHA-256; its rows, gunzipped. */
  async function download(manifest) {
    expect(manifest.day).toBe(today);
    expect(manifest.windowStart).toBe(`${today}T00:00:00.000Z`);
    expect(manifest.windowEnd).toBe(new Date(Date.parse(manifest.windowStart) + DAY).toISOString());
    expect(manifest.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.provenance).toBe(VENUE_PROVENANCE);
    const dl = await page.request.get(manifest.downloadPath);
    expect(dl.status(), `download ${manifest.kind}`).toBe(200);
    expect(dl.headers()['content-type']).toContain('application/gzip');
    expect(dl.headers()['x-content-sha256']).toBe(manifest.sha256);
    expect(dl.headers()['content-disposition']).toContain('.ndjson.gz');
    const bytes = await dl.body();
    expect(bytes.byteLength).toBe(manifest.byteLength);
    expect(createHash('sha256').update(bytes).digest('hex'), `${manifest.kind} SHA-256 matches its manifest`).toBe(manifest.sha256);
    const rows = gunzipSync(bytes)
      .toString('utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(rows).toHaveLength(manifest.rowCount);
    for (const row of rows) {
      expect(row.symbol).toBe(symbol);
      expect(row.schemaVersion).toBe(manifest.schemaVersion);
      for (const field of ['userId', 'orderId', 'accountId', 'owner']) expect(row).not.toHaveProperty(field);
    }
    return rows;
  }
  const byKind = Object.fromEntries(published.datasets.map((d) => [d.kind, d]));

  // Trades: the one print, as the venue printed it, read with nothing missed.
  const trades = await download(byKind.trades);
  expect(trades).toHaveLength(1);
  expect(trades[0]).toMatchObject({ side: 'buy' });
  expect(same(trades[0].price, PRINT) && same(trades[0].qty, '1') && same(trades[0].quoteAmount, PRINT), JSON.stringify(trades[0])).toBe(
    true,
  );
  expect(trades[0].id).toBeTruthy();
  expect(byKind.trades).toMatchObject({ completenessPct: '100.00', gaps: [] });
  // Candles: one 1m candle, open, high, low and close all the print's price, volume 1.
  const candles = await download(byKind.candles);
  expect(candles).toHaveLength(1);
  for (const field of ['open', 'high', 'low', 'close']) expect(same(candles[0][field], PRINT), `${field} ${candles[0][field]}`).toBe(true);
  expect(same(candles[0].volume, '1')).toBe(true);
  expect(minuteStart(candles[0].openTimeMs)).toBe(candles[0].openTimeMs);
  expect(Date.parse(candles[0].openTime)).toBe(candles[0].openTimeMs);
  // Book snapshots: each capture is the market's book at that time, so it holds the bid this step rested and, before
  // the print, the seller's ask; no other level.
  const books = await download(byKind.book_snapshots);
  expect(books.length).toBeGreaterThan(0);
  for (const row of books) {
    expect(
      row.bids.map(([p, q]) => same(p, REST.price) && same(q, REST.qty)),
      JSON.stringify(row),
    ).toEqual([true]);
    expect(
      row.asks.map(([p, q]) => same(p, PRINT) && same(q, '1')),
      JSON.stringify(row),
    ).toEqual(row.asks.length === 0 ? [] : [true]);
    expect(Number.isNaN(Date.parse(row.capturedAt))).toBe(false);
  }

  // ── Unknown file id refuses with 404 trade.history_dataset_not_found ────────────────────────────────────────────────
  const missing = await page.request.get('/api/v1/history/datasets/99999999-9999-4999-8999-999999999999/download');
  expect(missing.status()).toBe(404);
  expect((await missing.json()).intafacedCode).toBe('trade.history_dataset_not_found');

  // ── A blank book interval refuses trade.history_book_interval_unset ─────────────────────────────────────────────────
  await restartService('trade', { [HISTORY_BOOK_SWITCH]: 'off' });
  try {
    const refusedBook = await page.request.get('/api/v1/history/datasets?kind=book_snapshots');
    expect(refusedBook.status(), await refusedBook.text()).toBe(400);
    expect((await refusedBook.json()).intafacedCode).toBe('trade.history_book_interval_unset');
    const unfiltered = await page.request.get(list);
    expect(unfiltered.status()).toBe(200);
    expect(await unfiltered.json()).toMatchObject({
      bookSnapshotsStatus: 'unset',
      bookSnapshotsCode: 'trade.history_book_interval_unset',
    });
  } finally {
    await restartService('trade', { [HISTORY_BOOK_SWITCH]: null });
  }

  // ── Data downloads under Developers shows this market's published windows, checksums and download links ─────────────
  await signIn(page, s.who);
  await page.goto('/developers');
  await page.getByRole('navigation', { name: 'Contents', exact: true }).getByRole('link', { name: 'Data downloads', exact: true }).click();
  await expect(page).toHaveURL(/\/developers\/downloads$/);
  await expect(page.getByRole('heading', { name: 'Developers', level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Data downloads', level: 2, exact: true })).toBeFocused();
  const table = page.getByTestId('history-datasets-table');
  await expect(table).toBeVisible();
  // Each row shows the checksum of the very bytes downloaded above: an open window keeps the file first published.
  for (const kind of ['trades', 'candles', 'book_snapshots']) {
    const manifest = byKind[kind];
    const row = table.locator(`tbody tr[data-dataset-id="${manifest.id}"]`);
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-sha256', manifest.sha256);
    await expect(row.getByTestId(`checksum-${manifest.id}`)).toHaveText(manifest.sha256);
    await expect(row.getByTestId(`download-${manifest.id}`)).toHaveAttribute('href', manifest.downloadPath);
  }
  await expect(page.getByRole('main')).toContainText(VENUE_PROVENANCE);
  await stepPicture();
});

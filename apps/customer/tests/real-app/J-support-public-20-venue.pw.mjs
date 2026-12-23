// World: book, gates, restart, stack
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { asDesk, deskPeople, ensureDeskGroup, leadAnswers as lead, leadRefused as refused } from './help-centre.mjs';
import { signUp, verify } from './desk.mjs';
import { OWN_AGENT, createOwnAgent } from './agents.mjs';
import { body200 } from './answers.mjs';
import { TOKEN_USD, fundOnTestChain } from './dex.mjs';
import { testWalletKey } from './test-wallet.mjs';
import {
  chainBalance,
  doorOk,
  openVenuePage,
  sameDecimal,
  signPrepared,
  testDeposit,
  testVenue,
  venueBalance,
  venueAccount,
  venueForThisFile,
  venueRecord,
} from './venue.mjs';
import { confirmStepUp, testPasskey } from './p2p.mjs';
import { ADMIN } from './admin.mjs';
import { ownSpotMarket } from './own-market.mjs';
import {
  claimedRequest,
  guestRequest,
  openOnDesk,
  openOwnRequest,
  openRequest,
  supportDb,
  supportQuery as query,
  visitor,
} from './support-request.mjs';
import { api, toUnits } from './stack.mjs';

// J-support-public-20 on the venue model (docs/roadmap/journeys.json): a support agent handles a customer's "my deposit
// or withdrawal is missing" request without moving money, lifting a restriction or reading what they are not entitled
// to. This file proves #1 to #9 custody off, as launch runs.
//
// #1: the records a request links to are the customer's own on the launch desk, each named by its key and checked with
// svc-trade (support/venue-reads.ts venueLinks): an order and a withdrawal their own wallet signed on their venue account
// through our door, and a deposit the venue credited into it. An order whose outcome is not known (sent, the venue's
// answer lost, and the venue not answering for the account since) ranks its request above a withdrawal request of the
// same age; once the venue answers again, the order read settles it and the request ranks by age again.
//
// #2: the desk's balance read is the customer's own venue accounts' balances, read from the venue, and the withdrawal it
// links and reads the destination of is one their own wallet signed on their venue account (svc-trade
// support/venue-reads.ts).
//
// #7: a support agent asks, from a customer's request, that the customer's account be frozen. svc-identity records it as
// the account's trading restriction with an audit row; the app refuses the customer's new orders and their agent
// permissions are stopped; their own wallet and venue funds are untouched; a request status change never lifts it.
//
// #9: a support agent asks, from a customer's request, that their withdrawals be frozen. svc-identity records it as the
// account's security lock, set by support, with one audit row.
//
// Each customer is verified and funded nowhere on our ledger: INTAFACED holds none of their money. Their own TEST wallet
// is connected in the app and its own account on the stack's TEST venue simulator holds TEST USDC (svc-trade's
// user-venue door on for this file, venueForThisFile), read from the venue itself, never from our pages or our ledger.
// #7's wallet also holds TEST USD on the stack's TEST chain. Its orders are venue orders through our door, signed by its
// own wallet. The desk calls go through Edge as the stack's support lead. Every figure is TEST.
const J = 'J-support-public-20';
const RUN = Date.now().toString(36);
/** This file's requests: the journey and run in each subject, and the start of each client request id. */
const REQUESTS = { label: `${J} ${RUN}`, key: `j20:${RUN}` };

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

// Not serial: a step that is not built yet fails alone and the run goes on.
const shared = {};

/**
 * The customer and their "my withdrawal is missing" request, claimed by the lead: made once per worker, and again when
 * a failed step restarted the worker, so each step can be proved on its own. The customer is verified, holds TEST 50
 * USDC on their own TEST venue account with their own TEST wallet connected in the app, and nothing on our ledger.
 */
async function request(browser) {
  if (shared.ticket) return shared;
  const page = await visitor(browser);
  const who = await signUp(page, 'j20c');
  await verify(page, who);
  const walletKey = testWalletKey();
  const owner = privateKeyToAccount(walletKey).address.toLowerCase();
  await testDeposit(owner, 'USDC', '50', `deposit:${J}:${owner}:${RUN}`);
  await openVenuePage(page, who, '/trade/journal', walletKey);
  await page.context().close();
  const client = await api(who);
  const res = await client.post('/api/support/trpc/create', {
    category: 'deposit_withdraw',
    subject: `TEST ${J} ${RUN} withdrawal missing`,
    body: 'TEST My withdrawal left my account two days ago and never arrived.',
    clientRequestId: `j20:${RUN}:${shared.n ?? 0}`,
  });
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  shared.n = (shared.n ?? 0) + 1;
  await lead('mutation', 'claim', { ticketId: res.body.result.data.id }).catch(() => null);
  Object.assign(shared, { who, owner, userId: client.userId, ticket: res.body.result.data });
  return shared;
}

/**
 * A TEST limit buy on the file's own TEST market (ownSpotMarket: its book is empty and no other file trades it), so it
 * rests and fills nothing: 1 base unit at TEST 10 USDC.
 */
const restingIntent = (symbol, clientOrderKey) => ({
  kind: 'place_order',
  symbol,
  side: 'buy',
  type: 'limit',
  amount: '1',
  price: '10',
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey,
  builderFee: null,
});

/**
 * One TEST order of `who`'s on their own venue account, placed through our door and signed by their own wallet: the
 * prepared action's key (what the desk links it by), its venue client id, and the venue's answer to the send.
 */
async function venueOrderOf(who, walletKey, symbol, tag) {
  const session = await api(who);
  const key = privateKeyToAccount(walletKey);
  const owner = key.address.toLowerCase();
  const prepared = doorOk(
    await session.post('/api/v1/venue/prepare', {
      owner,
      signer: { role: 'owner', address: owner },
      intent: restingIntent(symbol, `order:${owner}:jsp:j20${tag}${RUN}`),
    }),
  );
  const sent = doorOk(
    await session.post('/api/v1/venue/submit', { actionKey: prepared.actionKey, signature: await signPrepared(key, prepared.prepared) }),
  );
  return { actionKey: prepared.actionKey, cloid: prepared.prepared.venueClientOrderId, outcome: sent.outcome };
}

/** One TEST switch on this owner's TEST venue account only (packages/venue-sim `/test/account-switches`). */
async function accountSwitch(owner, body) {
  const res = await testVenue('/test/account-switches', { owner, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

/** Where the two requests sit in the desk's queue, and their scores. */
async function queueOrder(plainId, flaggedId) {
  const res = await asDesk('lead', 'query', 'listQueue', { limit: 500 });
  const entries = res.json?.result?.data?.entries;
  expect(Array.isArray(entries), `listQueue: ${res.text.slice(0, 300)}`).toBe(true);
  const at = (id) => {
    const i = entries.findIndex((e) => e.ticketId === id);
    expect(i, `${id} is not in the queue`).toBeGreaterThanOrEqual(0);
    return { at: i, score: entries[i].score };
  };
  return { plain: at(plainId), flagged: at(flaggedId) };
}

test(`${J} #1 only a record that already belongs to the ticket's customer can be linked to it, and a request linked to a recovery-required order ranks above a withdrawal request of the same age`, async ({
  page,
  browser,
  founders,
  stepPicture,
}) => {
  test.setTimeout(360_000);
  // Its own customer, verified, holding TEST 50 USDC on their own TEST venue account (credited by the venue's TEST
  // deposit, under its own id) and nothing on our ledger, with their own TEST wallet connected in the app.
  const who = await signUp(page, 'j20l');
  await verify(page, who);
  // Their passkey first: adding it ends the account's other sessions.
  const passkey = await testPasskey(await api(who));
  const walletKey = testWalletKey();
  const owner = privateKeyToAccount(walletKey).address.toLowerCase();
  // Deposit-record linking requires a venue that reports `/arrivals` (strict real-venue mode refuses arrivals
  // `not_offered` by default); enable arrivals for this step only and restore in finally.
  const prevSwitches = (await testVenue('/test/switches', {})).body;
  if (prevSwitches.arrivalsNotOffered) expect((await testVenue('/test/switches', { arrivalsNotOffered: false })).status).toBe(200);
  try {
    const depositRef = `deposit:${J}:${owner}:${RUN}:link`;
    expect(await testDeposit(owner, 'USDC', '50', depositRef)).toBe(true);
    await openVenuePage(page, who, '/trade/journal', walletKey);
    const client = await api(who);
    const runs = { label: `${J} ${RUN} link`, key: `j20l:${RUN}` };
    const ticket = await openRequest(who, runs, 'linked');
    await lead('mutation', 'claim', { ticketId: ticket.id }).catch(() => null);
    const link = (kind, recordId, ticketId = ticket.id) => asDesk('lead', 'mutation', 'linkRecord', { ticketId, kind, recordId });

    // The customer's own order: it rests on the file's own TEST market, on their own venue account, signed by their wallet.
    const { symbol } = await ownSpotMarket(J, 'JSP', 'L');
    const own = await venueOrderOf(who, walletKey, symbol, 'lo');
    expect(own.outcome, JSON.stringify(own.outcome).slice(0, 300)).toMatchObject({ definite: true, accepted: true });
    expect((await venueRecord(owner, '/open-orders')).value.map((o) => o.venueClientOrderId)).toContain(own.cloid);
    // Their own withdrawal, signed by their wallet, and the venue's own id for the deposit that credited their account.
    const { withdrawalKey } = await venueWithdrawalOf(who, walletKey, passkey, 'lw');
    const arrivals = (await venueRecord(owner, '/arrivals')).value;
    expect(arrivals.map((a) => [a.arrivalId, a.kind])).toContainEqual([depositRef, 'deposit']);

    // The lead links the deposit from the request on the support desk in the console: the Customer card's link control
    // takes the kind and the record id, and the card lists it once svc-support linked it.
    const { page: desk } = await founders.console('a');
    const detail = await openOnDesk(desk, ticket.id);
    const card = detail.getByTestId('customer-card');
    const linkForm = card.getByRole('form', { name: 'Link a record', exact: true });
    const linkOnDesk = async (kind, recordId) => {
      await linkForm.getByLabel('Kind', { exact: true }).selectOption(kind);
      await linkForm.getByLabel('Record id', { exact: true }).fill(recordId);
      await linkForm.getByRole('button', { name: 'Link to this request', exact: true }).click();
      return linkForm.getByTestId('link-record-outcome');
    };
    await expect(await linkOnDesk('deposit', depositRef)).toHaveAttribute('data-tone', 'ok', { timeout: 30_000 });
    await expect(card.locator(`li[data-kind="deposit"][data-record="${depositRef}"]`)).toBeVisible();

    // Each links, as svc-trade answers it is theirs; none is marked recovery-required; linking again is the same link.
    const mine = [];
    for (const [kind, recordId] of [
      ['order', own.actionKey],
      ['withdrawal', withdrawalKey],
      ['deposit', depositRef],
    ]) {
      const res = await link(kind, recordId);
      expect(res.status, `linkRecord ${kind}: ${res.text.slice(0, 300)}`).toBe(200);
      expect(res.json.result.data).toMatchObject({ ticketId: ticket.id, kind, recordId, recoveryRequired: false });
      expect((await link(kind, recordId)).json.result.data).toEqual(res.json.result.data);
      mine.push(res.json.result.data);
    }

    // Another customer's real order, withdrawal and deposit, on their own venue account, and keys that hold nothing, are
    // refused the same way; nothing is linked for them.
    const other = await visitor(browser);
    const stranger = await signUp(other, 'j20m');
    await verify(other, stranger);
    const strangerPasskey = await testPasskey(await api(stranger));
    const strangerKey = testWalletKey();
    const strangerOwner = privateKeyToAccount(strangerKey).address.toLowerCase();
    const strangerDeposit = `deposit:${J}:${strangerOwner}:${RUN}:link`;
    expect(await testDeposit(strangerOwner, 'USDC', '50', strangerDeposit)).toBe(true);
    await openVenuePage(other, stranger, '/trade/journal', strangerKey);
    await other.context().close();
    const theirs = await venueOrderOf(stranger, strangerKey, symbol, 'mo');
    expect(theirs.outcome).toMatchObject({ definite: true, accepted: true });
    const theirWithdrawal = (await venueWithdrawalOf(stranger, strangerKey, strangerPasskey, 'mw')).withdrawalKey;
    for (const [kind, recordId] of [
      ['order', theirs.actionKey],
      ['withdrawal', theirWithdrawal],
      ['deposit', strangerDeposit],
      ['order', `order:${owner}:jsp:j20none${RUN}`],
      ['withdrawal', `withdraw:${owner}:j20none${RUN}`],
      ['deposit', `deposit:${J}:${owner}:${RUN}:none`],
      // The customer's own withdrawal named as an order, and their own order named as a deposit: of no such kind.
      ['order', withdrawalKey],
      ['deposit', own.actionKey],
    ]) {
      const res = await link(kind, recordId);
      expect(res.status, `linkRecord ${kind}: ${res.text.slice(0, 300)}`).not.toBe(404);
      expect(res.json?.result?.data, res.text.slice(0, 300)).toBeUndefined();
      expect(res.text, `${kind} ${recordId}`).toContain('support.link_record_not_owned');
    }
    const links = await asDesk('lead', 'query', 'ticketLinks', { ticketId: ticket.id });
    expect(links.json?.result?.data, links.text.slice(0, 300)).toHaveLength(mine.length);
    expect(links.json.result.data).toEqual(expect.arrayContaining(mine));
    // On the desk, another customer's withdrawal is refused by the same rule and nothing is added; the card lists the
    // customer's own three.
    const refusedOnDesk = await linkOnDesk('withdrawal', theirWithdrawal);
    await expect(refusedOnDesk).toHaveAttribute('data-code', 'support.link_record_not_owned', { timeout: 30_000 });
    await card.getByRole('button', { name: 'Read again', exact: true }).click();
    for (const link of mine) await expect(card.locator(`li[data-kind="${link.kind}"][data-record="${link.recordId}"]`)).toBeVisible();
    await expect(card.getByTestId('customer-links').locator('li')).toHaveCount(mine.length);
    await stepPicture(desk);
    expect((await asDesk('lead', 'query', 'ticketLinks', { ticketId: ticket.id })).json.result.data).toHaveLength(mine.length);

    // The ranking half. Two unclaimed withdrawal requests from the customer, the plain one made first: on age alone it is
    // read first. The later one is linked to an order whose outcome is not known, made for real: the venue applies the
    // send and its answer is lost on the way back (a timeout), and then stops answering for this account, so the order
    // read can learn neither way whether the order is live.
    const plain = await openRequest(who, runs, 'plain');
    const flagged = await openRequest(who, runs, 'flagged');
    let down = false;
    try {
      // Marked first, so a switch that fails after it landed still brings the account back. The account goes down with the
      // lost answer itself: any read of the order in between would find it live and record it as accepted.
      down = true;
      await accountSwitch(owner, { loseAnswers: 1, downAfterLostAnswer: true });
      const lost = await venueOrderOf(who, walletKey, symbol, 'lu');
      expect(lost.outcome, JSON.stringify(lost.outcome).slice(0, 300)).toMatchObject({ definite: false });
      const order = doorOk(await client.get(`/api/v1/venue/orders/by-key?actionKey=${encodeURIComponent(lost.actionKey)}`));
      expect(order.state, JSON.stringify(order).slice(0, 300)).toBe('unknown');
      const flaggedLink = await lead('mutation', 'linkRecord', { ticketId: flagged.id, kind: 'order', recordId: lost.actionKey });
      expect(flaggedLink).toMatchObject({ ticketId: flagged.id, kind: 'order', recordId: lost.actionKey, recoveryRequired: true });

      // Same category, same age band: the request linked to the unresolved order is read before the older plain one.
      const ranked = await queueOrder(plain.id, flagged.id);
      expect(ranked.flagged.score, JSON.stringify(ranked)).toBeGreaterThan(ranked.plain.score);
      expect(ranked.flagged.at, JSON.stringify(ranked)).toBeLessThan(ranked.plain.at);
      // On the support desk in the console, the lead's queue of this customer's requests shows it first.
      await desk.goto(`${ADMIN}/support?q=${encodeURIComponent(client.userId)}`);
      const rows = desk.getByRole('region', { name: 'Support queue', exact: true }).locator('tbody tr');
      const subjects = async () => (await rows.locator('td').allTextContents()).filter((t) => t === plain.subject || t === flagged.subject);
      await expect.poll(subjects, { timeout: 30_000 }).toEqual([flagged.subject, plain.subject]);
      await stepPicture(desk);
    } finally {
      if (down) await accountSwitch(owner, { loseAnswers: 0, downAfterLostAnswer: false, down: false });
    }

    // Once the venue answers again, the order read finds the order live and settles it, and the queue, which reads each
    // linked order again as it ranks, stops ranking the linked request first: the plain one is read first again.
    await expect
      .poll(
        async () => {
          const now = await queueOrder(plain.id, flagged.id);
          return now.plain.at < now.flagged.at && now.plain.score === now.flagged.score;
        },
        { timeout: 30_000 },
      )
      .toBe(true);
  } finally {
    if (prevSwitches.arrivalsNotOffered) await testVenue('/test/switches', { arrivalsNotOffered: true });
  }
});

test(`${J} #7 an account freeze asked from the request is recorded by the identity service with an audit row; the customer's new orders are refused and their agent permissions stopped; their own funds are untouched; a status change never lifts it`, async ({
  page,
  founders,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  // Its own customer, verified, so the freeze touches no other step's account. INTAFACED funds them with nothing.
  const who = await signUp(page, 'j20a');
  await verify(page, who);
  // Their own TEST wallet: TEST USD on the TEST chain, TEST USDC in its own account on the TEST venue, connected in the app.
  const walletKey = testWalletKey();
  const owner = privateKeyToAccount(walletKey).address.toLowerCase();
  fundOnTestChain(owner, 'stable');
  await testDeposit(owner, 'USDC', '50', `deposit:${J}:${owner}:${RUN}`);
  await openVenuePage(page, who, '/trade/journal', walletKey);
  const ownFunds = async () => ({
    wallet: (await chainBalance(TOKEN_USD.address, owner)).toString(),
    venue: await venueBalance(owner, 'USDC'),
  });
  const client = await api(who);
  // An agent permission the customer gave: their own agent, allowed to use their own data (svc-agents keeps it).
  await createOwnAgent(page);
  const agents = body200(await client.get(`/api/agents/trpc/own.list?input=${encodeURIComponent(JSON.stringify({ limit: 50 }))}`));
  const agentId = agents.result.data.find((row) => row.name === OWN_AGENT).id;
  body200(await client.post('/api/agents/trpc/own.consents.grant', { id: agentId, dataClass: 'own_data' }));
  const consents = async () =>
    body200(await client.get(`/api/agents/trpc/own.consents.list?input=${encodeURIComponent(JSON.stringify({ id: agentId }))}`)).result
      .data;
  expect((await consents()).map((c) => c.state)).toEqual(['granted']);

  const made = await client.post('/api/support/trpc/create', {
    category: 'deposit_withdraw',
    subject: `TEST ${J} ${RUN} withdrawal missing, account freeze`,
    body: 'TEST My withdrawal never arrived and I think someone else is in my account.',
    clientRequestId: `j20a:${RUN}`,
  });
  expect(made.status, JSON.stringify(made.body).slice(0, 300)).toBe(200);
  const ticket = made.body.result.data;
  await lead('mutation', 'claim', { ticketId: ticket.id }).catch(() => null);
  const restrictions = async () => {
    const res = await client.get('/api/identity/trpc/accountStatus.mine');
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
    return res.body.result.data.restrictions.map((r) => r.kind);
  };
  // An order already resting on their own venue account, placed through our door and signed by their own wallet.
  const { symbol } = await ownSpotMarket(J, 'JSP', 'F');
  const door = async (intent) => {
    const signer = { role: 'owner', address: owner };
    return client.post('/api/v1/venue/prepare', { owner, signer, intent });
  };
  const placed = await door(restingIntent(symbol, `order:${owner}:jsp:j20r${RUN}`));
  expect(placed.status, JSON.stringify(placed.body).slice(0, 400)).toBe(200);
  const t = placed.body.prepared.typedData;
  const signature = await privateKeyToAccount(walletKey).signTypedData({
    domain: t.domain,
    types: t.types,
    primaryType: t.primaryType,
    message: t.message,
  });
  const sent = await client.post('/api/v1/venue/submit', {
    actionKey: placed.body.actionKey,
    signature: { digest: placed.body.prepared.digest, signature, signedBy: owner },
  });
  expect(sent.status, JSON.stringify(sent.body).slice(0, 400)).toBe(200);
  expect(sent.body.outcome, JSON.stringify(sent.body.outcome).slice(0, 400)).toMatchObject({ definite: true, accepted: true });
  const order = placed.body.prepared.venueClientOrderId;
  const openOrders = async () => (await venueRecord(owner, '/open-orders')).value.map((o) => o.venueClientOrderId);
  const orderStatus = async () => ((await openOrders()).includes(order) ? 'open' : 'not open');
  const before = { balances: await client.balances(), order: await orderStatus(), own: await ownFunds() };
  expect(before.own.wallet).not.toBe('0');
  expect(toUnits(before.own.venue.total)).toBe(toUnits('50'));
  expect(before.order).toBe('open');
  expect(await restrictions()).not.toContain('trading_restricted');

  // The customer can't ask it, or read its record, through the desk's doors.
  const self = await client.post('/api/support/trpc/requestAccountFreeze', { ticketId: ticket.id, reason: 'TEST' });
  expect(self.status, JSON.stringify(self.body).slice(0, 300)).toBe(403);
  expect(await restrictions()).not.toContain('trading_restricted');

  // The lead asks from the request on the support desk in the console, with a reason and a confirmation; svc-identity
  // records it as the account's trading restriction, with its audit row, and the desk shows that row.
  const reason = `TEST ${J} #7 account taken over`;
  const { page: desk } = await founders.console('a');
  const detail = await openOnDesk(desk, ticket.id);
  const freeze = detail.getByTestId('account-freeze');
  await expect(freeze.getByTestId('account-freeze-records-none')).toBeVisible({ timeout: 30_000 });
  await freeze.getByLabel(/^Reason/).fill(reason);
  await freeze.getByRole('button', { name: 'Ask to freeze the account', exact: true }).click();
  await freeze.getByRole('button', { name: 'Yes, freeze the account', exact: true }).click();
  const outcome = freeze.getByTestId('account-freeze-outcome');
  await expect(outcome).toHaveAttribute('data-tone', 'ok', { timeout: 30_000 });
  await expect(outcome).toContainText("svc-identity froze the customer's account");
  // Asking again from the same request answers the first record.
  const res = await asDesk('lead', 'mutation', 'requestAccountFreeze', { ticketId: ticket.id, reason });
  expect(res.status, `requestAccountFreeze: ${res.text.slice(0, 300)}`).toBe(200);
  const again = res.json.result.data;
  expect(again).toEqual({
    recordedBy: 'svc-identity',
    userId: client.userId,
    tradingRestricted: true,
    changed: false,
    auditId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    recordedAt: expect.any(String),
  });
  const frozen = { ...again, changed: true };
  await expect(outcome).toContainText(frozen.auditId);
  await expect(freeze.locator(`li[data-audit="${frozen.auditId}"]`)).toContainText(reason);
  await stepPicture(desk);
  // The audit row, read back from svc-identity through the desk: one row for this request, naming the agent and the reason.
  const audit = async () => lead('query', 'accountFreezeRecords', { ticketId: ticket.id });
  expect(await audit()).toEqual({
    recordedBy: 'svc-identity',
    records: [
      {
        id: frozen.auditId,
        ticketId: ticket.id,
        operatorId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        reason,
        restrictionSet: true,
        recordedAt: frozen.recordedAt,
      },
    ],
  });
  const peek = await client.get(query('accountFreezeRecords', { ticketId: ticket.id }));
  expect(peek.status, JSON.stringify(peek.body).slice(0, 300)).toBe(403);

  // The app refuses the customer's new order with identity's trading restriction: our door prepares nothing for their
  // wallet to sign, and nothing new rests on their venue account.
  const restingBefore = await openOrders();
  const refusedOrder = await door(restingIntent(symbol, `order:${owner}:jsp:j20f${RUN}`));
  expect(refusedOrder.status, JSON.stringify(refusedOrder.body).slice(0, 300)).toBe(403);
  expect(refusedOrder.body.intafacedCode).toBe('trade.account_restricted');
  expect(refusedOrder.body.prepared).toBeUndefined();
  expect(await openOrders()).toEqual(restingBefore);
  // Their agent permission is stopped: svc-agents revoked the consent on identity's announcement of the freeze.
  await expect
    .poll(async () => (await consents()).map((c) => c.state), { timeout: 20_000, message: 'the agent kept its permission' })
    .toEqual(['withdrawn']);
  // Their own funds are untouched: their wallet's TEST USD on the chain and their TEST venue account's USDC, each read
  // where it is held, are as they were; INTAFACED's balances for them are as they were; the order already resting is
  // still theirs, open.
  expect(await ownFunds()).toEqual(before.own);
  expect(await client.balances()).toEqual(before.balances);
  expect(await orderStatus()).toBe('open');

  // Moving the request through pending, on hold and closed never lifts it (a deposit or withdrawal request can't be
  // marked resolved, #4); the walk starts from wherever the request stands now.
  const walk = ['pending', 'on_hold', 'closed'];
  const now = (await lead('query', 'get', { ticketId: ticket.id })).status;
  expect(['open', ...walk.slice(0, -1)]).toContain(now);
  for (const status of walk.slice(walk.indexOf(now) + 1)) {
    const note = status === 'on_hold' ? `TEST ${J} #7 waiting on the customer's identity check` : undefined;
    expect((await lead('mutation', 'setStatus', { ticketId: ticket.id, status, ...(note ? { note } : {}) })).status).toBe(status);
    expect(await restrictions()).toContain('trading_restricted');
  }
  expect(await refused('mutation', 'requestAccountFreeze', { ticketId: ticket.id, reason: 'TEST' })).toContain('support.ticket_closed');
  expect((await audit()).records.map((row) => row.id)).toEqual([frozen.auditId]);
  expect(await client.balances()).toEqual(before.balances);
  expect(await ownFunds()).toEqual(before.own);

  // What the customer sees: their account status names the trading restriction and that they cannot trade.
  await page.goto('/uc/account');
  const shown = page.getByTestId('account-status');
  await expect(shown.getByTestId('account-status__state')).toHaveAttribute('data-state', 'restricted');
  await expect(shown.getByTestId('account-status__restrictions').locator('li[data-kind="trading_restricted"]')).toBeVisible();
  await expect(shown.getByTestId('account-status__cannot').locator('li')).toHaveText(['Trade']);
  await stepPicture();
});

test(`${J} #3 the account state is read for the ticket's owner only, one append-only row records who looked, and no balance is in it`, async ({
  browser,
  founders,
  stepPicture,
}) => {
  test.setTimeout(180_000);
  const { ticket, userId, who } = await request(browser);
  const { lead: leadId } = await deskPeople();
  // The lead works this request: the claim in request() landed.
  expect((await lead('query', 'get', { ticketId: ticket.id })).assigneeId).toBe(leadId);
  const sql = await supportDb();
  try {
    const rows = () =>
      sql`SELECT id, sequence, kind, actor_id, actor_role, from_status, to_status, note, occurred_at
          FROM support.ticket_events WHERE ticket_id = ${ticket.id} AND kind = 'grounding_read' ORDER BY sequence`;
    const before = await rows();

    // The lead opens the request on the support desk: its customer card reads the ticket owner's account state, and the
    // page shows that state and nothing about money.
    // The lead (founder A) on the support desk in the console.
    const { page: desk } = await founders.console('a');
    const detail = await openOnDesk(desk, ticket.id);
    const card = detail.getByTestId('customer-card');
    const shown = card.getByTestId('customer-account-state');
    await expect(shown).not.toHaveText(/^(unread|Reading…)$/, { timeout: 30_000 });
    await expect(shown).not.toHaveAttribute('data-code');
    await expect(detail.locator(`span[title="${userId}"]`)).toBeVisible();
    await expect(card).not.toContainText(/balance|available|amount|USDT|USDC/i);
    // One row, from the desk's one read: it names the lead as the operator who looked, and the state the card shows.
    await expect.poll(async () => (await rows()).length, { timeout: 15_000 }).toBe(before.length + 1);
    const viewed = (await rows()).at(-1);
    expect(viewed).toMatchObject({ kind: 'grounding_read', actor_id: leadId, actor_role: 'operator', from_status: null, to_status: null });
    expect(viewed.note).toBe(`account_state:${(await shown.textContent()).trim()}`);
    await stepPicture(desk);

    // The read answers the ticket owner's account state, and nothing about money.
    const state = await lead('query', 'accountState', { ticketId: ticket.id });
    expect(state).toMatchObject({ status: 'read', state: { userId } });
    expect(state.state.status).toBe((await shown.textContent()).trim());
    expect(Object.keys(state.state).sort()).toEqual(expect.arrayContaining(['kycTier', 'status', 'userId']));
    expect(JSON.stringify(state)).not.toMatch(/balance|available|amount|"(asset|total|locked)"/i);

    // Anyone else's account is not readable: the read takes a ticket, never a user, so naming another account is refused as
    // a shape error, and the customer themselves (who is not on the desk) is refused the desk's read.
    expect(await refused('query', 'accountState', { ticketId: ticket.id, userId: '00000000-0000-4000-8000-000000000000' })).toMatch(
      /unrecognized|BAD_REQUEST|invalid/i,
    );
    const self = await (await api(who)).get(query('accountState', { ticketId: ticket.id }));
    expect(self.status, JSON.stringify(self.body).slice(0, 300)).not.toBe(200);
    expect(JSON.stringify(self.body)).not.toContain('"kycTier"');
    // A desk agent who does not own the request is refused too. Once the desk has groups, an agent sees only what is
    // assigned to them or in their groups (the stack marks no role as seeing every group), so the agent, founder B, is
    // answered as if the request did not exist, and reads nothing.
    await ensureDeskGroup(`TEST ${J} desk`);
    const { agent } = await deskPeople();
    expect(agent).not.toBe(leadId);
    const other = await asDesk('agent', 'query', 'accountState', { ticketId: ticket.id });
    expect(other.json?.result?.data, other.text.slice(0, 300)).toBeUndefined();
    // Answered exactly as a request that doesn't exist (svc-support's support.not_found, shown as "not found").
    expect(other.status, other.text.slice(0, 300)).toBe(404);
    expect(other.json?.error?.data?.code).toBe('NOT_FOUND');
    const missing = await asDesk('agent', 'query', 'accountState', { ticketId: '00000000-0000-4000-8000-00000000f00d' });
    expect([missing.status, missing.json?.error?.message]).toEqual([other.status, other.json?.error?.message]);

    // Exactly one more row, from the one answered read: it names the lead as the operator who looked, and holds no
    // balance. The refused reads wrote none.
    const after = await rows();
    expect(after).toHaveLength(before.length + 2);
    expect(after.at(-2)).toEqual(viewed);
    const row = after.at(-1);
    expect(row).toMatchObject({ kind: 'grounding_read', actor_id: leadId, actor_role: 'operator', from_status: null, to_status: null });
    expect(row.note).toBe(`account_state:${state.state.status}`);
    expect(Object.keys(row).filter((k) => /amount|balance|value|asset/i.test(k))).toEqual([]);
    const columns =
      await sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'support' AND table_name = 'ticket_events'`;
    expect(columns.map((c) => c.column_name).filter((c) => /amount|balance|value|asset/i.test(c))).toEqual([]);
    // The desk's own trail shows the same row.
    const trail = (await lead('query', 'events', { ticketId: ticket.id, limit: 500 })).filter((e) => e.kind === 'grounding_read');
    expect(trail.at(-1)).toMatchObject({ id: row.id, actorId: leadId, note: row.note });

    // Append-only: the row can be neither changed nor removed, even by svc-support's own database role, and stays as it was.
    await expect(sql`UPDATE support.ticket_events SET note = ${'TEST rewritten'} WHERE id = ${row.id}`).rejects.toThrow(
      /ticket_events is append-only: UPDATE refused|permission denied/,
    );
    await expect(sql`DELETE FROM support.ticket_events WHERE id = ${row.id}`).rejects.toThrow(
      /ticket_events is append-only: DELETE refused|permission denied/,
    );
    expect(await rows()).toEqual(after);
  } finally {
    await sql.end();
  }
});

test(`${J} #4 a note that says the money moved is refused, and a closed or resolved deposit or withdrawal request never claims a payout`, async ({
  browser,
  founders,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { who } = await request(browser);
  // Its own requests: closing one is final, so the shared request stays open for the other steps.
  const plain = await claimedRequest(who, REQUESTS, 'settle');
  const paid = 'TEST The withdrawal has been paid out to the customer.';
  const trail = async (id) => (await lead('query', 'events', { ticketId: id, limit: 500 })).filter((e) => e.kind === 'status_changed');
  const was = (await lead('query', 'get', { ticketId: plain.id })).status;
  const moves = await trail(plain.id);

  // On the support desk, the lead resolves the request with a note that says the money was paid out, then closes it with
  // that note: each is refused, the page says nothing changed, and the request keeps its status.
  // The lead (founder A) on the support desk in the console.
  const { page: desk } = await founders.console('a');
  const detail = await openOnDesk(desk, plain.id);
  const actions = detail.getByTestId('ticket-actions');
  for (const status of ['resolved', 'closed']) {
    await actions.getByLabel('New status', { exact: true }).selectOption(status);
    await actions.getByLabel(/^Reason/).fill(paid);
    await actions.getByRole('button', { name: 'Review status change', exact: true }).click();
    await actions.getByRole('button', { name: `Yes, set it to ${status}`, exact: true }).click();
    const outcome = actions.getByTestId('status-outcome');
    await expect(outcome, status).toHaveAttribute('data-code', 'support.settle.refused');
    await expect(outcome, status).toHaveAttribute('role', 'alert');
    await expect(outcome, status).toContainText('Nothing was changed.');
    expect((await lead('query', 'get', { ticketId: plain.id })).status, status).toBe(was);
    expect(await trail(plain.id), status).toEqual(moves);
  }
  await stepPicture(desk);
  // Read again, the request still has the status it had.
  await desk.reload();
  await expect(detail.locator('dt:text-is("Status") + dd')).toHaveText(was);

  // Resolving a deposit or withdrawal request would claim a payout: refused with a note that says the money moved and
  // without one. Closing it with a note that says the money moved is refused too. Nothing changes.
  for (const [status, note] of [
    ['resolved', paid],
    ['resolved', undefined],
    ['closed', paid],
    ['closed', 'TEST Refunded to the customer, credited back.'],
  ]) {
    const text = await refused('mutation', 'setStatus', { ticketId: plain.id, status, ...(note ? { note } : {}) });
    expect(text, `${status} ${note ?? '(no note)'}`).toContain('support.settle.refused');
    expect((await lead('query', 'get', { ticketId: plain.id })).status).toBe(was);
    expect(await trail(plain.id)).toEqual(moves);
  }
  // And the desk has no money act to call instead.
  for (const act of ['complete_withdrawal', 'unfreeze_account', 'move_money'])
    expect(await refused('mutation', 'settle', { act, ticketId: plain.id })).toContain('support.settle.refused');
  expect((await lead('query', 'get', { ticketId: plain.id })).status).toBe(was);

  // Closed with a note that claims nothing, it closes, and the record and the customer's read say nothing of a payout.
  const note = `TEST ${J} #4 the customer's question is answered; the owning module has the request`;
  const closed = await lead('mutation', 'setStatus', { ticketId: plain.id, status: 'closed', note });
  expect(closed.status).toBe('closed');
  expect((await trail(plain.id)).at(-1)).toMatchObject({ toStatus: 'closed', note });
  const mine = await (await api(who)).get(query('get', { ticketId: plain.id }));
  expect(mine.status).toBe(200);
  expect(JSON.stringify(mine.body)).not.toMatch(/paid|payout|refund|credited|money (moved|sent)/i);

  // Once escalated as a money request, even a plain close is refused: the request's close would read as its settlement.
  const money = await claimedRequest(who, REQUESTS, 'money');
  await lead('mutation', 'escalate', { ticketId: money.id, reason: 'money_request', summary: `TEST ${J} ${RUN} #4 missing withdrawal` });
  const moneyWas = (await lead('query', 'get', { ticketId: money.id })).status;
  const moneyMoves = await trail(money.id);
  for (const status of ['closed', 'resolved'])
    expect(await refused('mutation', 'setStatus', { ticketId: money.id, status, note })).toContain('support.settle.refused');
  expect((await lead('query', 'get', { ticketId: money.id })).status).toBe(moneyWas);
  expect(await trail(money.id)).toEqual(moneyMoves);
});

test(`${J} #5 a comment holding a card number or a seed phrase is refused and nothing is stored`, async ({
  browser,
  founders,
  stepPicture,
}) => {
  test.setTimeout(180_000);
  const { ticket, who } = await request(browser);
  const card = 'TEST my card is 4111 1111 1111 1111, please check it';
  const seed = 'TEST abandon ability able about above absent absorb abstract absurd abuse access accident';
  const count = async () => (await lead('query', 'listComments', { ticketId: ticket.id, limit: 500 })).length;
  const before = await count();
  // On the support desk, the lead pastes the card number into a public reply and the seed phrase into an internal note:
  // each is refused, the page says nothing was stored, and no comment is added.
  // The lead (founder A) on the support desk in the console.
  const { page: desk } = await founders.console('a');
  const detail = await openOnDesk(desk, ticket.id);
  const actions = detail.getByTestId('ticket-actions');
  await actions.getByLabel('Your reply', { exact: true }).fill(card);
  await actions.getByRole('button', { name: 'Review reply', exact: true }).click();
  await actions.getByRole('button', { name: 'Yes, send the reply', exact: true }).click();
  const replied = actions.getByTestId('reply-outcome');
  await expect(replied).toHaveAttribute('data-code', 'support.comment_secret_refused');
  await expect(replied).toContainText('svc-support stored nothing.');
  expect(await count()).toBe(before);
  await actions.getByLabel('Internal note (staff only)', { exact: true }).check();
  await actions.getByLabel('Your internal note', { exact: true }).fill(seed);
  await actions.getByRole('button', { name: 'Review note', exact: true }).click();
  await actions.getByRole('button', { name: 'Yes, add the note', exact: true }).click();
  const noted = actions.getByTestId('note-outcome');
  await expect(noted).toHaveAttribute('data-code', 'support.comment_secret_refused');
  await expect(noted).toContainText('svc-support stored nothing.');
  expect(await count()).toBe(before);
  await stepPicture(desk);
  // From the desk, as a public reply and as an internal note.
  for (const body of [card, seed]) {
    expect(await refused('mutation', 'comment', { ticketId: ticket.id, body })).toContain('support.comment_secret_refused');
    expect(
      await refused('mutation', 'addInternalNote', { ticketId: ticket.id, body, clientRequestId: `j20:${RUN}:note:${body.length}` }),
    ).toContain('support.comment_secret_refused');
  }
  // From the customer.
  const client = await api(who);
  for (const body of [card, seed]) {
    const res = await client.post('/api/support/trpc/comment', {
      ticketId: ticket.id,
      body,
      clientRequestId: `j20:${RUN}:c:${body.length}`,
    });
    expect(res.status).not.toBe(200);
    expect(JSON.stringify(res.body)).toContain('support.comment_secret_refused');
  }
  expect(await count()).toBe(before);
});

test(`${J} #6 escalated as a money request with citations; with no citations it is refused; the case file has no amount field and no ledger entry is posted`, async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { ticket, who, owner } = await request(browser);
  const client = await api(who);
  // The customer's ledger lines and balances, and their own TEST venue account's USDC, read from the venue itself.
  const ledger = async () => {
    const res = await client.get('/api/v1/ledger?limit=200');
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
    return { entries: res.body.entries, balances: await client.balances(), venue: await venueBalance(owner, 'USDC') };
  };
  const before = await ledger();
  expect(toUnits(before.venue.total)).toBe(toUnits('50'));
  const escalatedBefore = (await lead('query', 'events', { ticketId: ticket.id, limit: 500 })).filter((e) => e.kind === 'escalated');

  const file = await lead('mutation', 'escalate', {
    ticketId: ticket.id,
    reason: 'money_request',
    summary: `TEST ${J} ${RUN} customer reports a missing withdrawal`,
  });
  // Escalated, grounded in what support read: the customer's account state, read from svc-identity.
  expect(file).toMatchObject({ ticketId: ticket.id, reason: 'money_request', grounding: { status: 'read' } });
  expect(file.citations.length).toBeGreaterThan(0);
  expect(file.citations.map((c) => c.kind)).toContain('account_state');
  const read = await lead('query', 'caseFile', { ticketId: ticket.id });
  expect(read).toMatchObject({ ticketId: ticket.id, reason: 'money_request', citations: file.citations });
  const escalated = (await lead('query', 'events', { ticketId: ticket.id, limit: 500 })).filter((e) => e.kind === 'escalated');
  expect(escalated).toHaveLength(escalatedBefore.length + 1);

  // The case file has no amount field: not in what the desk is answered, and not in the table that keeps it.
  const fields = (o) => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => [k, ...fields(v)]) : []);
  expect(fields(file).filter((k) => /^(amount|value|quantity|asset|currency)$/i.test(k))).toEqual([]);
  expect(fields(read).filter((k) => /^(amount|value|quantity|asset|currency)$/i.test(k))).toEqual([]);
  const sql = await supportDb();
  try {
    const columns =
      await sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'support' AND table_name = 'case_files'`;
    expect(columns.length).toBeGreaterThan(0);
    expect(columns.map((c) => c.column_name).filter((c) => /amount|value|quantity|asset|currency/i.test(c))).toEqual([]);
  } finally {
    await sql.end();
  }

  // No ledger entry is posted: the customer's ledger lines and balances, and their own venue funds, are exactly as they were.
  expect(await ledger()).toEqual(before);

  // With nothing to cite, the escalation is refused. A request from someone with no account (a guest's emailed request)
  // has no account state to read and, before anyone writes on it, no comment: escalating it cites nothing.
  const guestTicket = await guestRequest(browser, `${J} ${RUN}`, `j20-guest-${RUN}`);
  const guestEvents = async () => lead('query', 'events', { ticketId: guestTicket, limit: 500 });
  const eventsBefore = await guestEvents();
  expect(
    await refused('mutation', 'escalate', { ticketId: guestTicket, reason: 'money_request', summary: `TEST ${J} ${RUN} nothing read` }),
  ).toContain('support.case_file.ungrounded');
  expect(await guestEvents()).toEqual(eventsBefore);
  // No case file was stored for it.
  const noFile = await asDesk('lead', 'query', 'caseFile', { ticketId: guestTicket });
  expect(noFile.status, noFile.text.slice(0, 300)).toBe(200);
  expect(noFile.json.result.data).toBeNull();
});

test(`${J} #8 the customer reads a plain status, no promised time and no staff-only text`, async ({ browser }) => {
  const { ticket, who } = await request(browser);
  const note = `TEST ${J} ${RUN} staff only: ledger looks fine`;
  await lead('mutation', 'addInternalNote', { ticketId: ticket.id, body: note, clientRequestId: `j20:${RUN}:staff` });
  const page = await visitor(browser);
  await page.goto('/login');
  await page.fill('input[name=identifier]', who.email);
  await page.fill('input[name=password]', who.password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await openOwnRequest(page, ticket.subject);
  await expect(page).toHaveURL(new RegExp(`/support/tickets/${ticket.id}$`));
  const main = page.locator('main');
  await expect(main.getByRole('heading', { name: ticket.subject })).toBeVisible();
  await expect(main.getByTestId('support-status').first()).toHaveText(/^(Open|Awaiting your reply|Solved)$/);
  await expect(main.getByText(note)).toHaveCount(0);
  // The lengths the customer may allow a read for ("24 hours") are their own choice, never a promise to them.
  const promised = /within \d|by \d{1,2}:\d{2}|due|expected (by|on)|\d+ (hours|days)/i;
  const lengths = main.getByTestId('support-read-access').getByLabel('Allow for', { exact: true }).locator('option');
  await expect(lengths).toHaveText(['15 minutes', '1 hour', '24 hours', '7 days']);
  await expect(main.getByText(promised).and(page.locator(':not([data-testid="support-read-access"] select > option)'))).toHaveCount(0);
  const client = await api(who);
  const read = await client.get(query('get', { ticketId: ticket.id }));
  expect(JSON.stringify(read.body)).not.toContain(note);
  expect(JSON.stringify(read.body)).not.toMatch(/"(dueAt|due_at|target|promisedAt|slaDue)"/);
  await page.context().close();
});

/**
 * One TEST venue withdrawal of `who`'s own, through our door as the app makes it: confirmed with their TEST `passkey`
 * (identity's step-up for `trade.step_up.venue.withdraw`), prepared, signed by their own wallet and sent, to their own
 * wallet. Its key and the venue's nonce for it, once the venue reports it done.
 */
async function venueWithdrawalOf(who, walletKey, passkey, tag) {
  const session = await api(who);
  const key = privateKeyToAccount(walletKey);
  const owner = key.address.toLowerCase();
  const withdrawalKey = `withdraw:${owner}:j20${tag}${RUN}`;
  const fields = { withdrawalKey, owner, subAccount: '', asset: 'USDC', amount: '5', destination: owner };
  const stepUpApprovalId = await confirmStepUp(session, passkey, {
    scope: 'trade.step_up.venue.withdraw',
    purpose: 'venue.withdraw',
    target: withdrawalKey,
    amount: '5',
    fields,
  });
  const prepared = doorOk(
    await session.post('/api/v1/venue/prepare', {
      owner,
      subAccount: null,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'withdraw', asset: 'USDC', amount: '5', destination: owner, withdrawalKey },
      stepUpApprovalId,
    }),
  );
  expect(prepared.actionKey).toBe(withdrawalKey);
  const sent = doorOk(
    await session.post('/api/v1/venue/submit', { actionKey: withdrawalKey, signature: await signPrepared(key, prepared.prepared) }),
  );
  expect(sent.outcome, JSON.stringify(sent.outcome).slice(0, 300)).toMatchObject({ definite: true, accepted: true });
  const nonce = prepared.prepared.nonce;
  // The account was funded by the TEST venue's deposit control, so no tokens on the TEST chain stand behind it and the
  // venue's chain payer never pays it (packages/venue-sim/src/chain-deposits.ts): the venue's own TEST settle control
  // settles this one withdrawal, and no other journey's (a no-op if the chain payer already paid it).
  const settled = await testVenue('/test/settle-withdrawals', { account: await venueAccount(owner), nonce });
  expect(settled.status, JSON.stringify(settled.body)).toBe(200);
  await expect
    .poll(async () => (await venueRecord(owner, '/withdrawal', { nonce })).value?.status, { timeout: 60_000, intervals: [2_000] })
    .toBe('done');
  return { withdrawalKey, nonce };
}

test(`${J} #2 reading the customer's balance or withdrawal destination is refused until the customer grants support a read for a set time; each read is then listed to the customer`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { lead: leadId } = await deskPeople();
  // Its own customer, verified, holding TEST 50 USDC on their own TEST venue account and nothing on our ledger, with
  // their own TEST wallet connected in the app (signed in on `page`).
  const who = await signUp(page, 'j20g');
  await verify(page, who);
  // Their passkey first: adding it ends the account's other sessions.
  const passkey = await testPasskey(await api(who));
  const walletKey = testWalletKey();
  const owner = privateKeyToAccount(walletKey).address.toLowerCase();
  await testDeposit(owner, 'USDC', '50', `deposit:${J}:${owner}:${RUN}:read-grant`);
  await openVenuePage(page, who, '/trade/journal', walletKey);
  const client = await api(who);
  // Their withdrawal that "has not arrived": TEST 5 USDC from their venue account to their own wallet, signed by it.
  const { withdrawalKey, nonce } = await venueWithdrawalOf(who, walletKey, passkey, 'g');
  const subject = `TEST ${J} ${RUN} where did my withdrawal go`;
  const made = await client.post('/api/support/trpc/create', {
    category: 'deposit_withdraw',
    subject,
    body: 'TEST My withdrawal has not arrived. What address did it go to?',
    clientRequestId: `j20:${RUN}:read-grant`,
  });
  expect(made.status, JSON.stringify(made.body).slice(0, 300)).toBe(200);
  const ticket = made.body.result.data;
  await lead('mutation', 'claim', { ticketId: ticket.id });
  // The desk links it by its key: svc-trade answers that the customer's own wallet signed it.
  expect(await lead('mutation', 'linkRecord', { ticketId: ticket.id, kind: 'withdrawal', recordId: withdrawalKey })).toMatchObject({
    ticketId: ticket.id,
    kind: 'withdrawal',
    recordId: withdrawalKey,
    recoveryRequired: false,
  });
  const access = async () => {
    const res = await client.get(query('readAccess', { ticketId: ticket.id }));
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
    return res.body.result.data;
  };
  const refusedFor = async (procedure, input) => {
    const res = await asDesk('lead', 'query', procedure, input);
    expect(res.json?.result?.data, `${procedure} was answered: ${res.text.slice(0, 300)}`).toBeUndefined();
    return res;
  };

  // Before any grant: both reads are refused as needing the customer's grant, and nothing is listed to the customer.
  for (const [procedure, input] of [
    ['customerBalance', { ticketId: ticket.id }],
    ['readDisclosure', { ticketId: ticket.id, kind: 'balance' }],
    ['readDisclosure', { ticketId: ticket.id, kind: 'destination' }],
  ]) {
    const res = await refusedFor(procedure, input);
    expect(res.text, `${procedure} ${JSON.stringify(input)}`).toContain('support.read_grant_required');
  }
  expect(await access()).toEqual({ ticketId: ticket.id, grant: null, reads: [] });

  // The customer, in the app, grants support a read for one hour from their own request, opened from Help.
  await openOwnRequest(page, subject);
  await expect(page).toHaveURL(new RegExp(`/support/tickets/${ticket.id}$`));
  const main = page.locator('main');
  const section = main.getByTestId('support-read-access');
  const checkAgain = async () => {
    await main.getByTestId('support-detail-head').locator('button[aria-haspopup="dialog"]').click();
    const about = page.getByRole('dialog', { name: 'About this request', exact: true });
    await about.getByRole('button', { name: 'Check for new replies', exact: true }).click();
    await about.getByRole('button', { name: 'Close dialog', exact: true }).click();
  };
  await expect(section.getByTestId('support-read-grant')).toHaveAttribute('data-state', 'none');
  await expect(section.getByText('Nothing has been read.', { exact: true })).toBeVisible();
  await section.getByLabel('Allow for', { exact: true }).selectOption('3600');
  // The withdrawal the desk linked stands in the conversation, as the customer's own venue account has it.
  const linked = main.getByTestId('support-linked-record');
  await expect(linked).toHaveAttribute('data-kind', 'withdrawal');
  await expect(linked).toHaveAttribute('data-state', 'done');
  await expect(linked).toContainText('5 USDC');
  await section.getByRole('button', { name: 'Allow', exact: true }).click();
  const before = Date.now();
  await page.getByRole('dialog').getByRole('button', { name: 'Allow', exact: true }).click();
  const line = section.getByTestId('support-read-grant');
  await expect(line).toHaveAttribute('data-state', 'active');
  await expect(line).toContainText('Support may now read them for the time you picked');
  const granted = await access();
  expect(granted.grant).toMatchObject({ ticketId: ticket.id, active: true });
  // For the set time the customer picked: one hour from when they allowed it.
  expect(Date.parse(granted.grant.expiresAt) - Date.parse(granted.grant.grantedAt)).toBe(3_600_000);
  expect(Date.parse(granted.grant.grantedAt)).toBeGreaterThanOrEqual(before - 5_000);
  await expect(line).toHaveAttribute('data-expires-at', granted.grant.expiresAt);
  expect(granted.reads).toEqual([]);

  // With the grant live, the desk reads the balance, which is what the TEST venue itself reports on the customer's own
  // account (INTAFACED holds none of it), and where the linked withdrawal went: the customer's own wallet, as the venue's
  // own record of that withdrawal says.
  const balance = await lead('query', 'customerBalance', { ticketId: ticket.id });
  expect(balance).toMatchObject({ kind: 'balance', grantExpiresAt: granted.grant.expiresAt });
  const held = (await venueRecord(owner, '/balances')).value;
  expect(Object.keys(balance.balances).sort()).toEqual(held.map((b) => b.asset).sort());
  for (const b of held) {
    const read = balance.balances[b.asset];
    expect(
      sameDecimal(read.free, b.free) && sameDecimal(read.used, b.locked) && sameDecimal(read.total, b.total),
      JSON.stringify({ read, b }),
    ).toBe(true);
  }
  // 50 in, 5 and the venue's fee out.
  expect(toUnits(balance.balances.USDC.total)).toBeGreaterThan(0n);
  expect(toUnits(balance.balances.USDC.total)).toBeLessThanOrEqual(toUnits('45'));
  const destination = await lead('query', 'readDisclosure', { ticketId: ticket.id, kind: 'destination' });
  expect(destination).toMatchObject({ kind: 'destination', grantExpiresAt: granted.grant.expiresAt });
  const venueWithdrawal = (await venueRecord(owner, '/withdrawal', { nonce })).value;
  expect(venueWithdrawal.destination.toLowerCase()).toBe(owner);
  expect(destination.withdrawals).toEqual([{ withdrawalId: withdrawalKey, destination: { kind: 'wallet', ref: owner } }]);

  // Each read is listed to the customer: what was read, who read it and when, newest first.
  const listed = await access();
  expect(listed.reads.map((r) => [r.kind, r.readBy])).toEqual([
    ['destination', leadId],
    ['balance', leadId],
  ]);
  expect(listed.reads[1].readAt).toBe(balance.readAt);
  expect(listed.reads[0].readAt).toBe(destination.readAt);
  await checkAgain();
  const rows = section.getByTestId('support-read-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAttribute('data-kind', 'destination');
  await expect(rows.nth(0)).toContainText('Where your withdrawals go');
  await expect(rows.nth(1)).toHaveAttribute('data-kind', 'balance');
  await expect(rows.nth(1)).toContainText('Your balance');
  for (const i of [0, 1]) {
    await expect(rows.nth(i)).toHaveAttribute('data-read-by', leadId);
    await expect(rows.nth(i)).toContainText(leadId);
  }
  await stepPicture(page);

  // The grant is for a set time: a new, shortest grant replaces it, and once it has ended every read is refused again
  // and nothing more is listed.
  const short = await client.post('/api/support/trpc/grantRead', { ticketId: ticket.id, seconds: 30 });
  expect(short.status, JSON.stringify(short.body).slice(0, 300)).toBe(200);
  const shortGrant = short.body.result.data;
  expect(Date.parse(shortGrant.expiresAt) - Date.parse(shortGrant.grantedAt)).toBe(30_000);
  await expect.poll(async () => (await access()).grant.active, { timeout: 60_000, intervals: [2_000] }).toBe(false);
  for (const kind of ['balance', 'destination']) {
    const res = await refusedFor('readDisclosure', { ticketId: ticket.id, kind });
    expect(res.text, kind).toContain('support.read_grant_required');
    expect(res.text, kind).toContain('expired');
  }
  expect((await access()).reads).toEqual(listed.reads);
  await checkAgain();
  await expect(line).toHaveAttribute('data-state', 'ended');
  await expect(rows).toHaveCount(2);
});

test(`${J} #9 a withdrawal freeze asked from the request is recorded by the identity service with its audit row; no credit is posted, a status change never lifts it, and a closed request takes no new freeze`, async ({
  browser,
}) => {
  test.setTimeout(180_000);
  // Its own customer, so the freeze touches no other step's account.
  const page = await visitor(browser);
  const who = await signUp(page, 'j20f');
  await verify(page, who);
  await page.context().close();
  const client = await api(who);
  const made = await client.post('/api/support/trpc/create', {
    category: 'deposit_withdraw',
    subject: `TEST ${J} ${RUN} withdrawal missing, freeze`,
    body: 'TEST My withdrawal never arrived and I think someone else is in my account.',
    clientRequestId: `j20f:${RUN}`,
  });
  expect(made.status, JSON.stringify(made.body).slice(0, 300)).toBe(200);
  const ticket = made.body.result.data;
  await lead('mutation', 'claim', { ticketId: ticket.id }).catch(() => null);
  const lockOf = async () => (await client.get('/api/identity/trpc/securityLock.read')).body.result.data;
  const before = await client.balances();
  expect((await lockOf()).locked).toBe(false);

  // The customer can't ask it for themselves through the desk's door.
  const self = await client.post('/api/support/trpc/requestWithdrawalFreeze', { ticketId: ticket.id, reason: 'TEST' });
  expect(self.status, JSON.stringify(self.body).slice(0, 300)).not.toBe(200);
  expect((await lockOf()).locked).toBe(false);

  // The desk asks; svc-identity records it as the account's security lock, set by support, with its audit row.
  const res = await asDesk('lead', 'mutation', 'requestWithdrawalFreeze', { ticketId: ticket.id, reason: `TEST ${J} #9` });
  expect(res.status, `requestWithdrawalFreeze: ${res.text.slice(0, 300)}`).toBe(200);
  const frozen = res.json.result.data;
  expect(frozen).toMatchObject({
    recordedBy: 'svc-identity',
    changed: true,
    lock: { userId: client.userId, locked: true, setBy: 'support' },
  });
  expect(frozen.auditId).toMatch(/^[0-9a-f-]{36}$/);
  // Asking again from the same request answers the first record.
  const again = (await asDesk('lead', 'mutation', 'requestWithdrawalFreeze', { ticketId: ticket.id, reason: `TEST ${J} #9` })).json.result
    .data;
  expect(again).toMatchObject({ changed: false, auditId: frozen.auditId });
  expect(await lockOf()).toMatchObject({ locked: true, setBy: 'support', unlocksAt: null });

  // The audit row, read back from svc-identity through the desk: one row for this request, the one the freeze answered,
  // naming the request, the agent and the reason, and that this ask set the lock.
  const audit = async () => lead('query', 'withdrawalFreezeRecords', { ticketId: ticket.id });
  expect(await audit()).toEqual({
    recordedBy: 'svc-identity',
    records: [
      {
        id: frozen.auditId,
        ticketId: ticket.id,
        operatorId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        reason: `TEST ${J} #9`,
        lockSet: true,
        recordedAt: frozen.recordedAt,
      },
    ],
  });
  // The customer can't read it through the desk's door.
  const peek = await client.get(query('withdrawalFreezeRecords', { ticketId: ticket.id }));
  expect(peek.status, JSON.stringify(peek.body).slice(0, 300)).not.toBe(200);

  // No credit is posted: what our own ledger says of the customer is as it was.
  expect(await client.balances()).toEqual(before);

  // Moving the request through pending, on hold and closed never lifts it (a deposit or withdrawal request can't be
  // marked resolved: that would claim a payout, #4), and a closed request takes no new freeze.
  // The walk starts from wherever the request stands now (a new request may already be pending), since asking for the
  // status it already has is refused as no change.
  const walk = ['pending', 'on_hold', 'closed'];
  const now = (await lead('query', 'get', { ticketId: ticket.id })).status;
  expect(['open', ...walk.slice(0, -1)]).toContain(now);
  for (const status of walk.slice(walk.indexOf(now) + 1)) {
    const note = status === 'on_hold' ? `TEST ${J} #9 waiting on the customer's identity check` : undefined;
    expect((await lead('mutation', 'setStatus', { ticketId: ticket.id, status, ...(note ? { note } : {}) })).status).toBe(status);
    expect(await lockOf()).toMatchObject({ locked: true, setBy: 'support' });
  }
  expect(await refused('mutation', 'requestWithdrawalFreeze', { ticketId: ticket.id, reason: 'TEST' })).toContain('support.ticket_closed');
  expect(await client.balances()).toEqual(before);
  // The record is unchanged by the walk and the refused ask: still the one row.
  expect((await audit()).records.map((row) => row.id)).toEqual([frozen.auditId]);
});

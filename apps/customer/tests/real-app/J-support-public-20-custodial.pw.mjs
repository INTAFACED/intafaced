// World: book, restart, stack
import { test, expect } from './journey.mjs';
import { asDesk, leadAnswers as lead, leadRefused as refused } from './help-centre.mjs';
import { fundedTrader } from './desk.mjs';
import { openRequest, restingOrder, supportQuery as query, visitor } from './support-request.mjs';
import { api, startService, stopService, tool } from './stack.mjs';

// J-support-public-20's custodial part: the Later step #9 (once INTAFACED holds customer money), a withdrawal freeze asked from the request, whose
// existing holds and "no credit is posted" are a resting order on our own book and balances on our own ledger, for a
// customer funded through it; and #1 checked on our own ledger: links to an order on our own book and to svc-pay's
// withdrawals and deposits, for a customer funded through our ledger, and the ranking by an order whose hold our own
// engine left unknown. As a custodial part file it keeps today's custody switch (launch-custody.mjs CUSTODIAL_PART).
// #9 is J-support-public-20.pw.mjs's, moved unchanged; so is the #1 check, retitled. Every other step, #1 included, is
// proven custody off in J-support-public-20-venue.pw.mjs.
const J = 'J-support-public-20';
const RUN = Date.now().toString(36);
/** This file's requests: the journey and run in each subject, and the start of each client request id. */
const REQUESTS = { label: `${J} ${RUN}`, key: `j20:${RUN}` };

test(`${J} #9 a withdrawal freeze asked from the request is recorded by the identity service with its audit row; existing holds stay, no credit is posted and a status change never lifts it`, async ({
  browser,
}) => {
  test.setTimeout(180_000);
  // Its own customer, so the freeze touches no other step's account.
  const page = await visitor(browser);
  const who = await fundedTrader(page, 'j20f', '20');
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
  const order = await restingOrder(who, `${J}-${RUN}`);
  const orderStatus = async () => (await client.get(`/api/v1/orders/${order}?symbol=BTC%2FUSDT`)).body.status;
  const before = { balances: await client.balances(), order: await orderStatus() };
  expect(before.order).toBe('open');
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

  // No credit is posted and the existing hold stays: the balances and the resting order are as they were.
  expect(await client.balances()).toEqual(before.balances);
  expect(await orderStatus()).toBe('open');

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
  expect(await client.balances()).toEqual(before.balances);
  // The record is unchanged by the walk and the refused ask: still the one row.
  expect((await audit()).records.map((row) => row.id)).toEqual([frozen.auditId]);
});

// Not serial: a step that is not built yet fails alone and the run goes on.
const shared = {};

/**
 * The customer and their "my withdrawal is missing" request, claimed by the lead: made once per worker, and again when
 * a failed step restarted the worker, so each step can be proved on its own.
 */
async function request(browser) {
  if (shared.ticket) return shared;
  const page = await visitor(browser);
  const who = await fundedTrader(page, 'j20c', '20');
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
  Object.assign(shared, { who, userId: client.userId, ticket: res.body.result.data });
  return shared;
}

/**
 * One TEST withdrawal of `who`'s, written by the stack's tool as svc-pay's `withdraw` leaves a requested one: a row in
 * svc-pay and nothing posted (local-test-stack.mjs seed-withdrawal). Its id.
 */
function withdrawalOf(who, tag) {
  const out = tool(
    'local-test-stack.mjs',
    'seed-withdrawal',
    who.email,
    'USDT',
    '5',
    '--state',
    'requested',
    '--ref',
    `${J}-${RUN}-${tag}`,
  );
  const id = /^\s*withdrawal\s+([0-9a-f-]{36})$/m.exec(out)?.[1];
  expect(id, out).toMatch(/^[0-9a-f-]{36}$/);
  return id;
}

/**
 * One TEST chain deposit of 20 USDT (above the stack's TEST minimum of 10) to `who`'s own deposit address on TEST
 * Ethereum, delivered to svc-pay's chain webhook (local-test-stack.mjs chain-deposit). Its id, as svc-pay records it
 * and the customer's own deposit list shows it.
 */
async function depositOf(who, tag) {
  const client = await api(who);
  const asked = await client.post('/api/bank/trpc/deposits.address', { assetId: 'USDT', networkId: 'ethereum' });
  const address = asked.body?.result?.data?.address;
  expect(address, `deposits.address: ${asked.status} ${JSON.stringify(asked.body).slice(0, 300)}`).toBeTruthy();
  const out = tool('local-test-stack.mjs', 'chain-deposit', address, 'USDT', '20', '6', '--tx', `${J}-${RUN}-${tag}`);
  expect(out).toContain('"received":true');
  const tx = /^\s*tx\s+(0x[0-9a-f]{64}):\d+/m.exec(out)?.[1];
  expect(tx, out).toBeTruthy();
  let id;
  await expect
    .poll(
      async () => {
        const listed = await client.get(`/api/bank/trpc/deposits.list?input=${encodeURIComponent(JSON.stringify({ txId: tx }))}`);
        id = listed.body?.result?.data?.items?.[0]?.id;
        return id;
      },
      { timeout: 30_000 },
    )
    .toMatch(/^[0-9a-f-]{36}$/);
  return id;
}

test(`${J} part of #1, checked on our own ledger: only a record that already belongs to the ticket's customer can be linked to it, and a request linked to a recovery-required order ranks above a withdrawal request of the same age`, async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { ticket, who } = await request(browser);
  const link = (kind, recordId) => asDesk('lead', 'mutation', 'linkRecord', { ticketId: ticket.id, kind, recordId });

  // The customer's own order links, as svc-trade reports it; linking it again is the same link.
  const own = await restingOrder(who, `${J}-${RUN}`);
  const linked = await link('order', own);
  expect(linked.status, `linkRecord: ${linked.text.slice(0, 300)}`).toBe(200);
  expect(linked.json.result.data).toMatchObject({ ticketId: ticket.id, kind: 'order', recordId: own, recoveryRequired: false });
  expect((await link('order', own)).json.result.data).toEqual(linked.json.result.data);

  // The customer's own withdrawal and deposit link too, as svc-pay reports them, never marked recovery-required.
  const mine = [linked.json.result.data];
  for (const [kind, recordId] of [
    ['withdrawal', withdrawalOf(who, 'w')],
    ['deposit', await depositOf(who, 'd')],
  ]) {
    const res = await link(kind, recordId);
    expect(res.status, `linkRecord ${kind}: ${res.text.slice(0, 300)}`).toBe(200);
    expect(res.json.result.data).toMatchObject({ ticketId: ticket.id, kind, recordId, recoveryRequired: false });
    mine.push(res.json.result.data);
  }

  // Another customer's real order, withdrawal and deposit, and records that don't exist, are refused the same way;
  // nothing is linked for them.
  const page = await visitor(browser);
  const stranger = await fundedTrader(page, 'j20o', '20');
  await page.context().close();
  const theirs = await restingOrder(stranger, `${J}-${RUN}`);
  for (const [kind, recordId] of [
    ['order', theirs],
    ['withdrawal', withdrawalOf(stranger, 'ow')],
    ['deposit', await depositOf(stranger, 'od')],
    ['order', '00000000-0000-4000-8000-000000000000'],
    ['withdrawal', '00000000-0000-4000-8000-000000000000'],
    ['deposit', '00000000-0000-4000-8000-000000000001'],
  ]) {
    const res = await link(kind, recordId);
    expect(res.status, `linkRecord ${kind}: ${res.text.slice(0, 300)}`).not.toBe(404);
    expect(res.json?.result?.data, res.text.slice(0, 300)).toBeUndefined();
    expect(res.text).toContain('support.link_record_not_owned');
  }
  const links = await asDesk('lead', 'query', 'ticketLinks', { ticketId: ticket.id });
  expect(links.json?.result?.data, links.text.slice(0, 300)).toHaveLength(mine.length);
  expect(links.json.result.data).toEqual(expect.arrayContaining(mine));
  // The ranking half. Two unclaimed withdrawal requests from the customer, the plain one made first: on age alone it is
  // read first. The later one is linked to an order whose hold has an unknown outcome, made for real: the order rests,
  // the stack's matching engine stops, and the cancel sent then cannot learn whether the engine took the order off, so
  // svc-trade marks it recovery_required and keeps its hold.
  // The customer's own order is cancelled first: its hold frees the funds the next order needs (the link stays, a fact).
  expect((await cancelOrder(who, own)).status).toBeLessThan(300);
  const plain = await openRequest(who, REQUESTS, 'plain');
  const flagged = await openRequest(who, REQUESTS, 'flagged');
  const stuck = await restingOrder(who, `${J}-${RUN}`);
  let stopped = false;
  try {
    // Marked first, so a stop that times out after its signal still brings the engine back.
    stopped = true;
    await stopService('matching');
    const cancel = await cancelOrder(who, stuck);
    expect(cancel.status, JSON.stringify(cancel.body).slice(0, 300)).toBeGreaterThanOrEqual(400);
  } finally {
    if (stopped) await startService('matching');
  }
  const flaggedLink = await lead('mutation', 'linkRecord', { ticketId: flagged.id, kind: 'order', recordId: stuck });
  expect(flaggedLink).toMatchObject({ ticketId: flagged.id, kind: 'order', recordId: stuck, recoveryRequired: true });

  // Same category, same age band: the request linked to the recovery-required order is read before the older plain one.
  const ranked = await queueOrder(plain.id, flagged.id);
  expect(ranked.flagged.score, JSON.stringify(ranked)).toBeGreaterThan(ranked.plain.score);
  expect(ranked.flagged.at, JSON.stringify(ranked)).toBeLessThan(ranked.plain.at);

  // Once the hold resolves (the engine is back and the cancel goes through), the queue reads the order's status live and
  // the linked request stops ranking first: the plain one is read first again.
  await expect
    .poll(async () => (await cancelOrder(who, stuck)).status, {
      timeout: 90_000,
      intervals: [3_000],
    })
    .toBeLessThan(300);
  await expect
    .poll(
      async () => {
        const now = await queueOrder(plain.id, flagged.id);
        return now.plain.at < now.flagged.at && now.plain.score === now.flagged.score;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
});

/** Cancel one of `who`'s BTC/USDT orders: the answer as Edge gave it. */
async function cancelOrder(who, id) {
  return (await api(who)).delete(`/api/v1/orders/${id}?symbol=${encodeURIComponent('BTC/USDT')}`);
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

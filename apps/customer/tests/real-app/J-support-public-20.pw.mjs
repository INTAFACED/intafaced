// World: book, restart, stack
import { test, expect } from './journey.mjs';
import { asDesk, deskPeople, leadAnswers as lead } from './help-centre.mjs';
import { openRequest, restingOrder, supportQuery as query, visitor } from './support-request.mjs';
import { fundedTrader } from './desk.mjs';
import { api, ORIGIN, startService, stopService, tool } from './stack.mjs';

// J-support-public-20, in the running app (docs/roadmap/journeys.json): a support agent handles a customer's "my deposit
// or withdrawal is missing" request without moving money, lifting a restriction or reading what they are not entitled to.
// The desk calls go through Edge as the stack's support lead. Tests titled "J-support-public-20 #<n>" prove a step.
// This file keeps #1 and #2, whose customer is funded through our ledger, and runs today's custody switch until they
// read the places that hold the customer's money on the launch model (launch-custody.mjs NOT_YET_OFF).
// #3 to #8 run custody off in J-support-public-20-venue.pw.mjs; the Later step #9 is J-support-public-20-custodial.pw.mjs's.
const J = 'J-support-public-20';
const RUN = Date.now().toString(36);
/** This file's requests: the journey and run in each subject, and the start of each client request id. */
const REQUESTS = { label: `${J} ${RUN}`, key: `j20:${RUN}` };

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

test(`${J} #1 only a record that already belongs to the ticket's customer can be linked to it, and a request linked to a recovery-required order ranks above a withdrawal request of the same age`, async ({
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

test(`${J} #2 reading the customer's balance or withdrawal destination is refused until the customer grants support a read for a set time; each read is then listed to the customer`, async ({
  browser,
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { who } = await request(browser);
  const { lead: leadId } = await deskPeople();
  const client = await api(who);
  // A request of this step's own, so no other step's grant or read is on it.
  const made = await client.post('/api/support/trpc/create', {
    category: 'deposit_withdraw',
    subject: `TEST ${J} ${RUN} where did my withdrawal go`,
    body: 'TEST My withdrawal has not arrived. What address did it go to?',
    clientRequestId: `j20:${RUN}:read-grant`,
  });
  expect(made.status, JSON.stringify(made.body).slice(0, 300)).toBe(200);
  const ticket = made.body.result.data;
  await lead('mutation', 'claim', { ticketId: ticket.id });
  const withdrawalId = withdrawalOf(who, 'read-grant');
  await lead('mutation', 'linkRecord', { ticketId: ticket.id, kind: 'withdrawal', recordId: withdrawalId });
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

  // The customer, in the app, grants support a read for one hour from their own request.
  await page.goto(`${ORIGIN}/login`);
  await page.fill('input[name=identifier]', who.email);
  await page.fill('input[name=password]', who.password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(`${ORIGIN}/support/tickets/${ticket.id}`);
  const section = page.getByTestId('support-read-access');
  await expect(section.getByTestId('support-read-grant')).toHaveAttribute('data-state', 'none');
  await expect(section.getByText('Nothing has been read', { exact: true })).toBeVisible();
  await section.getByLabel('Allow for', { exact: true }).selectOption('3600');
  await section.getByRole('button', { name: 'Review allowing support to read', exact: true }).click();
  const before = Date.now();
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(page.getByText('Support may now read them for the time you picked', { exact: true })).toBeVisible();
  const line = section.getByTestId('support-read-grant');
  await expect(line).toHaveAttribute('data-state', 'active');
  const granted = await access();
  expect(granted.grant).toMatchObject({ ticketId: ticket.id, active: true });
  // For the set time the customer picked: one hour from when they allowed it.
  expect(Date.parse(granted.grant.expiresAt) - Date.parse(granted.grant.grantedAt)).toBe(3_600_000);
  expect(Date.parse(granted.grant.grantedAt)).toBeGreaterThanOrEqual(before - 5_000);
  await expect(line).toHaveAttribute('data-expires-at', granted.grant.expiresAt);
  expect(granted.reads).toEqual([]);

  // With the grant live, the desk reads the balance (what the customer's own balance read says) and where the linked
  // withdrawal went.
  const balance = await lead('query', 'customerBalance', { ticketId: ticket.id });
  const own = await client.get('/api/v1/account/balance');
  expect(own.status, JSON.stringify(own.body).slice(0, 300)).toBe(200);
  expect(balance).toMatchObject({ kind: 'balance', grantExpiresAt: granted.grant.expiresAt });
  expect(balance.balances).toEqual(own.body.balances);
  expect(balance.balances.USDT, JSON.stringify(balance.balances)).toBeTruthy();
  const destination = await lead('query', 'readDisclosure', { ticketId: ticket.id, kind: 'destination' });
  expect(destination).toMatchObject({ kind: 'destination', grantExpiresAt: granted.grant.expiresAt });
  expect(destination.withdrawals).toEqual([
    { withdrawalId, destination: { kind: 'crypto', ref: expect.stringMatching(/^0x[0-9a-f]{40}$/) } },
  ]);

  // Each read is listed to the customer: what was read, who read it and when, newest first.
  const listed = await access();
  expect(listed.reads.map((r) => [r.kind, r.readBy])).toEqual([
    ['destination', leadId],
    ['balance', leadId],
  ]);
  expect(listed.reads[1].readAt).toBe(balance.readAt);
  expect(listed.reads[0].readAt).toBe(destination.readAt);
  await section.getByRole('button', { name: 'Check again', exact: true }).click();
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
  await section.getByRole('button', { name: 'Check again', exact: true }).click();
  await expect(line).toHaveAttribute('data-state', 'ended');
  await expect(rows).toHaveCount(2);
});

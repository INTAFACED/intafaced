// World: book, stack
import { test, expect } from './journey.mjs';
import { asDesk, leadAnswers as lead, leadRefused as refused } from './help-centre.mjs';
import { fundedTrader } from './desk.mjs';
import { restingOrder, supportQuery as query, visitor } from './support-request.mjs';
import { api } from './stack.mjs';

// J-support-public-20's custodial part: the Later step #9 (once INTAFACED holds customer money), a withdrawal freeze asked from the request, whose
// existing holds and "no credit is posted" are a resting order on our own book and balances on our own ledger, for a
// customer funded through it. As a custodial part file it keeps today's custody switch (launch-custody.mjs
// CUSTODIAL_PART). The test is J-support-public-20.pw.mjs's #9, moved unchanged. The journey's other steps are
// J-support-public-20.pw.mjs's and J-support-public-20-venue.pw.mjs's.
const J = 'J-support-public-20';
const RUN = Date.now().toString(36);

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

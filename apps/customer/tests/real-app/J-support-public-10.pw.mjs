// World: book, restart, stack
import { execFile } from 'node:child_process';
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { ADMIN, founderSignIn } from './admin.mjs';
import { awayBid, fundedTrader, signIn, signUp } from './desk.mjs';
import { asDesk, deskPeople, ensureDeskGroup } from './help-centre.mjs';
import { api, restartService, restartWith, ROOT, tool } from './stack.mjs';

// J-support-public-10, in the running app (docs/roadmap/journeys.json): work the support queue and answer customers. Tests
// titled "J-support-public-10 #<n>" prove a whole step. The agent works in the founder console (apps/admin) as the stack's
// founder A, the support lead; founder B is a second agent (help-centre.mjs appoints both). A TEST customer sends the
// requests through its own support API, and reads the answers in the customer app.
// A step whose part is missing fails at it quickly (UNBUILT).
// #7's "public reply only" is proved against an internal note (SP-tickets-05), the status reason and the escalation summary.
// A refusal is matched by its one typed code, and the record is read again after it to show nothing changed.
// #2's blank view cap clause restarts svc-support with LOCAL_STACK_SUPPORT_VIEW_CAP=off and restores it in the same step.
const J = 'J-support-public-10';
const RUN = Date.now().toString(36);
const UNBUILT = { timeout: 5_000 };

test.describe.configure({ mode: 'default' });

let customer;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage();
  customer = await signUp(page, 'sq10');
  await page.close();
  // Founder A is the desk's lead and founder B its agent before any step runs (help-centre.mjs appoints both on first use).
  await desk('agent', 'query', 'staffList', undefined);
});

/** The customer sends one request through its own support API; returns the stored ticket. */
async function request(subject, category = 'account', who = customer) {
  const res = await (
    await api(who)
  ).post('/api/support/trpc/create', {
    category,
    subject,
    body: `TEST ${J} request: ${subject}`,
    clientRequestId: `${J}:${RUN}:${subject}`,
  });
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data;
}

/**
 * Put a request in the TEST agents' group, with founder B (the agent) a member, so the agent may work it: an agent sees
 * only the requests of its own groups, and ungrouped requests are the lead's.
 */
async function inAgentGroup(ticket) {
  const { agent } = await deskPeople();
  const group = await ensureDeskGroup(`TEST ${J} agents`);
  if (!group.memberIds.includes(agent)) await desk('lead', 'mutation', 'groupsAddMember', { groupId: group.id, userId: agent });
  await desk('lead', 'mutation', 'ticketSetGroup', { ticketId: ticket.id, groupId: group.id });
}

/** A desk call that must succeed; its data. */
async function desk(who, kind, procedure, input) {
  const res = await asDesk(who, kind, procedure, input);
  if (res.json?.result?.data === undefined) throw new Error(`${procedure} refused (${res.status}): ${res.text.slice(0, 300)}`);
  return res.json.result.data;
}

/** Founder `key` signs in to the console and opens the support queue, which must list requests. */
async function openQueue(page, key = 'a') {
  await founderSignIn(page, key);
  await page.goto(`${ADMIN}/support`);
  await expect(page.getByRole('heading', { name: 'Support queue', level: 1 })).toBeVisible();
  const queue = page.getByRole('region', { name: 'Support queue' });
  await expect(queue, 'the desk lists the queue (founder console sign-in carries support:ops)').toBeVisible(UNBUILT);
  return queue;
}

/** A desk call that must be refused: its one typed code (svc-support's error message is the code itself). */
async function refusedWith(who, kind, procedure, input) {
  const res = await asDesk(who, kind, procedure, input);
  expect(res.json?.result?.data, `${procedure} must be refused: ${res.text.slice(0, 300)}`).toBeUndefined();
  return res.json?.error?.message;
}

/** The request's trail as svc-support keeps it. */
const trail = (ticketId) => desk('lead', 'query', 'events', { ticketId, limit: 500 });

/** The queue row of the request with this subject. */
const rowOf = (queue, subject) => queue.getByRole('row').filter({ hasText: subject });

/** Opens a request from the queue in its workspace. */
async function openRequest(page, queue, ticket) {
  await rowOf(queue, ticket.subject).getByRole('button', { name: 'Open' }).click();
  // Exact: "Ticket history", "Ticket actions" and "Files on this ticket" are regions inside it.
  const workspace = page.getByRole('region', { name: 'Ticket', exact: true });
  await expect(workspace).toBeVisible();
  await cardRead(workspace);
  return workspace;
}

/**
 * Waits until the customer card has answered: its read writes a trail row of its own (grounding_read), so a step that
 * compares the trail before and after a refusal starts from a trail the card no longer adds to.
 */
async function cardRead(workspace) {
  const card = workspace.getByRole('region', { name: 'Customer', exact: true });
  await expect(card.getByTestId('customer-account-state')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Read again' })).toBeEnabled();
}

/** Claims the open request with the console's two clicks. */
async function claim(workspace) {
  await workspace.getByRole('button', { name: 'Claim this ticket' }).click();
  await workspace.getByRole('button', { name: 'Yes, claim it' }).click();
  await expect(workspace.getByTestId('claim-reply')).toContainText(/claimed/i);
}

/** Sends the typed reply with its review step. */
async function sendReply(workspace, body) {
  const actions = workspace.page().getByRole('region', { name: 'Ticket actions' });
  if (body !== undefined) await actions.getByLabel('Your reply').fill(body);
  await actions.getByRole('button', { name: 'Review reply' }).click();
  await actions.getByRole('button', { name: 'Yes, send the reply' }).click();
  // The confirm step stays (its button reads "Sending…") until svc-support has answered, and the last send's outcome stays
  // on screen meanwhile; "Review reply" comes back only then, so the outcome and any read after it are this send's.
  await expect(actions.getByRole('button', { name: 'Review reply', exact: true })).toBeVisible();
  return actions.getByTestId('reply-outcome');
}

/** Stops svc-identity without holding up this test's event loop; settles when it has exited. */
const stopIdentity = () =>
  new Promise((resolve, reject) =>
    execFile(process.execPath, [path.join(ROOT, 'tooling/scripts/local-test-stack.mjs'), 'stop', 'identity'], { cwd: ROOT }, (error) =>
      error ? reject(error) : resolve(),
    ),
  );

/**
 * What svc-support answers for this request's customer once it can't reach identity. Edge also asks identity about the
 * caller and keeps a yes for at most 1 s (AUTHORITY_POSITIVE_CACHE_MAX_MS), so the desk can only be asked inside that second:
 * after it, Edge itself refuses with edge.authority_unavailable and the call never reaches svc-support. The stop takes
 * about that long, so this asks throughout the stop rather than after it, and if a stop lands where the second has already
 * run out, identity comes back and the stop is tried again. Any other refusal fails at once.
 */
async function accountStateAsIdentityStops(ticketId) {
  let refusal = '';
  for (let stop = 1; stop <= 4; stop += 1) {
    if (stop > 1) tool('local-test-stack.mjs', 'start', '--only', 'identity');
    const stopped = stopIdentity();
    stopped.catch(() => {}); // Read by the `await stopped` below; a failed stop must not surface as an unhandled rejection first.
    for (;;) {
      const res = await asDesk('lead', 'query', 'accountState', { ticketId });
      const answer = res.json?.result?.data;
      if (answer !== undefined && answer.status !== 'read') {
        await stopped;
        return answer;
      }
      if (answer === undefined) {
        if (res.status !== 503 || res.json?.code !== 'edge.authority_unavailable')
          throw new Error(`accountState refused (${res.status}): ${res.text.slice(0, 300)}`);
        refusal = res.text.slice(0, 300);
        await stopped;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`Edge refused every accountState read as identity stopped: ${refusal}`);
}

/** The console's way of writing a time (apps/admin lib/as-of.ts formatWhen): "17 Nov 2026, 07:19:36 UTC". */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n) => String(n).padStart(2, '0');
const when = (iso) => {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} UTC`;
};

/** The desk's response target turned on with `minutes`, or off; from the revision it reads now. */
async function setResponseTarget(change) {
  const now = await desk('lead', 'query', 'responseTargets', undefined);
  return desk('lead', 'mutation', 'responseTargetsSave', {
    ...change,
    expectedRevision: now.revision,
    reason: `TEST ${J} #1 response target`,
  });
}

test(`${J} #1 /support lists unassigned open and pending requests by score, "not a promise", with no due time until a response target is active and then the due time from it; an empty queue says so`, async ({
  page,
  founders,
}) => {
  // Two restarts of support for the empty queue (each up to tool()'s two minutes), on top of the browser steps.
  test.setTimeout(420_000);
  // No response target is active at the start: a run that stopped before putting it back is undone first.
  if ((await desk('lead', 'query', 'responseTargets', undefined)).active) await setResponseTarget({ active: false });
  const ticket = await request(`TEST queue ${RUN}`);
  // A request someone holds is not in the queue.
  const held = await request(`TEST queue held ${RUN}`);
  await desk('lead', 'mutation', 'claim', { ticketId: held.id });
  try {
    const queue = await openQueue(page);
    await expect(rowOf(queue, ticket.subject)).toBeVisible();
    await expect(rowOf(queue, held.subject)).toHaveCount(0);
    await expect(queue.getByRole('columnheader', { name: 'Score', exact: true })).toBeVisible();
    // No response target is active: no row shows a due time.
    await expect(queue.getByRole('columnheader', { name: /due/i })).toHaveCount(0);
    await expect(queue.getByTestId('queue-due')).toHaveCount(0);
    await expect(page.getByTestId('queue-metrics')).toContainText('it is not a response-time promise');
    // Ranked by score, highest first.
    const scores = (await queue.getByRole('row').evaluateAll((rows) => rows.slice(1).map((row) => row.cells[4]?.textContent ?? ''))).map(
      Number,
    );
    expect(scores.length).toBeGreaterThan(0);
    expect(scores.every(Number.isFinite), `every Score cell is a number: ${scores.join(', ')}`).toBe(true);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    // Only open and pending requests.
    for (const status of await queue.getByRole('row').evaluateAll((rows) => rows.slice(1).map((row) => row.cells[3]?.textContent ?? '')))
      expect(['open', 'pending']).toContain(status);
    // Only unassigned ones: the page lists the queue page svc-support answers, and none of its tickets has an assignee.
    const answered = await desk('lead', 'query', 'listQueue', { limit: 100 });
    const entries = answered.status === 'ok' ? answered.entries : [];
    expect(entries.length).toBeGreaterThan(0);
    await expect(queue.getByRole('row')).toHaveCount(entries.length + 1);
    for (const entry of entries) expect((await desk('lead', 'query', 'get', { ticketId: entry.ticketId })).assigneeId ?? null).toBeNull();

    // A response target becomes active (J-support-public-13 #5's policy, a TEST 30 minutes): a request sent after it shows
    // the due time from it, its creation plus the target, and the one sent before shows none.
    await setResponseTarget({ firstReplyMinutes: 30, active: true });
    const timed = await request(`TEST queue timed ${RUN}`);
    await page.reload();
    const timedQueue = page.getByRole('region', { name: 'Support queue', exact: true });
    await expect(timedQueue.getByRole('columnheader', { name: 'Due', exact: true })).toBeVisible();
    await expect(rowOf(timedQueue, timed.subject).getByTestId('queue-due')).toHaveText(
      `${when(Date.parse(timed.createdAt) + 30 * 60_000)} (first reply within 30 min)`,
    );
    await expect(rowOf(timedQueue, ticket.subject).getByTestId('queue-due')).toHaveText('No target');
    // The score is still a ranking, not a promise.
    await expect(page.getByTestId('queue-metrics')).toContainText('it is not a response-time promise');
    const due = await desk('lead', 'query', 'listQueue', { limit: 100 });
    const timedEntry = due.status === 'ok' ? due.entries.find((e) => e.ticketId === timed.id) : undefined;
    expect(timedEntry?.responseDue).toEqual({
      dueAt: new Date(Date.parse(timed.createdAt) + 30 * 60_000).toISOString(),
      targetMinutes: 30,
    });

    // Turned off again, no row shows a due time.
    await setResponseTarget({ active: false });
    await page.reload();
    await expect(rowOf(page.getByRole('region', { name: 'Support queue', exact: true }), timed.subject)).toBeVisible();
    await expect(page.getByRole('columnheader', { name: /due/i })).toHaveCount(0);
  } finally {
    if ((await desk('lead', 'query', 'responseTargets', undefined)).active) await setResponseTarget({ active: false });
    await desk('lead', 'mutation', 'unclaim', { ticketId: held.id, idempotencyKey: `${J}:${RUN}:held` });
  }

  // An empty queue says so. The shared stack's queue always holds other journeys' requests, so support is restarted on the
  // stack's empty-catalogue profile (LOCAL_STACK_SUPPORT_CATALOGUE=off: a database of its own, made new, holding no
  // request; tooling/scripts/local-stack-services/support.mjs) and put back on the stack's database after, whatever happened.
  let failure = null;
  try {
    // The stack's empty-catalogue database (LOCAL_STACK_SUPPORT_CATALOGUE=off) is made new on that start.
    await restartService('support', { LOCAL_STACK_SUPPORT_CATALOGUE: 'off' });
    const { page: lead } = await founders.console('a');
    await lead.goto(`${ADMIN}/support`);
    await expect(lead.getByRole('heading', { name: 'Support queue', level: 1, exact: true })).toBeVisible();
    await expect(lead.getByTestId('queue-empty')).toHaveText('svc-support says the queue is empty: no open or waiting tickets.');
    await expect(lead.getByTestId('queue-metrics')).toContainText('0 shown');
    await expect(lead.getByRole('region', { name: 'Support queue', exact: true })).toHaveCount(0);
    await expect(lead.getByRole('row')).toHaveCount(0);
  } catch (err) {
    failure = err;
  }
  try {
    await restartService('support', { LOCAL_STACK_SUPPORT_CATALOGUE: undefined });
  } catch (err) {
    failure ??= err;
  }
  if (failure) throw failure;
});

test(`${J} #2 a filter by field saves as a view and is shared: list and count agree, a lead's shared view is read-only to others, a bad field is refused`, async ({
  page,
  browser,
}) => {
  // The trading request is in the agents' group, so the other agent reading the shared view may see it.
  await inAgentGroup(await request(`TEST filter trading ${RUN}`, 'trading'));
  await request(`TEST filter account ${RUN}`, 'account');
  const queue = await openQueue(page);
  const filters = page.getByRole('search', { name: 'Filter the queue' });
  await expect(filters).toBeVisible(UNBUILT);
  await filters.getByLabel('Field').selectOption('category');
  await filters.getByLabel('Value').fill('trading');
  await filters.getByRole('button', { name: 'Apply' }).click();
  const rows = queue.getByRole('row').filter({ hasNotText: 'Subject' });
  await expect(rows.filter({ hasText: `TEST filter trading ${RUN}` })).toHaveCount(1);
  await expect(rows.filter({ hasText: `TEST filter account ${RUN}` })).toHaveCount(0);
  await expect(page.getByTestId('queue-metrics')).toContainText(`${await rows.count()} shown`);

  // Saved and shared by the lead: another agent reads it but cannot change it.
  await filters.getByRole('button', { name: 'Save as view' }).click();
  await page.getByLabel('View name').fill(`TEST trading ${RUN}`);
  await page.getByRole('checkbox', { name: 'Share with the team' }).check();
  await page.getByRole('button', { name: 'Save view' }).click();
  const agent = await (await browser.newContext()).newPage();
  await openQueue(agent, 'b');
  const shared = agent.getByRole('link', { name: `TEST trading ${RUN}` });
  await shared.click();
  await expect(agent.getByRole('row').filter({ hasText: `TEST filter trading ${RUN}` })).toHaveCount(1);
  await expect(agent.getByRole('button', { name: 'Save view' })).toHaveCount(0);
  await agent.context().close();
  // Not editable by the other agent: a change or a delete of the lead's shared view is refused by name, and it stays.
  const view = (await desk('agent', 'query', 'viewsList')).views.find((v) => v.name === `TEST trading ${RUN}`);
  expect(view, 'the agent reads the shared view').toBeTruthy();
  expect(view.shared).toBe(true);
  expect(
    await refusedWith('agent', 'mutation', 'viewsSave', {
      viewId: view.id,
      name: `TEST trading ${RUN} changed`,
      expectedRevision: view.revision,
      shared: true,
      filter: view.filter,
      reason: `TEST ${J} edit by another agent`,
    }),
  ).toBe('support.view_not_owner');
  expect(await refusedWith('agent', 'mutation', 'viewsDelete', { viewId: view.id, reason: `TEST ${J} delete by another agent` })).toBe(
    'support.view_not_owner',
  );
  const still = (await desk('lead', 'query', 'viewsList')).views.find((v) => v.id === view.id);
  expect(still).toMatchObject({ name: `TEST trading ${RUN}`, revision: view.revision });

  // A field the queue does not have is refused by name, and the list stays as it was.
  await page.goto(`${ADMIN}/support`);
  await expect(queue.getByRole('row').filter({ hasNotText: 'Subject' }).first()).toBeVisible();
  // The subject is the row's second cell, after the tick box.
  const subjects = () =>
    queue
      .getByRole('row')
      .filter({ hasNotText: 'Subject' })
      .evaluateAll((all) => all.map((row) => row.cells[1]?.textContent ?? ''));
  const before = await subjects();
  await page.goto(`${ADMIN}/support?filter=${encodeURIComponent('nosuchfield:x')}`);
  // svc-support's own typed refusal, naming the field, and the very same requests listed below it.
  await expect(page.getByTestId('queue-filter-refused')).toContainText('"nosuchfield" (support.filter_invalid)');
  await expect.poll(subjects).toEqual(before);

  // With the owner's view cap blank, saving a view refuses and names the setting; nothing is saved.
  restartWith('support', 'LOCAL_STACK_SUPPORT_VIEW_CAP', false);
  try {
    const name = `TEST capless ${RUN}`;
    const refused = await asDesk('lead', 'mutation', 'viewsSave', {
      name,
      expectedRevision: 0,
      shared: false,
      filter: { field: 'category', op: 'eq', value: 'trading' },
      reason: `TEST ${J} blank cap`,
    });
    expect(refused.json?.result?.data).toBeUndefined();
    expect(refused.json?.error?.message).toBe('support.view_cap_unset support.view_personal_cap');
    expect((await desk('lead', 'query', 'viewsList')).views.some((v) => v.name === name)).toBe(false);
  } finally {
    restartWith('support', 'LOCAL_STACK_SUPPORT_VIEW_CAP', true);
  }
});

test(`${J} #3 searching a word in a subject lists only requests this agent may see`, async ({ page }) => {
  const word = `zebra${RUN}`;
  // The agent (founder B) may see the request in its group; the same word on an ungrouped request is the lead's only.
  const ticket = await request(`TEST ${word} search`);
  await inAgentGroup(ticket);
  const hidden = await request(`TEST ${word} lead only`);
  await request(`TEST other ${RUN}`);
  const lead = await desk('lead', 'query', 'listAll', { limit: 500 });
  expect(
    lead.some((row) => row.id === hidden.id),
    'the lead sees the ungrouped request',
  ).toBe(true);
  const queue = await openQueue(page, 'b');
  const box = page.getByRole('searchbox', { name: 'Search requests' });
  await expect(box).toBeVisible(UNBUILT);
  await box.fill(word);
  await box.press('Enter');
  const rows = queue.getByRole('row').filter({ hasNotText: 'Subject' });
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(ticket.subject);
});

test(`${J} #4 claiming the next request opens its workspace at its own address; a second agent's claim of it is refused`, async ({
  page,
}) => {
  await request(`TEST claim next ${RUN}`);
  await openQueue(page);
  await page.getByRole('button', { name: 'Claim the next request' }).click();
  await expect(page).toHaveURL(new RegExp(`^${ADMIN}/(admin/)?support/[0-9a-f-]{36}$`));
  const ticketId = page.url().split('/').pop();
  // In the agents' group, so the second agent may see it and its claim is refused for being held, not for being unseen.
  await inAgentGroup({ id: ticketId });
  const { lead } = await deskPeople();
  // The workspace open at that address is the claimed request, held by this agent.
  const claimed = await desk('lead', 'query', 'get', { ticketId });
  expect(claimed.assigneeId).toBe(lead);
  const workspace = page.getByRole('region', { name: 'Ticket', exact: true });
  await expect(workspace).toContainText(claimed.subject);
  await expect(workspace.getByTestId('ticket-holder')).toHaveAttribute('data-user-id', lead);
  await cardRead(workspace);

  // The second agent's claim of it is refused by its code; it stays with the first and the trail gains nothing.
  const before = await trail(ticketId);
  expect(await refusedWith('agent', 'mutation', 'claim', { ticketId })).toBe('support.claim.already_claimed');
  expect((await desk('lead', 'query', 'get', { ticketId })).assigneeId).toBe(lead);
  expect(await trail(ticketId)).toEqual(before);
});

test(`${J} #5 the customer card shows the account state, never "active" when identity can't be read, and the related order or "none"`, async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  // A request the desk has linked to the customer's own order shows that order, read from the link svc-trade vouched for.
  const shopperPage = await browser.newPage();
  const shopper = await fundedTrader(shopperPage, 'sq10o', '20');
  await shopperPage.close();
  const trader = await api(shopper);
  const placed = await trader.post('/api/v1/orders', {
    symbol: 'BTC/USDT',
    type: 'limit',
    side: 'buy',
    price: await awayBid(90),
    amount: '0.0002',
    clientOrderId: `${J}-${RUN}-card`,
  });
  expect(placed.status, JSON.stringify(placed.body).slice(0, 300)).toBeLessThan(300);
  const orderId = placed.body.id;
  try {
    const linkedTicket = await request(`TEST card order ${RUN}`, 'account', shopper);
    await desk('lead', 'mutation', 'linkRecord', { ticketId: linkedTicket.id, kind: 'order', recordId: orderId });
    const linkedWorkspace = await openRequest(page, await openQueue(page), linkedTicket);
    await expect(linkedWorkspace.getByRole('region', { name: 'Customer', exact: true }).getByTestId('customer-related-order')).toHaveText(
      orderId,
    );
  } finally {
    const cancelled = await trader.delete(`/api/v1/orders/${orderId}?symbol=${encodeURIComponent('BTC/USDT')}`);
    expect(cancelled.status, JSON.stringify(cancelled.body).slice(0, 300)).toBeLessThan(300);
  }

  const ticket = await request(`TEST card ${RUN}`);
  const queue = await openQueue(page);
  const workspace = await openRequest(page, queue, ticket);
  const card = workspace.getByRole('region', { name: 'Customer', exact: true });
  await expect(card).toBeVisible();
  // The state shown is the one svc-support reads from identity for this request's customer.
  const read = await desk('lead', 'query', 'accountState', { ticketId: ticket.id });
  expect(read.status, JSON.stringify(read)).toBe('read');
  expect(read.state.userId).toBe(ticket.userId);
  await expect(card.getByTestId('customer-account-state')).toHaveText(read.state.status);
  // The request names no order, so the related order is "none".
  await expect(card.getByTestId('customer-related-order')).toHaveText('none');

  // With identity unreachable the card says "unread", never "active".
  try {
    const dark = await accountStateAsIdentityStops(ticket.id);
    expect(dark).toEqual({ status: 'unread', reason: 'plane_dark' });
    // The console checks its founder with svc-identity before it reads anything, so with identity down the console
    // itself refuses the read; the card shows that refusal's code, and "unread".
    const answer = page.waitForResponse((res) => res.url().includes('view=customer'));
    await card.getByRole('button', { name: 'Read again' }).click();
    const refused = await answer;
    // Edge answers 502 or 503 depending on how far its own identity call got; the console's code is the same either way.
    const body = await refused.json();
    expect(refused.ok(), JSON.stringify(body)).toBe(false);
    expect(body.code, JSON.stringify(body)).toBe('admin.upstream_refused');
    await expect(card.getByTestId('customer-account-state')).toHaveText('unread');
    await expect(card.getByTestId('customer-account-state')).toHaveAttribute('data-code', 'admin.upstream_refused');
  } finally {
    tool('local-test-stack.mjs', 'start', '--only', 'identity');
  }
});

test(`${J} #6 priority, type and labels save with one audit row each; a label with a space is refused with a typed reason`, async ({
  page,
}) => {
  const ticket = await request(`TEST properties ${RUN}`);
  const queue = await openQueue(page);
  const workspace = await openRequest(page, queue, ticket);
  const props = page.getByRole('region', { name: 'Priority, type and labels' });
  const [priority] = await props.getByLabel('Priority').selectOption({ index: 1 });
  const [type] = await props.getByLabel('Type').selectOption({ index: 1 });
  await props.getByLabel(/^Labels/).fill(`test_${RUN} vip`);
  await props.getByRole('button', { name: 'Review changes' }).click();
  await props.getByRole('button', { name: 'Yes, save' }).click();
  await expect(props.getByTestId('prop-labels')).toHaveText(`test_${RUN}, vip`);
  const history = workspace.getByRole('region', { name: 'Ticket history' });
  for (const field of [/priority/i, /type/i, /labels/i]) await expect(history.getByRole('row').filter({ hasText: field })).toHaveCount(1);

  // One label holding a space is refused by its code, and nothing changes.
  const refused = await asDesk('lead', 'mutation', 'setProperties', {
    ticketId: ticket.id,
    labels: ['two words'],
    clientRequestId: `${J}:${RUN}:space-label`,
  });
  expect([refused.status, refused.json?.error?.message], refused.text.slice(0, 300)).toEqual([400, 'support.label_invalid']);
  // Labels are staff-only and kept beside the ticket, never on it (the owner reads the ticket), so the staff read is the one to check.
  const saved = await desk('lead', 'query', 'ticketProperties', { ticketId: ticket.id });
  expect(saved.labels).toEqual([`test_${RUN}`, 'vip']);
  expect(saved.priority).toBe(priority);
  expect(saved.ticketType).toBe(type);
  // The history, read again from the start, still holds one row per field: the refused call wrote none.
  await page.reload();
  const again = await openRequest(page, page.getByRole('region', { name: 'Support queue' }), ticket);
  const historyAgain = again.getByRole('region', { name: 'Ticket history' });
  for (const field of [/priority/i, /type/i, /labels/i])
    await expect(historyAgain.getByRole('row').filter({ hasText: field })).toHaveCount(1);
});

test(`${J} #7 a macro with a placeholder fills the reply draft, the signature goes on the public reply only, and nothing is sent until Send`, async ({
  page,
}) => {
  // Above the 90 s default: the step makes about 30 desk calls and a dozen console round trips, each of which may wait
  // the 15 s expect timeout on a cold stack. It ran in 12 to 35 s on the local stack.
  test.setTimeout(150_000);
  const ticket = await request(`TEST macro ${RUN}`);
  // A lead writes the macro (SP-desk-02). A placeholder outside the closed list, a taken or too-short shortcode and an
  // agent's write are each refused by their one code, and the desk's list is read again to show none of them was saved.
  const title = `TEST macro ${RUN}`;
  const shortcode = `t7${RUN}`;
  const body = 'TEST: about request {{ticket.id}}. Hi {{requester.name}}, thanks for writing.';
  const save = { title, shortcode, folder: 'TEST', body, expectedRevision: 0, reason: `TEST ${J} #7` };
  const macro = await desk('lead', 'mutation', 'macroSave', save);
  expect(macro).toMatchObject({ title, shortcode, folder: 'TEST', body, revision: 1 });
  const listed = async () => (await desk('lead', 'query', 'macros', undefined)).macros;
  const saved = await listed();
  const other = { ...save, title: `TEST other ${RUN}`, shortcode: `t7o${RUN}` };
  expect(await refusedWith('lead', 'mutation', 'macroSave', { ...other, body: 'Hi {{ticket.subject}}' })).toBe(
    'support.macro_placeholder_unknown',
  );
  expect(await refusedWith('lead', 'mutation', 'macroSave', { ...other, shortcode })).toBe('support.shortcode_taken');
  expect(await refusedWith('lead', 'mutation', 'macroSave', { ...other, shortcode: 'x' })).toBe('support.shortcode_too_short');
  expect(await refusedWith('agent', 'mutation', 'macroSave', { ...other, body: 'Hi' })).toBe('support.not_lead');
  expect(await listed()).toEqual(saved);
  expect(saved.filter((m) => m.shortcode === shortcode)).toEqual([macro]);

  const queue = await openQueue(page);
  const workspace = await openRequest(page, queue, ticket);
  await claim(workspace);
  const actions = page.getByRole('region', { name: 'Ticket actions' });

  // The agent (the console's founder, the lead) sets their own signature, read back from svc-support; it goes into the
  // public reply's draft as it is composed, so the agent sees exactly what the customer will get.
  const signature = `TEST signature ${RUN}`;
  await actions.getByLabel(/Your signature/).fill(signature);
  await actions.getByRole('button', { name: 'Review signature' }).click();
  await actions.getByRole('button', { name: 'Yes, save my signature' }).click();
  await expect(actions.getByTestId('signature-outcome')).toContainText('Done');
  expect((await desk('lead', 'query', 'signature', undefined)).signature).toBe(signature);
  const draft = actions.getByLabel('Your reply');
  await expect(draft).toHaveValue(`\n\n${signature}`);

  // Applying the macro substitutes this request's id; the requester's name, which the desk does not hold, stays as
  // written (never blank, never a stand-in) and is named. Nothing is written.
  const before = await trail(ticket.id);
  // The desk's read holds internal notes too (SP-tickets-05): the public replies are the operator's public rows.
  const deskComments = () => desk('lead', 'query', 'listComments', { ticketId: ticket.id, limit: 50 });
  const operatorComments = async () => (await deskComments()).filter((row) => row.authorRole === 'operator' && row.visibility === 'public');
  const asCustomer = async (procedure, input) => {
    const res = await (await api(customer)).get(`/api/support/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify(input))}`);
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
    return res.body.result.data;
  };
  const customerOperatorRows = async () =>
    (await asCustomer('listComments', { ticketId: ticket.id, limit: 50 })).filter((row) => row.authorRole === 'operator');
  await actions.getByLabel('Macro').selectOption({ label: `TEST / ${title} (${shortcode})` });
  const filled = `TEST: about request ${ticket.id}. Hi {{requester.name}}, thanks for writing.`;
  await expect(draft).toHaveValue(`${filled}\n\n${signature}`);
  await expect(actions.getByTestId('reply-unfilled')).toContainText('{{requester.name}}');
  expect(await operatorComments()).toHaveLength(0);
  expect(await customerOperatorRows()).toEqual([]);
  expect(await trail(ticket.id)).toEqual(before);

  // Send with the placeholder still in it: svc-support refuses by its code and nothing is sent.
  const refused = await sendReply(workspace);
  await expect(refused).toHaveAttribute('data-code', 'support.macro_placeholder_blank');
  expect(await operatorComments()).toHaveLength(0);
  expect(await customerOperatorRows()).toEqual([]);
  expect(await trail(ticket.id)).toEqual(before);

  // The agent removes it; the draft they send is what the customer gets, signature included, once.
  const reply = `TEST: about request ${ticket.id}. Thanks for writing.\n\n${signature}`;
  await draft.fill(reply);
  await expect(actions.getByTestId('reply-unfilled')).toHaveCount(0);
  await expect(await sendReply(workspace)).toContainText('Done');
  expect((await operatorComments()).map((row) => row.body)).toEqual([reply]);
  const customerView = await asCustomer('listComments', { ticketId: ticket.id, limit: 50 });
  expect(customerView.filter((row) => row.authorRole === 'operator').map((row) => row.body)).toEqual([reply]);

  // The name the agent shows customers: none until they set one, then it stands on the replies they sent.
  expect(await asCustomer('requestTeam', { ticketId: ticket.id })).toEqual([]);
  const { revision } = await desk('lead', 'query', 'signature', undefined);
  try {
    await actions.getByLabel(/The name customers see/).fill('TEST Agent');
    await actions.getByRole('button', { name: 'Review signature', exact: true }).click();
    await actions.getByRole('button', { name: 'Yes, save my signature', exact: true }).click();
    await expect
      .poll(async () => (await asCustomer('requestTeam', { ticketId: ticket.id })).map((row) => row.name))
      .toEqual(['TEST Agent']);
  } finally {
    const now = await desk('lead', 'query', 'signature', undefined);
    if (now.revision !== revision)
      await desk('lead', 'mutation', 'signatureSet', { signature, publicName: null, expectedRevision: now.revision });
  }
  // The next reply's draft starts again from the signature.
  await expect(draft).toHaveValue(`\n\n${signature}`);

  // A status reason is stored as written, without the signature.
  const reason = `TEST ${J} #7 hold`;
  await actions.getByLabel('New status').selectOption('on_hold');
  await actions.getByLabel(/^Reason/).fill(reason);
  await actions.getByRole('button', { name: 'Review status change' }).click();
  await actions.getByRole('button', { name: 'Yes, set it to on_hold' }).click();
  await expect(actions.getByTestId('status-outcome')).toContainText('Done');
  const held = (await trail(ticket.id)).filter((row) => row.kind === 'status_changed' && row.toStatus === 'on_hold');
  expect(held.map((row) => row.note)).toEqual([reason]);
  expect(await operatorComments()).toHaveLength(1);

  // "Public reply only" is measured against an internal note (SP-tickets-05): its draft starts empty, with no
  // signature and no macro, and the note is stored exactly as written, kept from the customer, with the ticket unmoved.
  await actions.getByLabel('Internal note (staff only)').check();
  const noteDraft = actions.getByLabel('Your internal note');
  await expect(noteDraft).toHaveValue('');
  await expect(actions.getByLabel('Macro')).toHaveCount(0);
  await expect(actions.getByTestId('note-no-macro')).toBeVisible();
  const trailBeforeNote = await trail(ticket.id);
  const ticketBeforeNote = await desk('lead', 'query', 'get', { ticketId: ticket.id });
  const note = `TEST ${J} #7 note ${RUN}: the customer asked twice`;
  await noteDraft.fill(note);
  await actions.getByRole('button', { name: 'Review note' }).click();
  await actions.getByRole('button', { name: 'Yes, add the note' }).click();
  await expect(actions.getByTestId('note-outcome')).toContainText('Done');
  // The desk reads it back as internal, exactly as written: the signature is not on it.
  const notes = (await deskComments()).filter((row) => row.visibility === 'internal');
  expect(notes.map((row) => [row.body, row.authorRole])).toEqual([[note, 'operator']]);
  expect(notes[0].body.includes(signature)).toBe(false);
  await expect(workspace.locator('li[data-visibility="internal"]')).toHaveText(new RegExp(`Internal note.*Staff only.*${note}`));
  // The customer's own reads never carry it, and the note moved nothing: status, trail and ticket are as before.
  const customerAfter = await asCustomer('listComments', { ticketId: ticket.id, limit: 50 });
  expect(customerAfter.filter((row) => row.authorRole === 'operator').map((row) => row.body)).toEqual([reply]);
  expect(JSON.stringify(customerAfter)).not.toContain(note);
  expect(JSON.stringify(await asCustomer('events', { ticketId: ticket.id, limit: 500 }))).not.toContain(note);
  expect(JSON.stringify(await asCustomer('get', { ticketId: ticket.id }))).not.toContain(note);
  expect(await trail(ticket.id)).toEqual(trailBeforeNote);
  expect(await desk('lead', 'query', 'get', { ticketId: ticket.id })).toEqual(ticketBeforeNote);
  expect(ticketBeforeNote.status).toBe('on_hold');
  // The next note starts empty again; the public reply's draft still starts from the signature.
  await expect(noteDraft).toHaveValue('');
  await actions.getByLabel('Public reply (the customer sees it)').check();
  await expect(draft).toHaveValue(`\n\n${signature}`);
  // The same words noted again after the request is opened afresh are a second note, never a replay of the first:
  // a note adds no trail row, so its key counts the notes already on the request.
  await page.reload();
  await expect(workspace).toBeVisible();
  await cardRead(workspace);
  await actions.getByLabel('Internal note (staff only)').check();
  await noteDraft.fill(note);
  await actions.getByRole('button', { name: 'Review note' }).click();
  await actions.getByRole('button', { name: 'Yes, add the note' }).click();
  await expect(actions.getByTestId('note-outcome')).toContainText('Done');
  const twice = (await deskComments()).filter((row) => row.visibility === 'internal');
  expect(twice.map((row) => row.body)).toEqual([note, note]);
  expect(new Set(twice.map((row) => row.id)).size).toBe(2);
});

test(`${J} #8 sending after another agent changed the status is refused as stale with the new events, and goes through after review`, async ({
  page,
}) => {
  const ticket = await request(`TEST stale ${RUN}`);
  await inAgentGroup(ticket);
  const queue = await openQueue(page);
  const workspace = await openRequest(page, queue, ticket);
  await claim(workspace);
  await page.getByRole('region', { name: 'Ticket actions' }).getByLabel('Your reply').fill(`TEST stale reply ${RUN}`);
  // Meanwhile the other agent moves the request on.
  await desk('agent', 'mutation', 'setStatus', { ticketId: ticket.id, status: 'on_hold', note: `TEST ${J} #8` });
  const before = await trail(ticket.id);
  const outcome = await sendReply(workspace);
  await expect(outcome).toHaveAttribute('data-code', 'support.stale_ticket');
  // The refusal lists the new event: the other agent's status change.
  const change = before.at(-1);
  expect([change.kind, change.toStatus]).toEqual(['status_changed', 'on_hold']);
  await expect(outcome.getByTestId('reply-stale-rows')).toContainText(
    `#${change.sequence} status_changed from ${change.fromStatus} to on_hold`,
  );
  // Nothing was written: no reply, and the trail is as it was.
  const comments = await desk('lead', 'query', 'listComments', { ticketId: ticket.id, limit: 50 });
  expect(comments.some((row) => row.body.includes(`TEST stale reply ${RUN}`))).toBe(false);
  expect(await trail(ticket.id)).toEqual(before);
  // After reading the new events the agent sends again, and it goes through once.
  await page.getByRole('button', { name: 'I have read the changes' }).click();
  await expect(await sendReply(workspace)).toContainText('Done');
  const after = await desk('lead', 'query', 'listComments', { ticketId: ticket.id, limit: 50 });
  expect(after.filter((row) => row.body.includes(`TEST stale reply ${RUN}`))).toHaveLength(1);
});

test(`${J} #9 the public reply moves the request to pending, waiting on the customer, and stamps the first reply once`, async ({
  page,
  browser,
}) => {
  const ticket = await request(`TEST reply ${RUN}`);
  const queue = await openQueue(page);
  const workspace = await openRequest(page, queue, ticket);
  await claim(workspace);
  await expect(await sendReply(workspace, `TEST first answer ${RUN}`)).toContainText('Done');
  const life = page.getByRole('region', { name: 'Waiting on' });
  await expect(life.getByTestId('life-waiting-on')).toHaveText('The customer');
  const first = await life.getByTestId('life-first-reply').innerText();
  expect(first).not.toBe('None yet');
  expect((await desk('lead', 'query', 'get', { ticketId: ticket.id })).status).toBe('pending');
  const stamped = (await desk('lead', 'query', 'ticketLifecycle', { ticketId: ticket.id })).firstPublicReplyAt;
  expect(stamped).toEqual(expect.any(String));
  // A second reply leaves the first-reply time as it was, to the millisecond in svc-support.
  await expect(await sendReply(workspace, `TEST second answer ${RUN}`)).toContainText('Done');
  expect((await desk('lead', 'query', 'ticketLifecycle', { ticketId: ticket.id })).firstPublicReplyAt).toBe(stamped);
  await expect(life.getByTestId('life-first-reply')).toHaveText(first);

  // The customer sees the reply and the new status on the request.
  const mine = await (await browser.newContext()).newPage();
  await signIn(mine, customer);
  await mine.goto(`/support/tickets/${ticket.id}`);
  await expect(mine.locator('main')).toContainText(`TEST first answer ${RUN}`);
  await expect(mine.locator('main')).toContainText(/Awaiting your reply/i);
  await mine.context().close();
});

test(`${J} #10 the assignee unclaims one request and a lead reassigns another, each with one audit row; nobody else may`, async ({
  page,
}) => {
  const mineToDrop = await request(`TEST unclaim ${RUN}`);
  const toReassign = await request(`TEST reassign ${RUN}`);
  // Both in the agents' group: the second agent sees them, so its refusals are about holding, not seeing.
  await inAgentGroup(mineToDrop);
  await inAgentGroup(toReassign);
  const { lead, agent } = await deskPeople();
  const assignee = async (ticketId) => (await desk('lead', 'query', 'get', { ticketId })).assigneeId ?? null;
  const queue = await openQueue(page);
  const workspace = await openRequest(page, queue, mineToDrop);
  await claim(workspace);
  const notes = async (ticketId, note) => (await trail(ticketId)).filter((e) => e.note === note);
  // Only the assignee may unclaim: the other agent is refused by its code, the request stays with the lead, the trail is as it was.
  const held = await trail(mineToDrop.id);
  expect(await refusedWith('agent', 'mutation', 'unclaim', { ticketId: mineToDrop.id, idempotencyKey: `${J}:${RUN}:not-held` })).toBe(
    'support.release.not_assignee',
  );
  expect(await assignee(mineToDrop.id)).toBe(lead);
  expect(await trail(mineToDrop.id)).toEqual(held);
  await workspace.getByRole('button', { name: 'Unclaim' }).click();
  await expect(page.getByTestId('owner-outcome')).toContainText('Done');
  await expect.poll(() => assignee(mineToDrop.id)).toBeNull();
  await expect(page.getByTestId('ticket-holder')).toHaveText('Nobody: it is in the queue.');
  // One audit row, in svc-support's trail and in the history shown.
  expect(await notes(mineToDrop.id, 'unclaim')).toHaveLength(1);
  await expect(
    workspace
      .getByRole('region', { name: 'Ticket history' })
      .getByRole('row')
      .filter({ hasText: /unclaim/i }),
  ).toHaveCount(1);

  // The lead gives another request to the second agent, who may not give it on to someone else.
  const other = await openRequest(page, queue, toReassign);
  await other.getByLabel('Assign to').selectOption(agent);
  await other.getByRole('button', { name: 'Reassign' }).click();
  await expect(page.getByTestId('owner-outcome')).toContainText('Done');
  await expect.poll(() => assignee(toReassign.id)).toBe(agent);
  // The new assignee shows, and one audit row names them.
  await expect(page.getByTestId('ticket-holder')).toHaveAttribute('data-user-id', agent);
  expect(await notes(toReassign.id, `assign:${agent}`)).toHaveLength(1);
  await expect(
    other
      .getByRole('region', { name: 'Ticket history' })
      .getByRole('row')
      .filter({ hasText: `assign:${agent}` }),
  ).toHaveCount(1);
  // Only a lead reassigns to someone else: the agent is refused by its code, and nothing changes.
  const given = await trail(toReassign.id);
  expect(
    await refusedWith('agent', 'mutation', 'assign', {
      ticketId: toReassign.id,
      assigneeId: lead,
      idempotencyKey: `${J}:${RUN}:not-lead`,
    }),
  ).toBe('support.not_lead');
  expect(await assignee(toReassign.id)).toBe(agent);
  expect(await trail(toReassign.id)).toEqual(given);
});

test(`${J} #11 a general help request is resolved and reopens when the customer replies`, async ({ page }) => {
  const ticket = await request(`TEST resolve ${RUN}`, 'other');
  const queue = await openQueue(page);
  const workspace = await openRequest(page, queue, ticket);
  await claim(workspace);
  const actions = page.getByRole('region', { name: 'Ticket actions' });
  await actions.getByLabel('New status').selectOption('resolved');
  await actions.getByRole('button', { name: 'Review status change' }).click();
  await actions.getByRole('button', { name: 'Yes, set it to resolved' }).click();
  await expect(actions.getByTestId('status-outcome')).toContainText('Done');
  expect((await desk('lead', 'query', 'get', { ticketId: ticket.id })).status).toBe('resolved');

  // The customer answers, and the request is open again.
  const res = await (
    await api(customer)
  ).post('/api/support/trpc/comment', {
    ticketId: ticket.id,
    body: `TEST still stuck ${RUN}`,
    clientRequestId: `${J}:${RUN}:reopen`,
  });
  expect(res.status).toBe(200);
  expect((await desk('lead', 'query', 'get', { ticketId: ticket.id })).status).toBe('open');
});

// World: restart
import { test, expect } from './journey.mjs';
import { ADMIN } from './admin.mjs';
import { codeOf, keyHolder, makeKey, signedOutVisitor, withKey } from './developer.mjs';
import { draftNotice, publishNotice } from './notices.mjs';
import { staffSignIn } from './staff.mjs';
import { configureStatusPage, statusDefinition, statusRead } from './status-page.mjs';
import { utcDay } from './clock.mjs';
import { EDGE, ORIGIN, api, restartService } from './stack.mjs';
import { bodyRows, numberIn, tableIn } from './tables.mjs';

// J-developer-18, in the running app (docs/roadmap/journeys.json): a founder sets the platform's API rules and tells developers.
// Starts signed in to the founder console as a founder (the stack's LOCAL TEST founder pair). Ends with rate-limit tiers,
// a breaking-change notice and an incident live, and a limit request granted. Moves no money. Tests titled
// "J-developer-18 #<n>" prove a whole step. #1 waits for one count of a key's calls that every edge replica shares: the
// edge counts in each replica's own memory and holds no datastore by design (services/svc-edge/src/rate-bucket.ts), and
// the founders' limits view says so. Its test is titled "J-developer-18 part of #1 (not built: ...)", so it runs and
// fails on that line without claiming the step (journey-verdict.mjs STEP_TITLE); it takes its "#1" title when the shared
// counter lands: a failing step outside the baseline turns main's full run red.
//
// The tiers are the stack's labelled TEST owner values (tooling/profiles/test-owner-values/identity.json); "with a blank
// rate" is seen by restarting identity with them blank (LOCAL_STACK_IDENTITY_RATE_LIMITS=off) and putting them back.
const J = 'J-developer-18';
const RUN = Date.now().toString(36);
const TIERS_SWITCH = 'LOCAL_STACK_IDENTITY_RATE_LIMITS';
/** A read on the trade door: the route a developer's key calls. */
const PATH = '/api/v1/account/balance';
/** A room that is not built yet fails at once rather than spending the shard's time limit. */
const UNBUILT_MS = 15_000;

// Not serial: each step makes what it needs (the customer and their key on first use), so a step that fails (#1 until
// the shared counter is built) leaves the steps after it to run and be judged on their own.

/** Founder `key`'s console page (signed in once per file by the `founders` fixture), opened on `path`. */
async function founderOn(founders, path, key = 'a') {
  const { page } = await founders.console(key);
  await page.goto(`${ADMIN}${path}`, { waitUntil: 'load' });
  return page;
}

/** A customer with a live key, made once and used by #1 (the blank rate) and #3 (the limit request). */
let holder = null;
async function customer(browser) {
  if (holder) return holder;
  const { page, who } = await keyHolder(browser, `dl18${RUN}`);
  const name = `limits18-${RUN}`;
  const key = await makeKey(page, { name, preset: 'Trade' });
  await page.goto('/uc/safe/api-keys');
  await page.getByTestId('api-keys__table').getByRole('link', { name }).click();
  await expect(page).toHaveURL(/\/uc\/safe\/api-keys\/[0-9a-f-]{36}$/);
  holder = { page, who, key, name, keyId: new URL(page.url()).pathname.split('/').at(-1) };
  return holder;
}

/** Identity with its TEST tiers blank for `body`, then back on the stack's TEST tiers, whatever `body` did. */
async function withTiersBlank(body) {
  await restartService('identity', { [TIERS_SWITCH]: 'off' });
  try {
    await body();
  } finally {
    await restartService('identity', { [TIERS_SWITCH]: null });
  }
}

test.afterAll(async () => {
  await holder?.page.context().close();
});

test(`${J} part of #1 (not built: a counter shared across edge replicas) opens the limits view: the tiers, per-route cost and a shared counter across replicas; with a blank rate, every call returns the limits-unset code`, async ({
  browser,
  founders,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const c = await customer(browser);
  const ops = await founderOn(founders, '/identity-ops/limits');
  // The tiers, as identity holds them, each with its burst and refill.
  const tiers = tableIn(ops, 'Rate-limit tiers');
  await expect(tiers, 'the founders’ limits view lists the tiers').toBeVisible({ timeout: UNBUILT_MS });
  const published = await (await fetch(`${EDGE}/api/identity/trpc/apiRateTiers`, { headers: { origin: ORIGIN } })).json();
  const base = published.result.data.tiers.find((tier) => tier.id === 'base');
  const baseRow = bodyRows(tiers).filter({ hasText: /^Base/ });
  await expect(baseRow).toHaveCount(1);
  await expect.poll(async () => numberIn(await baseRow.getByRole('cell').nth(0).textContent())).toBe(base.burst);
  await expect.poll(async () => numberIn(await baseRow.getByRole('cell').nth(1).textContent())).toBe(base.refillPerMinute);

  // The per-route cost, a row per route the edge's cost table names.
  const costs = await (await fetch(`${EDGE}/api/edge/rate-limits/costs`, { headers: { origin: ORIGIN } })).json();
  const costTable = tableIn(ops, 'Cost per route');
  expect(await bodyRows(costTable).count()).toBe(costs.costs.length);
  await expect(bodyRows(costTable).filter({ hasText: `GET ${PATH}` })).toHaveCount(1);

  // One counter every edge replica shares, said in words.
  const counter = ops.getByRole('region', { name: 'Counter', exact: true });
  await expect(counter).toContainText('shared across replicas');
  await stepPicture(ops);

  // With a blank rate, every call returns the limits-unset code: never metered on a guess.
  await withTiersBlank(async () => {
    // Each call, not only the first: a refused call spends nothing, so the next one is refused the same way.
    for (let i = 0; i < 3; i += 1) {
      const refused = await withKey(c.key, { path: PATH });
      expect(refused.status, JSON.stringify(refused.body)).toBe(503);
      expect(codeOf(refused.body)).toBe('edge.limits_unset');
    }
  });
});

/** svc-identity's published tiers, as the platform uses them. */
async function publishedTiers() {
  const res = await fetch(`${EDGE}/api/identity/trpc/apiRateTiers`, { headers: { origin: ORIGIN } });
  return (await res.json()).result.data.tiers;
}

/** One tier set through the console's own door, as the founder's page sends it. */
async function setTierFrom(page, input) {
  return page.evaluate(async (body) => {
    const s = await fetch('/api/session', { cache: 'no-store' });
    const csrf = s.ok ? (await s.json()).csrf : '';
    const res = await fetch('/api/identity-ops/limits/tiers', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-intafaced-csrf': csrf ?? '' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }, input);
}

test(`${J} #2 sets a base tier: the tiers saved with an audit entry`, async ({ founders, stepPicture }) => {
  test.setTimeout(240_000);
  const ops = await founderOn(founders, '/identity-ops/limits');
  const form = ops.getByRole('form', { name: 'Set a tier', exact: true });
  await expect(form, 'the founders’ limits view sets a tier').toBeVisible({ timeout: UNBUILT_MS });
  // The base tier as it stands, and a new burst that still holds with the others (sandbox no higher, the per-user budget
  // no lower): a value the tier did not have, so reading it back proves the save.
  const before = await publishedTiers();
  const base = before.find((tier) => tier.id === 'base');
  const sandbox = before.find((tier) => tier.id === 'sandbox');
  const user = before.find((tier) => tier.id === 'user');
  const burst = base.burst > 1 && (!sandbox || sandbox.burst < base.burst) ? base.burst - 1 : base.burst + 1;
  expect(!user || user.burst >= burst, `a base burst of ${burst} holds with the stack's TEST tiers`).toBe(true);
  const reason = `TEST ${J} #2 base tier ${RUN}`;
  try {
    await form.getByLabel('Tier', { exact: true }).selectOption('base');
    await form.getByLabel('Burst (tokens)', { exact: true }).fill(String(burst));
    await form.getByLabel('Refill per minute', { exact: true }).fill(String(base.refillPerMinute));
    await form.getByLabel('Reason', { exact: true }).fill(reason);
    await form.getByRole('button', { name: 'Save tier', exact: true }).click();
    await expect(form.getByRole('status')).toContainText('Saved');

    // Saved: the tier the platform publishes is the new one, the view reads it back after a reload, and one audit entry
    // names the tier, what it was, what it is now and why.
    await expect.poll(async () => (await publishedTiers()).find((tier) => tier.id === 'base').burst).toBe(burst);
    await ops.reload();
    const baseRow = bodyRows(tableIn(ops, 'Rate-limit tiers')).filter({ hasText: /^Base/ });
    await expect.poll(async () => numberIn(await baseRow.getByRole('cell').nth(0).textContent())).toBe(burst);
    await expect.poll(async () => numberIn(await baseRow.getByRole('cell').nth(1).textContent())).toBe(base.refillPerMinute);
    const audit = bodyRows(tableIn(ops, 'Tier audit')).filter({ hasText: reason });
    await expect(audit).toHaveCount(1);
    await expect(audit).toContainText('Base');
    // Burst before, refill before, burst, refill: the cells after the tier's.
    const cells = audit.getByRole('cell');
    await expect.poll(async () => numberIn(await cells.nth(1).textContent())).toBe(base.burst);
    await expect.poll(async () => numberIn(await cells.nth(3).textContent())).toBe(burst);
    await stepPicture(ops);

    // A blank rate is refused and saves nothing.
    await form.getByLabel('Tier', { exact: true }).selectOption('base');
    await form.getByLabel('Burst (tokens)', { exact: true }).fill('');
    await form.getByLabel('Refill per minute', { exact: true }).fill(String(base.refillPerMinute));
    await form.getByLabel('Reason', { exact: true }).fill(`${reason} blank`);
    await expect(form.getByRole('button', { name: 'Save tier', exact: true })).toBeDisabled();
    await expect(bodyRows(tableIn(ops, 'Tier audit')).filter({ hasText: `${reason} blank` })).toHaveCount(0);
  } finally {
    // The base tier back as it was found, for the steps and journeys after this one.
    const back = await setTierFrom(ops, {
      tierId: 'base',
      burst: base.burst,
      refillPerMinute: base.refillPerMinute,
      reason: `${reason} put back`,
    });
    // Soft: a put-back that fails is reported beside the step's own failure, never in place of it.
    expect.soft(back.status, JSON.stringify(back.body)).toBe(200);
  }
});

test(`${J} #3 grants part of a customer's limit request: the owner value changes once with one audit entry`, async ({
  browser,
  founders,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const c = await customer(browser);
  // The customer asks for four times the base refill on their key.
  const published = await (await fetch(`${EDGE}/api/identity/trpc/apiRateTiers`, { headers: { origin: ORIGIN } })).json();
  const base = published.result.data.tiers.find((tier) => tier.id === 'base');
  const asked = base.refillPerMinute * 4;
  const granted = base.refillPerMinute * 2;
  const session = await api(c.who);
  const made = await session.post('/api/identity/trpc/apiLimitRequests.create', {
    keyId: c.keyId,
    askedPerMinute: asked,
    spikeStartsOn: null,
    spikeEndsOn: null,
    note: `TEST ${J} launch week`,
    requestId: `limit-request:${c.name}`,
  });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  const requestId = made.body?.result?.data?.id;
  expect(requestId, JSON.stringify(made.body)).toMatch(/^[0-9a-f-]{36}$/);

  const ops = await founderOn(founders, '/identity-ops/limits');
  const row = () => bodyRows(tableIn(ops, 'Limit requests')).filter({ hasText: c.name });
  await expect(row()).toHaveCount(1);
  await expect(row()).toContainText('Waiting for review');
  await row().getByRole('button', { name: 'Review', exact: true }).click();
  const sheet = ops.getByRole('dialog', { name: 'Review limit request', exact: true });
  await sheet.getByLabel('Grant (calls a minute)', { exact: true }).fill(String(granted));
  await sheet.getByLabel('Reason', { exact: true }).fill(`TEST ${J} part of the launch week`);
  await sheet.getByRole('button', { name: 'Grant in part', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(row()).toContainText('Granted in part');
  await expect(row()).toContainText(String(granted));
  // Decided once: the request offers no second review.
  await expect(row().getByRole('button', { name: 'Review', exact: true })).toHaveCount(0);
  // One audit entry, naming what was asked, what the key had and what was granted.
  const audit = bodyRows(tableIn(ops, 'Audit')).filter({ hasText: c.name });
  await expect(audit).toHaveCount(1);
  await expect(audit).toContainText('Granted in part');
  await expect(audit).toContainText(String(asked));
  await expect(audit).toContainText(String(base.refillPerMinute));
  await expect(audit).toContainText(String(granted));
  await stepPicture(ops);
  // Once: a second decision on the same request, sent through the console as a founder would, is refused and changes
  // nothing.
  const again = await ops.evaluate(
    async ({ id, amount }) => {
      const s = await fetch('/api/session', { cache: 'no-store' });
      const csrf = s.ok ? (await s.json()).csrf : '';
      const res = await fetch('/api/identity-ops/limits', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-intafaced-csrf': csrf ?? '' },
        body: JSON.stringify({ decision: 'grant', id, grantedPerMinute: amount, reason: 'TEST a second decision' }),
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    { id: requestId, amount: asked },
  );
  expect(again.status, JSON.stringify(again.body)).toBe(409);
  expect(again.body?.refusal?.code).toBe('identity.limit_request_decided');
  // Read again: still the one entry, and still the amount first granted.
  await ops.reload();
  const after = bodyRows(tableIn(ops, 'Audit')).filter({ hasText: c.name });
  await expect(after).toHaveCount(1);
  await expect(after).toContainText(String(granted));
  await expect(bodyRows(tableIn(ops, 'Limit requests')).filter({ hasText: c.name })).toContainText(String(granted));

  // The owner value changed once: the key is now metered at the granted refill.
  // (#1's refused calls were never metered, so the key's bucket has tokens; a call answered 200 is counted on the grant.)
  await expect.poll(async () => (await withKey(c.key, { path: PATH })).status, { timeout: 30_000 }).toBe(200);
  await c.page.goto('/uc/safe/api-keys');
  await c.page.getByTestId('api-keys__table').getByRole('link', { name: c.name, exact: true }).click();
  await expect(c.page.getByRole('region', { name: 'Usage', exact: true })).toContainText(`${granted.toLocaleString('en')} a minute`);
});

// #4: one breaking entry, written and published on the founders' changelog desk. "Until the date": a second breaking entry
// whose release date has already passed, published by the founders, is under its area with the flag but off the upcoming page.
const releaseOn = utcDay(Date.now() + 30 * 86_400_000);
const ENTRY = {
  title: `TEST ${RUN}: order replies change shape`,
  body: `TEST ${RUN}: the order reply names its fills in a list.`,
  migration: `TEST ${RUN}: read fills from the list.`,
};
const passedOn = utcDay(Date.now() - 86_400_000);
const addedBefore = utcDay(Date.now() - 2 * 86_400_000);
const PASSED = {
  title: `TEST ${RUN}: cancel replies change shape`,
  body: `TEST ${RUN}: the cancel reply names the order it cancelled.`,
  migration: `TEST ${RUN}: read the cancelled order from the reply.`,
};

test(`${J} #4 publishes a breaking changelog entry with a release date: it shows under its area with the flag and on the upcoming page until the date; publish without the role is refused`, async ({
  browser,
  founders,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const a = await founderOn(founders, '/notify/changelog', 'a');
  const b = await founderOn(founders, '/notify/changelog', 'b');
  const outcome = (page) => page.getByTestId('changelog-desk-outcome');
  const card = (page, entry = ENTRY) =>
    page.getByTestId('changelog-entry').filter({ has: page.getByRole('heading', { name: entry.title }) });
  const readAgain = (page) => page.getByRole('button', { name: 'Read again', exact: true }).click();
  /** A breaking Trading entry drafted on A's desk, with its release date. */
  const draftEntry = async (entry, on) => {
    const draft = a.getByTestId('changelog-draft');
    await draft.getByLabel('Title', { exact: true }).fill(entry.title);
    await draft.getByLabel('What changes', { exact: true }).fill(entry.body);
    await draft.getByLabel('Area', { exact: true }).selectOption('trading');
    await draft.getByRole('checkbox', { name: 'Breaking: callers must change their code', exact: true }).check();
    await draft.getByLabel('Release date (UTC, blank: not set)', { exact: true }).fill(on);
    await draft.getByLabel('Migration note', { exact: true }).fill(entry.migration);
    await draft.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(outcome(a)).toContainText('Done: drafted');
    await expect(card(a, entry)).toHaveAttribute('data-status', 'draft');
    await expect(card(a, entry)).toHaveAttribute('data-breaking', 'true');
    await expect(card(a, entry).getByTestId('changelog-filing')).toContainText(`Trading · Breaking. In effect ${on}.`);
  };
  /** A asks, B approves, A publishes. */
  const publishEntry = async (entry) => {
    await card(a, entry).getByRole('button', { name: 'Ask for approval', exact: true }).click();
    await expect(outcome(a)).toContainText('Done: requested');
    await readAgain(b);
    await card(b, entry).getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(outcome(b)).toContainText('Done: approved');
    await readAgain(a);
    await card(a, entry).getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(outcome(a)).toContainText('Done: published');
    await expect(card(a, entry)).toHaveAttribute('data-status', 'published');
  };
  let staff = null;
  try {
    await expect(a.getByRole('heading', { level: 1, name: 'Developer changelog', exact: true })).toBeVisible();
    // The desk read svc-notify's entries: a list it could not read would hide the entry this step writes.
    await expect(a.getByText('Changelog entries could not be read', { exact: true })).toHaveCount(0);
    await draftEntry(ENTRY, releaseOn);
    const noticeId = await card(a).getAttribute('data-notice-id');

    // Without the role: a TEST support staff member, signed in to the console, sends the publish and is refused.
    staff = await (await browser.newContext({ baseURL: ADMIN })).newPage();
    await staffSignIn(staff, browser, 'support');
    const tried = await staff.evaluate(async (id) => {
      const s = await fetch('/api/session', { cache: 'no-store' });
      const csrf = s.ok ? (await s.json()).csrf : '';
      const res = await fetch('/api/notify-changelog', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-intafaced-csrf': csrf ?? '' },
        body: JSON.stringify({ op: 'publish', noticeId: id, approvalId: 'journey-no-role', operationId: 'journey-no-role' }),
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    }, noticeId);
    // The console lets the staff member's session through; svc-notify refuses the publish for want of `admin:write`
    // (support holds `admin:read`), and the console passes that refusal on as it is.
    expect(tried.status, JSON.stringify(tried.body)).toBe(403);
    expect(tried.body).toMatchObject({ ok: false, code: 'scope.denied' });
    // Nothing was published: still a draft on the desk, and on no public read.
    await readAgain(a);
    await expect(card(a)).toHaveAttribute('data-status', 'draft');
    const publicRead = await signedOutVisitor(browser);
    await publicRead.goto('/developers/changelog');
    await expect(publicRead.getByRole('heading', { name: 'Changelog', level: 1, exact: true })).toBeVisible();
    await expect(publicRead.getByRole('heading', { name: ENTRY.title, exact: true })).toHaveCount(0);
    await publicRead.context().close();

    // With the role: A asks, B approves, A publishes.
    await publishEntry(ENTRY);
    // The second entry, its release date already passed. The desk stamps a draft added today and svc-notify refuses a
    // release date before it (notify.changelog_date_invalid), so this one is drafted added the day before and goes
    // through svc-notify's same two-founder publish.
    const key = `${J}-passed-${RUN}`;
    const passedDraft = await draftNotice({
      kind: 'changelog',
      title: PASSED.title,
      body: PASSED.body,
      minutes: 10,
      key,
      changelog: { area: 'trading', breaking: true, addedOn: addedBefore, releaseOn: passedOn, migrationNote: PASSED.migration },
    });
    expect((await publishNotice(passedDraft, key)).status).toBe('published');
  } finally {
    await staff?.context().close();
  }

  // Under its area with the breaking flag.
  const page = await signedOutVisitor(browser);
  try {
    await page.goto('/developers/changelog');
    const entry = page.locator('article').filter({ has: page.getByRole('heading', { name: ENTRY.title, exact: true }) });
    await expect(entry).toHaveAttribute('data-breaking', 'true');
    await expect(entry).toContainText('Trading · Breaking');
    await expect(entry).toContainText(`In effect ${releaseOn}`);
    await page.getByRole('combobox', { name: 'Area', exact: true }).selectOption('trading');
    await expect(page.getByRole('heading', { name: ENTRY.title, exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: 'Area', exact: true }).selectOption('websocket');
    await expect(page.getByRole('heading', { name: ENTRY.title, exact: true })).toHaveCount(0);
    // The entry whose date has passed is published under its area with the flag too.
    await page.getByRole('combobox', { name: 'Area', exact: true }).selectOption('trading');
    const passed = page.locator('article').filter({ has: page.getByRole('heading', { name: PASSED.title, exact: true }) });
    await expect(passed).toHaveAttribute('data-breaking', 'true');
    await expect(passed).toContainText('Trading · Breaking');
    await expect(passed).toContainText(`In effect ${passedOn}`);
    // On the upcoming page until its date: the date still ahead is listed with its cutover; the date passed is not.
    await page.goto('/developers/changelog/upcoming');
    await expect(page.getByRole('heading', { name: 'Upcoming breaking changes', level: 1, exact: true })).toBeVisible();
    const upcoming = page.locator('article').filter({ has: page.getByRole('heading', { name: ENTRY.title, exact: true }) });
    await expect(upcoming).toContainText(`In effect ${releaseOn}`);
    await expect(upcoming).toContainText(ENTRY.migration);
    await expect(page.getByRole('heading', { name: PASSED.title, exact: true })).toHaveCount(0);
    await stepPicture(page);
  } finally {
    await page.context().close();
  }
});

// #5: an incident on one component of the status page, recorded and updated on the founders' incident desk.
const COMPONENT = { id: `dev18-${RUN}`.slice(0, 40), name: `TEST Developer API ${RUN}`, group: 'Developer API', source: null };
const INCIDENT = {
  title: `TEST journey ${J}: slow API answers (run ${RUN})`,
  first: `TEST investigating slow answers (run ${RUN}).`,
  update: `TEST a fix is deployed, watching (run ${RUN}).`,
};
let foundDefinition = null;
let incidentId = null;

test(`${J} #5 records an incident on a component: the status feed shows impact and updates`, async ({ browser, founders, stepPicture }) => {
  test.setTimeout(300_000);
  // The journey's own component beside the ones the stack has, put back after.
  foundDefinition = await statusDefinition();
  await configureStatusPage(
    {
      components: [...foundDefinition.components, COMPONENT],
      componentCap: Math.max(foundDefinition.componentCap ?? 0, foundDefinition.components.length + 1),
      stalenessSeconds: foundDefinition.stalenessSeconds ?? 600,
      uptimeDays: foundDefinition.uptimeDays ?? 7,
      challengeBits: foundDefinition.challengeBits,
      subscribeRatePerHour: foundDefinition.subscribeRatePerHour,
    },
    `TEST journey ${J} #5: a component of its own`,
  );
  const a = await founderOn(founders, '/notify/incidents', 'a');
  const b = await founderOn(founders, '/notify/incidents', 'b');
  const outcome = (page) => page.getByTestId('incident-desk-outcome');
  const incident = (page) => page.getByTestId('incident').filter({ has: page.getByRole('heading', { name: INCIDENT.title }) });
  const entry = (page, body) => incident(page).getByTestId('incident-entry').filter({ hasText: body });
  const readAgain = (page) => page.getByRole('button', { name: 'Read again', exact: true }).click();
  const publish = async (body) => {
    await entry(a, body).getByRole('button', { name: 'Ask for approval', exact: true }).click();
    await expect(outcome(a)).toContainText('Done: requested');
    await readAgain(b);
    await entry(b, body).getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(outcome(b)).toContainText('Done: approved');
    await readAgain(a);
    await entry(a, body).getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(outcome(a)).toContainText('Done: published');
    await expect(entry(a, body)).toHaveAttribute('data-status', 'published');
  };
  const declare = a.getByTestId('incident-declare');
  await declare.getByLabel('Title', { exact: true }).fill(INCIDENT.title);
  await declare.getByLabel('First update', { exact: true }).fill(INCIDENT.first);
  await declare.getByLabel('Impact', { exact: true }).selectOption('minor');
  await declare.getByRole('checkbox', { name: COMPONENT.name, exact: true }).check();
  await declare.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(outcome(a)).toContainText('Done: drafted');
  await publish(INCIDENT.first);
  incidentId = await incident(a).getAttribute('data-incident-id');

  const update = incident(a).getByTestId('incident-update');
  await update.getByLabel('Update', { exact: true }).fill(INCIDENT.update);
  await update.getByLabel('Impact now', { exact: true }).selectOption('major');
  await update.getByRole('button', { name: 'Save update draft', exact: true }).click();
  await expect(outcome(a)).toContainText('Done: drafted');
  await publish(INCIDENT.update);

  // The machine feed, as a developer's program reads it: signed out, plain JSON, a few seconds old at most.
  const read = async () => {
    const res = await fetch(`${EDGE}/api/notify/v1/status`);
    expect(res.status).toBe(200);
    return res.json();
  };
  await expect
    .poll(async () => (await read()).incidents.find((i) => i.id === incidentId)?.updates.length ?? 0, { timeout: 30_000 })
    .toBe(2);
  const feed = await read();
  const shown = feed.incidents.find((i) => i.id === incidentId);
  expect(shown).toMatchObject({ title: INCIDENT.title, impact: 'major', components: [COMPONENT.id], resolvedAt: null });
  expect(shown.updates.map((u) => [u.body, u.impact])).toEqual([
    [INCIDENT.first, 'minor'],
    [INCIDENT.update, 'major'],
  ]);
  // The component follows the incident's newest impact.
  expect(feed.components.find((c) => c.id === COMPONENT.id)).toMatchObject({
    state: 'partial_outage',
    basis: 'incident',
    incidentId,
  });
  const page = await signedOutVisitor(browser);
  try {
    await page.goto(`${EDGE}/api/notify/v1/status`);
    const json = JSON.parse(await page.locator('pre').first().innerText());
    expect(json.incidents.find((i) => i.id === incidentId)?.updates).toHaveLength(2);
    await stepPicture(page);
  } finally {
    await page.context().close();
  }
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  // Close this run's incident and put the status page back as it was found.
  if (incidentId && (await statusRead()).incidents.some((i) => i.id === incidentId && i.resolvedAt === null)) {
    const key = `${J}-resolve-${RUN}`;
    await publishNotice(
      await draftNotice({
        kind: 'incident',
        title: INCIDENT.title,
        body: 'TEST closed by the journey.',
        minutes: 5,
        key,
        parentId: incidentId,
        resolves: true,
      }),
      key,
    );
  }
  if (foundDefinition)
    await configureStatusPage(
      {
        components: foundDefinition.components,
        componentCap: foundDefinition.componentCap,
        stalenessSeconds: foundDefinition.stalenessSeconds,
        uptimeDays: foundDefinition.uptimeDays,
        challengeBits: foundDefinition.challengeBits,
        subscribeRatePerHour: foundDefinition.subscribeRatePerHour,
      },
      `TEST journey ${J}: put back the definition it found`,
    );
});

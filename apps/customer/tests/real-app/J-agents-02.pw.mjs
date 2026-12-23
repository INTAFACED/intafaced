// World: gates, restart
import { test, expect } from './journey.mjs';
import { OWN_AGENT, UNBUILT, createOwnAgent, launchAgentsRun, openOwnAgent, saveDraft, tableIn, agentPages } from './agents.mjs';
import { ADMIN, founderSignIn } from './admin.mjs';
import { draftSaved } from './agent-builder.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { api, fromUnits, stackFile, toUnits, tool } from './stack.mjs';
import { createPublicClient, erc20Abi, http } from 'viem';
import { GATE_URL, TEST_CHAIN_ID } from '../../../../tooling/scripts/local-test-chain.mjs';
import { testChain } from './dex.mjs';
import { PASSKEY_ORIGIN, addPasskey, virtualAuthenticator } from './identity-factors.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { chainBalance } from './venue.mjs';
import { fundAtPartner, holdAtPartner, partnerBookAccounts, partnerBookMoves, partnerMainBalance, withPartner } from './partner.mjs';
import { browserHoldsPasskey, testPasskey } from './p2p.mjs';
import { openSecurity } from './security-room.mjs';
import { shownStamp } from './clock.mjs';

// J-agents-02, in the running app (docs/roadmap/journeys.json): set my spending limits and see that a run I cannot pay
// for never starts. One test per step, titled "J-agents-02 #<n>", run in order on one verified TEST account and an
// agent of the person's own. Custody off, as launch runs it: each person's TEST USDT is held at the TEST partner bank
// (the launch money model), never on our ledger, so a run is checked against the partner's figure and a usage window
// is recorded on our ledger as earned and collected from the person's balance at the partner. Per-call, per-session and per-period caps reserve before the engine is
// called; a refused run bills 0 and leaves no hold; charges equal sealed windows. Push and email delivery of an alert
// show their vendor notice (vendor.push, vendor.email); the in-app inbox row is written regardless.
// #1-#5 and #7 run on the agent's Limits, Test and Usage pages (AG-spend-01, AG-usage-02); #6 on Limits' alert and hard
// limit, read back from svc-agents, and the alert's one inbox row that svc-notify writes.
// Numbers: the agent's own cap is 1 USDT per session; the person sets 0.012 per call, 0.02 per session and 5 a month.
// One run's worst case on the stack's test engine is just over 0.01024 USDT (2048 output tokens at 5 per million, plus
// its input at 1 per million), so one fits the per-call cap and two together pass the per-session cap.
// A lower limit counts at once. A higher one (#2, #6) counts only after the person confirms it with their TEST passkey,
// held by the browser's virtual authenticator, so this file runs on the passkey origin.
// #7's blank rate: svc-agents is restarted with the stack's LOCAL TEST rates off (LOCAL_STACK_AGENTS_RATES=off) in a
// try/finally, so the refusal runs in the app with the rate named.
/**
 * The stack's stand-in engine held at its door (its hold file, AGENTS_MOCK_HOLD_FILE in crates/svc-agents/src/gateway/providers.rs): every
 * completion that reaches it while held adds one line to `<hold>.calls`. `withEngineHeld(fn)` runs `fn` with the engine held and
 * a fresh count, then lets it answer; `fn` gets `engineCalls()`, how many runs reached the engine so far.
 */
async function withEngineHeld(fn) {
  const hold = stackFile('agents-engine.hold');
  const calls = `${hold}.calls`;
  rmSync(calls, { force: true });
  writeFileSync(hold, 'J-agents-02');
  const engineCalls = () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).length : 0);
  try {
    return await fn(engineCalls);
  } finally {
    rmSync(hold, { force: true });
    rmSync(calls, { force: true });
  }
}

/** Still `expected` after longer than the stand-in engine's answer delay (0.8 s), so a late call would have shown. */
async function stillCalls(engineCalls, expected) {
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  expect(engineCalls()).toBe(expected);
}

const J = 'J-agents-02';
/** The stack's TEST chain, read straight through its gate: the figure a refusal names is checked against it. */
// cacheTime 0: viem otherwise answers getBlockNumber from a 4 s cache, so the window's upper end could repeat its lower.
const chain = createPublicClient({ transport: http(GATE_URL), cacheTime: 0 });
/** The seeded TEST USD token (services/svc-protocol/scripts/seed-test-chain.ts), 6 decimals: the wallet's payment token. */
const TEST_USD = '0x000000000000000000000000000000000000d011';
const agents = launchAgentsRun(J);

test.describe.configure({ mode: 'default' });
test.use({ baseURL: PASSKEY_ORIGIN });

const main = (page) => page.getByRole('main');
const limits = (page) => main(page).getByRole('form', { name: 'Spending limits' });
const session = (page) => main(page).getByRole('region', { name: 'Session' });
const pages = (page) => agentPages(page);
/** The person's ledger balances, every asset, as the ledger answers them through Edge. */
const ledgerBalances = async (who) => (await api(who)).balances();
/** A person's user id, as identity answers their sign-in: their name in the TEST partner's own book. */
const userIds = new Map();
async function userIdOf(who) {
  if (!userIds.has(who.email)) userIds.set(who.email, (await api(who)).userId);
  return userIds.get(who.email);
}
/** INTAFACED's own account at the TEST partner, where a person's usage payment lands (svc-bank partner/usage_payment.rs). */
const PARTNER_INTAFACED = 'partner:intafaced';
/** The partner's move key for one usage window's payment (svc-bank partner/usage_payment.rs `key`). */
const usagePaymentKey = (chargeKey) => `agents.usage-payment:${chargeKey}`;
/** The person's USDT main balance at the TEST partner, as the partner's own book says, in units. */
const partnerUsdt = async (who) => toUnits(await partnerMainBalance(await userIdOf(who), 'USDT'));
/** The person's usage payments in the partner's own book: moves from their USDT to INTAFACED's account there. */
const usagePayments = async (who) =>
  (await partnerBookMoves(await userIdOf(who))).filter(
    (m) => m.key.startsWith('agents.usage-payment:') && m.to.owner === PARTNER_INTAFACED,
  );
/** What the partner's own book holds for the person: every account with its amount, and every move, to compare after a step. */
const partnerBook = async (who) => ({
  accounts: await partnerBookAccounts(await userIdOf(who)),
  moves: await partnerBookMoves(await userIdOf(who)),
});
/**
 * A verified TEST person whose bank money is held at the TEST partner bank, with `usdt` TEST USDT paid in there once: the
 * launch money model, nothing on our ledger. The partner's own book holds exactly that.
 */
async function partnerPerson(page, prefix, usdt) {
  const who = await signUp(page, prefix);
  await verify(page, who);
  return atPartner(who, usdt);
}
async function atPartner(who, usdt) {
  await holdAtPartner(who);
  await fundAtPartner(who, `${J}-${who.email}`.slice(0, 64), 'USDT', usdt);
  expect(await partnerUsdt(who), `${who.email} holds ${usdt} TEST USDT at the TEST partner bank`).toBe(toUnits(usdt));
  return who;
}
/**
 * Confirms a higher limit with the person's passkey: the page shows `change`, and `unchanged` reads that nothing is stored
 * before they confirm.
 */
async function confirmHigher(page, change, unchanged) {
  const asked = main(page).getByTestId('own-agent__looser');
  await expect(asked.getByRole('listitem')).toHaveText([change]);
  await unchanged();
  await test.info().attach('a higher limit waits', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  await asked.getByRole('button', { name: 'Use a passkey', exact: true }).click();
  await expect(asked).toHaveCount(0);
}
/** Sets the agent's own cap per session on its Build page, where the person who built it stores it. */
async function setAgentCap(page, cap, whenAsked = null) {
  await (await pages(page)).getByRole('button', { name: 'Build', exact: true }).click();
  const builder = page.getByRole('form', { name: 'Agent builder' });
  await builder.getByRole('textbox', { name: /^Spend cap per session/ }).fill(cap);
  if (whenAsked) {
    await builder.getByRole('button', { name: 'Save draft' }).click();
    await whenAsked();
    await expect(draftSaved(builder)).toHaveCount(1);
  } else await saveDraft(builder);
  await (await pages(page)).getByRole('button', { name: 'Limits', exact: true }).click();
}

/**
 * A fresh TEST person's own agent, opened on Limits with the journey's caps saved (0.012 per call, 0.02, 5 a month).
 * `signedIn` keeps the browser's sign-in as it is (a step that already signed in and set up more).
 */
async function ownAgentWithLimits(page, who, { signedIn = false } = {}) {
  if (!signedIn) await signIn(page, who);
  await createOwnAgent(page);
  await page.goto('/agents');
  await main(page).getByRole('link', { name: OWN_AGENT, exact: true }).click(UNBUILT);
  await (await pages(page)).getByRole('button', { name: 'Limits', exact: true }).click();
  await limits(page)
    .getByRole('textbox', { name: /^Per call/ })
    .fill('0.012');
  await limits(page)
    .getByRole('textbox', { name: /^Per session/ })
    .fill('0.02');
  await limits(page)
    .getByRole('textbox', { name: /^Per month/ })
    .fill('5');
  await limits(page).getByRole('button', { name: 'Save limits' }).click();
  await expect(limits(page).getByRole('status')).toHaveText('Limits saved.');
}
/**
 * The person's own bank spaces through Edge. Moving USDT from the main space into a savings pot is a real outflow: it
 * leaves the balance an agent's usage is charged from, as a withdrawal would.
 */
async function bankOf(who) {
  const client = await api(who);
  const answer = ({ status, body }) => {
    expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
    return body.result.data;
  };
  const list = async () =>
    answer(await client.get(`/api/bank/trpc/spaces.list?input=${encodeURIComponent(JSON.stringify({ limit: 50 }))}`));
  return {
    main: async () => (await list()).find((s) => s.kind === 'primary' && s.assetId === 'USDT'),
    pot: async (name) => answer(await client.post('/api/bank/trpc/spaces.create', { assetId: 'USDT', name })),
    move: async (transferId, from, to, amount) =>
      answer(await client.post('/api/bank/trpc/transfers.create', { transferId, fromSpaceId: from, toSpaceId: to, amount })),
  };
}

/**
 * The ledger's own record of a business key: founder A, in a browser of their own, traces it through the founder
 * console's ledger lookup, which reads svc-ledger through Edge. The ledger keys an agent's usage charge
 * `fee:agents:<charge key>`, one transaction per key.
 */
async function ledgerTrace(browser, businessKey) {
  const context = await browser.newContext();
  try {
    const founder = await context.newPage();
    await founderSignIn(founder);
    const res = await founder.request.get(`${ADMIN}/api/ledger-lookup?businessKey=${encodeURIComponent(businessKey)}`);
    expect(res.status(), (await res.text()).slice(0, 300)).toBe(200);
    return await res.json();
  } finally {
    await context.close();
  }
}

/** One of the person's own agents service reads through Edge, on a sign-in of its own: the answer's data. */
async function ownRead(who, procedure, input) {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await (await api(who)).get(`/api/agents/trpc/own.${procedure}${query}`);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data;
}

test(`${J} starts: a verified TEST account holding TEST USDT at the TEST partner bank and an agent of the person's own`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const who = await atPartner(await agents.start(page, 'ag02'), '20');
  agents.run.write({ passkey: (await testPasskey(await api(who))).saved() });
  await signIn(page, who);
  await createOwnAgent(page);
});

test(`${J} #1 opens the agent's Limits page with no cap stored and opens a session: a refusal naming the missing cap and no run exists`, async ({
  page,
}) => {
  await openOwnAgent(page, agents, 'Limits');
  for (const name of [/^Per call/, /^Per session/, /^Per month/]) await expect(limits(page).getByRole('textbox', { name })).toHaveValue('');
  await expect(limits(page).getByTestId('effective-per-session')).toHaveText('No cap per session applies yet, so no session opens.');
  await main(page).getByRole('button', { name: 'Open a session' }).click();
  const refusal = main(page).getByRole('alert');
  await expect(refusal).toContainText('Set this agent’s spending limits first');
  await expect(refusal.locator('code')).toHaveText('agents.spend.cap_unset');
  await expect(session(page).getByText('No session is open.')).toBeVisible();
  // No run exists: the runs table, read again from the service after a reload, has only its header.
  await page.reload();
  await (await agentPages(page)).getByRole('button', { name: 'Limits', exact: true }).click();
  await expect(tableIn(main(page), 'Runs').getByRole('row')).toHaveCount(1);
  await expect(main(page).getByText('This agent has not run.')).toBeVisible();
});

test(`${J} #2 sets a per-call, a per-session and a per-period cap: the lower of the user value and the stored one applies; above the stored one is refused`, async ({
  page,
}) => {
  const { passkey } = agents.run.read();
  await browserHoldsPasskey(page, passkey);
  agents.run.write({ passkey: { ...passkey, signCount: passkey.signCount + 1000 } });
  await openOwnAgent(page, agents, 'Limits');
  const [agent] = (await ownRead(agents.account(), 'list', { limit: 50 })).filter((row) => row.name === OWN_AGENT);
  const stored = async () => ownRead(agents.account(), 'limits.get', { id: agent.id });
  const ownRuns = async (status) =>
    (await ownRead(agents.account(), 'runs', { id: agent.id, limit: 50 })).filter((row) => row.status === status);
  const field = (name) => limits(page).getByRole('textbox', { name });
  await field(/^Per call/).fill('0.012');
  await field(/^Per session/).fill('0.02');
  await field(/^Per month/).fill('5');
  await limits(page).getByRole('button', { name: 'Save limits' }).click();
  await expect(limits(page).getByRole('status')).toHaveText('Limits saved.');
  // The agent's own stored cap is 1 per session; the person's 0.02 is lower, so 0.02 applies.
  await expect(limits(page).getByTestId('agent-cap')).toHaveText('The agent’s own cap per session: 1 USDT.');
  await expect(limits(page).getByTestId('effective-per-session')).toHaveText('0.02 USDT applies');
  // svc-agents holds the three caps as set, the agent's own 1, and 0.02 as the one that applies.
  const saved = await stored();
  expect(saved).toMatchObject({
    limits: { perCall: '0.012', perSession: '0.02', perPeriod: '5', period: 'month' },
    agentCap: '1',
    effectivePerSession: '0.02',
    assetId: 'USDT',
  });
  // A user value above the stored cap is refused rather than raised, and the saved caps are unchanged.
  await field(/^Per session/).fill('3');
  await limits(page).getByRole('button', { name: 'Save limits' }).click();
  const refusal = limits(page).getByRole('alert');
  await expect(refusal).toContainText('That is above the agent’s own cap of 1 USDT.');
  await expect(refusal.locator('code')).toHaveText('agents.spend.above_agent_cap');
  expect(await stored()).toEqual(saved);
  await page.reload();
  await (await agentPages(page)).getByRole('button', { name: 'Limits', exact: true }).click();
  await expect(field(/^Per call/)).toHaveValue('0.012');
  await expect(field(/^Per session/)).toHaveValue('0.02');
  await expect(field(/^Per month/)).toHaveValue('5');
  await expect(limits(page).getByTestId('effective-per-session')).toHaveText('0.02 USDT applies');
  // The other direction: the agent's stored cap lowered to 0.01, below the person's 0.02, is the one that applies, and
  // a run whose worst case (just over 0.01024) is above it is refused before the engine and bills 0.
  await setAgentCap(page, '0.01');
  await expect(limits(page).getByTestId('agent-cap')).toHaveText('The agent’s own cap per session: 0.01 USDT.');
  await expect(limits(page).getByTestId('effective-per-session')).toHaveText('0.01 USDT applies');
  await expect(field(/^Per session/)).toHaveValue('0.02');
  expect(await stored()).toMatchObject({ limits: saved.limits, agentCap: '0.01', effectivePerSession: '0.01' });
  const refusedBefore = await ownRuns('refused');
  const before = await ledgerBalances(agents.account());
  const bookBefore = await partnerBook(agents.account());
  await session(page).getByRole('button', { name: 'Open a session' }).click();
  await expect(session(page).getByText('Session open:')).toBeVisible();
  await session(page)
    .getByRole('textbox', { name: /^Ask the agent/ })
    .fill('TEST question');
  await session(page).getByRole('button', { name: 'Run', exact: true }).click();
  await expect(session(page).getByRole('alert').locator('code')).toHaveText('agents.spend_limit');
  await expect(session(page).getByRole('region', { name: 'Reply' })).toHaveCount(0);
  const refusedRow = tableIn(main(page), 'Runs').getByRole('row').filter({ hasText: 'Refused' });
  await expect(refusedRow).toHaveCount(1);
  await expect(refusedRow.locator('code')).toHaveText('agents.spend_limit');
  await expect(refusedRow.getByTestId('run-cost')).toHaveText('0 USDT');
  // svc-agents recorded exactly one new run, refused by that code, costing 0.
  const refusedAfter = await ownRuns('refused');
  expect(refusedAfter).toHaveLength(refusedBefore.length + 1);
  expect(refusedAfter.filter((row) => row.refusalCode === 'agents.spend_limit')).toEqual([
    expect.objectContaining({ cost: '0', assetId: 'USDT' }),
  ]);
  expect(await ledgerBalances(agents.account())).toEqual(before);
  expect(await partnerBook(agents.account()), 'nothing moved or was held at the partner').toEqual(bookBefore);
  // Raised back to 1, which the person confirms, their 0.02 is the lower again, and a run whose worst case is within it is
  // admitted.
  await setAgentCap(page, '1', () =>
    confirmHigher(page, 'Spend cap per session: from 0.01 USDT to 1 USDT', async () =>
      expect(await stored()).toMatchObject({ agentCap: '0.01', effectivePerSession: '0.01' }),
    ),
  );
  await expect(limits(page).getByTestId('effective-per-session')).toHaveText('0.02 USDT applies');
  expect(await stored()).toMatchObject({ limits: saved.limits, agentCap: '1', effectivePerSession: '0.02' });
  const executed = () => ownRuns('executed');
  const executedBefore = await executed();
  await session(page).getByRole('button', { name: 'Open a session' }).click();
  await expect(session(page).getByText('Session open:')).toBeVisible();
  await session(page)
    .getByRole('textbox', { name: /^Ask the agent/ })
    .fill('TEST question');
  await session(page).getByRole('button', { name: 'Run', exact: true }).click();
  await expect(session(page).getByRole('region', { name: 'Reply' })).toBeVisible();
  await expect(session(page).getByRole('alert')).toHaveCount(0);
  const replyCost = (await session(page).getByTestId('reply-cost').innerText()).replace(/ USDT$/, '');
  const executedAfter = await executed();
  expect(executedAfter).toHaveLength(executedBefore.length + 1);
  const ran = executedAfter.find((row) => !executedBefore.some((old) => old.sessionId === row.sessionId && old.sequence === row.sequence));
  expect(ran).toMatchObject({ refusalCode: null, cost: replyCost, assetId: 'USDT' });
  expect(toUnits(ran.cost)).toBeGreaterThan(0n);
  expect(toUnits(ran.cost)).toBeLessThanOrEqual(toUnits('0.02'));
});

test(`${J} #3 starts two runs together whose worst cases are each more than half the cap: exactly one is admitted, the other refused before the engine and bills 0`, async ({
  page,
}) => {
  await openOwnAgent(page, agents, 'Test');
  await session(page)
    .getByRole('textbox', { name: /^Ask the agent/ })
    .fill('TEST question');
  // The stack's test engine answers after 0.8 s (a LOCAL TEST value), so both runs are held at once.
  const runs = tableIn(main(page), 'Runs');
  // The baseline is read from svc-agents, not counted on the page: an instant row count can run before the Runs table
  // has loaded and read 0 (main run 833).
  const [agent] = (await ownRead(agents.account(), 'list', { limit: 50 })).filter((row) => row.name === OWN_AGENT);
  const ownRuns = async (status) =>
    (await ownRead(agents.account(), 'runs', { id: agent.id, limit: 50 })).filter((row) => row.status === status);
  const executed = () => ownRuns('executed');
  const refusedBefore = await ownRuns('refused');
  const executedBefore = await executed();
  await expect(runs.getByRole('row').filter({ hasText: 'Refused' })).toHaveCount(refusedBefore.length);
  await expect(runs.getByRole('row').filter({ hasText: 'Admitted' })).toHaveCount(executedBefore.length);
  const before = await ledgerBalances(agents.account());
  const bookBefore = await partnerBook(agents.account());
  // With the engine held, the service records the refused run while the admitted one waits at the engine's door, and
  // exactly one run has reached the engine: the refused one was stopped before it. (The page shows both answers once
  // both are back.)
  await withEngineHeld(async (engineCalls) => {
    await session(page).getByRole('button', { name: 'Run twice at once' }).click();
    await expect.poll(engineCalls, { message: 'the admitted run reaches the engine' }).toBe(1);
    await expect
      .poll(async () => (await ownRuns('refused')).length, { message: 'the refused run is recorded while the engine is held' })
      .toBe(refusedBefore.length + 1);
    await stillCalls(engineCalls, 1);
    await expect(session(page).getByRole('region', { name: 'Reply' })).toHaveCount(0);
  });
  await expect(session(page).getByRole('region', { name: 'Reply' })).toBeVisible();
  await expect(session(page).getByRole('alert').locator('code')).toHaveText('agents.spend.cap_exceeded');
  // One more admitted and one more refused row than before (#2 left one of each), and the refused one is this cap's.
  await expect(runs.getByRole('row').filter({ hasText: 'Admitted' })).toHaveCount(executedBefore.length + 1);
  await expect(runs.getByRole('row').filter({ hasText: 'Refused' })).toHaveCount(refusedBefore.length + 1);
  // svc-agents holds exactly one new refused run, this cap's.
  const refusedAfter = await ownRuns('refused');
  expect(refusedAfter).toHaveLength(refusedBefore.length + 1);
  expect(refusedAfter.filter((row) => row.refusalCode === 'agents.spend.cap_exceeded')).toEqual([
    expect.objectContaining({ cost: '0', assetId: 'USDT' }),
  ]);
  const refused = runs.getByRole('row').filter({ hasText: 'agents.spend.cap_exceeded' });
  await expect(refused).toHaveCount(1);
  await expect(refused).toContainText('Refused');
  await expect(refused.getByTestId('run-cost')).toHaveText('0 USDT');
  // The admitted run, read back from svc-agents, is the one new executed run; its exact cost is the one its reply
  // showed, above 0 and within the per-call cap.
  const executedAfter = await executed();
  expect(executedAfter).toHaveLength(executedBefore.length + 1);
  const ran = executedAfter.find((row) => !executedBefore.some((old) => old.sessionId === row.sessionId && old.sequence === row.sequence));
  await expect(session(page).getByTestId('reply-cost')).toHaveText(`${ran.cost} USDT`);
  expect(ran).toMatchObject({ refusalCode: null, assetId: 'USDT' });
  expect(toUnits(ran.cost)).toBeGreaterThan(0n);
  expect(toUnits(ran.cost)).toBeLessThanOrEqual(toUnits('0.012'));
  // Nothing is billed and nothing is held, in the ledger or at the partner: every balance, free and used, and the
  // partner's own book are as they were before the two
  // runs (the admitted run is charged only when its window seals).
  expect(await ledgerBalances(agents.account())).toEqual(before);
  expect(await partnerBook(agents.account()), 'nothing moved or was held at the partner').toEqual(bookBefore);
});

test(`${J} #4 asks for a run when the payment method's available amount, as the partner or the chain reports it, is below the worst case: a refusal naming the payment method and its figure with its source and as-of time; the engine is never called, nothing is billed; with that figure unreadable the run does not start and says why`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(480_000);
  // A passkey belongs to the stack's relying party, `localhost` (an IP address cannot be one), so this step's page is
  // the customer app at PASSKEY_ORIGIN, as J-identity-04 opens its own (identity-factors.mjs).
  const passkeyContext = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
  const page = await passkeyContext.newPage();
  // The payment method is a TEST wallet that can sign (tests/real-app/test-wallet.mjs, a fresh key), linked by its own
  // signature and a passkey confirmation as J-identity-04 #7 does, then chosen on the agent's Limits page. It holds 0
  // TEST USD on the stack's TEST chain (tooling/scripts/local-test-chain.mjs, chain 84532), below one run's worst case
  // (just over 0.01024). The person's bank balance, 20 TEST USDT held at the TEST partner bank, would cover it many
  // times: a refusal here can only come from the wallet's own figure.
  expect(testChain(), 'J-agents-02 #4 needs the stack’s TEST chain (anvil)').toMatchObject({ chain: 'running', gate: 'open' });
  await virtualAuthenticator(page);
  const wallet = await installTestWallet(page, { chainId: TEST_CHAIN_ID });
  const address = wallet.address.toLowerCase();
  const payer = await partnerPerson(page, 'ag02w', '20');
  await signIn(page, payer);
  await addPasskey(page);
  await openSecurity(page, 'methods');
  const card = page.getByTestId('security__signin-methods');
  const walletsRow = card.getByRole('listitem', { name: 'Wallets', exact: true });
  await walletsRow.getByRole('button', { name: 'Link a wallet' }).click();
  await card.getByRole('form', { name: 'Confirm it is you' }).getByRole('button', { name: 'Confirm with a passkey' }).click();
  await expect(walletsRow.getByTitle(wallet.address)).toBeVisible();

  await ownAgentWithLimits(page, payer, { signedIn: true });
  const method = main(page).getByRole('form', { name: 'Payment method' });
  await method.getByRole('combobox', { name: 'Wallet to pay from' }).selectOption(address);
  await method.getByRole('button', { name: 'Save payment method' }).click();
  await expect(method.getByRole('status')).toHaveText('Payment method saved.');
  await expect(method.getByTestId('payment-method').getByTitle(address)).toBeVisible();

  await session(page).getByRole('button', { name: 'Open a session' }).click();
  await expect(session(page).getByText('Session open:')).toBeVisible();
  await session(page)
    .getByRole('textbox', { name: /^Ask the agent/ })
    .fill('TEST question');
  const before = await ledgerBalances(payer);
  const bookBefore = await partnerBook(payer);
  const fromBlock = await chain.getBlockNumber();
  const refusal = session(page).getByRole('alert');
  await withEngineHeld(async (engineCalls) => {
    await session(page).getByRole('button', { name: 'Run', exact: true }).click();
    await expect(refusal.locator('code')).toHaveText('agents.funds_insufficient');
    await stillCalls(engineCalls, 0);
  });
  const toBlock = await chain.getBlockNumber();
  // The refusal names the wallet (in full on the element), the figure the chain gave at the block it names and that
  // block's own time, all checked against the chain itself.
  await expect(refusal).toHaveAttribute('title', address);
  const block = BigInt((await refusal.getAttribute('data-block')) ?? '-1');
  expect(block >= fromBlock && block <= toBlock, `block ${block} within ${fromBlock}..${toBlock}`).toBe(true);
  const onChain = await chain.getBlock({ blockNumber: block });
  const asOf = new Date(Number(onChain.timestamp) * 1000).toISOString();
  await expect(refusal).toHaveAttribute('data-as-of', asOf);
  const held = await chainBalance(TEST_USD, address, block);
  expect(held).toBeLessThan(toUnits('0.01024') / 10n ** 12n);
  const figure = fromUnits(held * 10n ** 12n);
  // The figure is named in the token the chain holds, by the chain's own name for it, never relabelled.
  const token = await chain.readContract({ address: TEST_USD, abi: erc20Abi, functionName: 'symbol', blockNumber: block });
  const shown = await page.evaluate((iso) => {
    const part = (ms) =>
      Object.fromEntries(
        new Intl.DateTimeFormat('en', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        })
          .formatToParts(ms)
          .map((p) => [p.type, p.value]),
      );
    const key = (p) => `${p.year} ${p.month} ${p.day}`;
    const at = part(Date.parse(iso));
    const now = Date.now();
    const day =
      key(at) === key(part(now))
        ? 'Today'
        : key(at) === key(part(now - 86_400_000))
          ? 'Yesterday'
          : `${at.day} ${at.month}${at.year === part(now).year ? '' : ` ${at.year}`}`;
    return `${day}, ${at.hour}:${at.minute}`;
  }, asOf);
  await expect(refusal).toContainText(
    `Wallet ${address.slice(0, 6)}…${address.slice(-4)} holds ${figure} ${token}, as chain 84532, block ${block} reported it at ${shown}.`,
  );
  await expect(refusal).toContainText('so it did not start. Nothing was charged.');
  await expect(session(page).getByRole('region', { name: 'Reply' })).toHaveCount(0);
  const runs = tableIn(main(page), 'Runs').getByRole('row');
  await expect(runs).toHaveCount(2);
  await expect(runs.nth(1)).toContainText('Refused');
  await expect(runs.nth(1).locator('code')).toHaveText('agents.funds_insufficient');
  await expect(runs.nth(1).getByTestId('run-cost')).toHaveText('0 USDT');
  await expect(runs.nth(1).getByTitle(address)).toContainText(`block ${block}`);
  expect(await ledgerBalances(payer)).toEqual(before);
  expect(await partnerBook(payer), 'nothing moved at the partner').toEqual(bookBefore);
  // Picture while the wallet's funds refusal (wallet, chain figure, block and time) is on screen, before switching accounts.
  await stepPicture(page);

  // With the chain unreachable (its gate closed) the figure cannot be read: the run does not start and says why, naming
  // the wallet. The engine is never called and nothing is billed.
  try {
    tool('local-test-chain.mjs', 'gate', 'closed');
    const unread = session(page).getByRole('alert');
    await withEngineHeld(async (engineCalls) => {
      await session(page).getByRole('button', { name: 'Run', exact: true }).click();
      await expect(unread.locator('code')).toHaveText('agents.funds_unread', { timeout: 20_000 });
      await stillCalls(engineCalls, 0);
    });
    await expect(unread).toHaveAttribute('title', address);
    await expect(unread).toHaveAttribute('data-reason', 'chain_unreachable');
    await expect(unread).toContainText(
      `The amount in wallet ${address.slice(0, 6)}…${address.slice(-4)} could not be read, so this run did not start: the chain could not be reached just now. Nothing was charged.`,
    );
    await expect(session(page).getByRole('region', { name: 'Reply' })).toHaveCount(0);
    await expect(runs).toHaveCount(3);
    await expect(runs.filter({ hasText: 'agents.funds_unread' }).getByTestId('run-cost')).toHaveText('0 USDT');
  } finally {
    tool('local-test-chain.mjs', 'gate', 'open');
  }
  expect(await ledgerBalances(payer)).toEqual(before);
  expect(await partnerBook(payer), 'nothing moved at the partner').toEqual(bookBefore);

  // With no payment method chosen, the run is checked against the person's balance where it is held, the TEST partner
  // bank's own figure, and its two money failure branches keep their end-to-end check here (CI review on #7585). A
  // second TEST person with 0.005 USDT at the partner, the same kind of agent and limits: one run's worst case is above
  // the balance.
  const poor = await partnerPerson(page, 'ag02p', '0.005');
  await ownAgentWithLimits(page, poor);
  await expect(main(page).getByRole('form', { name: 'Payment method' }).getByTestId('payment-method')).toContainText(
    'No payment method chosen',
  );
  await session(page).getByRole('button', { name: 'Open a session' }).click();
  await expect(session(page).getByText('Session open:')).toBeVisible();
  await session(page)
    .getByRole('textbox', { name: /^Ask the agent/ })
    .fill('TEST question');
  const poorBefore = await ledgerBalances(poor);
  const poorBook = await partnerBook(poor);
  const short = session(page).getByRole('alert');
  const partnerFigure = fromUnits(await partnerUsdt(poor));
  const askedAt = Date.now();
  await withEngineHeld(async (engineCalls) => {
    await session(page).getByRole('button', { name: 'Run', exact: true }).click();
    await expect(short.locator('code')).toHaveText('agents.funds_insufficient');
    await stillCalls(engineCalls, 0);
  });
  const answeredAt = Date.now();
  await expect(short).toHaveAttribute('data-method', 'partner');
  const partnerAsOf = (await short.getAttribute('data-as-of')) ?? '';
  const partnerAt = Date.parse(partnerAsOf);
  expect(
    partnerAt >= askedAt - 5_000 && partnerAt <= answeredAt + 5_000,
    `the partner's as-of time ${partnerAsOf} is the read made for this run (${new Date(askedAt).toISOString()}..${new Date(answeredAt).toISOString()})`,
  ).toBe(true);
  const partnerShown = await shownStamp(page, partnerAsOf);
  await expect(short).toContainText(
    `Your payment method at TEST partner bank has ${partnerFigure} USDT available, as TEST partner bank reported it at ${partnerShown}. That is below this run’s worst case of `,
  );
  await expect(short).toContainText('so it did not start. Nothing was charged.');
  await expect(session(page).getByRole('region', { name: 'Reply' })).toHaveCount(0);
  const poorRuns = tableIn(main(page), 'Runs').getByRole('row');
  await expect(poorRuns).toHaveCount(2);
  await expect(poorRuns.nth(1).locator('code')).toHaveText('agents.funds_insufficient');
  await expect(poorRuns.nth(1).getByTestId('run-cost')).toHaveText('0 USDT');
  expect(await ledgerBalances(poor)).toEqual(poorBefore);
  expect(await partnerBook(poor), 'nothing moved at the partner').toEqual(poorBook);

  // With the partner's figure unreadable (the TEST partner bank down for this person, its `down` switch), the run does
  // not start and says why: the balance could not be read, which is not the same as short. The engine is never called
  // and nothing is billed.
  await withPartner(poor, { down: true }, async () => {
    const unread = session(page).getByRole('alert');
    await withEngineHeld(async (engineCalls) => {
      await session(page).getByRole('button', { name: 'Run', exact: true }).click();
      await expect(unread).toContainText('Your balance could not be read just now, so this run did not start. Nothing was charged', {
        timeout: 20_000,
      });
      await expect(unread.locator('code')).toHaveText('agents.funds_unread');
      await stillCalls(engineCalls, 0);
    });
    await expect(session(page).getByRole('region', { name: 'Reply' })).toHaveCount(0);
    await expect(poorRuns).toHaveCount(3);
    await expect(poorRuns.filter({ hasText: 'agents.funds_unread' }).getByTestId('run-cost')).toHaveText('0 USDT');
  });
  expect(await ledgerBalances(poor)).toEqual(poorBefore);
  expect(await partnerBook(poor), 'nothing moved at the partner').toEqual(poorBook);
  await passkeyContext.close();
});

test(`${J} #5 leaves the overage grace value blank after a window could not be paid: the next run refuses with recovery text; the unpaid window retries on its charge key`, async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  // A third TEST person with 1 USDT at the TEST partner bank and the same agent and limits. The stack publishes no
  // overage grace (blank).
  const owes = await partnerPerson(page, 'ag02u', '1');
  const ledgerStart = await ledgerBalances(owes);
  await ownAgentWithLimits(page, owes);
  await expect(limits(page).getByTestId('overage-grace')).toHaveText(
    'Allowed unpaid before runs stop: not set. While any usage is unpaid, no run starts.',
  );
  // The service, not the page: the stack's owner values carry no overage grace, and svc-agents answers it blank.
  const [agent] = (await ownRead(owes, 'list', { limit: 50 })).filter((row) => row.name === OWN_AGENT);
  expect(await ownRead(owes, 'limits.get', { id: agent.id })).toMatchObject({ overageGrace: null });
  /** The session's usage window, as svc-agents holds it. */
  const windowOf = async (sessionId) => {
    const rows = (await ownRead(owes, 'usage', { id: agent.id, limit: 50 })).filter((row) => row.sessionId === sessionId);
    expect(rows).toHaveLength(1);
    return rows[0];
  };

  // One admitted run: its usage sits on the session's open window, not yet charged.
  await session(page).getByRole('button', { name: 'Open a session' }).click();
  const first = await session(page).getByText('Session open:').locator('code').innerText();
  await session(page)
    .getByRole('textbox', { name: /^Ask the agent/ })
    .fill('TEST question');
  await session(page).getByRole('button', { name: 'Run', exact: true }).click();
  await expect(session(page).getByRole('region', { name: 'Reply' })).toBeVisible();
  const cost = (await session(page).getByTestId('reply-cost').innerText()).replace(/ USDT$/, '');
  expect(toUnits(cost)).toBeGreaterThan(0n);
  const funded = await partnerUsdt(owes);
  expect(funded).toBe(toUnits('1'));
  expect(await usagePayments(owes)).toEqual([]);

  // The person moves every USDT into a savings pot before the window is paid, so the close cannot collect it: a space
  // at the partner, which the partner's own book holds apart from their main balance.
  const bank = await bankOf(owes);
  const home = await bank.main();
  const pot = await bank.pot('Agents TEST pot');
  await bank.move(`${J}#5:out:${pot.id}`, home.id, pot.id, '1');
  expect(await partnerUsdt(owes)).toBe(0n);
  const inPot = (await partnerBookAccounts(await userIdOf(owes))).find((a) => a.asset === 'USDT' && a.spaceId === pot.id);
  expect(toUnits(inPot?.amount ?? '0'), 'the pot holds the 1 USDT at the partner').toBe(toUnits('1'));
  const drained = await partnerBook(owes);

  // A window earlier could not be paid: the close is refused and says so; the session stays open; nothing moved at the
  // partner, and the person's ledger balances never move (we hold none of their money).
  await session(page).getByRole('button', { name: 'Close session' }).click();
  const unpaidClose = session(page).getByRole('alert');
  await expect(unpaidClose).toContainText('A usage window could not be paid, so the session stays open.');
  await expect(unpaidClose.locator('code')).toHaveText('agents.window_unpaid');
  await expect(session(page).getByText('Session open:').locator('code')).toHaveText(first);
  expect(await partnerBook(owes)).toEqual(drained);
  expect(await ledgerBalances(owes)).toEqual(ledgerStart);

  // The window is sealed at the run's exact cost, unpaid, on its charge key.
  await (await pages(page)).getByRole('button', { name: 'Usage', exact: true }).click();
  const windows = tableIn(main(page), 'Usage windows').getByRole('row').filter({ hasText: first });
  await expect(windows).toHaveCount(1);
  await expect(windows).toContainText('Unpaid');
  await expect(windows.getByTestId('window-cost')).toHaveText(`${cost} USDT`);
  const key = await windows.getByTestId('charge-key').innerText();
  expect(key).toMatch(new RegExp(`^agent\\.usage:${first}:\\d{4}-\\d{2}-\\d{2}#\\d{4}$`));
  // The ledger, not the page: the window is recorded once as owed by the person, under its earned key, for exactly its
  // cost (packages/ledger-client recipes/charge.ts), and nothing is collected: the partner's own book holds no payment
  // under the window's key.
  const earnedKey = `charge:earned:agents:${key.replace(/^agent\.usage:/, '').replace(':', '.')}`;
  const earned = await ledgerTrace(browser, earnedKey);
  expect(earned.found, `the ledger holds ${earnedKey}`).toBe(true);
  expect(earned.transaction).toMatchObject({ businessKey: earnedKey, module: 'agents', reason: 'charge.earned' });
  expect(earned.transaction.postings).toHaveLength(2);
  for (const posting of earned.transaction.postings) {
    expect(posting).toMatchObject({ assetId: 'USDT' });
    expect(toUnits(posting.amount)).toBe(toUnits(cost));
  }
  const owedAt = earned.transaction.postings.find((p) => p.side === 'source');
  expect(toUnits(owedAt.balanceAfter) - toUnits(owedAt.balanceBefore)).toBe(-toUnits(cost));
  expect(await usagePayments(owes)).toEqual([]);
  // And svc-agents holds the same: the window sealed unpaid at the run's cost, on that charge key.
  const unpaid = await windowOf(first);
  expect(unpaid).toMatchObject({ state: 'unpaid', chargeKey: key, assetId: 'USDT' });
  expect(toUnits(unpaid.amount)).toBe(toUnits(cost));
  await expect(main(page).getByRole('alert')).toHaveText('A usage window is unpaid. Add funds and it is retried on the same charge.');

  // With the grace blank, the next run refuses with recovery text and bills 0.
  await (await pages(page)).getByRole('button', { name: 'Limits', exact: true }).click();
  await session(page).getByRole('button', { name: 'Open a session' }).click();
  const second = session(page).getByText('Session open:').locator('code');
  await expect(second).not.toHaveText(first);
  await session(page)
    .getByRole('textbox', { name: /^Ask the agent/ })
    .fill('TEST question');
  await session(page).getByRole('button', { name: 'Run', exact: true }).click();
  const refusal = session(page).getByRole('alert');
  await expect(refusal).toContainText(
    'Earlier usage is still unpaid and no allowance for unpaid usage is set, so this run did not start. It is retried on its same charge before each run; add funds if your balance is short.',
  );
  await expect(refusal.locator('code')).toHaveText('agents.overage_grace_unset');
  await expect(session(page).getByRole('region', { name: 'Reply' })).toHaveCount(0);
  const refusedRow = tableIn(main(page), 'Runs').getByRole('row').filter({ hasText: 'agents.overage_grace_unset' });
  await expect(refusedRow).toHaveCount(1);
  await expect(refusedRow).toContainText('Refused');
  await expect(refusedRow.getByTestId('run-cost')).toHaveText('0 USDT');
  expect(await partnerBook(owes)).toEqual(drained);
  // Read back from the service after the refusal: one refused run at 0 under that code, and the window unchanged,
  // still unpaid on its key, still the one earned record, with nothing paid at the partner.
  const refusedRuns = (await ownRead(owes, 'runs', { id: agent.id, limit: 50 })).filter((row) => row.status === 'refused');
  expect(refusedRuns).toHaveLength(1);
  expect(refusedRuns[0]).toMatchObject({ refusalCode: 'agents.overage_grace_unset', cost: '0' });
  expect(await windowOf(first)).toEqual(unpaid);
  expect((await ledgerTrace(browser, earnedKey)).transaction.txId).toBe(earned.transaction.txId);
  expect(await usagePayments(owes)).toEqual([]);

  // Funds back: the next run first retries the unpaid window on its same charge key, which now pays it once, then runs.
  await bank.move(`${J}#5:back:${pot.id}`, pot.id, home.id, '1');
  expect(await partnerUsdt(owes)).toBe(funded);
  // Funds alone pay nothing: until the next run, the window is still unpaid and the partner holds no payment for it.
  expect(await windowOf(first)).toEqual(unpaid);
  expect(await usagePayments(owes)).toEqual([]);
  await session(page).getByRole('button', { name: 'Run', exact: true }).click();
  await expect(session(page).getByRole('region', { name: 'Reply' })).toBeVisible();
  // The partner took exactly the window's cost from the person's balance there, once, keyed on the window's charge.
  const paid = await partnerUsdt(owes);
  expect(funded - paid).toBe(toUnits(cost));
  const userId = await userIdOf(owes);
  const payments = await usagePayments(owes);
  expect(payments, JSON.stringify(payments).slice(0, 400)).toHaveLength(1);
  expect(payments[0]).toMatchObject({
    key: usagePaymentKey(key),
    from: { owner: userId, assetId: 'USDT', spaceId: null },
    to: { owner: PARTNER_INTAFACED, assetId: 'USDT', spaceId: null },
  });
  expect(toUnits(payments[0].amount)).toBe(toUnits(cost));
  await (await pages(page)).getByRole('button', { name: 'Usage', exact: true }).click();
  await expect(windows).toHaveCount(1);
  await expect(windows).toContainText('Settled');
  await expect(windows.getByTestId('charge-key')).toHaveText(key);
  await expect(windows.getByTestId('window-cost')).toHaveText(`${cost} USDT`);
  await expect(main(page).getByRole('alert')).toHaveCount(0);
  expect(await windowOf(first)).toEqual({ ...unpaid, state: 'settled' });
  // The ledger booked the retry once, keyed on the partner's own payment: what the person owes comes back to zero, and
  // our money at the partner gains exactly the window's cost. The earned record is still the one transaction.
  const collectedKey = `charge:collected:partner-reserve:test:USDT:${payments[0].id}`;
  const collected = await ledgerTrace(browser, collectedKey);
  expect(collected.found, `the ledger holds ${collectedKey}`).toBe(true);
  expect(collected.transaction).toMatchObject({ businessKey: collectedKey, module: 'agents', reason: 'charge.collected' });
  expect(collected.transaction.postings).toHaveLength(2);
  for (const posting of collected.transaction.postings) {
    expect(posting).toMatchObject({ assetId: 'USDT' });
    expect(toUnits(posting.amount)).toBe(toUnits(cost));
  }
  const owedBack = collected.transaction.postings.find((p) => p.side === 'destination');
  expect(owedBack.accountId).toBe(owedAt.accountId);
  expect(toUnits(owedBack.balanceAfter)).toBe(0n);
  expect((await ledgerTrace(browser, earnedKey)).transaction.txId).toBe(earned.transaction.txId);
  // Paid once: reading the page again charges nothing more, and the person's ledger balances never moved.
  expect(await partnerUsdt(owes)).toBe(paid);
  expect(await usagePayments(owes)).toHaveLength(1);
  expect((await ledgerTrace(browser, collectedKey)).transaction.txId).toBe(collected.transaction.txId);
  expect(await ledgerBalances(owes)).toEqual(ledgerStart);
});

test(`${J} #6 sets a soft alert and a hard limit for the month: one inbox row at the alert; push or email shows its vendor notice; the hard limit refuses new runs`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  // A fourth TEST person with 1 USDT at the TEST partner bank and the same agent, with 0.1 per session so two runs fit
  // one session at once.
  const capped = await partnerPerson(page, 'ag02h', '1');
  await browserHoldsPasskey(page, (await testPasskey(await api(capped))).saved());
  await ownAgentWithLimits(page, capped);
  const [agent] = (await ownRead(capped, 'list', { limit: 50 })).filter((row) => row.name === OWN_AGENT);
  await limits(page)
    .getByRole('textbox', { name: /^Per session/ })
    .fill('0.1');
  await limits(page).getByRole('button', { name: 'Save limits' }).click();
  await confirmHigher(page, 'Per session: from 0.02 USDT to 0.1 USDT', async () =>
    expect(await ownRead(capped, 'limits.get', { id: agent.id })).toMatchObject({ limits: { perSession: '0.02' } }),
  );
  await expect(limits(page).getByRole('status')).toHaveText('Limits saved.');
  const usageLimits = async () => ownRead(capped, 'usageLimits.get', { id: agent.id });
  const ownRuns = async (status) => (await ownRead(capped, 'runs', { id: agent.id, limit: 50 })).filter((row) => row.status === status);
  const alertForm = main(page).getByRole('form', { name: 'Alert and hard limit' });
  const field = (name) => alertForm.getByRole('textbox', { name });

  // Nothing set, nothing spent. The alert is set at the smallest amount (a LOCAL TEST value), so the first run crosses
  // it; no hard limit yet. Email is the person's choice, shown with its channel's real state.
  await expect(field(/^Alert me at/)).toHaveValue('');
  await expect(field(/^Hard limit for the month/)).toHaveValue('');
  await field(/^Alert me at/).fill('0.000000000000000001');
  await alertForm.getByRole('checkbox', { name: 'Also by email' }).check();
  await expect(alertForm.getByRole('note').filter({ hasText: 'vendor.email' })).toBeVisible();
  await alertForm.getByRole('button', { name: 'Save alert and limit' }).click();
  await expect(alertForm.getByRole('status')).toHaveText('Alert and limit saved.');
  expect(await usageLimits()).toMatchObject({ alertAt: '0.000000000000000001', hardLimit: null, email: true, spent: '0', alert: null });

  // Run 1 crosses the alert: it answers and is charged, and the month's alert is recorded with that run's cost.
  await session(page).getByRole('button', { name: 'Open a session' }).click();
  await expect(session(page).getByText('Session open:')).toBeVisible();
  const ask = session(page).getByRole('textbox', { name: /^Ask the agent/ });
  await ask.fill('TEST question');
  await session(page).getByRole('button', { name: 'Run', exact: true }).click();
  await expect(session(page).getByRole('region', { name: 'Reply' })).toBeVisible();
  const first = (await session(page).getByTestId('reply-cost').innerText()).replace(/ USDT$/, '');
  expect(toUnits(first)).toBeGreaterThan(0n);
  const crossed = await usageLimits();
  expect(crossed.alertCrossed).toBe(true);
  expect(crossed.alert).toEqual({ key: `agents.usage_alert:${agent.id}:${crossed.month}`, spent: first });

  // Run 2, after the alert: it runs and is charged too. The record is the same one, written once: same key, and still
  // the spend of the run that crossed it.
  await ask.fill('TEST question again');
  await session(page).getByRole('button', { name: 'Run', exact: true }).click();
  await expect.poll(async () => (await ownRuns('executed')).length, { timeout: 20_000 }).toBe(2);
  const afterAlert = await usageLimits();
  expect(afterAlert.alert).toEqual(crossed.alert);
  expect(toUnits(afterAlert.spent)).toBeGreaterThan(toUnits(first));

  // The hard limit is strict: a run is admitted only when its worst case fits beside what the month spent and holds,
  // so a run it admits never takes the month past it. Set 0.01 above this month's spend, under one run's worst case
  // (just over 0.01024), the page shows that room and the next run is refused with the hard limit's own code, before
  // the engine, billing 0.
  const saveHardLimit = async (value, whenAsked = async () => {}) => {
    await field(/^Hard limit for the month/).fill(value);
    await alertForm.getByRole('button', { name: 'Save alert and limit' }).click();
    await whenAsked();
    await expect(alertForm.getByRole('status')).toHaveText('Alert and limit saved.');
  };
  const tight = fromUnits(toUnits(afterAlert.spent) + toUnits('0.01'));
  await saveHardLimit(tight);
  await expect(alertForm.getByTestId('usage-hard-limit-state')).toHaveText(
    'The hard limit leaves 0.01 USDT this month: a run whose worst case is more than that is refused.',
  );
  const before = await ledgerBalances(capped);
  const bookBefore = await partnerBook(capped);
  await ask.fill('TEST question past the limit');
  await session(page).getByRole('button', { name: 'Run', exact: true }).click();
  const refusal = session(page).getByRole('alert');
  await expect(refusal.locator('code')).toHaveText('agents.usage.hard_limit_reached');
  await expect(refusal).toContainText(
    'This run’s worst case does not fit under your hard limit for the month, so it did not start. Nothing was charged.',
  );
  expect(await ledgerBalances(capped)).toEqual(before);
  expect(await partnerBook(capped), 'nothing moved at the partner').toEqual(bookBefore);
  expect(await usageLimits()).toMatchObject({ spent: afterAlert.spent, hardLimitReached: false, hardLimitRoom: '0.01' });

  // Raised to leave 0.02, room for one run's worst case, which the person confirms, the next run is admitted and charged;
  // what it cost keeps the month at or under the limit.
  const roomy = fromUnits(toUnits(afterAlert.spent) + toUnits('0.02'));
  await saveHardLimit(roomy, () =>
    confirmHigher(page, `Hard limit for the month: from ${tight} USDT to ${roomy} USDT`, async () =>
      expect(await usageLimits()).toMatchObject({ hardLimit: tight }),
    ),
  );
  await expect(alertForm.getByTestId('usage-hard-limit-state')).toHaveText(
    'The hard limit leaves 0.02 USDT this month: a run whose worst case is more than that is refused.',
  );
  // Two runs at once against that room: the first is admitted and goes in flight, holding its worst case, which brings
  // the month to its hard limit; the second is then refused with the hard limit's code before the engine. With the
  // engine held, the refused run is recorded while the admitted one waits at the engine; let go, the run in flight
  // finishes with its reply and is charged.
  // "Run twice at once" is on the agent's Test page.
  await (await pages(page)).getByRole('button', { name: 'Test', exact: true }).click();
  await session(page)
    .getByRole('textbox', { name: /^Ask the agent/ })
    .fill('TEST question within the limit');
  await withEngineHeld(async (engineCalls) => {
    await session(page).getByRole('button', { name: 'Run twice at once' }).click();
    await expect.poll(engineCalls, { message: 'the admitted run reaches the engine' }).toBe(1);
    await expect
      .poll(async () => (await ownRuns('refused')).length, { message: 'the second run is refused while the first is in flight' })
      .toBe(2);
    await stillCalls(engineCalls, 1);
    await expect(session(page).getByRole('region', { name: 'Reply' })).toHaveCount(0);
  });
  await expect(session(page).getByRole('region', { name: 'Reply' })).toBeVisible();
  await expect(session(page).getByRole('alert').locator('code')).toHaveText('agents.usage.hard_limit_reached');
  await expect.poll(async () => (await ownRuns('executed')).length, { timeout: 20_000 }).toBe(3);
  const within = await usageLimits();
  expect(toUnits(within.spent)).toBeGreaterThan(toUnits(afterAlert.spent));
  expect(toUnits(within.spent)).toBeLessThanOrEqual(toUnits(within.hardLimit));

  // Read again from the service after a reload: two refused runs, both the hard limit's, at 0; the three runs charged; the
  // month under the limit; the alert still the one record.
  await page.reload();
  await (await pages(page)).getByRole('button', { name: 'Limits', exact: true }).click();
  const refusedRuns = await ownRuns('refused');
  expect(refusedRuns).toHaveLength(2);
  expect(refusedRuns.map((row) => [row.refusalCode, row.cost])).toEqual([
    ['agents.usage.hard_limit_reached', '0'],
    ['agents.usage.hard_limit_reached', '0'],
  ]);
  expect(await ownRuns('executed')).toHaveLength(3);
  const refusedRows = tableIn(main(page), 'Runs').getByRole('row').filter({ hasText: 'agents.usage.hard_limit_reached' });
  await expect(refusedRows).toHaveCount(2);
  for (const refusedRow of await refusedRows.all()) await expect(refusedRow.getByTestId('run-cost')).toHaveText('0 USDT');
  expect(await usageLimits()).toMatchObject({ spent: within.spent, hardLimit: roomy, alert: crossed.alert });
  await expect(alertForm.getByTestId('usage-alert-state')).toHaveText(
    `This month’s alert was recorded once, at ${first} USDT. Runs go on.`,
  );

  // The step's inbox row: exactly one, written whatever the email vendor does. svc-notify writes it from
  // intafaced.agents.usage_alert.crossed on the alert's key, so two runs past the alert still leave one row.
  await page.getByRole('button', { name: /^Notifications/ }).click();
  await expect(page.getByRole('dialog', { name: /Notifications/ }).getByText('Agent spend passed your alert')).toHaveCount(1, {
    timeout: 20_000,
  });

  // The delivery's outcome, as svc-notify recorded it for that one alert: the inbox row is in the inbox, and the email
  // the person asked for was not sent, with the notice that this way of reaching them is not set up on the platform.
  await page.keyboard.press('Escape');
  await page.goto('/notifications?view=delivery');
  const delivery = page.getByRole('region', { name: 'Delivery history' });
  const alertItem = delivery.getByRole('listitem').filter({ hasText: 'Agent spend passed your alert' });
  await expect(alertItem).toHaveCount(1, { timeout: 20_000 });
  await alertItem.getByRole('button', { name: 'Show delivery' }).click();
  const channels = alertItem.getByRole('listitem');
  await expect(channels.filter({ hasText: 'Inbox in the app' })).toContainText('In your inbox');
  const emailRow = channels.filter({ hasText: 'Email' });
  await expect(emailRow).toHaveCount(1);
  await expect(emailRow).toContainText('Not sent');
  await expect(emailRow).toContainText('Why: This way of reaching you is not set up on the platform.');
});

/** svc-agents restarted with no routing table (every rate blank, as production runs until the owner sets them), or back on the stack's TEST rates. */
// Set from the moment svc-agents may run with its rates blank until a restore has succeeded, so a test that times out
// before its finally, or a restore that throws, is restored again after the test.
let ratesBlank = false;
test.afterEach(() => {
  if (ratesBlank) blankRates(false);
});

function blankRates(blank) {
  if (blank) ratesBlank = true;
  const before = process.env.LOCAL_STACK_AGENTS_RATES;
  if (blank) process.env.LOCAL_STACK_AGENTS_RATES = 'off';
  else delete process.env.LOCAL_STACK_AGENTS_RATES;
  try {
    tool('local-test-stack.mjs', 'restart', 'agents');
    if (!blank) ratesBlank = false;
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_AGENTS_RATES;
    else process.env.LOCAL_STACK_AGENTS_RATES = before;
  }
}

test(`${J} #7 opens usage by agent, day and task: totals match the sum of sealed windows; a blank rate refuses the run with the rate named`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  // A fifth TEST person with 1 USDT at the TEST partner bank and two agents of their own, each run once in a session
  // that is then closed.
  const user = await partnerPerson(page, 'ag02d', '1');
  const funded = await partnerUsdt(user);
  const ledgerStart = await ledgerBalances(user);
  const SECOND = 'TEST second helper';
  await ownAgentWithLimits(page, user);
  await runAndClose(page);
  await createOwnAgent(page, { name: SECOND });
  await page.goto('/agents');
  await main(page).getByRole('link', { name: SECOND, exact: true }).click();
  await (await pages(page)).getByRole('button', { name: 'Limits', exact: true }).click();
  await limits(page)
    .getByRole('textbox', { name: /^Per call/ })
    .fill('0.012');
  await limits(page)
    .getByRole('textbox', { name: /^Per session/ })
    .fill('0.02');
  await limits(page)
    .getByRole('textbox', { name: /^Per month/ })
    .fill('5');
  await limits(page).getByRole('button', { name: 'Save limits' }).click();
  await expect(limits(page).getByRole('status')).toHaveText('Limits saved.');
  await runAndClose(page);

  // Exact sums in scaled units, never floats: each cell is a decimal string such as "0.00012345 USDT".
  const units = (text) => toUnits(text.replace(/ USDT$/, ''));
  const sum = async (cells) => (await cells.allInnerTexts()).reduce((total, text) => total + units(text), 0n);
  let total = 0n;
  for (const name of [OWN_AGENT, SECOND]) {
    await page.goto('/agents');
    await main(page).getByRole('link', { name, exact: true }).click();
    await (await pages(page)).getByRole('button', { name: 'Usage', exact: true }).click();
    const sealed = tableIn(main(page), 'Usage windows');
    await expect(sealed.getByRole('row')).toHaveCount(2);
    await expect(sealed).toContainText('Settled');
    const usage = tableIn(main(page), 'Usage by agent, day and task');
    // The usage view lists every agent the person built, by name, and nothing else.
    const rows = usage.locator('tbody tr');
    await expect.poll(async () => new Set(await rows.locator('td:nth-child(1)').allInnerTexts())).toEqual(new Set([OWN_AGENT, SECOND]));
    const mine = rows.filter({ has: page.getByRole('cell', { name, exact: true }) });
    await expect(mine).toHaveCount(1);
    // The day is the UTC day the agent's window opened on (its window id starts with it), not the test's clock.
    const [agent] = (await ownRead(user, 'list', { limit: 50 })).filter((row) => row.name === name);
    const held = await ownRead(user, 'usage', { id: agent.id, limit: 50 });
    expect(held).toHaveLength(1);
    expect(held[0].state).toBe('settled');
    await expect(mine.getByRole('cell').nth(1)).toHaveText(held[0].windowId.slice(0, 10));
    await expect(mine.getByRole('cell').nth(2)).toHaveText('own.run');
    await expect(mine.getByRole('cell').nth(3)).toHaveText('1');
    // This agent's row is exactly the sum of its sealed windows, and is more than nothing.
    const windows = await sum(sealed.getByTestId('window-cost'));
    expect(windows).toBeGreaterThan(0n);
    // The page's window cost is the amount svc-agents sealed and settled.
    expect(held[0]).toMatchObject({ assetId: 'USDT' });
    expect(toUnits(held[0].amount)).toBe(windows);
    expect(await sum(mine.getByTestId('usage-cost'))).toBe(windows);
    total += windows;
  }
  // Together the rows are exactly what the two agents' sealed windows add up to.
  expect(await sum(tableIn(main(page), 'Usage by agent, day and task').getByTestId('usage-cost'))).toBe(total);
  // What the usage view adds up to is what the person paid: the partner took exactly the two windows from their
  // balance there, as two usage payments, and the person's ledger balances never moved.
  const after = await partnerUsdt(user);
  expect(funded - after).toBe(total);
  const payments = await usagePayments(user);
  expect(payments, JSON.stringify(payments).slice(0, 400)).toHaveLength(2);
  expect(payments.reduce((sum, m) => sum + toUnits(m.amount), 0n)).toBe(total);
  expect(await ledgerBalances(user)).toEqual(ledgerStart);
  const bookAfter = await partnerBook(user);
  const byDay = await ownRead(user, 'usageByDay', undefined);
  const [second] = (await ownRead(user, 'list', { limit: 50 })).filter((row) => row.name === SECOND);
  const secondRuns = async (status) => (await ownRead(user, 'runs', { id: second.id, limit: 50 })).filter((row) => row.status === status);
  const executedBefore = await secondRuns('executed');
  expect(executedBefore).toHaveLength(1);

  // A blank rate: svc-agents restarted with no rates published. The service lists the agents' task with no rate, the
  // run refuses with that rate named and its exact code before any reply, and nothing runs free.
  try {
    blankRates(true);
    const routes = await (await api(user)).get('/api/agents/trpc/routes.list');
    expect(routes.status).toBe(200);
    const ownRun = routes.body.result.data.filter((row) => row.task === 'own.run');
    expect(ownRun).toHaveLength(1);
    expect(ownRun[0]).toMatchObject({ inputPerMillion: null, outputPerMillion: null });
    await page.goto('/agents');
    await main(page).getByRole('link', { name: SECOND, exact: true }).click();
    await (await pages(page)).getByRole('button', { name: 'Limits', exact: true }).click();
    await session(page).getByRole('button', { name: 'Open a session' }).click();
    await session(page)
      .getByRole('textbox', { name: /^Ask the agent/ })
      .fill('TEST question');
    await session(page).getByRole('button', { name: 'Run', exact: true }).click();
    const refusal = session(page).getByRole('alert');
    await expect(refusal.locator('code')).toHaveText('agents.price_unset');
    await expect(session(page).getByRole('region', { name: 'Reply' })).toHaveCount(0);
    // Read back after the refusal: one refused run at 0 under that code, logged under the task whose rate is blank;
    // the page names the rate as svc-agents logged it, in the alert and in the run's row.
    const refused = await secondRuns('refused');
    expect(refused).toHaveLength(1);
    expect(refused[0].task).toBe('own.run');
    const named = `No rate is published for ${refused[0].task}, the rate this run is billed at, so it does not run. Nothing runs free.`;
    await expect(refusal).toHaveText(`${named} agents.price_unset`);
    await expect(tableIn(main(page), 'Runs').getByRole('row').filter({ hasText: 'agents.price_unset' })).toContainText(named);
    // Nothing ran free: no new executed run, and no failed one either.
    expect(await secondRuns('executed')).toEqual(executedBefore);
    expect(await secondRuns('failed')).toEqual([]);
    expect(refused[0]).toMatchObject({ refusalCode: 'agents.price_unset', cost: '0' });
    expect(await ownRead(user, 'usageByDay', undefined)).toEqual(byDay);
    expect(await partnerBook(user), 'nothing moved at the partner').toEqual(bookAfter);
    expect(await ledgerBalances(user)).toEqual(ledgerStart);
  } finally {
    blankRates(false);
  }
});

/** Opens a session on the agent's page, runs it once and closes it, so its one window seals and is charged. */
async function runAndClose(page) {
  await session(page).getByRole('button', { name: 'Open a session' }).click();
  await expect(session(page).getByText('Session open:')).toBeVisible();
  await session(page)
    .getByRole('textbox', { name: /^Ask the agent/ })
    .fill('TEST question');
  await session(page).getByRole('button', { name: 'Run', exact: true }).click();
  await expect(session(page).getByRole('region', { name: 'Reply' })).toBeVisible();
  await session(page).getByRole('button', { name: 'Close session' }).click();
  await expect(session(page).getByText('Session closed. Its usage is paid.')).toBeVisible();
}

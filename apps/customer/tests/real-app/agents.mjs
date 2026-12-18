import { expect } from './journey.mjs';
import { fundedTrader, signIn, signUp, verify } from './desk.mjs';
import { api, journeyState } from './stack.mjs';
import { draftSaved } from './agent-builder.mjs';

// Shared parts of the agents journeys (J-agents-NN) written ahead of their rooms. The Agents room is /agents (More),
// with its sections as buttons in the "Agent sections" group; on the stack svc-agents runs with its five session agents
// and published routing prices, and opening a session needs the agents:execute scope, which every signed-in person holds
// (packages/auth/src/scopes.ts), a standard TEST account included. A step whose room or control is not built fails at
// its first missing part within UNBUILT.
// A table is found the way the app's DataTable draws one: a region named by the table's label, holding the table.

/** The wait for a part a step needs that may not be built yet: short, so an unbuilt step fails fast and says where. */
export const UNBUILT = { timeout: 5_000 };

/** One journey run's state: the TEST account its first step made, kept with `keep`. */
function runState(journey) {
  const run = journeyState(`${journey}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
  return {
    run,
    keep(who) {
      run.reset({ account: who });
      return who;
    },
    /** The run's account; a step after a failed start says so instead of acting as no one. */
    account() {
      const { account } = run.read();
      if (!account) throw new Error(`${journey} made no account, so this step has no one to act as`);
      return account;
    },
  };
}

/** One journey run whose start is a verified TEST account funded with TEST USDT through our ledger (custody on only). */
export function agentsRun(journey) {
  const state = runState(journey);
  return {
    ...state,
    /** The journey's start: a verified TEST account funded with `usdt` TEST USDT, kept for every later step. */
    async start(page, prefix, usdt = '100') {
      return state.keep(await fundedTrader(page, prefix, usdt));
    },
  };
}

/**
 * One journey run whose start is a verified TEST account holding nothing on our ledger, as launch runs it with the
 * custody layer off: the journey puts the person's money where launch holds it (the TEST partner bank, their own venue
 * account or wallet).
 */
export function launchAgentsRun(journey) {
  const state = runState(journey);
  return {
    ...state,
    /** The journey's start: a verified TEST account, kept for every later step. */
    async start(page, prefix) {
      const who = await signUp(page, prefix);
      await verify(page, who);
      return state.keep(who);
    },
  };
}

/** Signs the run's account in and opens /agents, on `section` when one is named. */
export async function openAgents(page, agents, section) {
  await signIn(page, agents.account());
  await page.goto('/agents');
  await expect(page.getByRole('main').getByRole('heading', { name: 'Agents', level: 1 })).toBeVisible();
  if (section) await agentSection(page, section);
}

/**
 * Opens one section of the Agents room. The drawn home (`project-state decision PR #4818`: an old-screen test may change to
 * the approved design) has no section bar: its "All activity" opens the sections, each still one button in "Agent
 * sections", so every section a step opened is opened here by its name as before.
 */
export async function agentSection(page, name) {
  const main = page.getByRole('main');
  const sections = main.getByRole('group', { name: 'Agent sections' });
  const all = main.getByRole('button', { name: 'All activity', exact: true });
  await expect(sections.or(all).first()).toBeVisible(UNBUILT);
  if (!(await sections.isVisible())) await all.click(UNBUILT);
  await sections.getByRole('button', { name, exact: true }).click(UNBUILT);
}

/** A catalogue card by the agent's name. */
export const agentCard = (page, name) =>
  page
    .getByRole('main')
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });

export async function everyAgent(page) {
  const find = page.getByRole('main').getByRole('button', { name: 'Search and sort', exact: true });
  if ((await find.getAttribute('aria-pressed')) !== 'true') await find.click(UNBUILT);
}

/** Opens an agent's Details from its catalogue row; returns the sheet, which holds the key that opens a session. */
export async function agentDetails(page, name) {
  await agentCard(page, name).getByRole('button', { name: 'Details', exact: true }).click(UNBUILT);
  const sheet = page.getByRole('main').getByRole('dialog', { name, exact: true });
  await expect(sheet).toBeVisible(UNBUILT);
  return sheet;
}

/** A table drawn by the app's DataTable: the region named `name`, holding the table. */
export const tableIn = (scope, name) => scope.getByRole('region', { name, exact: true }).getByRole('table');

/** The TEST agent of the person's own that the journeys create from the service starter template (J-agents-03 #1). */
export const OWN_AGENT = 'TEST helper';

/**
 * Creates the person's own agent from the builder's service starter (/agents/new, J-agents-03) with a per-session
 * cap, so a journey that starts from "an agent of the person's own" has one. Fails at the builder while it is unbuilt.
 */
export async function createOwnAgent(page, { cap = '1', name = OWN_AGENT } = {}) {
  await page.goto('/agents');
  await clickNewAgent(page);
  await page.keyboard.press('Escape');
  await agentSection(page, 'Sessions');
  await page.getByRole('main').getByRole('link', { name: 'Make a service agent', exact: true }).click(UNBUILT);
  const picker = page.getByRole('main').getByRole('region', { name: 'Templates', exact: true });
  await picker.getByRole('button', { name: 'Use the service starter', exact: true }).click(UNBUILT);
  const builder = page.getByRole('form', { name: 'Agent builder', exact: true });
  await builder.getByRole('textbox', { name: /^Name/ }).fill(name);
  await builder.getByRole('textbox', { name: /^Spend cap per session/ }).fill(cap);
  await saveDraft(builder);
}

/** The page a signed-in person meets when the app's sign-in check at load got no answer (SessionRetryPanel). */
const SIGN_IN_UNCHECKED = 'We could not check your sign-in';
/**
 * How long the app may take to get past that page by itself: it asks again 5 s after the outage, then 10 s, 20 s, each
 * ask up to 5 s, retried once 1.5 s later (session-restore.ts BACKOFF_FIRST_MS, REFRESH_TIMEOUT_MS, REFRESH_RETRY_MS).
 */
const SIGN_IN_RECOVERY = { timeout: 60_000 };

/**
 * Clicks "New agent" on /agents once the app has checked the sign-in. A page load whose sign-in check gets no answer
 * shows "We could not check your sign-in" and asks again by itself after 5 s, so the key can come only after the 5 s
 * an unbuilt part is given (UNBUILT); that wait is the app's own recovery, not an unbuilt room. As J-agents-11's start
 * met it on main in run 47204360915. The key itself still has only UNBUILT once the room is drawn.
 */
export async function clickNewAgent(page) {
  const main = page.getByRole('main');
  const key = main.getByRole('link', { name: 'New agent', exact: true });
  const unchecked = main.getByRole('heading', { name: SIGN_IN_UNCHECKED, exact: true });
  await expect(key.or(unchecked).first()).toBeVisible();
  if (await unchecked.isVisible()) await expect(unchecked).toBeHidden(SIGN_IN_RECOVERY);
  await key.click(UNBUILT);
}

/** Saves the builder's draft and waits for its "Draft saved." answer, whatever other status the form shows meanwhile. */
export async function saveDraft(builder) {
  await builder.getByRole('button', { name: 'Save draft' }).click();
  await expect(draftSaved(builder)).toHaveCount(1);
}

/** The agent's sections (Build, Limits, Rules, Test, Memory, ...), a group of buttons named "Agent pages". The agent's
 * page is the drawn screen; its sections are one tap away, behind the Limits panel's Change. */
export async function agentPages(page) {
  const group = page.getByRole('group', { name: 'Agent pages' });
  const change = page.getByRole('main').getByRole('button', { name: 'Change', exact: true });
  await expect(group.or(change).first()).toBeVisible(UNBUILT);
  if (!(await group.isVisible())) await change.click();
  await expect(group).toBeVisible();
  return group;
}

/** Opens one page of the person's own agent (Limits, Rules, Test, Memory, ...) from My agents. */
export async function openOwnAgent(page, agents, tab) {
  await openAgents(page, agents);
  await page.getByRole('main').getByRole('link', { name: OWN_AGENT, exact: true }).click(UNBUILT);
  await expect(page.getByRole('main').getByRole('heading', { name: OWN_AGENT, level: 1 })).toBeVisible();
  if (tab) await (await agentPages(page)).getByRole('button', { name: tab, exact: true }).click(UNBUILT);
}

/** Opens a Navigator session from the catalogue through its review sheet; returns the session id the workspace shows. */
export async function openNavigatorSession(page, agents) {
  await openAgents(page, agents);
  await (await agentDetails(page, 'Navigator')).getByRole('button', { name: 'Open a session' }).click();
  await page.getByRole('main').getByRole('button', { name: 'Review session' }).click();
  await page.getByRole('dialog', { name: 'Review agent session' }).getByRole('button', { name: 'Open agent session' }).click();
  await expect(page.getByText('Agent session opened')).toBeVisible(UNBUILT);
  return page.getByRole('main').getByRole('region', { name: 'Session workspace' }).getByTestId('session-id').innerText();
}

/** Signs founder `key` in to the founder console and opens `route` there, expecting its h1 `heading` (UNBUILT). Returns
 * the founder's user id and handle. */
export async function openFounderDesk(page, route, heading, key = 'a') {
  const { ADMIN, founderSignIn } = await import('./admin.mjs');
  const founder = await founderSignIn(page, key);
  await page.goto(`${ADMIN}${route}`);
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible(UNBUILT);
  return founder;
}

/** One svc-agents read through Edge as the run's person, on a sign-in of its own: the answer's data. */
export async function agentsRead(agents, procedure, input) {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await (await api(agents.account())).get(`/api/agents/trpc/${procedure}${query}`);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data;
}

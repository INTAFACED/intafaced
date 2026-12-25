import { randomBytes } from 'node:crypto';
import { expect } from './journey.mjs';
import { actedAs, api, signUpInApi, signUpInBrowser, toUnits, signOutBrowser } from './stack.mjs';
import { signInThere } from './next-front.mjs';

// How a TEST person comes in: signing up, signing in, and holding a verification level. Each walk keeps its own run file; these
// helpers take the account they act as.

/** Signs in on the sign-in page. With `to`, it opens there, as for a person who came by that link; without, it opens Home. */
export async function signIn(page, who, to = null) {
  actedAs(who);
  await page.goto(to ? `/login?redirect=${encodeURIComponent(to)}` : '/login');
  return signInThere(page, who);
}

function testPerson(prefix) {
  const handle = `${prefix}${Date.now().toString(36)}`;
  return { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
}

/** A fresh TEST account, signed up in the browser (details, then the code the stack mails to its outbox file), with a
 * TEST password kept only in the run file (mode 600). */
export async function signUp(page, prefix, options) {
  const who = testPerson(prefix);
  await signUpInBrowser(page, who, options);
  await expect(page).not.toHaveURL(/\/register/);
  return who;
}

/** A fresh TEST account, signed up through Edge's real identity API (without launching a browser page), with its `userId`
 * and the TEST browser's device key already trusted. */
export async function signUpViaApi(prefix, options) {
  const who = testPerson(prefix);
  const { userId } = await signUpInApi(who, options);
  return { ...who, userId };
}

/**
 * The founder pair's sign-ins, kept in this worker's memory only and shared by every verification it runs. A fresh
 * sign-in per call spent a new 30-second TOTP step per founder, so back-to-back verifications waited for the clock
 * (20 of the 27.6 s one approval took). Never written to disk.
 */
let founderSessions = {};

/**
 * The gates tool's `verify`, in this process: a new context each time (its local-stack guards run on every call) over
 * the kept sign-ins. A refused approval (a kept session that identity no longer honours) drops them and runs once
 * more, signing in again with a fresh TOTP step from the tool's own step file, so a code is never reused. What was still
 * refused after that is returned for the failure message.
 */
async function verifyPending() {
  const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
  for (let attempt = 1; ; attempt++) {
    const ctx = await gates.makeContext({ log: () => {}, shareSessions: true });
    ctx.sessionCache = founderSessions;
    const run = await gates.verifyAll(ctx);
    if (attempt === 1 && run.approved.some((row) => !row.ok)) {
      founderSessions = {};
      continue;
    }
    return { ...(await gates.status(ctx)), refused: run.approved.filter((row) => !row.ok) };
  }
}

/**
 * The person holds the level (Full unless named). The app has no page to ask for one yet (next/places.ts), so it is asked of identity's
 * own door, and the stack's two TEST operators approve it there. The cookies are cleared after, so the next sign-in carries the new tier.
 */
export async function verify(page, who, level = 'Full') {
  const tier = level.toLowerCase();
  const client = await api(who);
  const asked = await client.post('/api/identity/trpc/kyc.submit', { tier, jurisdiction: 'DE' });
  expect(asked.status, JSON.stringify(asked.body).slice(0, 300)).toBe(200);
  const { refused } = await verifyPending();
  const { body } = await client.get(`/api/identity/trpc/kyc.status?input=${encodeURIComponent(JSON.stringify({ limit: 10 }))}`);
  const held = body.result.data;
  expect(held.tier, JSON.stringify(refused)).toBe(tier);
  expect(held.records.find((r) => r.id === asked.body.result.data.id)?.status, JSON.stringify(refused)).toBe('approved');
  await signOutBrowser(page.context());
}

export const held = (balances, asset) => toUnits(balances[asset]?.used ?? '0');

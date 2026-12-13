// World: restart
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { signInChallengeMet, signInChallengeText } from '@intafaced/contracts/identity-signin-challenge';
import {
  DEVICE_KEY,
  EDGE,
  ORIGIN,
  ROOT,
  mailedCodes,
  nextMailedCode,
  signOutBrowser,
  signUpInBrowser,
  stackFile,
  staffFreeze,
  tool,
} from './stack.mjs';
import { founderSignIn } from './admin.mjs';
import { PASSKEY_ORIGIN, addAuthenticator, addPasskey, forgetSession, nextCode, virtualAuthenticator } from './identity-factors.mjs';
import { usePassword } from './way-in.mjs';
import { answerAfterNavigation } from './navigation.mjs';
import { userVenue, venueDoor } from './venue-room.mjs';
import { openSecurity } from './security-room.mjs';

// J-identity-02, in the running app (docs/roadmap/journeys.json): sign in, on a new device too. One test per step this
// build serves, titled "J-identity-02 #<n>". Every person here is a TEST person on the local stack, signed up through
// the browser (J-identity-01) with a fresh TEST password kept only in memory for the run.
const J = 'J-identity-02';

test.describe.configure({ mode: 'default' });

function person(prefix = 'js') {
  const handle = `${prefix}${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  return { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
}

/** A fresh TEST account, signed up in a throwaway browser context so the test's own page starts signed out. */
async function account(browser) {
  const who = person();
  const context = await browser.newContext();
  await signUpInBrowser(await context.newPage(), who);
  await context.close();
  return who;
}

async function fillSignIn(page, identifier, password) {
  await page.fill('input[name=identifier]', identifier);
  await page.fill('input[name=password]', password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
}

test(`${J} #1 signs in with the handle or the email and a password and is returned to the room they came from; an unknown name and a wrong password read the same`, async ({
  page,
  browser,
}) => {
  const who = await account(browser);
  /** Opens a private room signed out, follows its sign-in link, and answers the sign-in page it lands on. */
  const fromRoom = async (room) => {
    await page.goto(room);
    await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: 'Sign in' }).click();
    await usePassword(page);
    await expect(page).toHaveURL(/\/login\?redirect=/);
  };
  const signedInAs = async (identifier) => {
    const answered = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.login'));
    await fillSignIn(page, identifier, who.password);
    const res = await answered;
    expect(res.status(), identifier).toBe(200);
    return (await res.json()).result.data.userId;
  };

  // Came from Security: an unknown name and a wrong password get the very same words, and neither signs in.
  await fromRoom('/uc/safe');
  const refusal = page.getByTestId('failure');
  await fillSignIn(page, `nobody-${who.handle}@local-test.invalid`, who.password);
  await expect(refusal).toContainText('Those details did not work');
  await expect(refusal).toContainText('Check what you typed');
  const unknown = await refusal.textContent();
  await page.reload();
  await expect(page).toHaveURL(/\/login\?redirect=/);
  await fillSignIn(page, who.handle, `${who.password}-wrong`);
  await expect(refusal).toHaveText(unknown);
  await page.reload();
  await fillSignIn(page, who.email, `${who.password}-wrong`);
  await expect(refusal).toHaveText(unknown);
  await expect(page).toHaveURL(/\/login\?redirect=/);

  // The handle with the password signs in and lands back on Security, signed in, with this session in its device list.
  await page.reload();
  const byHandle = await signedInAs(who.handle);
  await expect(page).toHaveURL(/\/uc\/safe$/);
  await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toHaveCount(0);
  await openSecurity(page, 'devices');
  const devices = page.getByRole('region', { name: 'Your devices' });
  await expect(devices.getByTestId('security__row').filter({ hasText: 'This device' })).toHaveCount(1);

  // Signed out, from another room: the email with the password signs in the same account and lands back in that room.
  await page.goto('about:blank');
  await signOutBrowser(page.context());
  await fromRoom('/money?asset=BTC');
  const byEmail = await signedInAs(who.email);
  expect(byEmail).toBe(byHandle);
  await expect(page).toHaveURL(/\/money\?asset=BTC$/);
  await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toHaveCount(0);
  // It is the Money room itself, signed in (this file's stack draws it as Money): its own heading and Balance region.
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Money', exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByRole('region', { name: 'Balance', exact: true })).toBeVisible();
});

/**
 * The LOCAL-TEST text-message codes the stack sent to `phone`, oldest first. The stack has no text-message outbox yet
 * (SMS, vendor.sms, is off in this build); a LOCAL-TEST outbox like the mail one is where a builder would put them.
 */
function textedCodes(phone) {
  const file = stackFile('sms-outbox.log');
  if (!existsSync(file)) return [];
  const digits = phone.replace(/\D/g, '');
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.replace(/\D/g, '').includes(digits))
    .map((line) => /code=(\d{6})/.exec(line)?.[1])
    .filter(Boolean);
}

test(`${J} #1 signs in with a phone and a password and is returned to the room they came from; an unknown phone and a wrong password read the same as an unknown name`, async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const { totp } = await import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));
  const who = await account(browser);
  const phone = `+4915${String(Date.now()).slice(-8)}`;

  // The person links a phone on Security, signed in, with the code texted to it. Adding a way to sign in confirms it is
  // them with a second factor (I-account-lifecycle-07), so the account sets up an authenticator app first.
  const own = await (await browser.newContext()).newPage();
  await own.goto('/login');
  await fillSignIn(own, who.email, who.password);
  await expect(own).not.toHaveURL(/\/login/);
  let { secret, step } = await addAuthenticator(own, totp);
  let code;
  await own.goto('/uc/safe');
  await openSecurity(own, 'methods');
  const card = own.getByTestId('security__signin-methods');
  const row = card.getByRole('listitem', { name: 'Phone number', exact: true });
  await row.getByRole('button', { name: 'Link a phone number' }).click();
  await row.getByLabel('Phone number, starting with +').fill(phone);
  // The code request's own answer, then the card settled after it (no control left busy), and only then the checks: a
  // not-connected notice drawn after the answer cannot slip past them.
  const asked = own.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/linkSigninMethod'));
  await row.getByRole('button', { name: 'Text me a code' }).click();
  const reply = await asked;
  const replied = await reply.text();
  await expect(card.locator('button:disabled, input:disabled')).toHaveCount(0);
  const shown = await card.innerText();
  expect(replied, `identity answered ${reply.status()}; the card shows: ${shown}`).not.toContain('vendor.sms');
  expect(reply.status(), `identity answered ${replied.slice(0, 300)}`).toBe(200);
  await expect(card.locator('[data-not-connected="vendor.sms"]'), `the card shows: ${shown}`).toHaveCount(0);
  await expect.poll(() => textedCodes(phone).length, { timeout: 20_000 }).toBeGreaterThan(0);
  await row.getByLabel(/code/i).fill(textedCodes(phone).at(-1));
  await row.getByRole('button', { name: /confirm|link/i }).click();
  const confirm = card.getByRole('form', { name: 'Confirm it is you' });
  ({ code, step } = await nextCode(totp, secret, step));
  await confirm.getByLabel('6-digit code from your authenticator app').fill(code);
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(row).toContainText(phone.slice(-4));
  await own.context().close();

  // Signed out on Security: an unknown phone, the phone with a wrong password and an unknown name all read the same.
  await page.goto('/uc/safe');
  await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Sign in' }).click();
  await usePassword(page);
  await expect(page).toHaveURL(/\/login\?redirect=/);
  const refusal = page.getByTestId('failure');
  await fillSignIn(page, `nobody-${who.handle}@local-test.invalid`, who.password);
  await expect(refusal).toContainText('Those details did not work');
  const unknown = await refusal.textContent();
  await page.reload();
  await fillSignIn(page, `+4916${String(Date.now()).slice(-8)}`, who.password);
  await expect(refusal).toHaveText(unknown);
  await page.reload();
  await fillSignIn(page, phone, `${who.password}-wrong`);
  await expect(refusal).toHaveText(unknown);

  // The phone with the password signs in this account, with its authenticator code as every sign-in of it asks, and
  // lands back on Security, signed in.
  await page.reload();
  await fillSignIn(page, phone, who.password);
  await expect(page.getByRole('alert')).toContainText('Your password is right. Enter it again with the six-digit code');
  ({ code, step } = await nextCode(totp, secret, step));
  await page.fill('input[name=totp]', code);
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.login'));
  await fillSignIn(page, phone, who.password);
  const res = await answered;
  expect(res.status()).toBe(200);
  ({ code, step } = await nextCode(totp, secret, step));
  const byEmail = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: who.email, password: who.password, totpCode: code }),
  });
  expect((await res.json()).result.data.userId).toBe((await byEmail.json()).result.data.userId);
  await expect(page).toHaveURL(/\/uc\/safe$/);
  await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toHaveCount(0);
  await openSecurity(page, 'devices');
  await expect(
    page.getByRole('region', { name: 'Your devices' }).getByTestId('security__row').filter({ hasText: 'This device' }),
  ).toHaveCount(1);
});

test(`${J} #8 a private address while signed out goes to sign-in and back to that exact room; a reload keeps the sign-in`, async ({
  page,
  browser,
  stepPicture,
}) => {
  const who = await account(browser);
  const room = '/money?asset=BTC';
  const main = page.getByRole('main');
  /** The Money room itself, signed in (this file's stack draws it as Money): its own heading and Balance region. */
  const roomShown = async () => {
    await expect(main.getByRole('heading', { level: 1, name: 'Money', exact: true })).toBeVisible();
    await expect(main.getByRole('region', { name: 'Balance', exact: true })).toBeVisible();
  };
  // Typed while signed out: the room stays in place, at that exact address, with its sign-in prompt and none of its own.
  await page.goto(room);
  await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible();
  await expect(page).toHaveURL(/\/money\?asset=BTC$/);
  await expect(main.getByRole('region', { name: 'Balance', exact: true })).toHaveCount(0);
  // Its sign-in link goes to sign-in, carrying that exact room as the way back.
  await main.getByRole('link', { name: 'Sign in' }).click();
  await usePassword(page);
  await expect(page).toHaveURL(/\/login\?redirect=/);
  expect(new URL(page.url()).searchParams.get('redirect')).toBe(room);
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.login'));
  await fillSignIn(page, who.email, who.password);
  const login = await answered;
  expect(login.status()).toBe(200);
  const userId = (await login.json()).result.data.userId;
  await expect(page).toHaveURL(/\/money\?asset=BTC$/);
  await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toHaveCount(0);
  await roomShown();
  // A reload keeps the sign-in: identity's refresh answers for this same person from the kept refresh cookie, and the
  // same room comes back signed in, with its own heading and Balance and no sign-in form or link.
  const refresh = await answerAfterNavigation(
    page,
    (r) => new URL(r.url()).pathname.endsWith('/auth.refresh'),
    () => page.reload(),
  );
  expect(refresh.status()).toBe(200);
  expect((await refresh.json()).result.data.userId).toBe(userId);
  await expect(page).toHaveURL(/\/money\?asset=BTC$/);
  await roomShown();
  await expect(page.locator('input[name=password]')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toHaveCount(0);
  await expect(main.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
  await stepPicture();
});

test(`${J} #2 several wrong passwords give a typed lockout with the minutes left`, async ({ page, browser, stepPicture }) => {
  const who = await account(browser);
  await page.goto('/login');
  const refusal = page.getByTestId('failure');
  /** The page's own auth.login answer to one sign-in: its status, typed code and the seconds left it carries. */
  const signIn = async (password) => {
    const answered = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.login'));
    await fillSignIn(page, who.email, password);
    const res = await answered;
    const data = (await res.json()).error?.data ?? {};
    return { status: res.status(), code: data.intafacedCode ?? data.cause?.code ?? data.code, retryAfterSeconds: data.retryAfterSeconds };
  };
  // svc-identity's password policy (ATTEMPT_POLICY.password): ten wrong passwords in fifteen minutes lock sign-in for
  // fifteen minutes. All ten are still checked and refused as wrong passwords; the tenth is the last permitted guess and
  // sets the lock (attempt-lockout.ts), so a lock after nine fails here.
  for (let i = 0; i < 10; i++) {
    expect((await signIn(`${who.password}-wrong-${i}`)).code, `wrong password ${i + 1}`).toBe('auth.invalid_credentials');
    await expect(refusal).toContainText('Those details did not work');
    await page.reload();
  }
  // Even the right password waits out the pause: a typed lockout, with the time left in the reply.
  const locked = await signIn(who.password);
  expect(locked.status).toBe(429);
  expect(locked.code).toBe('auth.too_many_attempts');
  expect(locked.retryAfterSeconds).toBeGreaterThan(0);
  expect(locked.retryAfterSeconds).toBeLessThanOrEqual(15 * 60);
  // The page says the minutes left, the reply's seconds rounded up to whole minutes, and stays on sign-in.
  const minutes = Math.max(1, Math.ceil(locked.retryAfterSeconds / 60));
  await expect(refusal).toHaveText(`Too many tries. You can try again in ${minutes} min.`);
  await expect(page).toHaveURL(/\/login/);
  await stepPicture();
});

/**
 * Restarts identity with the sign-in challenge after `count` failures from an address, or the stack's TEST count. A
 * count comes with a fresh challenge round (a key of its own), so this address starts from no failures in a window of
 * its own: the run's earlier wrong passwords opened a 15-minute window that could otherwise close mid-test, and the
 * console's sign-in then counted as the first failure and was never asked (#7988).
 */
function challengeAfter(count) {
  const keys = ['LOCAL_STACK_IDENTITY_SIGNIN_CHALLENGE_AFTER', 'LOCAL_STACK_IDENTITY_SIGNIN_CHALLENGE_ROUND'];
  const before = keys.map((key) => process.env[key]);
  if (count === null) for (const key of keys) delete process.env[key];
  else {
    process.env.LOCAL_STACK_IDENTITY_SIGNIN_CHALLENGE_AFTER = String(count);
    process.env.LOCAL_STACK_IDENTITY_SIGNIN_CHALLENGE_ROUND = randomUUID();
  }
  try {
    tool('local-test-stack.mjs', 'restart', 'identity');
  } finally {
    keys.forEach((key, i) => {
      if (before[i] === undefined) delete process.env[key];
      else process.env[key] = before[i];
    });
  }
}

/** A raw `auth.login` from this machine's address, answering the status and the typed code (or `ok`). */
async function rawLogin(input) {
  const res = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = await res.json();
  const data = body.error?.data;
  return { status: res.status, code: data ? (data.intafacedCode ?? data.cause?.code ?? data.code) : 'ok' };
}

test(`${J} #2 (I-signin-sessions-30): after the owner's count of failures from this address the next sign-in solves the self-hosted challenge; a used challenge is refused`, async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const who = await account(browser);
  // The owner's count, for this test: one failure from this address (TEST), then every sign-in from it needs a challenge.
  challengeAfter(1);
  try {
    await page.goto('/login');
    await fillSignIn(page, who.email, `${who.password}-wrong`);
    await expect(page.getByTestId('failure')).toContainText('Those details did not work');
    await page.reload();

    // Without a solved challenge the right password is refused by its code, the same for a name that does not exist.
    expect(await rawLogin({ identifier: who.email, password: who.password })).toEqual({ status: 403, code: 'auth.challenge_required' });
    expect(await rawLogin({ identifier: `nobody-${who.handle}@local-test.invalid`, password: who.password })).toEqual({
      status: 403,
      code: 'auth.challenge_required',
    });

    // The page solves the challenge in the browser, says so while it works, and signs in.
    const issued = page.waitForResponse((res) => new URL(res.url()).pathname.endsWith('/auth.challenge'));
    await fillSignIn(page, who.email, who.password);
    expect((await issued).status()).toBe(200);
    await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });

    // A challenge solved by hand works once; the same one again is refused.
    const res = await fetch(`${EDGE}/api/identity/trpc/auth.challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    });
    const challenge = (await res.json()).result.data;
    expect(challenge.bits).toBe(12);
    let nonce = 0;
    const digestOf = (n) =>
      createHash('sha256')
        .update(signInChallengeText(challenge.token, n.toString(36)))
        .digest();
    while (!signInChallengeMet(digestOf(nonce), challenge.bits)) nonce += 1;
    const proof = { token: challenge.token, nonce: nonce.toString(36) };
    expect((await rawLogin({ identifier: who.email, password: who.password, challenge: proof })).code).not.toMatch(/^auth\.challenge/);
    expect(await rawLogin({ identifier: who.email, password: who.password, challenge: proof })).toEqual({
      status: 403,
      code: 'auth.challenge_used',
    });

    // The founder console signs in from the same address, so it is asked too: the founder's browser solves the check.
    const consolePage = await browser.newPage();
    const asked = consolePage.waitForResponse((r) => new URL(r.url()).pathname === '/api/session/challenge');
    await founderSignIn(consolePage, 'a');
    expect((await asked).status()).toBe(200);
    await consolePage.close();
  } finally {
    challengeAfter(null);
  }
});

/** Ask for a sign-in code by email or handle on /login; answers with the newest code mailed to `email` (if any arrives). */
async function askForCode(page, identifier) {
  await page.getByLabel('Email or handle for the code').fill(identifier);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  return page.getByRole('status').filter({ hasText: 'a 6-digit code is on its way' }).innerText();
}

test(`${J} #3 "send me a code" instead of a password: wrong codes lock, a used code is refused, an unknown name reads the same`, async ({
  page,
  browser,
}) => {
  const who = await account(browser);
  const other = await account(browser);
  const notice = () => page.getByRole('alert');
  await page.goto('/login');

  // An unknown name and a real one get the same step and the same words; only the real one is mailed.
  const unknownName = `nobody${who.handle}`;
  const forUnknown = await askForCode(page, unknownName);
  await page.getByRole('button', { name: 'Use a different email or handle' }).click();
  const forOther = await askForCode(page, other.handle);
  expect(forUnknown.replace(unknownName, 'X')).toBe(forOther.replace(other.handle, 'X'));

  // Five wrong codes lock this code, with the minutes left; then even the right one is refused.
  const otherCode = await nextMailedCode(other.email, 0, 20_000, 'login-code');
  const wrong = otherCode === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) {
    await page.getByLabel('Sign-in code from the email').fill(wrong);
    await page.getByRole('button', { name: 'Sign in with the code' }).click();
    await expect(notice()).toContainText(i < 4 ? 'That code is not right' : /Too many tries\. Try again in \d+ min\./);
  }
  await page.getByLabel('Sign-in code from the email').fill(otherCode);
  await page.getByRole('button', { name: 'Sign in with the code' }).click();
  await expect(notice()).toContainText(/Too many tries/);
  await expect(page).toHaveURL(/\/login/);

  // The person's own code signs in once, by email this time.
  await page.getByRole('button', { name: 'Use a different email or handle' }).click();
  const seen = mailedCodes(who.email, 'login-code').length;
  const asked = page.waitForResponse((res) => res.url().includes('auth.loginCodeRequest'));
  await askForCode(page, who.email);
  const { flowId } = (await (await asked).json()).result.data;
  const code = await nextMailedCode(who.email, seen, 20_000, 'login-code');
  await page.getByLabel('Sign-in code from the email').fill(code);
  await page.getByRole('button', { name: 'Sign in with the code' }).click();
  await expect(page).not.toHaveURL(/\/login/);

  // The same code on the same request, sent again from outside the browser, is refused and opens nothing.
  const reused = await fetch(`${EDGE}/api/identity/trpc/auth.loginWithCode`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ flowId, code }),
  });
  const body = await reused.json();
  expect(reused.status).toBe(401);
  expect(JSON.stringify(body)).toContain('auth.code_invalid');
  expect(JSON.stringify(body)).not.toContain('accessToken');
});

test(`${J} #5 a browser never used before is asked to authorise this device, by a signed-in session or a mailed code`, async ({
  browser,
}) => {
  let who = await account(browser);
  // A browser this account has never signed in on: no device cookie at all.
  const fresh = await browser.newContext();
  await fresh.clearCookies();
  const page = await fresh.newPage();
  const askDevice = async () => {
    const seen = mailedCodes(who.email, 'new-device-code').length;
    await page.goto('/login');
    await fillSignIn(page, who.email, who.password);
    await expect(page.getByRole('heading', { name: 'Authorise this device' })).toBeVisible({ timeout: 10_000 });
    return nextMailedCode(who.email, seen, 20_000, 'new-device-code');
  };
  const enter = async (code) => {
    await page.getByLabel('Device code from the email').fill(code);
    await page.getByRole('button', { name: 'Approve this device' }).click();
  };

  // Five wrong codes lock this request; even the right code is refused after that.
  const locked = await askDevice();
  const wrong = locked === '000000' ? '111111' : '000000';
  for (let i = 0; i < 4; i++) {
    await enter(wrong);
    await expect(page.getByRole('alert')).toContainText('That code is not right');
  }
  await enter(wrong);
  await expect(page.getByRole('alert')).toContainText('Too many wrong codes');
  await expect(page.getByLabel('Device code from the email')).toHaveCount(0);
  await page.getByRole('button', { name: 'Start over' }).click();

  // The wrong codes count against the account, not the request: starting over inside the window is refused with the
  // minutes left, so a fresh request never buys more guesses.
  await page.goto('/login');
  await fillSignIn(page, who.email, who.password);
  await expect(page.getByRole('alert')).toContainText(/Too many tries\. You can try again in \d+ min/);

  // Another account on this browser: the mailed code approves the browser and signs in.
  who = await account(browser);
  await enter(await askDevice());
  await expect(page).not.toHaveURL(/\/login/, { timeout: 10_000 });

  // Trusted now: signing in again on this browser asks nothing.
  await page.context().clearCookies({ name: 'ifc_rt' });
  await page.goto('/login');
  await fillSignIn(page, who.email, who.password);
  await expect(page).not.toHaveURL(/\/login/, { timeout: 10_000 });

  // A missing device cookie makes it a new device again.
  await page.context().clearCookies();
  await page.goto('/login');
  await fillSignIn(page, who.email, who.password);
  await expect(page.getByRole('heading', { name: 'Authorise this device' })).toBeVisible({ timeout: 10_000 });
  await fresh.close();
});

test(`${J} #5 a new device's sign-in waits until a signed-in session on a trusted device approves it`, async ({ browser }) => {
  test.setTimeout(180_000);
  const { totp } = await import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));
  const who = person();
  // The trusted side: the TEST browser this account signed up on, signed in, with an authenticator for the step-up.
  const trustedContext = await browser.newContext();
  const trusted = await trustedContext.newPage();
  await signUpInBrowser(trusted, who);
  let { secret, step } = await addAuthenticator(trusted, totp);

  // A browser this account has never signed in on asks to authorise this device, and waits.
  const fresh = await browser.newContext();
  await fresh.clearCookies();
  const waiting = await fresh.newPage();
  await waiting.goto('/login');
  await fillSignIn(waiting, who.email, who.password);
  // The account has an authenticator, so its code comes first; only then is the browser itself asked about.
  let code;
  ({ code, step } = await nextCode(totp, secret, step));
  await waiting.fill('input[name=totp]', code);
  await fillSignIn(waiting, who.email, who.password);
  await expect(waiting.getByRole('heading', { name: 'Authorise this device' })).toBeVisible({ timeout: 10_000 });

  // The signed-in session sees the waiting sign-in and approves it, confirmed with its authenticator.
  await trusted.goto('/uc/safe');
  await openSecurity(trusted, 'devices');
  const card = trusted.locator('section[data-card="trusted-devices"]');
  await expect(card.getByRole('heading', { name: 'Waiting for your approval' })).toBeVisible({ timeout: 15_000 });
  const approve = card.getByRole('button', { name: /^Approve / });
  await expect(approve).toHaveCount(1);
  await approve.click();
  await expect(card.getByText('Confirm it is you. The waiting browser then signs in by itself.')).toBeVisible();
  ({ code, step } = await nextCode(totp, secret, step));
  await card.getByLabel('6-digit code from your authenticator app').fill(code);
  const approved = trusted.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/trustedDevices.approve'));
  await card.getByRole('button', { name: 'Confirm with code' }).click();
  expect((await approved).status()).toBe(200);
  await expect(card.getByRole('status').filter({ hasText: 'Approved.' })).toBeVisible();
  await expect(card.getByRole('heading', { name: 'Waiting for your approval' })).toHaveCount(0);

  // The waiting browser signs in by itself, with no code typed there, and is trusted from now on.
  await expect(waiting).not.toHaveURL(/\/login/, { timeout: 30_000 });
  // Signing in there again asks for the authenticator code, as every sign-in of this account does, but not about the
  // browser any more.
  // Signed out there (the session cookie and the tab's state go; the browser's own device cookie stays), and the page
  // shows it, so the sign-in below really happens.
  await waiting.context().clearCookies({ name: 'ifc_rt' });
  await waiting.evaluate(() => sessionStorage.clear());
  await waiting.goto('/uc/safe');
  await expect(waiting.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible();
  await waiting.goto('/login');
  ({ code, step } = await nextCode(totp, secret, step));
  await waiting.fill('input[name=totp]', code);
  await fillSignIn(waiting, who.email, who.password);
  await expect(waiting).not.toHaveURL(/\/login/, { timeout: 10_000 });
  await expect(waiting.getByRole('heading', { name: 'Authorise this device' })).toHaveCount(0);
  await fresh.close();
  await trustedContext.close();
});

let doorTurnedOn = false;
test.afterAll(() => {
  if (doorTurnedOn) userVenue(false);
});

/** A TEST phone's browser: an iPhone's user agent and screen, so the trusted side sees it as a phone. */
const TEST_PHONE = {
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
};

/** The `devices` of a `trustedDevices.list` answer, wherever the transport wraps it. */
function listedDevices(body) {
  if (!body || typeof body !== 'object') return null;
  if (Array.isArray(body.devices) && Array.isArray(body.waiting)) return body.devices;
  for (const value of Object.values(body)) {
    const found = listedDevices(value);
    if (found) return found;
  }
  return null;
}

test(`${J} #5 a TEST phone paired through the desk menu's "Connect mobile device" is approved there and listed as a trusted device`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(180_000);
  const { totp } = await import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));
  const who = person();
  // The trusted side: the TEST browser this account signed up on, signed in, with an authenticator for the step-up.
  const trustedContext = await browser.newContext();
  const trusted = await trustedContext.newPage();
  await signUpInBrowser(trusted, who);
  // The desk is drawn only with the user-venue door on, which every journey stack starts off: on for this step, as
  // J-bank-13 does, and off again after this file (afterAll below).
  if (!(await venueDoor(who)).enabled) {
    userVenue(true);
    doorTurnedOn = true;
  }
  let { secret, step } = await addAuthenticator(trusted, totp);

  // The desk's settings menu opens the pairing dialog; nothing is waiting yet.
  await trusted.goto('/trade/futures');
  const key = trusted.getByTestId('perps-settings-key');
  await expect(key.or(trusted.getByTestId('perps-bar-more')).first()).toBeVisible({ timeout: 30_000 });
  if (!(await key.isVisible())) await trusted.getByTestId('perps-bar-more').click();
  await key.click();
  await trusted.getByTestId('perps-menu-connect-device').click();
  const dialog = trusted.getByTestId('connect-device');
  await expect(dialog.getByRole('heading', { name: 'Connect mobile device', exact: true })).toBeVisible();
  await expect(dialog.getByTestId('connect-device-qr')).toBeVisible();
  await expect(dialog.getByTestId('connect-device-empty')).toBeVisible({ timeout: 15_000 });

  // The TEST phone, never used by this account, signs in at the address the code opens and is asked to authorise itself.
  const phoneContext = await browser.newContext(TEST_PHONE);
  await phoneContext.clearCookies();
  const phone = await phoneContext.newPage();
  await phone.goto('/login');
  await fillSignIn(phone, who.email, who.password);
  let code;
  ({ code, step } = await nextCode(totp, secret, step));
  await phone.fill('input[name=totp]', code);
  await fillSignIn(phone, who.email, who.password);
  await expect(phone.getByRole('heading', { name: 'Authorise this device', exact: true })).toBeVisible({ timeout: 10_000 });

  // The open dialog reads the waiting list again by itself and shows the phone, named as one.
  const row = dialog.getByTestId('connect-device-row');
  await expect(row).toHaveCount(1, { timeout: 20_000 });
  // Named by its system: identity keeps the first 120 characters of a user agent (trusted-devices.ts deviceLabel), and
  // this phone's `Safari/` comes after them.
  await expect(row).toContainText(/^iOS, asked /);
  await row.getByRole('button', { name: 'Approve iOS', exact: true }).click();
  const form = dialog.getByTestId('connect-device-approve');
  await expect(form.getByText('Confirm it is you. Approve only a sign-in you just made yourself.', { exact: true })).toBeVisible();

  // Confirmed with the authenticator: the same step-up and the same approve call as Security's card.
  ({ code, step } = await nextCode(totp, secret, step));
  await form.getByLabel('6-digit code from your authenticator app', { exact: true }).fill(code);
  const approved = trusted.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/trustedDevices.approve'));
  const relisted = trusted.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/trustedDevices.list'));
  await form.getByRole('button', { name: 'Confirm with code', exact: true }).click();
  expect((await approved).status()).toBe(200);
  await relisted;
  await expect(dialog.getByRole('status').filter({ hasText: 'Approved. Your phone signs in within a few seconds.' })).toBeVisible();
  await expect(dialog.getByTestId('connect-device-row')).toHaveCount(0);

  // The phone signs in by itself, with no code typed there.
  await expect(phone).not.toHaveURL(/\/login/, { timeout: 30_000 });

  // Once trusted, the phone is in `identity.trustedDevices.list`, and the dialog lists it as connected.
  const listedPhone = async () => {
    const answer = await trusted.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/trustedDevices.list') && r.ok(), {
      timeout: 15_000,
    });
    const devices = listedDevices(await answer.json()) ?? [];
    return devices.filter((device) => device.label.includes('iPhone') && !device.current).length;
  };
  await expect.poll(listedPhone, { timeout: 45_000 }).toBe(1);
  const connected = dialog.getByTestId('connect-device-connected');
  await expect(connected).toContainText(/^iOS, trusted /, { timeout: 15_000 });
  await stepPicture(trusted);
  await phoneContext.close();
  await trustedContext.close();
});

/**
 * A staff close of `who`'s account through identity's own closure control, as the founder console runs it: founder a
 * reads the account's closure version, a proposes and founder b approves the close over that version, reason code and
 * reason, and a runs it once (services/svc-identity/src/controls/founder-controls.ts). Returns the account's user id.
 */
async function staffClose(who, reason = 'LOCAL TEST journey close') {
  const login = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: who.email, password: who.password }),
  });
  const userId = (await login.json())?.result?.data?.userId;
  if (!userId) throw new Error(`sign-in for ${who.email} refused: ${login.status}`);
  const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
  const ctx = await gates.makeContext({ log: () => {} });
  const founders = await gates.approverSessions(ctx);
  const state = await ctx.edge.query('identity', 'accountControls.closureState', { userId }, founders.a.token);
  const expectedVersion = state.json?.result?.data?.version;
  if (!expectedVersion) throw new Error(`closure state refused: ${state.status} ${state.text.slice(0, 300)}`);
  const reasonCode = 'customer_request';
  const { approvalId } = await gates.twoPerson(ctx, founders, {
    actionType: 'identity.account_close',
    targetService: 'svc-identity',
    targetId: userId,
    expectedVersion,
    payloadHash: gates.identityPayloadHash(userId, { action: 'close', reasonCode, reason }),
    policyVersion: 'v1',
  });
  const res = await ctx.edge.mutate(
    'identity',
    'accountControls.closure',
    { requestId: randomUUID(), userId, action: 'close', reasonCode, reason, expectedVersion, approvalId },
    founders.a.token,
  );
  if (res.status !== 200) throw new Error(`staff close refused: ${res.status} ${res.text.slice(0, 300)}`);
  return userId;
}

test(`${J} #7 a frozen or a closed account is named after the right password, with the way to lift it or to support; a wrong password names nothing`, async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const refusal = page.getByTestId('failure');
  /** A wrong password first (it learns nothing about the state), then the right one; answers the sign-in's own reply. */
  const tryBoth = async (who) => {
    await page.goto('/login');
    await fillSignIn(page, who.email, `${who.password}-wrong`);
    await expect(refusal).toContainText('Those details did not work');
    await expect(refusal).not.toContainText(/frozen|closed/);
    await page.reload();
    const answered = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.login'));
    await fillSignIn(page, who.email, who.password);
    const res = await answered;
    expect(res.status()).toBe(403);
    expect(JSON.stringify(await res.json())).toContain('auth.account_frozen');
    await expect(page).toHaveURL(/\/login/);
    return refusal;
  };

  // Frozen: the state, that only support lifts it, and both ways forward: contact support or appeal.
  const frozen = await account(browser);
  await staffFreeze(frozen);
  const frozenNotice = await tryBoth(frozen);
  await expect(frozenNotice).toContainText('This account is frozen.');
  await expect(frozenNotice).toContainText('Only support can lift a freeze');
  await expect(frozenNotice).not.toContainText('closed');
  await expect(frozenNotice.getByRole('link', { name: 'Contact support' })).toHaveAttribute('href', '/help');
  await expect(frozenNotice.getByRole('link', { name: 'Appeal this freeze' })).toHaveAttribute('href', '/appeal');
  await expect(frozenNotice.getByRole('link')).toHaveCount(2);
  await frozenNotice.getByRole('link', { name: 'Contact support' }).click();
  await expect(page).toHaveURL(/\/help/);

  // Closed: the state, that a closed account cannot be reopened, and the way to support; no appeal is offered.
  const closed = await account(browser);
  await staffClose(closed);
  const closedNotice = await tryBoth(closed);
  await expect(closedNotice).toContainText('This account is closed.');
  await expect(closedNotice).toContainText('A closed account cannot be reopened');
  await expect(closedNotice).not.toContainText('frozen');
  await expect(closedNotice.getByRole('link', { name: 'Contact support' })).toHaveAttribute('href', '/help');
  await expect(closedNotice.getByRole('link')).toHaveCount(1);
  await closedNotice.getByRole('link', { name: 'Contact support' }).click();
  await expect(page).toHaveURL(/\/help/);
});

test.describe('passkeys', () => {
  test.use({ baseURL: PASSKEY_ORIGIN });

  test(`${J} #4 passkey sign-in by handle opens the browser prompt; an unknown handle and one without passkeys look the same until the prompt; a good passkey signs in`, async ({
    page,
    browser,
  }) => {
    const bare = await account(browser);
    const who = person('pk');
    const { cdp, authenticatorId } = await virtualAuthenticator(page);
    // The account's own id, as identity answers the sign-up's sign-in.
    let ownId;
    const seenId = (res) =>
      res
        .json()
        .then((body) => {
          if (body?.result?.data?.userId) ownId = body.result.data.userId;
        })
        .catch(() => {});
    page.on('response', seenId);
    await signUpInBrowser(page, who);
    await expect.poll(() => ownId).toBeTruthy();
    page.off('response', seenId);
    await addPasskey(page);
    await forgetSession(page);
    const credentials = async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials;
    const [stored] = await credentials();
    expect(stored).toBeTruthy();
    // DevTools gives the credential id in base64; identity names it in base64url.
    const passkey = { ...stored, credentialId: stored.credentialId.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') };
    const used = async () => (await credentials()).find((c) => c.credentialId === stored.credentialId).signCount;

    const answers = [];
    for (const identifier of [`nobody-${who.handle}`, bare.handle]) {
      const before = await used();
      await page.goto('/login');
      await page.fill('input[name=identifier]', identifier);
      const options = page.waitForResponse((res) => res.url().includes('webauthn.authOptions'));
      await page.getByRole('button', { name: 'Use a passkey' }).click();
      const reply = await options;
      expect(reply.status()).toBe(200);
      const body = (await reply.json()).result.data;
      // Both get a challenge and a list of credentials, so the browser prompt opens for each; none of them is this
      // device's passkey, so the prompt answers nothing and no sign-in starts.
      expect(body.challenge).toBeTruthy();
      expect(body.allowCredentials.length).toBeGreaterThan(0);
      expect(body.allowCredentials.map((c) => c.id)).not.toContain(passkey.credentialId);
      await expect(page.getByTestId('failure')).toBeVisible();
      await expect(page).toHaveURL(/\/login/);
      expect(await used()).toBe(before);
      answers.push(await page.getByTestId('failure').textContent());
    }
    expect(answers[1]).toBe(answers[0]);

    // The account's handle: the options list its passkey, the browser prompt signs with it, and identity opens a session
    // for this account.
    const before = await used();
    await page.goto('/login');
    await page.fill('input[name=identifier]', who.handle);
    const options = page.waitForResponse((res) => res.url().includes('webauthn.authOptions'));
    const verified = page.waitForResponse((res) => res.url().includes('webauthn.authVerify'));
    await page.getByRole('button', { name: 'Use a passkey' }).click();
    expect((await (await options).json()).result.data.allowCredentials.map((c) => c.id)).toContain(passkey.credentialId);
    const verify = await verified;
    expect(verify.status()).toBe(200);
    const session = (await verify.json()).result.data;
    expect(session.userId).toBe(ownId);
    expect(session.accessToken).toBeTruthy();
    expect(await used()).toBeGreaterThan(before);
    await expect(page).not.toHaveURL(/\/login/);
    await expect(page.locator('input[name=password]')).toHaveCount(0);
    // Signed in: Security opens with this session in its device list, not a sign-in prompt.
    await page.goto('/uc/safe');
    await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toHaveCount(0);
    await openSecurity(page, 'devices');
    await expect(
      page.getByRole('region', { name: 'Your devices' }).getByTestId('security__row').filter({ hasText: 'This device' }),
    ).toHaveCount(1);
  });

  test(`${J} #6 a second step: the authenticator code or a passkey; a code used twice is refused`, async ({
    page,
    browser,
    stepPicture,
  }) => {
    test.setTimeout(150_000);
    const { totp } = await import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));
    const who = person('mf');
    await virtualAuthenticator(page);
    await signUpInBrowser(page, who);
    await addPasskey(page);
    // With a passkey on the account, changing its factors needs a session that passed one: sign in with it.
    await forgetSession(page);
    await page.goto('/login');
    await page.fill('input[name=identifier]', who.handle);
    await page.getByRole('button', { name: 'Use a passkey', exact: true }).click();
    await expect(page).not.toHaveURL(/\/login/);
    let { secret, step } = await addAuthenticator(page, totp, { passkey: true });

    /** The page's own auth.login answer to one password sign-in: its status and typed code. */
    const signIn = async (on) => {
      const answered = on.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.login'));
      await fillSignIn(on, who.email, who.password);
      const res = await answered;
      const data = (await res.json()).error?.data ?? {};
      return { status: res.status(), code: data.intafacedCode ?? data.cause?.code ?? data.code };
    };
    const askedBoth =
      'Your password is right. Confirm with one of your passkeys, or enter your password again with the six-digit code from your authenticator app or a recovery code.';

    // The passkey as the second step: the right password alone is answered with the second step, on this page, offering
    // the account's passkey or the authenticator code (I-signin-sessions-10); the passkey answers it and signs in.
    await forgetSession(page);
    await page.goto('/login');
    expect(await signIn(page)).toEqual({ status: 401, code: 'auth.mfa_required' });
    await expect(page.getByRole('alert')).toContainText(askedBoth);
    await expect(page).toHaveURL(/\/login/);
    const passkeyStep = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.loginSecondStepPasskey'));
    await page.getByRole('button', { name: 'Use your passkey', exact: true }).click();
    const passkeyAnswer = await passkeyStep;
    expect(passkeyAnswer.status()).toBe(200);
    expect((await passkeyAnswer.json()).result.data.accessToken).toBeTruthy();
    await expect(page).not.toHaveURL(/\/login/);
    // Signed in: Security opens with this session in its device list.
    await page.goto('/uc/safe');
    await openSecurity(page, 'devices');
    await expect(
      page.getByRole('region', { name: 'Your devices', exact: true }).getByTestId('security__row').filter({ hasText: 'This device' }),
    ).toHaveCount(1);

    // The authenticator code as the second step, on another browser: asked the same, then the password again with the
    // code signs in.
    const fresh = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
    const other = await fresh.newPage();
    await other.goto('/login');
    expect(await signIn(other)).toEqual({ status: 401, code: 'auth.mfa_required' });
    await expect(other.getByRole('alert')).toContainText(askedBoth);
    await expect(other).toHaveURL(/\/login/);
    let used;
    ({ code: used, step } = await nextCode(totp, secret, step));
    await other.fill('input[name=totp]', used);
    const withCode = await signIn(other);
    expect(withCode.status).toBe(200);
    await expect(other).not.toHaveURL(/\/login/);
    await fresh.close();

    // The same code again, from a third browser, is refused with its typed code and stays on sign-in.
    const again = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
    const third = await again.newPage();
    await third.goto('/login');
    await third.fill('input[name=totp]', used);
    expect(await signIn(third)).toEqual({ status: 401, code: 'auth.mfa_invalid' });
    await expect(third.getByRole('alert')).toContainText(
      'That code did not work. Every code works only once, and an app code changes every 30 seconds. Enter your password again with a new code.',
    );
    await expect(third).toHaveURL(/\/login/);
    await stepPicture(third);
    await again.close();
  });
});
